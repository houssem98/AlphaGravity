#!/usr/bin/env node
// reach-eval — grades the keyless search path against the pre-registered split.
//
//   node scripts/reach-eval.mjs                 # dev split (12 queries)
//   node scripts/reach-eval.mjs --split holdout # ONLY at the AR-7 sweep
//   node scripts/reach-eval.mjs --self-check
//
// Binary checks only, fixed in scripts/reach-queries.json before any result
// existed: a query passes when it returns results, those results span at least
// 3 distinct domains, and every sampled URL resolves. No score, no rubric, no
// judge — LOOP_STANDARD §2 wants a gate with an exit code, and a model grading
// search quality is a coin with a bias.
//
// Writes docs/reach-eval-<split>.json with the per-query verdicts and the hash
// of the query file that produced them. scripts/reach-probe.mjs R5 reads that
// artifact and refuses it when the hash no longer matches, so editing the
// queries cannot silently keep an old pass.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const QUERIES = 'scripts/reach-queries.json';
const EXA_MCP = process.env.EXA_MCP_URL || 'https://mcp.exa.ai/mcp';

const args = process.argv.slice(2);
const selfCheck = args.includes('--self-check');
const split = args.includes('--split') ? args[args.indexOf('--split') + 1] : 'dev';

const spec = JSON.parse(readFileSync(QUERIES, 'utf8'));
export const queriesHash = createHash('sha256')
    .update(JSON.stringify({ dev: spec.dev, holdout: spec.holdout, checks: spec.checks }))
    .digest('hex')
    .slice(0, 16);

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Parse Exa's formatted-text block. Mirrors parseExaText in tavily.ts. */
export function parseRecords(text) {
    return text.split(/^Title:\s*/m).slice(1).map(block => ({
        title: block.split('\n')[0].trim(),
        url: block.match(/^URL:\s*(.+)$/m)?.[1]?.trim() ?? '',
    })).filter(r => r.url);
}

/**
 * v2: resolve a citation the way the product reads sources — through Jina —
 * instead of a bare HEAD. A bot gate that 403s our user agent is not a dead
 * link, and sec.gov is exactly that case.
 */
async function resolves(url) {
    if (spec.checks.resolver !== 'jina') {
        try {
            const head = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15_000) });
            return head.status < spec.checks.url_ok_below_status;
        } catch { return false; }
    }
    try {
        const res = await fetch(`https://r.jina.ai/${url}`, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) return false;
        const body = await res.text();
        return body.trim().length > 200;
    } catch { return false; }
}

// Returns the records AND what the endpoint actually said. v1 and v2 both threw
// the evidence away: an empty result was recorded as `results: 0` with no trace
// of the payload, so three runs of "3 of 12 came back empty" could not say WHY.
// A measurement that cannot explain its own failures is not finished.
let lastDiagnostic = null;

async function exa(query, n = 8) {
    const res = await fetch(EXA_MCP, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'tools/call',
            params: { name: 'web_search_exa', arguments: { query, numResults: n } },
        }),
        signal: AbortSignal.timeout(45_000),
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`Exa ${res.status}: ${raw.slice(0, 120)}`);
    const frame = raw.split('\n').find(l => l.startsWith('data:'));
    if (!frame) throw new Error(`no SSE data frame (status ${res.status}, ${raw.length}b: ${raw.slice(0, 120)})`);
    const payload = JSON.parse(frame.slice(5).trim());
    if (payload.error) throw new Error(payload.error.message ?? 'rpc error');
    const text = (payload.result?.content ?? []).map(b => b.text).join('\n');
    const records = parseRecords(text);
    if (records.length === 0) {
        lastDiagnostic = {
            status: res.status,
            isError: payload.result?.isError ?? null,
            textLen: text.length,
            text: text.slice(0, 300).replace(/\n/g, ' '),
        };
    }
    return records;
}

/** The pre-registered verdict. Pure, so --self-check can exercise it offline. */
export function verdict(records, resolved, checks) {
    const domains = new Set(records.map(r => hostOf(r.url)).filter(Boolean));
    const sampled = Math.min(checks.urls_sampled_per_query, records.length);
    return {
        results: records.length,
        domains: domains.size,
        resolved,
        sampled,
        pass: records.length >= checks.min_results
            && domains.size >= checks.min_distinct_domains
            && sampled > 0
            && resolved === sampled,
    };
}

async function run() {
    const queries = spec[split];
    if (!Array.isArray(queries)) throw new Error(`unknown split: ${split}`);
    console.log(`reach-eval · split=${split} · ${queries.length} queries · hash ${queriesHash}\n`);

    const rows = [];
    const t0 = Date.now();
    for (const query of queries) {
        try {
            // v2: one retry, because the endpoint throttles under burst rather
            // than erroring — 4 of 12 came back empty in v1 and re-ran fine.
            let records = await exa(query);
            for (let attempt = 1; records.length === 0 && attempt < (spec.checks.search_attempts ?? 1); attempt += 1) {
                await new Promise(r => setTimeout(r, 2000));
                records = await exa(query);
            }
            let resolved = 0;
            const sample = records.slice(0, spec.checks.urls_sampled_per_query);
            for (const r of sample) if (await resolves(r.url)) resolved += 1;
            const v = verdict(records, resolved, spec.checks);
            rows.push({ query, ...v, ...(records.length === 0 && lastDiagnostic ? { diagnostic: lastDiagnostic } : {}) });
            if (records.length === 0 && lastDiagnostic) console.log(`        why: ${JSON.stringify(lastDiagnostic)}`);
            lastDiagnostic = null;
            console.log(`  ${v.pass ? 'pass' : 'FAIL'}  ${String(v.results).padStart(2)} results  ${v.domains} domains  ${v.resolved}/${v.sampled} resolve  ${query}`);
        } catch (err) {
            rows.push({ query, results: 0, domains: 0, resolved: 0, sampled: 0, pass: false, error: err.message });
            console.log(`  FAIL  error: ${err.message}  ${query}`);
        }
    }

    const passed = rows.filter(r => r.pass).length;
    const artifact = {
        split,
        queriesHash,
        ranAt: new Date().toISOString(),
        elapsedMs: Date.now() - t0,
        passed,
        total: rows.length,
        rows,
    };
    writeFileSync(`docs/reach-eval-${split}.json`, JSON.stringify(artifact, null, 2) + '\n');
    console.log(`\n${passed}/${rows.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)}s → docs/reach-eval-${split}.json`);
    process.exit(passed === rows.length ? 0 : 1);
}

// Only run when invoked directly. scripts/reach-probe.mjs imports `queriesHash`
// from here so the two cannot drift apart, and an import must not fire 12 live
// queries as a side effect.
const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/reach-eval.mjs');

if (selfCheck && invokedDirectly) {
    const checks = spec.checks;
    const three = [{ url: 'https://a.com/1' }, { url: 'https://b.com/2' }, { url: 'https://c.com/3' }];
    const sampled = Math.min(checks.urls_sampled_per_query, three.length);
    const cases = [
        ['20 queries, 12 dev + 8 holdout', spec.dev.length === 12 && spec.holdout.length === 8],
        ['dev and holdout do not overlap', spec.dev.every(q => !spec.holdout.includes(q))],
        // Fixtures follow the configured sample count, so narrowing it cannot
        // silently turn a mutation case into a pass.
        ['three domains, every sampled URL readable, passes', verdict(three, sampled, checks).pass],
        ['two domains fails the domain check', !verdict([three[0], three[1], { url: 'https://a.com/4' }], sampled, checks).pass],
        ['an unreadable sample fails', !verdict(three, sampled - 1, checks).pass],
        ['no results fails', !verdict([], 0, checks).pass],
        ['parseRecords drops a record with no URL', parseRecords('Title: x\nAuthor: N/A\n').length === 0],
        ['parseRecords keeps a record with a URL', parseRecords('Title: x\nURL: https://a.com\n').length === 1],
    ];
    let bad = 0;
    for (const [name, ok] of cases) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) bad += 1; }
    process.exit(bad === 0 ? 0 : 1);
}

if (invokedDirectly) await run();
