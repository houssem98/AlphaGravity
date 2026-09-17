// AR-2 · /api/firecrawl/scrape must still return page text when Firecrawl cannot.
//
// Before the fallback, a missing key was a 503 and an upstream failure was that
// upstream's status — either way the caller got no page. Jina Reader serves the
// same page for free, so the only questions worth asserting are: does the
// fallback fire when it should, does it stay OUT of the way when Firecrawl
// works, and does the response admit which backend answered.
//
// End-to-end against a real express app on a real socket, with `fetch` stubbed
// so no live provider is called and the test is deterministic offline.

import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';

vi.hoisted(() => {
    process.env.SUPABASE_URL ??= 'http://localhost:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role';
});

const { firecrawlRouter } = await import('./firecrawl.js');
const { _resetMeter } = await import('./gravity.js');

const JINA_BODY = 'Title: EDGAR\n\nURL Source: https://www.sec.gov/edgar\n\nMarkdown Content:\nApple Inc. CIK#: 0000320193';

let server: Server;
let base: string;
const realFetch = globalThis.fetch;

// The route caches per URL for 5 minutes at module scope, so tests that reused
// one URL served each other's cached bodies — the first fallback result answered
// every later case and three assertions failed for the wrong reason. A URL per
// case keeps them independent; `caches the fallback` asserts the sharing on purpose.
let urlSeq = 0;
const freshUrl = () => `https://www.sec.gov/edgar?case=${++urlSeq}`;

const scrape = (url: string) =>
    fetch(`${base}/api/firecrawl/scrape`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
    });

/** Records which upstreams were called, so "did not call Jina" is assertable. */
function stubUpstreams(opts: { firecrawl?: () => Response; jina?: () => Response }) {
    const calls: string[] = [];
    globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(input);
        if (url.includes('127.0.0.1') || url.includes('localhost:')) return realFetch(input, init);
        if (url.includes('api.firecrawl.dev')) {
            calls.push('firecrawl');
            if (!opts.firecrawl) throw new Error('ECONNREFUSED');
            return opts.firecrawl();
        }
        if (url.includes('r.jina.ai')) {
            calls.push('jina');
            if (!opts.jina) throw new Error('ECONNREFUSED');
            return opts.jina();
        }
        throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;
    return calls;
}

beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/firecrawl', firecrawlRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
    _resetMeter();
    process.env.DEV_AUTH_BYPASS = '1';
    delete process.env.FIRECRAWL_API_KEY;
});

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe('with no FIRECRAWL_API_KEY', () => {
    it('serves the page from Jina instead of 503ing', async () => {
        const calls = stubUpstreams({ jina: () => new Response(JINA_BODY, { status: 200 }) });
        const res = await scrape(freshUrl());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.provider).toBe('jina');
        expect(body.markdown).toContain('Apple Inc. CIK#: 0000320193');
        expect(body.metadata.title).toBe('EDGAR');
        expect(body.firecrawlError).toBe('FIRECRAWL_API_KEY not configured');
        // Without a key there is nothing to spend, so Firecrawl is never called.
        expect(calls).toEqual(['jina']);
    });
});

describe('when Firecrawl fails', () => {
    beforeEach(() => { process.env.FIRECRAWL_API_KEY = 'test-key'; });

    it('falls back to Jina and names the upstream failure', async () => {
        const calls = stubUpstreams({
            firecrawl: () => new Response('rate limited', { status: 429 }),
            jina: () => new Response(JINA_BODY, { status: 200 }),
        });
        const res = await scrape(freshUrl());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.provider).toBe('jina');
        expect(body.firecrawlError).toContain('429');
        expect(calls).toEqual(['firecrawl', 'jina']);
    });

    it('caches the fallback, so a Firecrawl blip does not retry per request', async () => {
        const url = freshUrl();
        const calls = stubUpstreams({
            firecrawl: () => new Response('rate limited', { status: 429 }),
            jina: () => new Response(JINA_BODY, { status: 200 }),
        });
        await scrape(url);
        const second = await (await scrape(url)).json();

        expect(second.provider).toBe('jina');
        expect(second.cached).toBe(true);
        // The second request touched no upstream at all — same two calls as the first.
        expect(calls).toEqual(['firecrawl', 'jina']);
    });

    it('reports both reasons when Jina fails too', async () => {
        stubUpstreams({ firecrawl: () => new Response('boom', { status: 500 }) });
        const res = await scrape(freshUrl());
        const body = await res.json();

        expect(res.status).toBe(502);
        expect(body.firecrawl).toContain('500');
        expect(body.jina).toBeTruthy();
    });
});

describe('when Firecrawl succeeds', () => {
    beforeEach(() => { process.env.FIRECRAWL_API_KEY = 'test-key'; });

    it('returns Firecrawl and never calls Jina', async () => {
        const calls = stubUpstreams({
            firecrawl: () => Response.json({ data: { markdown: '# real firecrawl', metadata: { title: 'EDGAR' }, links: ['https://sec.gov'] } }),
            jina: () => new Response(JINA_BODY, { status: 200 }),
        });
        const res = await scrape(freshUrl());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.provider).toBe('firecrawl');
        expect(body.markdown).toBe('# real firecrawl');
        expect(body.links).toEqual(['https://sec.gov']);
        expect(calls).toEqual(['firecrawl']);
    });
});
