// AR-3 · /api/tavily/search must still return results when Tavily cannot.
//
// Tavily was a single point of failure: no key returned 503 and a bad response
// returned 502, either way the research pipeline got nothing. Exa answers keyless,
// so the questions worth asserting are the same four as the scrape fallback —
// does Exa fire when it should, does it stay out of the way when Tavily works,
// does the response admit which backend answered, and is Exa's FORMATTED TEXT
// parsed into the shape callers already consume.
//
// The parser fixture is a byte-level copy of a real Exa response measured on
// 2026-09-18, not an invented one: records split on `Title:`, with URL,
// Published, Author and Highlights lines.

import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';

vi.hoisted(() => {
    process.env.SUPABASE_URL ??= 'http://localhost:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role';
});

const { tavilyRouter, parseExaText } = await import('./tavily.js');

const EXA_TEXT = [
    'Title: AMD Reports Fourth Quarter and Full Year 2025 Financial Results',
    'URL: https://ir.amd.com/news-events/press-releases/detail/1276/amd-q4',
    'Published: 2026-02-03T00:00:00.000Z',
    'Author: N/A',
    'Highlights:',
    '| Total cost of sales | | 4,693 | | 17,487 | |',
    '',
    'Title: AMD Newsroom Copy',
    'URL: https://www.amd.com/en/newsroom/press-releases/2026-2-3-amd-q4',
    'Published: 2026-02-03T21:15:00.000Z',
    'Author: N/A',
    'Highlights:',
    'Revenue up 34%',
].join('\n');

const exaFrame = (text: string) =>
    new Response(`event: message\ndata: ${JSON.stringify({ result: { content: [{ type: 'text', text }] } })}\n\n`, { status: 200 });

let server: Server;
let base: string;
const realFetch = globalThis.fetch;

const search = (query = 'amd cost of goods sold') =>
    fetch(`${base}/api/tavily/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
    });

/** Records which upstreams were called, so "did not call Exa" is assertable. */
function stubUpstreams(opts: { tavily?: () => Response; exa?: () => Response }) {
    const calls: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(input);
        if (url.includes('127.0.0.1') || url.includes('localhost:')) return realFetch(input, init);
        if (url.includes('api.tavily.com')) {
            calls.push('tavily');
            if (!opts.tavily) throw new Error('ECONNREFUSED');
            return opts.tavily();
        }
        if (url.includes('mcp.exa.ai')) {
            calls.push('exa');
            if (!opts.exa) throw new Error('ECONNREFUSED');
            return opts.exa();
        }
        throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    return calls;
}

beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/tavily', tavilyRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
    process.env.DEV_AUTH_BYPASS = '1';
    delete process.env.TAVILY_API_KEY;
});

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe('parseExaText', () => {
    it('splits records and maps the fields callers consume', () => {
        const results = parseExaText(EXA_TEXT, 10);

        expect(results).toHaveLength(2);
        expect(results[0].title).toBe('AMD Reports Fourth Quarter and Full Year 2025 Financial Results');
        expect(results[0].url).toBe('https://ir.amd.com/news-events/press-releases/detail/1276/amd-q4');
        expect(results[0].content).toContain('17,487');
        expect(results[0].published_date).toBe('2026-02-03T00:00:00.000Z');
        // Rank-derived, strictly descending: it preserves Exa's order, nothing more.
        expect(results[0].score).toBeGreaterThan(results[1].score);
    });

    it('honours the result cap', () => {
        expect(parseExaText(EXA_TEXT, 1)).toHaveLength(1);
    });

    it('drops records with no URL rather than emitting an uncitable source', () => {
        expect(parseExaText('Title: no url here\nAuthor: N/A\n', 10)).toHaveLength(0);
    });
});

describe('with no TAVILY_API_KEY', () => {
    it('searches with Exa instead of 503ing', async () => {
        const calls = stubUpstreams({ exa: () => exaFrame(EXA_TEXT) });
        const res = await search();
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.provider).toBe('exa');
        expect(body.results).toHaveLength(2);
        expect(body.tavilyError).toBe('Tavily API key not configured on server');
        expect(calls).toEqual(['exa']);
    });
});

describe('when Tavily fails', () => {
    beforeEach(() => { process.env.TAVILY_API_KEY = 'test-key'; });

    it('falls back to Exa and names the upstream failure', async () => {
        const calls = stubUpstreams({
            tavily: () => new Response('quota', { status: 432 }),
            exa: () => exaFrame(EXA_TEXT),
        });
        const res = await search();
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.provider).toBe('exa');
        expect(body.tavilyError).toContain('432');
        expect(calls).toEqual(['tavily', 'exa']);
    });

    it('reports both reasons when Exa fails too', async () => {
        stubUpstreams({ tavily: () => new Response('quota', { status: 432 }) });
        const res = await search();
        const body = await res.json();

        expect(res.status).toBe(502);
        expect(body.tavily).toContain('432');
        expect(body.exa).toBeTruthy();
    });

    it('retries once when Exa returns nothing parseable, because it throttles under burst', async () => {
        process.env.EXA_RETRY_DELAY_MS = '1';
        let attempt = 0;
        const calls = stubUpstreams({
            tavily: () => new Response('quota', { status: 432 }),
            exa: () => (++attempt === 1 ? exaFrame('') : exaFrame(EXA_TEXT)),
        });
        const res = await search();
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.results).toHaveLength(2);
        expect(calls).toEqual(['tavily', 'exa', 'exa']);
        delete process.env.EXA_RETRY_DELAY_MS;
    });

    it('treats an unparseable Exa body as a failure, not an empty result set', async () => {
        stubUpstreams({
            tavily: () => new Response('quota', { status: 432 }),
            exa: () => new Response('not an sse frame', { status: 200 }),
        });
        const res = await search();

        expect(res.status).toBe(502);
        expect((await res.json()).exa).toContain('SSE');
    });
});

describe('when Tavily succeeds', () => {
    beforeEach(() => { process.env.TAVILY_API_KEY = 'test-key'; });

    it('returns Tavily and never calls Exa', async () => {
        const calls = stubUpstreams({
            tavily: () => Response.json({ query: 'q', results: [{ title: 'real tavily', url: 'https://x.com', content: 'c', score: 0.9 }] }),
            exa: () => exaFrame(EXA_TEXT),
        });
        const res = await search();
        const body = await res.json();

        expect(body.provider).toBe('tavily');
        expect(body.results[0].title).toBe('real tavily');
        expect(calls).toEqual(['tavily']);
    });
});

describe('GET /status', () => {
    it('reports search available because Exa needs no key', async () => {
        const res = await fetch(`${base}/api/tavily/status`);
        const body = await res.json();

        expect(body.available).toBe(true);
        expect(body.providers).toEqual({ tavily: false, exa: true });
    });
});
