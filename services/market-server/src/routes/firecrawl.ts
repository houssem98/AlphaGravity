// Firecrawl proxy — server-side key, returns LLM-ready markdown.
import { Router, Request, Response } from 'express';
import { authMiddleware, type AuthRequest } from '../middleware/auth.js';
import { meter } from './gravity.js';

const router = Router();

// V4-2 · this whole file spent FIRECRAWL_API_KEY with no inbound auth at all.
//
// V3-8 asked "can an anonymous caller make this server spend?" of
// /api/llm/health and answered it there. The same question was never asked one
// router over. `/scrape`, `/search` and `/crawl` each read the server's key, and
// index.ts installs no global auth, so anyone who could reach market-server
// could spend the Firecrawl allowance — `/crawl` being the most expensive
// operation the vendor sells, pointed at any URL the caller named.
//
// tavily.ts, research.ts, market.ts, claude.ts and hermes.ts all already do
// exactly this. These routes were simply outside the pattern.
router.use(authMiddleware);

/** Per-viewer, like /api/llm/chat. Anonymous never reaches here. */
function meterViewer(req: AuthRequest, res: Response): boolean {
    const full = meter(`firecrawl:${req.user?.id ?? 'unknown'}`);
    if (full) {
        res.status(429).json({
            error: `Firecrawl rate limit reached for this ${full.window}.`,
            retryAfter: full.retryAfter,
        });
        return false;
    }
    return true;
}

const FIRECRAWL_BASE = process.env.FIRECRAWL_BASE_URL || 'https://api.firecrawl.dev';
const TTL_MS = 5 * 60 * 1000;

// AR-2 · Jina Reader is the last resort under /scrape, and it needs no key.
//
// Before this, a Firecrawl outage or a missing key returned 503 and the caller
// got nothing. `r.jina.ai/<url>` returns the same page as markdown for free —
// measured 2026-09-17 against SEC EDGAR (15,847 bytes in 0.95s) and a Yahoo
// quote page (58,300 bytes in 8.97s). The slow case is why this has its own
// timeout: 8.97s sits close to a 10s serverless default.
//
// Every response now names the provider that served it. A fallback that hides
// which backend answered turns a credential fault into a data fault, which is
// exactly what docs/LOOP_CONVENTIONS.md §3 forbids.
const JINA_BASE = process.env.JINA_BASE_URL || 'https://r.jina.ai';
const JINA_TIMEOUT_MS = 20_000;

interface ScrapeResult {
    markdown: string;
    html?: string;
    metadata: Record<string, any>;
    links: string[];
    raw: any;
    provider: 'firecrawl' | 'jina';
}

/** Keyless page text. Throws on a non-2xx or an empty body so callers can report why. */
async function jinaScrape(url: string): Promise<ScrapeResult> {
    const upstream = await fetch(`${JINA_BASE}/${url}`, {
        headers: { Accept: 'text/plain' },
        signal: AbortSignal.timeout(JINA_TIMEOUT_MS),
    });
    if (!upstream.ok) throw new Error(`Jina ${upstream.status}`);
    const markdown = await upstream.text();
    if (!markdown.trim()) throw new Error('Jina returned an empty body');
    // Jina prefixes `Title:` and `URL Source:` lines before the content.
    const title = markdown.match(/^Title:\s*(.+)$/m)?.[1]?.trim();
    return {
        markdown,
        metadata: { title, sourceURL: url, provider: 'jina' },
        links: [],
        raw: { markdown },
        provider: 'jina',
    };
}

interface CacheEntry { data: any; timestamp: number; }
const scrapeCache = new Map<string, CacheEntry>();

function getCached(key: string): any | null {
    const hit = scrapeCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.timestamp > TTL_MS) {
        scrapeCache.delete(key);
        return null;
    }
    return hit.data;
}

function setCached(key: string, data: any) {
    scrapeCache.set(key, { data, timestamp: Date.now() });
    if (scrapeCache.size > 200) {
        const oldest = scrapeCache.keys().next().value;
        if (oldest) scrapeCache.delete(oldest);
    }
}

// POST /api/firecrawl/scrape { url, formats?, onlyMainContent? }
// Returns { markdown, html?, metadata, links?, raw }
router.post('/scrape', async (req: AuthRequest, res: Response) => {
    const apiKey = process.env.FIRECRAWL_API_KEY;
    if (!meterViewer(req, res)) return;

    const { url, formats, onlyMainContent } = req.body ?? {};
    if (!url || typeof url !== 'string') {
        return res.status(400).json({ error: 'url is required' });
    }
    try {
        new URL(url);
    } catch {
        return res.status(400).json({ error: 'invalid url' });
    }

    const cacheKey = `scrape:${url}:${JSON.stringify(formats || ['markdown'])}:${onlyMainContent ?? true}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json({ ...cached, cached: true });

    // Why Firecrawl went unused, kept so the fallback response can say so.
    let firecrawlFailure: string | null = apiKey ? null : 'FIRECRAWL_API_KEY not configured';

    if (apiKey) {
        try {
            const body = {
                url,
                formats: Array.isArray(formats) && formats.length > 0 ? formats : ['markdown', 'links'],
                onlyMainContent: onlyMainContent ?? true,
            };
            const upstream = await fetch(`${FIRECRAWL_BASE}/v1/scrape`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(body),
            });
            if (upstream.ok) {
                const json = await upstream.json();
                const data = json?.data ?? {};
                const result: ScrapeResult = {
                    markdown: data.markdown ?? '',
                    html: data.html,
                    metadata: data.metadata ?? {},
                    links: data.links ?? [],
                    raw: data,
                    provider: 'firecrawl',
                };
                setCached(cacheKey, result);
                return res.json({ ...result, cached: false });
            }
            const text = await upstream.text();
            firecrawlFailure = `Firecrawl ${upstream.status}: ${text.slice(0, 200)}`;
        } catch (err: any) {
            firecrawlFailure = err?.message || 'Firecrawl scrape failed';
        }
        console.warn('Firecrawl scrape failed, falling back to Jina:', firecrawlFailure);
    }

    try {
        const result = await jinaScrape(url);
        setCached(cacheKey, result);
        res.json({ ...result, cached: false, firecrawlError: firecrawlFailure });
    } catch (err: any) {
        // Both backends are down: report both reasons rather than the last one.
        console.error('Jina fallback failed:', err);
        res.status(502).json({
            error: 'both scrape backends failed',
            firecrawl: firecrawlFailure,
            jina: err?.message || 'Jina scrape failed',
        });
    }
});

// POST /api/firecrawl/search { query, limit? } → { results: [{title,url,content,score}] }
// Web-search fallback for the deep-research pipeline: Tavily is quota-capped
// (432), so this is the node-harness-reachable twin of the Vercel tn
// dispatcher's websearch. Same response shape.
router.post('/search', async (req: AuthRequest, res: Response) => {
    const apiKey = process.env.FIRECRAWL_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'FIRECRAWL_API_KEY not configured' });
    if (!meterViewer(req, res)) return;

    const { query, limit } = req.body ?? {};
    if (!query || typeof query !== 'string') {
        return res.status(400).json({ error: 'query is required' });
    }
    const n = Math.min(10, Math.max(1, Number(limit) || 6));

    const cacheKey = `search:${query}:${n}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    try {
        const upstream = await fetch(`${FIRECRAWL_BASE}/v1/search`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ query, limit: n }),
        });
        if (!upstream.ok) {
            const text = await upstream.text();
            return res.status(upstream.status).json({ error: `Firecrawl ${upstream.status}`, detail: text.slice(0, 300) });
        }
        const json = await upstream.json();
        const results = (json?.data || [])
            .map((d: any) => ({
                title: d.title || d.url,
                url: d.url,
                content: d.description || d.markdown || '',
                score: 0.6,
            }))
            .filter((r: any) => r.url);
        const payload = { results };
        setCached(cacheKey, payload);
        res.json(payload);
    } catch (err: any) {
        console.error('Firecrawl search error:', err);
        res.status(500).json({ error: err?.message || 'Firecrawl search failed' });
    }
});

// POST /api/firecrawl/crawl { url, limit?, maxDepth? }
// Returns the Firecrawl crawl job id; poll status separately.
router.post('/crawl', async (req: AuthRequest, res: Response) => {
    const apiKey = process.env.FIRECRAWL_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'FIRECRAWL_API_KEY not configured' });
    if (!meterViewer(req, res)) return;

    const { url, limit, maxDepth, includePaths, excludePaths } = req.body ?? {};
    if (!url || typeof url !== 'string') {
        return res.status(400).json({ error: 'url is required' });
    }
    try {
        const upstream = await fetch(`${FIRECRAWL_BASE}/v1/crawl`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                url,
                limit: typeof limit === 'number' ? Math.min(limit, 200) : 25,
                maxDepth: typeof maxDepth === 'number' ? Math.min(Math.max(maxDepth, 1), 5) : 2,
                includePaths,
                excludePaths,
                scrapeOptions: { formats: ['markdown'], onlyMainContent: true },
            }),
        });
        if (!upstream.ok) {
            const text = await upstream.text();
            return res.status(upstream.status).json({ error: `Firecrawl ${upstream.status}`, detail: text.slice(0, 500) });
        }
        res.json(await upstream.json());
    } catch (err: any) {
        console.error('Firecrawl crawl error:', err);
        res.status(500).json({ error: err?.message || 'Firecrawl crawl failed' });
    }
});

// GET /api/firecrawl/crawl/:id — poll a crawl job.
router.get('/crawl/:id', async (req: AuthRequest, res: Response) => {
    const apiKey = process.env.FIRECRAWL_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'FIRECRAWL_API_KEY not configured' });
    // A status poll is a READ of a job the viewer already paid for. Metering it
    // would 429 them out of watching their own crawl, so this route is authed
    // but not metered.
    const id = String(req.params.id || '');
    if (!id) return res.status(400).json({ error: 'id required' });
    try {
        const upstream = await fetch(`${FIRECRAWL_BASE}/v1/crawl/${encodeURIComponent(id)}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
        });
        if (!upstream.ok) {
            const text = await upstream.text();
            return res.status(upstream.status).json({ error: `Firecrawl ${upstream.status}`, detail: text.slice(0, 500) });
        }
        res.json(await upstream.json());
    } catch (err: any) {
        res.status(500).json({ error: err?.message || 'Firecrawl crawl-status failed' });
    }
});

export { router as firecrawlRouter };
