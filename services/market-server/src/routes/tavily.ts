// Tavily Web Search Proxy — keeps the Tavily API key server-side.
// Browser sends: { query, max_results?, search_depth? }
// Server reads TAVILY_API_KEY from env, calls api.tavily.com, returns raw response.

import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';

export const tavilyRouter = Router();

tavilyRouter.use(authMiddleware);

// AR-3 · Exa is the keyless second backend for web search.
//
// Tavily was the single point of failure here: no key or a bad response meant no
// search at all. Exa's MCP endpoint answers over plain JSON-RPC with no auth
// (measured 2026-09-18), so it costs nothing to keep behind Tavily. Tavily itself
// measured HTTP 200 the same day — the earlier "432, dead" reading did not
// reproduce — so this is redundancy, not a replacement, and Tavily still goes first.
//
// The response is an SSE frame whose single text block is FORMATTED TEXT, not
// JSON: one record per `Title:` line, then `URL:`, `Published:`, `Author:` and
// `Highlights:`. That shape is why this parses rather than JSON.parses.
const EXA_MCP_URL = process.env.EXA_MCP_URL || 'https://mcp.exa.ai/mcp';
const EXA_TIMEOUT_MS = 45_000;

interface SearchResult {
    title: string;
    url: string;
    content: string;
    score: number;
    published_date?: string;
}

/** Parse Exa's text block into Tavily-shaped results. */
export function parseExaText(text: string, max: number): SearchResult[] {
    const records = text.split(/^Title:\s*/m).slice(1);
    return records.slice(0, max).map((block, i) => {
        const line = (label: string) => block.match(new RegExp(`^${label}:\\s*(.+)$`, 'm'))?.[1]?.trim();
        const title = block.split('\n')[0].trim();
        const url = line('URL') ?? '';
        const published = line('Published');
        const highlights = block.split(/^Highlights:\s*$/m)[1] ?? '';
        return {
            title,
            url,
            content: highlights.trim().slice(0, 4000),
            // Exa returns no relevance score, so this is RANK-derived and only
            // preserves Exa's ordering. It is not comparable to a Tavily score.
            score: Number((1 - i / Math.max(records.length, 1)).toFixed(3)),
            published_date: published && published !== 'N/A' ? published : undefined,
        };
    }).filter(r => r.url);
}

/**
 * Keyless web search. Throws so the caller can report why it was unusable.
 *
 * Retries once on an empty body: measured 2026-09-18, firing 12 queries
 * back-to-back returned nothing parseable for 4 of them, and re-running one of
 * those by hand returned 29,716 characters of valid records. The endpoint
 * throttles under burst rather than erroring, so without this a busy research
 * run turns a rate limit into "the web had nothing to say".
 */
async function exaSearch(query: string, max: number): Promise<SearchResult[]> {
    try {
        return await exaSearchOnce(query, max);
    } catch (err: any) {
        if (!/no parseable results|no SSE data frame/.test(err?.message ?? '')) throw err;
        await new Promise(r => setTimeout(r, EXA_RETRY_DELAY_MS));
        return exaSearchOnce(query, max);
    }
}

const EXA_RETRY_DELAY_MS = Number(process.env.EXA_RETRY_DELAY_MS ?? 1500);

async function exaSearchOnce(query: string, max: number): Promise<SearchResult[]> {
    const upstream = await fetch(EXA_MCP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'web_search_exa', arguments: { query, numResults: max } },
        }),
        signal: AbortSignal.timeout(EXA_TIMEOUT_MS),
    });
    if (!upstream.ok) throw new Error(`Exa ${upstream.status}`);
    const body = await upstream.text();
    const frame = body.split('\n').find(l => l.startsWith('data:'));
    if (!frame) throw new Error('Exa returned no SSE data frame');
    const payload = JSON.parse(frame.slice(5).trim());
    if (payload.error) throw new Error(`Exa rpc: ${payload.error.message ?? 'unknown'}`);
    const text = (payload.result?.content ?? []).map((b: any) => b.text).join('\n');
    const results = parseExaText(text, max);
    if (results.length === 0) throw new Error('Exa returned no parseable results');
    return results;
}

tavilyRouter.get('/status', (_req, res) => {
    // Search is available whenever EITHER backend can answer, and Exa always can.
    res.json({ available: true, providers: { tavily: !!process.env.TAVILY_API_KEY, exa: true } });
});

tavilyRouter.post('/search', async (req, res) => {
    const key = process.env.TAVILY_API_KEY;

    const { query, max_results = 10, search_depth = 'advanced', include_raw_content = false } = req.body ?? {};
    if (!query || typeof query !== 'string') {
        res.status(400).json({ error: 'Required: query (string)' });
        return;
    }

    // Why Tavily went unused, so the fallback response can say so rather than
    // letting a credential fault read as an empty result set.
    let tavilyError: string | null = key ? null : 'Tavily API key not configured on server';

    if (key) {
        try {
            const upstream = await fetch('https://api.tavily.com/search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    api_key: key,
                    query,
                    max_results,
                    search_depth,
                    include_answer: false,
                    // W1a: full page text on request — readers were working off
                    // 1,200-char snippets of `content`.
                    include_raw_content: include_raw_content === true,
                    include_images: false,
                }),
            });
            if (upstream.ok) {
                const data = await upstream.json();
                res.json({ ...data, provider: 'tavily' });
                return;
            }
            const text = await upstream.text();
            tavilyError = `Tavily ${upstream.status}: ${text.substring(0, 200)}`;
        } catch (error: any) {
            tavilyError = error?.message || 'Tavily call failed';
        }
        console.warn('Tavily search failed, falling back to Exa:', tavilyError);
    }

    try {
        const results = await exaSearch(query, Math.min(Number(max_results) || 10, 20));
        res.json({ query, results, provider: 'exa', tavilyError });
    } catch (error: any) {
        res.status(502).json({
            error: 'both search backends failed',
            tavily: tavilyError,
            exa: error?.message || 'Exa call failed',
        });
    }
});
