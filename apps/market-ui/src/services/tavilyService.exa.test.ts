// AR-4 · deep research must keep working when market-server answers with Exa.
//
// `postTavily` posts to market-server /api/tavily/search, which AR-3 taught to
// fall back to Exa. So the pipeline inherits the fallback for free — the part
// that is NOT free is whether an Exa-shaped payload survives the mapping into
// the `TavilySearchResult` objects every downstream reader, ranker and QA gate
// consumes. That is what these assert.
//
// The Exa payload here is the shape market-server actually emits (AR-3:
// title/url/content/score/published_date plus provider and tavilyError).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('./supabase', () => ({ getAccessToken: async () => 'test-token' }));

const { searchWeb, searchMultipleQueries, tierOf } = await import('./tavilyService');

const EXA_PAYLOAD = {
    query: 'amd cost of goods sold',
    provider: 'exa',
    tavilyError: 'Tavily 432: quota',
    results: [
        {
            title: 'AMD Reports Fourth Quarter and Full Year 2025 Financial Results',
            url: 'https://ir.amd.com/news-events/press-releases/detail/1276/amd-q4',
            content: '| Total cost of sales | | 4,693 | | 17,487 | |',
            score: 1,
            published_date: '2026-02-03T00:00:00.000Z',
        },
        {
            title: 'AMD Newsroom Copy',
            url: 'https://www.amd.com/en/newsroom/press-releases/2026-2-3-amd-q4',
            content: 'Revenue up 34%',
            score: 0.5,
            published_date: '2026-02-03T21:15:00.000Z',
        },
    ],
};

const realFetch = globalThis.fetch;
const stub = (payload: unknown, status = 200) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(payload), {
        status, headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
};

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(() => { globalThis.fetch = realFetch; });

describe('an Exa-backed response', () => {
    it('maps into the same result objects downstream readers consume', async () => {
        stub(EXA_PAYLOAD);
        const res = await searchWeb('amd cost of goods sold', 5);

        expect(res.results).toHaveLength(2);
        const [first] = res.results;
        expect(first.title).toContain('AMD Reports Fourth Quarter');
        expect(first.url).toBe('https://ir.amd.com/news-events/press-releases/detail/1276/amd-q4');
        expect(first.content).toContain('17,487');
        expect(typeof first.score).toBe('number');
        // The bug this pins: `published_date` arrived but `publishedDate` — the
        // field every consumer and the recency ranking read — was undefined.
        expect(first.publishedDate).toBe('2026-02-03T00:00:00.000Z');
    });

    it('says which backend answered, and why the primary did not', async () => {
        stub(EXA_PAYLOAD);
        const res = await searchWeb('q', 5);

        expect(res.provider).toBe('exa');
        expect(res.providerError).toContain('432');
    });

    it('still ranks Exa sources by domain authority', async () => {
        stub(EXA_PAYLOAD);
        const ranked = await searchMultipleQueries(['q'], 5);

        // ir.amd.com is an issuer IR host: T1 primary, and it must outrank the
        // newsroom copy of the same release rather than arriving in Exa order.
        expect(tierOf(ranked[0].url)).toBe('T1');
        expect(ranked).toHaveLength(2);
    });
});

describe('a Tavily-backed response', () => {
    it('keeps raw_content mapping and reports the tavily provider', async () => {
        stub({
            query: 'q',
            provider: 'tavily',
            results: [{ title: 't', url: 'https://sec.gov/x', content: 'snippet', score: 0.9, raw_content: 'full page text' }],
        });
        const res = await searchWeb('q', 5);

        expect(res.provider).toBe('tavily');
        expect(res.providerError).toBeUndefined();
        expect(res.results[0].rawContent).toBe('full page text');
    });
});

describe('when both backends failed', () => {
    it('throws with the server reason rather than returning an empty result set', async () => {
        stub({ error: 'both search backends failed' }, 502);
        await expect(searchWeb('q', 5)).rejects.toThrow(/both search backends failed/);
    });
});
