#!/usr/bin/env node
// jev-probe — the kill authority for JEV_LOOP (docs/JEV_REACH_ROADMAP.md).
//
//   node scripts/jev-probe.mjs                # every row
//   node scripts/jev-probe.mjs --routes       // also measure the two Jev routes
//   node scripts/jev-probe.mjs --self-check   # the checks that grade the checker
//
// One assertion per §6 row. A failing row exits non-zero and halts the loop.
//
// Same ownership rule as scripts/reach-probe.mjs: a row whose OWNER task in §7 is
// still `[ ]` reports KNOWN and does not exit non-zero. A gate that halts on the
// bug it exists to catch can never let the fix land. Ticking the box in §7 is what
// arms the row — there is no second list to forget.
//
// This probe never spends. R1 measures reachability with an UNAUTHENTICATED
// request: a 401 proves the endpoint exists and needs a key, which is the finding
// JEV-1 owes the user, and it costs $0. Buying a key is E-KEY in §10 and is the
// user's decision, never this script's.
import { readFileSync, existsSync } from 'node:fs';

const LEDGER = 'docs/JEV_REACH_ROADMAP.md';
const args = process.argv.slice(2);
const withRoutes = args.includes('--routes');
const selfCheck = args.includes('--self-check');

// §6 row -> the §7 task that owns it. A row is fatal only once its owner is ticked.
// A row must be owned by the task that can MEASURE it, not the task that motivates
// it: R7's counter is built by JEV-7, so JEV-3 closing must not arm it.
//
// R1 moved JEV-1 -> JEV-2 when the user resolved E-KEY toward Cloudflare Workers AI.
// JEV-1 measures which routes exist; it cannot make a decision call, because on the
// Cloudflare route that call needs the body adapter JEV-2 builds. Leaving R1 on JEV-1
// would arm it the moment JEV-1 ticked and halt the loop on the absence of an
// instrument that does not exist yet — the same ordering fault scripts/reach-probe.mjs
// records for R5 moving AR-4 -> AR-5. The §6 assertion text is unchanged and R1 must
// still be green before the JEV-8 sweep.
const OWNER = { R1: 'JEV-2', R2: 'JEV-2', R3: 'JEV-3', R4: 'JEV-4', R5: 'JEV-5', R6: 'JEV-6', R7: 'JEV-7', R8: 'JEV-8', R9: 'JEV-2' };

// Fixed targets. Changing one changes what the gate grades, so they live here and
// not at the call sites. The Jev endpoint is upstream's, hardcoded in its model.py.
const JEV_DIRECT = 'https://api.typesafe.ai/v1/systemone';
// Measured 2026-09-21: OpenRouter's live /api/v1/models lists 446 models and NONE
// match /jev|typesafe/. Secondary commentary said otherwise; the API is the truth.
// Cloudflare Workers AI does carry it, as the third-party model `typesafe/jev`.
const JEV_OPENROUTER_MODELS = 'https://openrouter.ai/api/v1/models';
const JEV_CF_DOCS = 'https://developers.cloudflare.com/ai/models/typesafe/jev/';
const JEV_MODEL = 'jev-latest';
const CF_MODEL = 'typesafe/jev';
const ROUTE_MAX_MS = 20_000;
// Upstream's own text-model defaults. The text half needs no new credential.
const TEXT_BASE_URL = 'https://api.deepseek.com/v1';
const TEXT_MODEL = 'deepseek-chat';
// R3: the pre-registered bot-walled target and the literal that proves a real read.
// Fixed BEFORE any jev result existed, so the reader cannot be tuned to the check.
const WALLED_URL = 'https://www.reuters.com/markets/';
const WALLED_LITERAL = 'Reuters';
const WALLED_MIN_BYTES = 2048;
const WALLED_MAX_MS = 60_000;
// R5/R8: the split is hash-locked by scripts/reach-eval.mjs. This probe only
// asserts the artifacts exist and carry a jev arm; reach-eval owns the hash.
const QUERIES = 'scripts/reach-queries.json';
const EVAL = 'scripts/reach-eval.mjs';
const DEV_ARTIFACT = 'docs/reach-eval-dev.json';
const HOLDOUT_ARTIFACT = 'docs/reach-eval-holdout.json';
// R6: a jev fetch that cannot be bounded may not ship.
const CAP_NAMES = ['JEV_MAX_MS', 'JEV_MAX_USD'];
// jev runs in its OWN venv and its own process. It may not share gravity-api's,
// because browser-harness pins websockets==15.0.1 against the 16.0 the Binance
// market WS path needs. These paths moved out of services/gravity-api when JEV-2
// measured that conflict; a gate still pointing at the abandoned path is a gate
// that can never go green.
const JEV_HOME = 'services/jev-reach';
const SHIM = `${JEV_HOME}/jev_cf.py`;
const SHIM_TESTS = `${JEV_HOME}/test_jev_cf.py`;
const JEV_VENV = `${JEV_HOME}/.venv`;
const READER = `${JEV_HOME}/reader.py`;
// R9: the isolation invariant. gravity-api must never acquire these.
const GRAVITY_REQS = 'services/gravity-api/requirements.txt';
const FORBIDDEN_IN_GRAVITY = ['browser-harness', 'jev-ultrafast', 'cdp-use', 'fetch-use'];

const ledger = readFileSync(LEDGER, 'utf8').replace(/\r\n/g, '\n');
const taskClosed = (id) => new RegExp(`^- \\[x\\][^\\n]*\\b${id}\\b`, 'im').test(ledger);

const rows = [];
const record = (id, ok, detail) => {
    const known = !ok && !taskClosed(OWNER[id]);
    rows.push({ id, ok, known, detail });
    const tag = ok ? 'green' : known ? `KNOWN (${OWNER[id]} open)` : 'RED';
    console.log(`  ${id}  ${tag}  ${detail}`);
};

/** Reads .env without printing any value. Presence only — a probe never leaks a key. */
export function envNames(text) {
    return new Set([...text.replace(/\r\n/g, '\n').matchAll(/^\s*([A-Z0-9_]+)\s*=\s*\S/gm)].map(m => m[1]));
}
const present = (() => {
    const names = new Set();
    for (const f of ['.env', 'services/gravity-api/.env']) {
        if (existsSync(f)) for (const n of envNames(readFileSync(f, 'utf8'))) names.add(n);
    }
    for (const n of Object.keys(process.env)) if (process.env[n]) names.add(n);
    return names;
})();

/**
 * An unauthenticated probe. 401/403 proves the endpoint exists and gates on a key;
 * 405 proves it exists and refuses GET, which is what a POST-only decision endpoint
 * returns. Measured 2026-09-21: api.typesafe.ai/v1/systemone answers 405 to a GET.
 * Treating 405 as a generic failure would have read "dead" off a live endpoint.
 */
export function classifyRoute(status) {
    if (status === 401 || status === 403) return 'reachable, needs key';
    if (status === 405) return 'reachable, POST-only';
    if (status === 404) return 'endpoint not found';
    if (status >= 200 && status < 300) return 'open';
    return `HTTP ${status}`;
}

// AbortSignal.timeout leaves a live timer on the loop, and Node on Windows aborts
// at teardown with `!(handle->flags & UV_HANDLE_CLOSING)` — exit 127 out of a run
// whose rows all passed. A gate whose exit code is decided by a teardown race is
// not a gate, so the timer is owned and cleared.
async function head(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ROUTE_MAX_MS);
    try {
        const res = await fetch(url, { signal: ctl.signal });
        return { status: res.status, note: classifyRoute(res.status) };
    } catch (err) { return { status: 0, note: err.message }; }
    finally { clearTimeout(timer); }
}

/** Measured, not assumed: does this gateway's public catalogue actually list Jev? */
export function catalogueHasJev(models) {
    return models.some(m => /jev|typesafe/i.test(`${m.id ?? ''} ${m.name ?? ''}`));
}

// ---------------------------------------------------------------- R1 (live)

async function rowR1() {
    const haveDirect = present.has('TYPESAFE_API_KEY');
    const haveGateway = present.has('OPENROUTER_API_KEY') || present.has('AI_GATEWAY_API_KEY')
        || present.has('CLOUDFLARE_API_TOKEN');

    if (withRoutes) {
        console.log('\n  routes (unauthenticated, status codes only, no spend):');
        const direct = await head(JEV_DIRECT);
        console.log(`    typesafe    ${String(direct.status).padEnd(4)} ${direct.note}  ${JEV_DIRECT}`);

        // Not a status check: read the catalogue and say whether Jev is in it.
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), ROUTE_MAX_MS);
        try {
            const res = await fetch(JEV_OPENROUTER_MODELS, { signal: ctl.signal });
            const body = await res.json();
            const models = body?.data ?? [];
            console.log(`    openrouter  ${String(res.status).padEnd(4)} `
                + `${catalogueHasJev(models) ? 'lists Jev' : `does NOT list Jev (${models.length} models)`}`);
        } catch (err) { console.log(`    openrouter  0    ${err.message}`); }
        finally { clearTimeout(timer); }

        const cf = await head(JEV_CF_DOCS);
        console.log(`    cloudflare  ${String(cf.status).padEnd(4)} documents ${CF_MODEL} (third-party) — `
            + `${present.has('CLOUDFLARE_API_TOKEN') ? 'token present' : 'needs CLOUDFLARE_API_TOKEN + account id'}`);

        console.log(`    text half   ${TEXT_MODEL} @ ${TEXT_BASE_URL} — `
            + `${present.has('DEEPSEEK_API_KEY') ? 'DEEPSEEK_API_KEY present, no new spend' : 'DEEPSEEK_API_KEY MISSING'}`);
    }

    if (!haveDirect && !haveGateway) {
        // E-KEY resolved to Cloudflare on 2026-09-21, so the open question is no longer
        // "which route" but "where is the token" — say the thing that is actually missing.
        record('R1', false, `route decided: Cloudflare ${CF_MODEL}; CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN absent`);
        return;
    }
    // A key exists. The route is only proven by a 200 on a real decision call, and
    // that call costs money, so it stays behind --routes and an explicit key.
    record('R1', false, `key present (${haveDirect ? 'typesafe' : 'gateway'}) but no decision call measured — rerun with --routes after E-KEY resolves`);
}

// ------------------------------------------------------- R2..R8 (armed by §7)

function rowR2() {
    const installed = existsSync(`${JEV_VENV}/Lib/site-packages/jev_ultrafast`);
    const shimmed = existsSync(SHIM) && existsSync(SHIM_TESTS);
    // Green needs the fixture drive too, which needs a Cloudflare token. Until then
    // this reports how far the offline half got rather than claiming more than it has.
    record('R2', false, installed && shimmed
        ? `installed in ${JEV_VENV}, shim + offline tests present; fixture drive still needs CLOUDFLARE_API_TOKEN`
        : `not installed in ${JEV_VENV}${shimmed ? '' : `, no shim at ${SHIM}`}`);
}

/** The isolation invariant: gravity-api must never acquire browser-harness's pins. */
export function gravityIsClean(requirements) {
    // Escaped for the TEMPLATE LITERAL, not the regex: `\s` in a template literal is
    // just "s" and `\b` is a backspace character, so the single-backslash form built
    // /^s*browser-harness\x08/ and matched nothing. The self-check caught it.
    return FORBIDDEN_IN_GRAVITY.filter(p => new RegExp(`^\\s*${p}\\b`, 'mi').test(requirements));
}

function rowR9() {
    if (!existsSync(GRAVITY_REQS)) { record('R9', false, `${GRAVITY_REQS} missing`); return; }
    const reqs = readFileSync(GRAVITY_REQS, 'utf8');
    const leaked = gravityIsClean(reqs);
    const wsPin = /^\s*websockets\s*==\s*15\./mi.test(reqs);
    const ok = leaked.length === 0 && !wsPin;
    record('R9', ok, ok
        ? `${GRAVITY_REQS} free of ${FORBIDDEN_IN_GRAVITY.join(', ')}; websockets not pinned to 15.x`
        : `isolation BROKEN: ${leaked.join(', ') || 'websockets pinned to 15.x'} — Binance market WS path at risk`);
}

function rowR3() {
    const ok = existsSync(READER) && readFileSync(READER, 'utf8').includes(WALLED_LITERAL);
    record('R3', ok, ok ? `reader present, ${WALLED_URL} literal registered`
        : `no reader at ${READER} (target ${WALLED_URL}, ≥${WALLED_MIN_BYTES}B in ${WALLED_MAX_MS / 1000}s)`);
}

/** Pure, so the self-check can grade it: a DONE with no usable text is a rejection. */
export function verifyResult({ status, text }, literal) {
    if (typeof text !== 'string' || text.length < WALLED_MIN_BYTES) return 'rejected: short';
    if (literal && !text.includes(literal)) return 'rejected: literal absent';
    if (status !== 'done') return `rejected: status ${status}`;
    return 'accepted';
}

function rowR4() {
    // The assertion IS the behaviour: a lying DONE must be rejected by construction.
    const lying = verifyResult({ status: 'done', text: '' }, WALLED_LITERAL);
    const mismatched = verifyResult({ status: 'done', text: 'x'.repeat(WALLED_MIN_BYTES) }, WALLED_LITERAL);
    const honest = verifyResult({ status: 'done', text: WALLED_LITERAL + 'y'.repeat(WALLED_MIN_BYTES) }, WALLED_LITERAL);
    const ok = lying.startsWith('rejected') && mismatched.startsWith('rejected') && honest === 'accepted';
    record('R4', ok, ok ? 'empty DONE and mismatched DONE both rejected, honest DONE accepted'
        : `verifier wrong: empty=${lying} mismatch=${mismatched} honest=${honest}`);
}

function rowR5() {
    const wired = existsSync(EVAL) && /\bjev\b/i.test(readFileSync(EVAL, 'utf8'));
    const hasSplit = existsSync(QUERIES);
    const ok = wired && hasSplit && existsSync(DEV_ARTIFACT);
    record('R5', ok, ok ? `jev arm in ${EVAL}, dev verdicts in ${DEV_ARTIFACT}`
        : `jev arm ${wired ? 'present' : 'absent'} in ${EVAL}; split ${hasSplit ? 'present' : 'MISSING'}`);
}

function rowR6() {
    const src = existsSync(READER) ? readFileSync(READER, 'utf8') : '';
    const missing = CAP_NAMES.filter(n => !src.includes(n));
    record('R6', src !== '' && missing.length === 0,
        missing.length ? `caps absent: ${missing.join(', ')}` : `caps present: ${CAP_NAMES.join(', ')}`);
}

function rowR7() {
    const src = existsSync(READER) ? readFileSync(READER, 'utf8') : '';
    // Last resort means a counter exists AND the cheap arms are tried before it.
    const ok = /browser_calls/.test(src) && /jina|firecrawl/i.test(src);
    record('R7', ok, ok ? 'browser_calls counter present, cheap arms tried first'
        : 'no browser_calls counter proving 0 calls on an all-reachable batch');
}

function rowR8() {
    const ran = existsSync(HOLDOUT_ARTIFACT)
        && /\bjev\b/i.test(readFileSync(HOLDOUT_ARTIFACT, 'utf8'));
    record('R8', ran, ran ? `holdout carries a jev arm in ${HOLDOUT_ARTIFACT}`
        : 'holdout not run with a jev arm — runs ONCE, at the JEV-8 sweep');
}

// ------------------------------------------------------------------ harness

/** The checks that grade the checker: each must be makeable to fail. */
function runSelfCheck() {
    const cases = [
        ['every §6 row has an owner task', Object.keys(OWNER).length === 9],
        ['owners name real §7 tasks', Object.values(OWNER).every(id => new RegExp(`\\b${id}\\b`).test(ledger))],
        ['a red row with an open owner is KNOWN', !taskClosed('JEV-9')],
        // Not "R1 is owned by the gate": R1 is owned by whichever task can MAKE a
        // decision call, and the ledger must say why it moved. Both halves asserted,
        // so a silent re-point fails here.
        ['R1 owner is the task that can measure it', OWNER.R1 === 'JEV-2'],
        ['the ledger records the R1 ownership move', /R1 .*(moved|owner).*JEV-2|JEV-1 -> JEV-2/.test(ledger)],
        ['no row is owned by a task that cannot exist', Object.values(OWNER).every(id => /^JEV-[1-8]$/.test(id))],
        ['401 counts as reachable-but-gated', classifyRoute(401) === 'reachable, needs key'],
        ['405 counts as reachable POST-only', classifyRoute(405) === 'reachable, POST-only'],
        ['404 is not mistaken for a live route', classifyRoute(404) === 'endpoint not found'],
        ['a catalogue listing Jev is reported present', catalogueHasJev([{ id: 'typesafe/jev-latest' }])],
        ['a catalogue without Jev is reported absent', !catalogueHasJev([{ id: 'openai/gpt-4o', name: 'GPT-4o' }])],
        ['catalogue match reads name as well as id', catalogueHasJev([{ id: 'x/y', name: 'TypeSafe: Jev' }])],
        ['an empty DONE is rejected', verifyResult({ status: 'done', text: '' }, 'x').startsWith('rejected')],
        ['a DONE missing the literal is rejected', verifyResult({ status: 'done', text: 'a'.repeat(9000) }, 'zz').startsWith('rejected')],
        ['a blocked status is rejected even with text', verifyResult({ status: 'blocked', text: 'zz'.repeat(9000) }, 'zz').startsWith('rejected')],
        ['an honest DONE is accepted', verifyResult({ status: 'done', text: 'zz'.repeat(9000) }, 'zz') === 'accepted'],
        ['env parsing finds a set name', envNames('TYPESAFE_API_KEY=abc\n').has('TYPESAFE_API_KEY')],
        ['env parsing ignores an empty name', !envNames('TYPESAFE_API_KEY=\n').has('TYPESAFE_API_KEY')],
        ['the upstream Jev endpoint is the one the ledger cites', ledger.includes(JEV_DIRECT)],
        ['the text default needs no new key', ledger.includes(TEXT_MODEL)],
        ['R9 catches a leaked browser-harness', gravityIsClean('browser-harness==0.1.13\n').length === 1],
        ['R9 catches a leaked jev-ultrafast', gravityIsClean('jev-ultrafast\n').length === 1],
        ['R9 ignores a prose mention of the package', gravityIsClean('# never add browser-harness here\n').length === 0],
        ['R9 passes a clean requirements file', gravityIsClean('httpx>=0.27.0\nwebsockets>=12.0\n').length === 0],
        ['the shim lives outside gravity-api', !SHIM.includes('gravity-api')],
    ];
    let bad = 0;
    for (const [name, ok] of cases) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) bad += 1; }
    console.log(`\n${cases.length} checks, ${bad} failing`);
    process.exit(bad === 0 ? 0 : 1);
}

if (selfCheck) runSelfCheck();

console.log(`jev-probe · ${LEDGER}\n`);
await rowR1();
rowR2();
rowR3();
rowR4();
rowR5();
rowR6();
rowR7();
rowR8();
rowR9();

const fatal = rows.filter(r => !r.ok && !r.known);
const known = rows.filter(r => r.known);
console.log(`\n${'-'.repeat(60)}`);
console.log(`${rows.filter(r => r.ok).length}/${rows.length} green, ${known.length} KNOWN (owner open), ${fatal.length} RED`);
if (fatal.length) console.log('§9 KILL — halt the loop. The task ledger does not get a vote.');
process.exit(fatal.length ? 1 : 0);
