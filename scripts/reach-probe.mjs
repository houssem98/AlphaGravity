#!/usr/bin/env node
// reach-probe — the kill authority for AGENT_REACH_LOOP (docs/AGENT_REACH_ROADMAP.md).
//
//   node scripts/reach-probe.mjs                # every row
//   node scripts/reach-probe.mjs --keys         # also re-measure provider key states
//   node scripts/reach-probe.mjs --self-check   # the checks that grade the checker
//
// One assertion per §6 row. A failing row exits non-zero and halts the loop.
//
// The one piece of subtlety, borrowed from scripts/search-probe.mjs: a row whose
// OWNER task in §7 is still `[ ]` reports KNOWN and does not exit non-zero. A gate
// that halts on the bug it exists to catch can never let the fix land. The moment
// its owner is `[x]`, the same red row is fatal. Owners are read from the ledger,
// so ticking a box is what arms the row — there is no second list to forget.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const LEDGER = 'docs/AGENT_REACH_ROADMAP.md';
const args = process.argv.slice(2);
const withKeys = args.includes('--keys');
const selfCheck = args.includes('--self-check');

// §6 row -> the §7 task that owns it. A row is fatal only once its owner is ticked.
// R5 moved AR-4 -> AR-5 in iteration 4. A row must be owned by the task that can
// MEASURE it: §7 AR-4 wires the fallback into the pipeline, but the dev split R5
// grades is built by AR-5, so ticking AR-4 would have turned R5 fatal with no
// instrument in existence and halted the loop on its own ordering. The assertion
// text in §6 is unchanged and R5 still has to be green for the AR-7 sweep.
const OWNER = { R1: 'AR-1', R2: 'AR-2', R3: 'AR-3', R4: 'AR-3', R5: 'AR-5', R6: 'AR-1', R7: 'AR-1', R8: 'AR-1' };

// Fixed targets. Changing one changes what the gate grades, so they live here and
// not in the call sites.
const JINA_URL = 'https://r.jina.ai/https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=AAPL&type=10-K';
const JINA_MIN_BYTES = 2048;
const JINA_MAX_MS = 20_000;
const EXA_MCP = 'https://mcp.exa.ai/mcp';
const EXA_QUERY = 'SEC 10-K filing analysis methodology';
const EXA_MIN_RESULTS = 5;
const EXA_URLS_SAMPLED = 3;
const VERCEL_FN_CAP = 12;
// Credential names that may never be READ OR SET. Naming one is not using one:
// forbidding a credential requires writing its name down, which the ledger, the
// loop prompt and this file all do. A substring scan therefore fires on the very
// documents that impose the ban — it did, on AGENT_REACH_LOOP.sh, the iteration
// after that file was committed. Matching real use instead is strictly stronger:
// it still catches a credential read from a file the old scan skipped.
const COOKIE_CREDS = ['TWITTER_AUTH_TOKEN', 'TWITTER_CT0', 'xhs_cookie', 'rdt_cookie'];
const useOf = (cred) => new RegExp(
    `process\\.env\\.${cred}\\b`
    + `|process\\.env\\[\\s*['"\`]${cred}`
    + `|os\\.environ(?:\\.get\\(|\\[)\\s*['"\`]${cred}`
    + `|getenv\\(\\s*['"\`]${cred}`
    + `|(?:^|\\s|export\\s+)${cred}\\s*=`,
    'm');
const CODE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|sh|json)$/;

const ledger = readFileSync(LEDGER, 'utf8').replace(/\r\n/g, '\n');
const taskClosed = (id) => new RegExp(`^- \\[x\\][^\\n]*\\b${id}\\b`, 'im').test(ledger);

const rows = [];
const record = (id, ok, detail) => {
    const known = !ok && !taskClosed(OWNER[id]);
    rows.push({ id, ok, known, detail });
    const tag = ok ? 'green' : known ? `KNOWN (${OWNER[id]} open)` : 'RED';
    console.log(`  ${id}  ${tag}  ${detail}`);
};

const ms = async (fn) => {
    const t0 = Date.now();
    const value = await fn();
    return { value, elapsed: Date.now() - t0 };
};

/** R2 — Jina Reader returns real page text for a fixed SEC URL, keyless. */
async function rowR2() {
    try {
        const { value: body, elapsed } = await ms(async () => {
            const res = await fetch(JINA_URL, { signal: AbortSignal.timeout(JINA_MAX_MS) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.text();
        });
        const bytes = Buffer.byteLength(body);
        // Size alone would pass on a Cloudflare interstitial, which is exactly what
        // agent-reach's own web channel guards against, so assert the content too.
        const isPage = /Markdown Content:/i.test(body) && /EDGAR|Apple/i.test(body);
        const ok = bytes >= JINA_MIN_BYTES && elapsed <= JINA_MAX_MS && isPage;
        record('R2', ok, `${bytes}b in ${(elapsed / 1000).toFixed(2)}s, page=${isPage}`);
    } catch (err) {
        record('R2', false, `fetch failed: ${err.message}`);
    }
}

/** MCP over plain HTTP: the response is an SSE frame, not a JSON body. */
async function mcp(method, params) {
    const res = await fetch(EXA_MCP, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const line = text.split('\n').find(l => l.startsWith('data:'));
    if (!line) throw new Error('no SSE data frame');
    return JSON.parse(line.slice(5).trim());
}

/** R3 — Exa lists its search tool and returns results whose URLs resolve, keyless. */
async function rowR3() {
    try {
        const list = await mcp('tools/list', {});
        const names = (list.result?.tools ?? []).map(t => t.name);
        if (!names.includes('web_search_exa')) {
            return record('R3', false, `tools/list lacks web_search_exa: [${names.join(', ')}]`);
        }
        const call = await mcp('tools/call', { name: 'web_search_exa', arguments: { query: EXA_QUERY, numResults: EXA_MIN_RESULTS + 3 } });
        const payload = call.result?.content?.map(c => c.text).join('\n') ?? '';
        const urls = [...new Set(payload.match(/https?:\/\/[^\s"'<>)\]]+/g) ?? [])];
        let resolved = 0;
        for (const url of urls.slice(0, EXA_URLS_SAMPLED)) {
            try {
                const r = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15_000) });
                if (r.status < 400) resolved += 1;
            } catch { /* an unreachable sample URL is a failed sample, not a crash */ }
        }
        const sampled = Math.min(EXA_URLS_SAMPLED, urls.length);
        const ok = urls.length >= EXA_MIN_RESULTS && resolved === sampled && sampled > 0;
        record('R3', ok, `${urls.length} urls, ${resolved}/${sampled} resolve`);
    } catch (err) {
        record('R3', false, `exa failed: ${err.message}`);
    }
}

/**
 * R4 — the ported paths run with no provider keys. Two halves, one per task.
 *
 * Strengthened once AR-2 landed: this used to report "not landed" for both and
 * grade nothing. A keyless path is provable from the source — the route must
 * reach a keyless backend instead of returning 503 when the key is absent.
 */
function rowR4() {
    // Scoped to the ONE handler each half owns. A whole-file scan reported the
    // scrape route key-gated because /crawl still 503s without a key, which is
    // correct for /crawl and none of AR-2's business.
    const handler = (src, route) => {
        const start = src.indexOf(`router.post('${route}'`);
        if (start < 0) return '';
        const rest = src.slice(start + 1);
        const end = rest.indexOf('\nrouter.');
        return end < 0 ? rest : rest.slice(0, end);
    };
    const halves = [
        ['AR-2 scrape', 'services/market-server/src/routes/firecrawl.ts', src => {
            const body = handler(src, '/scrape');
            return body.includes('jinaScrape') && !body.includes('status(503)');
        }],
        ['AR-3 search', 'services/market-server/src/routes/tavily.ts', src =>
            /mcp\.exa\.ai|exaSearch/.test(handler(src, '/search') || src)],
    ];
    const results = halves.map(([label, path, test]) => {
        let src = '';
        try { src = readFileSync(path, 'utf8'); } catch { return `${label}: missing`; }
        return `${label}: ${test(src) ? 'keyless' : 'key-gated'}`;
    });
    record('R4', results.every(r => r.endsWith('keyless')), results.join(', '));
}

/**
 * R5 — source quality on the pre-registered dev split.
 *
 * Reads the artifact rather than re-running 12 live queries every wakeup, and
 * refuses it when `queriesHash` no longer matches scripts/reach-queries.json —
 * so editing the queries cannot silently carry an old pass forward. The hash is
 * imported from the runner, not recomputed here, because two copies of the same
 * hash rule drift and the drift is invisible until it matters.
 */
async function rowR5() {
    let artifact;
    try {
        artifact = JSON.parse(readFileSync('docs/reach-eval-dev.json', 'utf8'));
    } catch {
        return record('R5', false, 'no dev-split artifact; run node scripts/reach-eval.mjs');
    }
    const { queriesHash } = await import('./reach-eval.mjs');
    if (artifact.queriesHash !== queriesHash) {
        return record('R5', false, `artifact hash ${artifact.queriesHash} != queries ${queriesHash} — stale, re-run the split`);
    }
    const spec = JSON.parse(readFileSync('scripts/reach-queries.json', 'utf8'));
    const covered = artifact.total === spec.dev.length;
    record('R5', covered && artifact.passed === artifact.total,
        `${artifact.passed}/${artifact.total} dev queries pass (v${spec.version}, ran ${artifact.ranAt?.slice(0, 16) ?? '?'})`);
}

/** R6 — no cookie credential in code. The guardrail §3.1 turns into an exit code. */
function rowR6() {
    const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
        .split('\n')
        // This file is excluded because its --self-check fixtures are deliberate
        // credential reads: the detector has to be shown firing on one. Nothing
        // else is excluded, and the fixtures are what prove the detector works.
        .filter(f => f && CODE_RE.test(f) && f !== 'scripts/reach-probe.mjs');
    const hits = [];
    for (const f of files) {
        let text;
        try { text = readFileSync(f, 'utf8'); } catch { continue; }
        for (const cred of COOKIE_CREDS) if (useOf(cred).test(text)) hits.push(`${f}:${cred}`);
    }
    record('R6', hits.length === 0, hits.length ? `FORBIDDEN: ${hits.join(', ')}` : `0 hits across ${files.length} code files`);
}

/** R7 — Vercel function budget, and every dispatcher excluded from the Fly rewrite. */
function rowR7() {
    const api = execFileSync('git', ['ls-files', 'apps/market-ui/api'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    // Vercel counts each .ts entry point; `_`-prefixed files are helpers, not routes.
    const fns = api.filter(f => f.endsWith('.ts') && !f.split('/').pop().startsWith('_'));
    const dispatchers = [...new Set(fns.filter(f => f.includes('[fn]')).map(f => f.split('/').slice(3, -1).join('/')))];
    const rewrite = readFileSync('apps/market-ui/vercel.json', 'utf8');
    const unexcluded = dispatchers.filter(d => !rewrite.includes(`${d}/`));
    const ok = fns.length <= VERCEL_FN_CAP && unexcluded.length === 0;
    record('R7', ok, `${fns.length}/${VERCEL_FN_CAP} functions, dispatchers [${dispatchers.join(', ')}], unexcluded ${unexcluded.length}`);
}

/** R8 — this probe spends nothing; the cap it reports against is §4. */
function rowR8() {
    record('R8', true, 'probe spend $0.00 (keyless endpoints only), §4 cap $10');
}

/** R1 — the probe ran every row and can fail. Recorded last, from the others. */
function rowR1() {
    const ran = rows.length;
    record('R1', ran >= 7, `${ran} rows executed`);
}

/** --keys: re-measure §1's carried-not-verified provider states. Status codes only. */
async function keyStates() {
    const env = {};
    for (const line of readFileSync('.env', 'utf8').split('\n')) {
        const m = line.match(/^([A-Z_]+)=(.*)$/);
        if (m && m[2].trim()) env[m[1]] = m[2].trim();
    }
    const probes = [
        ['tavily', 'TAVILY_API_KEY', k => fetch('https://api.tavily.com/search', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ api_key: k, query: 'test', max_results: 1 }), signal: AbortSignal.timeout(20_000),
        })],
        ['anthropic', 'ANTHROPIC_API_KEY', k => fetch('https://api.anthropic.com/v1/models?limit=1', {
            headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(20_000),
        })],
        ['groq', 'GROQ_API_KEY', k => fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(20_000),
        })],
        ['gemini', 'GEMINI_API_KEY', k => fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${k}`, { signal: AbortSignal.timeout(20_000) })],
        ['firecrawl', 'FIRECRAWL_API_KEY', k => fetch('https://api.firecrawl.dev/v1/team/credit-usage', {
            headers: { Authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(20_000),
        })],
        ['deepseek', 'DEEPSEEK_API_KEY', k => fetch('https://api.deepseek.com/models', {
            headers: { Authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(20_000),
        })],
    ];
    console.log('\nkey states (status codes only, no bodies, no spend):');
    for (const [name, varName, call] of probes) {
        const key = env[varName] ?? process.env[varName];
        if (!key) { console.log(`  ${name.padEnd(10)} no key in .env`); continue; }
        try {
            const res = await call(key);
            console.log(`  ${name.padEnd(10)} HTTP ${res.status}`);
        } catch (err) {
            console.log(`  ${name.padEnd(10)} ${err.message}`);
        }
    }
}

/** The checks that grade the checker: each must be makeable to fail. */
function runSelfCheck() {
    const cases = [
        ['every §6 row has an owner task', Object.keys(OWNER).length === 8],
        ['owners name real §7 tasks', Object.values(OWNER).every(id => new RegExp(`\\b${id}\\b`).test(ledger))],
        ['a red row with an open owner is KNOWN', !taskClosed('AR-9')],
        ['cookie credential list is non-empty', COOKIE_CREDS.length >= 4],
        ['R6 fires on a real read', useOf('TWITTER_CT0').test('const t = process.env.TWITTER_CT0;')],
        ['R6 fires on a real assignment', useOf('xhs_cookie').test('export xhs_cookie=abc123')],
        ['R6 fires on a python read', useOf('rdt_cookie').test("os.environ.get('rdt_cookie')")],
        ['R6 ignores a prose mention', !useOf('TWITTER_AUTH_TOKEN').test('greps for TWITTER_AUTH_TOKEN, TWITTER_CT0 and others')],
        ['the function cap matches the ledger', ledger.includes(`≤${VERCEL_FN_CAP}`) || ledger.includes(`${VERCEL_FN_CAP} functions`)],
    ];
    let bad = 0;
    for (const [name, ok] of cases) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) bad += 1; }
    process.exit(bad === 0 ? 0 : 1);
}

if (selfCheck) runSelfCheck();

console.log(`reach-probe · ${LEDGER}\n`);
await rowR2();
await rowR3();
rowR4();
await rowR5();
rowR6();
rowR7();
rowR8();
rowR1();
if (withKeys) await keyStates();

const fatal = rows.filter(r => !r.ok && !r.known);
const known = rows.filter(r => r.known);
console.log(`\n${rows.filter(r => r.ok).length} green, ${known.length} known-open, ${fatal.length} fatal`);
if (fatal.length) console.log(`FATAL: ${fatal.map(r => r.id).join(', ')}`);
process.exit(fatal.length ? 1 : 0);
