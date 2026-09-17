// Tavily Web Search — thin client over market-server /api/tavily/search.
// Keys never leave the server.

import { getAccessToken } from './supabase';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3002';

export interface TavilySearchResult {
    title: string;
    url: string;
    content: string;
    score: number;
    publishedDate?: string;
    // Anthropic-style Contextual Retrieval tag (plan §6.2 / §10.1): a 50–100
    // token LLM-produced summary of what this source IS (type, date, entity,
    // relevance-to-query), prepended to evidence blocks so the Writer and
    // every verifier downstream sees self-describing chunks. Optional —
    // populated by `contextualizeSources()` when budget allows; absent
    // sources fall back to their raw title + URL.
    context?: string;
    // W1a: full page text (Tavily raw_content), present only when the search
    // requested it. Readers prefer this over the 1,200-char `content` snippet.
    rawContent?: string;
}

export interface TavilySearchResponse {
    query: string;
    results: TavilySearchResult[];
    images?: string[];
    // AR-4: which backend actually answered. market-server falls back to Exa
    // when Tavily has no key or fails, and a pipeline that cannot tell the two
    // apart reports a provider outage as "the web had nothing to say".
    provider?: 'tavily' | 'exa';
    providerError?: string;
}

// ─── Source-Authority Classification ────────────────────────────────────────
// Research plan §6.4: SEC / IR > premium wire > mainstream news > aggregators.
// Dense/semantic Tavily scores alone silently upweight blogs over SEC filings,
// so we blend the Tavily score with a domain-authority prior before ranking.

export type SourceAuthority = 'primary' | 'premium_news' | 'mainstream' | 'aggregator' | 'other';

// Primary: regulators, central banks, statistical agencies, issuer IR sites.
const PRIMARY_HOSTS = [
    'sec.gov', 'federalreserve.gov', 'bea.gov', 'bls.gov', 'treasury.gov',
    'cftc.gov', 'finra.org', 'fdic.gov', 'occ.gov', 'consumerfinance.gov',
    'imf.org', 'worldbank.org', 'oecd.org',
    'ecb.europa.eu', 'europa.eu', 'bankofengland.co.uk', 'boj.or.jp',
    'esma.europa.eu',
];
// Matches investor-relations subdomains across issuers (ir.apple.com, investor.msft.com, ...).
const IR_PATTERN = /(^|\.)ir\.|(^|\.)investors?\.|investorrelations?\./i;

const PREMIUM_NEWS = [
    'reuters.com', 'bloomberg.com', 'wsj.com', 'ft.com', 'economist.com',
    'nytimes.com', 'washingtonpost.com',
];
const MAINSTREAM_NEWS = [
    'cnbc.com', 'marketwatch.com', 'barrons.com', 'forbes.com',
    'businessinsider.com', 'finance.yahoo.com', 'investopedia.com',
    'axios.com', 'politico.com',
];
const AGGREGATORS = [
    'seekingalpha.com', 'morningstar.com', 'fool.com', 'finbold.com',
    'zacks.com', 'benzinga.com', 'tipranks.com', 'simplywall.st',
];

function hostFromUrl(url: string): string {
    try { return new URL(url).hostname.toLowerCase(); }
    catch { return ''; }
}

function hostMatches(host: string, list: string[]): boolean {
    return list.some(h => host === h || host.endsWith('.' + h));
}

export function classifyAuthority(url: string): SourceAuthority {
    const host = hostFromUrl(url);
    if (!host) return 'other';
    if (hostMatches(host, PRIMARY_HOSTS)) return 'primary';
    if (IR_PATTERN.test(host)) return 'primary';
    if (hostMatches(host, PREMIUM_NEWS)) return 'premium_news';
    if (hostMatches(host, MAINSTREAM_NEWS)) return 'mainstream';
    if (hostMatches(host, AGGREGATORS)) return 'aggregator';
    return 'other';
}

const AUTHORITY_WEIGHT: Record<SourceAuthority, number> = {
    primary:      1.00,
    premium_news: 0.75,
    mainstream:   0.55,
    aggregator:   0.40,
    other:        0.25,
};

export function authorityWeight(tier: SourceAuthority): number {
    return AUTHORITY_WEIGHT[tier];
}

// ─── Source Recency (plan §6.4 freshness-adjusted ranking) ─────────────────
// A 2020 Reuters article and a 2026 Reuters article are NOT interchangeable
// for equity research. Market conditions, management, product lines, and
// consensus move too fast. We bucket each source by its publishedDate and
// apply a recency multiplier on top of the authority score.
//
// Bucketing is intentionally generous at the short end (≤90 days = fresh)
// because most quarterly coverage cycles are ~90 days; a ≥90-day-old
// earnings article has usually been superseded by the next quarter's print.

export type RecencyBucket = 'fresh' | 'recent' | 'stale' | 'archival' | 'undated';

export function classifyRecency(publishedDate: string | undefined, nowMs: number = Date.now()): RecencyBucket {
    if (!publishedDate) return 'undated';
    const ts = Date.parse(publishedDate);
    if (!Number.isFinite(ts)) return 'undated';
    const ageDays = (nowMs - ts) / (1000 * 60 * 60 * 24);
    if (ageDays < 0 || ageDays <= 90) return 'fresh';      // last quarter
    if (ageDays <= 365) return 'recent';                   // last year
    if (ageDays <= 1095) return 'stale';                   // 1–3 years
    return 'archival';                                     // >3 years
}

// Multiplier applied on top of the authority score. Undated sits between
// "recent" and "stale" — you can't prove it's fresh, but you can't prove
// it's archival either; default to mildly penalized.
const RECENCY_WEIGHT: Record<RecencyBucket, number> = {
    fresh:    1.00,
    recent:   0.85,
    stale:    0.55,
    archival: 0.30,
    undated:  0.70,
};

export function recencyWeight(bucket: RecencyBucket): number {
    return RECENCY_WEIGHT[bucket];
}

// Blended score: 35% Tavily semantic + 45% domain-authority prior + 20%
// recency. Recency gets a meaningful but not dominant slice so that a
// pristine 2022 SEC 10-K still outranks a 2026 aggregator blog post.
export function weightedAuthorityScore(r: TavilySearchResult, nowMs: number = Date.now()): number {
    const tavily = typeof r.score === 'number' ? r.score : 0.5;
    const auth = authorityWeight(classifyAuthority(r.url));
    const rec = recencyWeight(classifyRecency(r.publishedDate, nowMs));
    return 0.35 * tavily + 0.45 * auth + 0.20 * rec;
}

// ─── Source tiering (REPORT_QA_SPEC P1-2) ───────────────────────────────────
// T1 = regulators/IR/filings · T2 = quality press · T3 = social/SEO/aggregators.
// T3 may never support a numeric claim (enforced in reportQaGates).

const SOCIAL_SEO_HOSTS = [
    'instagram.com', 'reddit.com', 'youtube.com', 'youtu.be', 'linkedin.com',
    'tiktok.com', 'facebook.com', 'x.com', 'twitter.com', 'medium.com',
    'quora.com', 'pinterest.com',
];

export type SourceTier = 'T1' | 'T2' | 'T3';

export function tierOf(url: string): SourceTier {
    const host = hostFromUrl(url);
    if (hostMatches(host, SOCIAL_SEO_HOSTS)) return 'T3';
    switch (classifyAuthority(url)) {
        case 'primary': return 'T1';
        case 'premium_news':
        case 'mainstream': return 'T2';
        default: return 'T3';   // aggregators + unknown domains (SEO-farm zone)
    }
}

async function postTavily(query: string, maxResults: number, includeRaw = false): Promise<TavilySearchResponse> {
    const token = await getAccessToken();
    if (!token) throw new Error('Not authenticated — sign in to run web search');

    const res = await fetch(`${API_BASE}/api/tavily/search`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
            query,
            max_results: maxResults,
            search_depth: 'advanced',
            include_raw_content: includeRaw,
        }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `Tavily proxy failed (${res.status})`);
    }
    const data = await res.json();
    return {
        query,
        // Both backends return snake_case fields; the typed surface is camelCase.
        // `published_date` used to survive as an untyped extra, so every consumer
        // reading `publishedDate` saw undefined — including recency ranking.
        results: (data.results || []).map((r: any) => ({
            ...r,
            ...(r.raw_content ? { rawContent: r.raw_content } : {}),
            ...(r.published_date ? { publishedDate: r.published_date } : {}),
        })),
        images: data.images || [],
        provider: data.provider,
        providerError: data.tavilyError ?? undefined,
    };
}

export const searchWeb = async (
    query: string,
    maxResults: number = 10,
    includeRaw = false,
): Promise<TavilySearchResponse> => postTavily(query, maxResults, includeRaw);

export const searchMultipleQueries = async (
    queries: string[],
    maxResultsPerQuery: number = 5,
): Promise<TavilySearchResult[]> => {
    const allResults: TavilySearchResult[] = [];
    for (const query of queries) {
        try {
            const response = await searchWeb(query, maxResultsPerQuery);
            allResults.push(...response.results);
        } catch (error) {
            console.error(`Failed to search for "${query}":`, error);
        }
    }
    const uniqueResults = Array.from(new Map(allResults.map(r => [r.url, r])).values());
    return uniqueResults.sort((a, b) => weightedAuthorityScore(b) - weightedAuthorityScore(a));
};

// Parallel version — fires all queries simultaneously for maximum speed
// Firecrawl web search (key stays server-side). Browser goes through the
// Vercel tn dispatcher (same-origin); node/harness goes through market-server
// /api/firecrawl/search — a relative URL has no origin under vitest, which
// left this fallback dead exactly where the live loop runs (Tavily 432).
// Returns [] when FIRECRAWL_API_KEY is unset or on any failure — purely additive.
export const searchWebFirecrawl = async (query: string, maxResults = 6): Promise<TavilySearchResult[]> => {
    try {
        const res = typeof window !== 'undefined'
            ? await fetch(`/api/tn/websearch?q=${encodeURIComponent(query)}&limit=${maxResults}`)
            : await fetch(`${API_BASE}/api/firecrawl/search`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, limit: maxResults }),
            });
        if (!res.ok) return [];
        const data = await res.json();
        return (data.results || []).map((r: any) => ({
            title: r.title || r.url, url: r.url, content: r.content || '', score: r.score ?? 0.5, publishedDate: r.publishedDate,
        }));
    } catch { return []; }
};

export const searchMultipleQueriesParallel = async (
    queries: string[],
    maxResultsPerQuery: number = 6,
): Promise<TavilySearchResult[]> => {
    const qs = queries.slice(0, 12);
    // Tavily + Firecrawl concurrently; Firecrawl yields nothing without a key.
    const [tav, fc] = await Promise.all([
        // W1a: deep research asks for full page text — readers eat it in W1b.
        Promise.allSettled(qs.map(q => searchWeb(q, maxResultsPerQuery, true))),
        Promise.allSettled(qs.map(q => searchWebFirecrawl(q, maxResultsPerQuery))),
    ]);
    const allResults: TavilySearchResult[] = [];
    for (const r of tav) if (r.status === 'fulfilled') allResults.push(...r.value.results);
    for (const r of fc) if (r.status === 'fulfilled') allResults.push(...r.value);
    const uniqueResults = Array.from(new Map(allResults.map(r => [r.url, r])).values());
    return uniqueResults.sort((a, b) => weightedAuthorityScore(b) - weightedAuthorityScore(a));
};
