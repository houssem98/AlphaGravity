#!/usr/bin/env node
// editor-probe — the kill authority for REPORT_EDITOR_LOOP (docs/REPORT_EDITOR_ROADMAP.md).
//
//   node scripts/editor-probe.mjs                # every row
//   node scripts/editor-probe.mjs --self-check   # the checks that grade the checker
//
// One assertion group per §6 row. R2–R6 live in two vitest spec files
// (apps/market-ui/eval/reportEditor.probe.ts, reportEditor.ui.probe.tsx) whose test
// titles start with the row they grade; R7 and R8 are measured here.
//
// A red row whose OWNER task in §7 is still `[ ]` reports KNOWN and does not exit
// non-zero (the reach-probe pattern): a gate that halts on the gap it exists to
// measure can never let the fix land. Ticking the owner's box arms the row.
import { readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const LEDGER = 'docs/REPORT_EDITOR_ROADMAP.md';
const UI = 'apps/market-ui';
const OWNER = { R1: 'RE-1', R2: 'RE-2', R3: 'RE-3', R4: 'RE-4', R5: 'RE-5', R6: 'RE-6', R7: 'RE-1', R8: 'RE-1' };
// The commit that wrote the ledger. Its package.json files are the approved
// dependency list and its route inventory is the "no new API route" baseline.
const BASELINE = '3894d7f';
const PACKAGES = ['package.json', `${UI}/package.json`, 'services/market-server/package.json'];
const VERCEL_FN_CAP = 12;
const SPEND_CAP_USD = 5;
const SPEND_LEDGER = 'scripts/editor-spend.json';
const ROUTE_RE = /\.(?:get|post|put|patch|delete|all)\(\s*['"`]\//g;
const ROUTE_ERE = `\\.(get|post|put|patch|delete|all)\\([[:space:]]*['"\`]/`;   // same rule, git grep's dialect
const VITEST = join(process.cwd(), 'node_modules/vitest/vitest.mjs');
const TSC = join(process.cwd(), 'node_modules/typescript/bin/tsc');

const ledger = readFileSync(LEDGER, 'utf8').replace(/\r\n/g, '\n');
const taskClosed = (id) => new RegExp(`^- \\[x\\][^\\n]*\\b${id}\\b`, 'im').test(ledger);

export const added = (before, after) => [...after].filter(n => !before.has(n));
export const isFn = (path) => path.endsWith('.ts') && !path.split('/').some(seg => seg.startsWith('_'));
const depNames = (text) => {
    const p = JSON.parse(text);
    return new Set(Object.keys({ ...p.dependencies, ...p.devDependencies }));
};
// A row graded by spec tests is green only when at least one test ran and none failed.
export const fromTests = (tests = []) => ({
    ok: tests.length > 0 && tests.every(t => t.status === 'passed'),
    detail: tests.length === 0
        ? 'no tests ran'
        : `${tests.filter(t => t.status === 'passed').length}/${tests.length} tests`
            + (tests.some(t => t.status !== 'passed')
                ? ` · first fail: ${tests.find(t => t.status !== 'passed').why}`
                : ''),
});

const rows = [];
const record = (id, ok, detail) => {
    const known = !ok && !taskClosed(OWNER[id]);
    rows.push({ id, ok, known, detail });
    const tag = ok ? 'green' : known ? `KNOWN (${OWNER[id]} open)` : 'RED';
    console.log(`  ${id}  ${tag}  ${detail}`);
};

function vitestJson(args) {
    const out = join(tmpdir(), `editor-probe-${process.pid}-${rows.length}.json`);
    const t0 = Date.now();
    spawnSync(process.execPath, [VITEST, 'run', ...args, '--reporter=json', `--outputFile=${out}`],
        { cwd: UI, encoding: 'utf8', maxBuffer: 256 << 20 });
    const seconds = ((Date.now() - t0) / 1000).toFixed(0);
    if (!existsSync(out)) return { report: null, seconds };
    const report = JSON.parse(readFileSync(out, 'utf8'));
    rmSync(out);
    return { report, seconds };
}

/** R1–R6 from the two spec files: each test's title starts with its row id. */
function specTests() {
    const { report, seconds } = vitestJson(['--config', 'vitest.probe.config.ts']);
    const byRow = {};
    const files = {};
    for (const file of report?.testResults ?? []) {
        const name = file.name.split(/[\\/]/).pop();
        files[name] = file.assertionResults.length;
        for (const t of file.assertionResults) {
            const row = t.title.match(/^(R\d)\b/)?.[1];
            if (!row) continue;
            const why = (t.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 140);
            (byRow[row] ??= []).push({ status: t.status, why: `${t.title.slice(3, 50)}… ${why}` });
        }
    }
    return { byRow, files, seconds };
}

/** R7 — no new dependency, no new route or function, vercel.json untouched. */
function rowR7() {
    const show = (p) => execFileSync('git', ['show', `${BASELINE}:${p}`], { encoding: 'utf8' });
    const newDeps = PACKAGES.flatMap(p => added(depNames(show(p)), depNames(readFileSync(p, 'utf8'))).map(n => `${p}:${n}`));

    const listApi = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(d => d.isFile())
        .map(d => join(d.parentPath, d.name).replace(/\\/g, '/'));
    const fnsNow = listApi(`${UI}/api`).filter(isFn);
    const fnsThen = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', BASELINE, `${UI}/api`], { encoding: 'utf8' })
        .split('\n').filter(isFn));
    const newFns = added(fnsThen, new Set(fnsNow));

    const vercelSame = show(`${UI}/vercel.json`).replace(/\r\n/g, '\n') === readFileSync(`${UI}/vercel.json`, 'utf8').replace(/\r\n/g, '\n');

    const routes = (rev) => {
        const args = ['grep', '-h', ...(rev ? [] : ['--untracked']), '-E', ROUTE_ERE, ...(rev ? [rev] : []), '--', 'services/market-server/src'];
        // A grep that errors must fail the row: a count of 0 would pass "no new route" vacuously.
        try { return execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean).length; } catch { return NaN; }
    };
    const [routesThen, routesNow] = [routes(BASELINE), routes(null)];

    const ok = newDeps.length === 0 && fnsNow.length <= VERCEL_FN_CAP && newFns.length === 0 && vercelSame && routesThen > 0 && routesNow <= routesThen;
    record('R7', ok, `new deps [${newDeps.join(', ')}] · ${fnsNow.length}/${VERCEL_FN_CAP} functions, new [${newFns.join(', ')}]`
        + ` · vercel.json ${vercelSame ? 'unchanged' : 'CHANGED'} · market-server routes ${routesNow} (baseline ${routesThen})`);
}

/** R8 — full market-ui vitest green, app typecheck clean, spend printed and under cap. */
function rowR8() {
    const { report, seconds } = vitestJson([]);
    const suiteOk = !!report?.success;
    const suite = report
        ? `vitest ${report.numPassedTests} pass / ${report.numFailedTests} fail / ${report.numFailedTestSuites} broken files (${seconds}s)`
        : 'vitest produced no report';

    const tsc = spawnSync(process.execPath, [TSC, '--noEmit', '-p', 'tsconfig.app.json'], { cwd: UI, encoding: 'utf8', maxBuffer: 64 << 20 });
    const tscErrors = (tsc.stdout.match(/error TS\d+/g) ?? []).length;

    const spend = existsSync(SPEND_LEDGER) ? JSON.parse(readFileSync(SPEND_LEDGER, 'utf8')) : { total_usd: 0, calls: 0 };
    const spendOk = spend.total_usd <= SPEND_CAP_USD;

    record('R8', suiteOk && tsc.status === 0 && spendOk,
        `${suite} · tsc ${tsc.status === 0 ? 'clean' : `${tscErrors} errors`} · LLM spend $${spend.total_usd.toFixed(2)} of $${SPEND_CAP_USD} (${spend.calls} calls)`);
}

function runSelfCheck() {
    const cases = [
        ['every §6 row has an owner task', Object.keys(OWNER).join() === 'R1,R2,R3,R4,R5,R6,R7,R8'],
        ['owners name real §7 tasks', Object.values(OWNER).every(id => new RegExp(`\\*\\*${id} ·`).test(ledger))],
        ['a red row with an open owner is KNOWN', !taskClosed('RE-99')],
        ['a row with no tests is not green', fromTests([]).ok === false],
        ['one failing test turns a row red', fromTests([{ status: 'passed' }, { status: 'failed', why: 'x' }]).ok === false],
        ['all passing tests turn a row green', fromTests([{ status: 'passed' }]).ok === true],
        ['a new dependency is caught', added(new Set(['a']), new Set(['a', 'mermaid'])).join() === 'mermaid'],
        ['an existing dependency is not', added(new Set(['a', 'b']), new Set(['a'])).length === 0],
        ['helpers are not functions', !isFn('apps/market-ui/api/_sina.ts') && !isFn('apps/market-ui/api/_lib/x.ts')],
        ['dispatchers are functions', isFn('apps/market-ui/api/agent/[fn].ts')],
        ['a route registration is counted', 'router.post(\'/chat\', h)'.match(ROUTE_RE)?.length === 1],
        ['the function cap matches the ledger', ledger.includes(`≤${VERCEL_FN_CAP} functions`)],
        ['the spend cap matches the ledger', ledger.includes(`$${SPEND_CAP_USD}`)],
    ];
    let bad = 0;
    for (const [name, ok] of cases) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) bad += 1; }
    process.exit(bad === 0 ? 0 : 1);
}

if (process.argv.includes('--self-check')) runSelfCheck();

console.log(`editor-probe · ${LEDGER}\n`);
const { byRow, files, seconds } = specTests();
for (const id of ['R2', 'R3', 'R4', 'R5', 'R6']) {
    const { ok, detail } = fromTests(byRow[id]);
    record(id, ok, detail);
}
rowR7();
rowR8();
// R1 last: the spec files loaded, the instrument checks passed, every row ran.
const r1 = fromTests(byRow.R1);
const loaded = Object.entries(files).map(([f, n]) => `${f} ${n}`).join(', ') || 'no spec file reported';
record('R1', r1.ok && Object.keys(files).length === 2 && rows.length === 7,
    `instruments ${r1.detail} · specs [${loaded}] in ${seconds}s · ${rows.length + 1}/8 rows`);

const fatal = rows.filter(r => !r.ok && !r.known);
const known = rows.filter(r => r.known);
console.log(`\n${rows.filter(r => r.ok).length} green, ${known.length} known-open, ${fatal.length} fatal`);
if (fatal.length) console.log(`FATAL: ${fatal.map(r => r.id).join(', ')}`);
process.exit(fatal.length ? 1 : 0);
