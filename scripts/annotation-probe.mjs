#!/usr/bin/env node
// annotation-probe — the kill authority for PDF_ANNOTATION_LOOP (docs/PDF_ANNOTATION_ROADMAP.md).
//
//   node scripts/annotation-probe.mjs                # every row (~2 min: R7 runs the full suite)
//   node scripts/annotation-probe.mjs --self-check   # the checks that grade the checker
//
// One assertion per §6 row. A failing row exits non-zero and halts the loop — except
// a row whose OWNER task in §7 is still `[ ]`, which reports KNOWN. A gate that halts
// on the bug it exists to catch can never let the fix land; ticking the owner's box
// is what arms the row, and the owners are read from the ledger, so there is no
// second list to forget. (Same pattern as scripts/reach-probe.mjs.)
//
// R2 and R3 are written BEFORE the work they grade, and deliberately cannot pass on a
// proxy: "the bucket exists" is not "the owner gets their bytes back". They need the
// real round-trip, signed in as real users, which is PA-2's job to make possible.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'apps/market-ui');
const LEDGER = join(ROOT, 'docs/PDF_ANNOTATION_ROADMAP.md');
const selfCheck = process.argv.includes('--self-check');

// §6 row -> the §7 task that can first MEASURE it. R3 has two halves because the file
// can be isolated at PA-2 but annotations only exist from PA-4; each half arms with
// its own owner rather than one owner being asked to prove what it cannot build.
const OWNER = { R1: 'PA-1', R2: 'PA-2', R3file: 'PA-2', R3notes: 'PA-4', R4: 'PA-3', R5: 'PA-4', R6: 'PA-1', R7: 'PA-1', R8: 'PA-1' };

const BUCKET = 'documents';
const STORAGE_CAP_MB = 500;
const VERCEL_FN_CAP = 12;
// Snapshot of apps/market-ui dependencies on 2026-09-18 (83 packages). §3.2: a new
// one is E-DEP. Adding a name here IS the approval, so it only happens in the commit
// that records the user saying yes.
const APPROVED_DEPS = ["@eslint/js","@google/genai","@google/generative-ai","@gsap/react","@hookform/resolvers","@opendataloader/pdf","@playwright/test","@radix-ui/react-accordion","@radix-ui/react-alert-dialog","@radix-ui/react-aspect-ratio","@radix-ui/react-avatar","@radix-ui/react-checkbox","@radix-ui/react-collapsible","@radix-ui/react-context-menu","@radix-ui/react-dialog","@radix-ui/react-dropdown-menu","@radix-ui/react-hover-card","@radix-ui/react-label","@radix-ui/react-menubar","@radix-ui/react-navigation-menu","@radix-ui/react-popover","@radix-ui/react-progress","@radix-ui/react-radio-group","@radix-ui/react-scroll-area","@radix-ui/react-select","@radix-ui/react-separator","@radix-ui/react-slider","@radix-ui/react-slot","@radix-ui/react-switch","@radix-ui/react-tabs","@radix-ui/react-toggle","@radix-ui/react-toggle-group","@radix-ui/react-tooltip","@react-pdf/renderer","@supabase/supabase-js","@types/node","@types/react","@types/react-dom","@vitejs/plugin-react","autoprefixer","class-variance-authority","clsx","cmdk","date-fns","embla-carousel-react","eslint","eslint-plugin-react-hooks","eslint-plugin-react-refresh","exceljs","globals","gsap","input-otp","jsdom","kimi-plugin-inspect-react","lightweight-charts","lucide-react","motion","next-themes","pako","pdfjs-dist","postcss","pptxgenjs","react","react-day-picker","react-dom","react-hook-form","react-markdown","react-resizable-panels","react-router-dom","recharts","remark-gfm","sonner","tailwind-merge","tailwindcss","tailwindcss-animate","tw-animate-css","typescript","typescript-eslint","vaul","vite","vitest","zod","zustand"];

// Bytes for the storage round-trip. Content does not matter to R2 — identity does —
// but it is a real PDF header so a content-type sniffer does not reject it.
const PROBE_BYTES = Buffer.from('%PDF-1.4\n% AlphaGravity annotation probe\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

const env = (() => {
    const out = { ...process.env };
    try {
        for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split('\n')) {
            const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
            if (m && m[2].trim() && !out[m[1]]) out[m[1]] = m[2].trim();
        }
    } catch { /* .env is optional; missing credentials surface as red rows below */ }
    return out;
})();

// Two dedicated probe accounts, created for PA-2 with the user's approval and stored
// only in the git-ignored .env. They are NOT the Playwright e2e user: sharing one
// would let a probe run leave highlights in the account the UI tests sign in as.
const USER_A = { email: env.PA_PROBE_EMAIL_A ?? env.E2E_EMAIL, password: env.PA_PROBE_PASSWORD_A ?? env.E2E_PASSWORD };
const USER_B = { email: env.PA_PROBE_EMAIL_B ?? env.E2E_EMAIL_2, password: env.PA_PROBE_PASSWORD_B ?? env.E2E_PASSWORD_2 };

const ledger = readFileSync(LEDGER, 'utf8').replace(/\r\n/g, '\n');
const taskClosed = (id) => new RegExp(`^- \\[x\\][^\\n]*\\b${id}\\b`, 'im').test(ledger);

const rows = [];
const record = (id, ok, detail, ownerKey = id) => {
    const owner = OWNER[ownerKey];
    const known = !ok && !taskClosed(owner);
    rows.push({ id, ok, known, detail });
    console.log(`  ${id.padEnd(8)} ${ok ? 'green' : known ? `KNOWN (${owner} open)` : 'RED'}  ${detail}`);
};

const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);

async function signIn(email, password) {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error(`sign-in ${res.status}`);
    const j = await res.json();
    return { token: j.access_token, uid: j.user?.id };
}

const asUser = (token) => ({ Authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY });

async function bucketState() {
    const res = await fetch(`${env.SUPABASE_URL}/storage/v1/bucket/${BUCKET}`, {
        headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY },
    });
    if (res.status === 404 || res.status === 400) return { exists: false };
    const j = await res.json().catch(() => ({}));
    return { exists: res.ok, public: j.public === true };
}

/**
 * R2 — the owner uploads, fetches back, and gets identical bytes. R3's file half
 * rides on the same upload: a second signed-in user asks for it and must get nothing.
 * Always cleans up, so the probe never leaves objects in the shared project.
 */
async function rowsR2andR3file() {
    const bucket = await bucketState();
    if (!bucket.exists) {
        record('R2', false, `bucket "${BUCKET}" absent`);
        record('R3·file', false, `bucket "${BUCKET}" absent`, 'R3file');
        return;
    }
    if (bucket.public) {
        record('R2', false, `bucket "${BUCKET}" is PUBLIC — owner-only is impossible`);
        record('R3·file', false, 'bucket is public', 'R3file');
        return;
    }
    if (!USER_A.email || !USER_A.password) {
        record('R2', false, 'no probe user A — round-trip unmeasured, and a bucket existing is not a pass');
        record('R3·file', false, 'needs two signed-in users', 'R3file');
        return;
    }
    const a = await signIn(USER_A.email, USER_A.password);
    const path = `${a.uid}/_probe-${Date.now()}.pdf`;
    const url = `${env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`;
    try {
        const up = await fetch(url, { method: 'POST', headers: { ...asUser(a.token), 'Content-Type': 'application/pdf' }, body: PROBE_BYTES });
        if (!up.ok) return record('R2', false, `owner upload ${up.status}`);
        const down = await fetch(`${env.SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${path}`, { headers: asUser(a.token) });
        const got = Buffer.from(await down.arrayBuffer());
        record('R2', down.ok && sha(got) === sha(PROBE_BYTES), `owner round-trip ${down.status}, sha256 ${sha(got)} vs ${sha(PROBE_BYTES)}`);

        if (!USER_B.email || !USER_B.password) {
            record('R3·file', false, 'no probe user B — isolation unproven', 'R3file');
        } else {
            const b = await signIn(USER_B.email, USER_B.password);
            const leak = await fetch(`${env.SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${path}`, { headers: asUser(b.token) });
            const bytes = leak.ok ? (await leak.arrayBuffer()).byteLength : 0;
            record('R3·file', !leak.ok && bytes === 0, `second user got HTTP ${leak.status}, ${bytes} bytes`, 'R3file');
        }
    } finally {
        await fetch(`${env.SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
            method: 'DELETE', headers: { ...asUser(a.token), 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefixes: [path] }),
        }).catch(() => {});
    }
}

/** R3's annotation half — a second user reads the first user's highlights and gets 0 rows. */
async function rowR3notes() {
    if (!USER_A.email || !USER_B.email) {
        return record('R3·notes', false, 'needs two signed-in users', 'R3notes');
    }
    const a = await signIn(USER_A.email, USER_A.password);
    const b = await signIn(USER_B.email, USER_B.password);
    // Strengthened when the table landed: "B sees 0 of A's highlights" is vacuous if A
    // has none, so A creates one first. B must then miss it both by owner and by id,
    // and must fail to edit it — a policy that hid rows but allowed writes would leak
    // through the back door.
    const base = `${env.SUPABASE_URL}/rest/v1/document_annotations`;
    const made = await fetch(base, {
        method: 'POST',
        headers: { ...asUser(a.token), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ document_id: '_probe-isolation', page: 1, rects: [[1, 1, 2, 2]], quote: 'isolation probe' }),
    });
    if (!made.ok) return record('R3·notes', false, `table not writable by its owner (${made.status})`, 'R3notes');
    const [row] = await made.json();
    try {
        const byOwner = await (await fetch(`${base}?user_id=eq.${a.uid}&select=id`, { headers: asUser(b.token) })).json();
        const byId = await (await fetch(`${base}?id=eq.${row.id}&select=id`, { headers: asUser(b.token) })).json();
        const edit = await fetch(`${base}?id=eq.${row.id}`, {
            method: 'PATCH',
            headers: { ...asUser(b.token), 'Content-Type': 'application/json', Prefer: 'return=representation' },
            body: JSON.stringify({ note: 'written by another user' }),
        });
        const edited = edit.ok ? (await edit.json()).length : 0;
        const leaked = byOwner.length + byId.length;
        record('R3·notes', leaked === 0 && edited === 0,
            `A's highlight exists; second user reads ${byOwner.length} by owner, ${byId.length} by id, edits ${edited}`, 'R3notes');
    } finally {
        await fetch(`${base}?id=eq.${row.id}`, { method: 'DELETE', headers: asUser(a.token) }).catch(() => {});
    }
}

/** Find test files by name under src/, so a row arms itself the moment its test exists. */
function testsMatching(re) {
    const found = [];
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            const p = join(dir, name);
            if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); }
            else if (re.test(name)) found.push(p.slice(UI.length + 1).replace(/\\/g, '/'));
        }
    };
    walk(join(UI, 'src'));
    return found;
}

function runVitest(files) {
    const r = spawnSync(process.execPath, [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=dot', ...files],
        { cwd: UI, encoding: 'utf8', timeout: 540_000 });
    const out = `${r.stdout}${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
    return { ok: r.status === 0, summary: (out.match(/Tests\s+[^\n]+/) ?? ['no summary'])[0].trim() };
}

/** R4 — the viewer renders every page with a text layer. Arms when PA-3 adds its test. */
function rowR4() {
    const files = testsMatching(/^PdfViewer.*\.test\.tsx?$/);
    if (files.length === 0) return record('R4', false, 'no PdfViewer test yet');
    const v = runVitest(files);
    record('R4', v.ok, `${files.join(', ')} · ${v.summary}`);
}

/**
 * R5 — a highlight survives a reload at the same page and coordinates, within 1 PDF point.
 *
 * Strengthened in PA-4 iter 1, before any annotation test existed: this used to go
 * green whenever a `*annotation*.test.ts` passed, so a test against a mocked store
 * would have "proven" persistence that never touched a database. It now needs BOTH
 * the unit tests AND a live round-trip — a signed-in user saves a highlight to the
 * real table, reads it back, and gets the same rectangles within 1 pt.
 */
async function rowR5() {
    const files = testsMatching(/annotation.*\.test\.tsx?$/i);
    if (files.length === 0) return record('R5', false, 'no annotation test yet');
    const v = runVitest(files);
    if (!v.ok) return record('R5', false, `${files.join(', ')} · ${v.summary}`);
    if (!USER_A.email || !USER_A.password) {
        return record('R5', false, `unit ${v.summary}, but no signed-in user — persistence unmeasured`);
    }
    const a = await signIn(USER_A.email, USER_A.password);
    const rects = [[48, 776.29, 314.8, 792.49]];
    const base = `${env.SUPABASE_URL}/rest/v1/document_annotations`;
    const headers = { ...asUser(a.token), 'Content-Type': 'application/json', Prefer: 'return=representation' };
    const made = await fetch(base, {
        method: 'POST', headers,
        body: JSON.stringify({ document_id: '_probe', page: 1, rects, quote: 'probe', note: 'probe note' }),
    });
    if (!made.ok) return record('R5', false, `unit ${v.summary}, but saving to document_annotations failed (${made.status})`);
    const [row] = await made.json();
    try {
        const back = await fetch(`${base}?id=eq.${row.id}&select=page,rects,note`, { headers: asUser(a.token) });
        const [got] = await back.json();
        const drift = Math.max(...got.rects.flat().map((n, i) => Math.abs(n - rects.flat()[i])));
        record('R5', got.page === 1 && got.note === 'probe note' && drift <= 1,
            `unit ${v.summary} · live round-trip page ${got.page}, drift ${drift.toFixed(3)} pt, note ${got.note === 'probe note' ? 'kept' : 'LOST'}`);
    } finally {
        await fetch(`${base}?id=eq.${row.id}`, { method: 'DELETE', headers: asUser(a.token) }).catch(() => {});
    }
}

/** R6 — Vercel function budget and a frozen dependency list. */
function rowR6() {
    const api = execFileSync('git', ['ls-files', 'apps/market-ui/api'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const fns = api.filter(f => f.endsWith('.ts') && !f.split('/').pop().startsWith('_'));
    const pkg = JSON.parse(readFileSync(join(UI, 'package.json'), 'utf8'));
    const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    const added = deps.filter(d => !APPROVED_DEPS.includes(d));
    record('R6', fns.length <= VERCEL_FN_CAP && added.length === 0,
        `${fns.length}/${VERCEL_FN_CAP} functions, ${deps.length} deps, unapproved: [${added.join(', ')}]`);
}

/** R7 — the whole market-ui suite and the app typecheck. The slow row, by design. */
function rowR7() {
    const t0 = Date.now();
    const v = runVitest([]);
    const tsc = spawnSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'tsconfig.app.json'],
        { cwd: UI, encoding: 'utf8', timeout: 300_000 });
    const tsErrors = ((tsc.stdout ?? '').match(/error TS/g) ?? []).length;
    record('R7', v.ok && tsc.status === 0, `vitest ${v.summary} · tsc ${tsErrors} errors · ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

/** R8 — storage used by the documents bucket, against the §4 cap. */
async function rowR8() {
    const bucket = await bucketState();
    if (!bucket.exists) return record('R8', true, `bucket "${BUCKET}" absent · 0.0 MB of ${STORAGE_CAP_MB} MB`);
    let bytes = 0;
    let offset = 0;
    // Listing is per folder; the layout is {user_id}/{document_id}.pdf, so one level down.
    const list = async (prefix) => {
        const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefix, limit: 1000, offset }),
        });
        return res.ok ? res.json() : [];
    };
    for (const folder of await list('')) {
        for (const obj of await list(folder.name)) bytes += obj.metadata?.size ?? 0;
    }
    const mb = bytes / 1024 / 1024;
    record('R8', mb <= STORAGE_CAP_MB, `bucket "${BUCKET}" ${mb.toFixed(1)} MB of ${STORAGE_CAP_MB} MB`);
}

function runSelfCheck() {
    const cases = [
        ['every owner names a real §7 task', Object.values(OWNER).every(id => new RegExp(`\\*\\*${id} ·`).test(ledger))],
        ['a row with an open owner is KNOWN, not fatal', !taskClosed('PA-9')],
        ['the dependency snapshot is the 83 audited packages', APPROVED_DEPS.length === 83],
        ['pdfjs-dist is approved and pdf-lib is not', APPROVED_DEPS.includes('pdfjs-dist') && !APPROVED_DEPS.includes('pdf-lib')],
        ['react-pdf-highlighter is not approved', !APPROVED_DEPS.includes('react-pdf-highlighter')],
        ['probe bytes carry a PDF header and trailer', PROBE_BYTES.subarray(0, 5).toString() === '%PDF-' && PROBE_BYTES.includes('%%EOF')],
        ['the function cap matches the ledger', ledger.includes('≤12 functions')],
        ['the storage cap matches the ledger', ledger.includes(`halt at ${STORAGE_CAP_MB} MB`)],
    ];
    let bad = 0;
    for (const [name, ok] of cases) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) bad += 1; }
    process.exit(bad === 0 ? 0 : 1);
}

if (selfCheck) runSelfCheck();

console.log('annotation-probe · docs/PDF_ANNOTATION_ROADMAP.md\n');
// A failed sign-in or a network error is a red row, never a crash: a probe that
// throws reports nothing, and "nothing" reads like a pass to whoever skims it.
try { await rowsR2andR3file(); } catch (err) {
    record('R2', false, `error: ${err.message}`);
    record('R3·file', false, `error: ${err.message}`, 'R3file');
}
try { await rowR3notes(); } catch (err) { record('R3·notes', false, `error: ${err.message}`, 'R3notes'); }
rowR4();
try { await rowR5(); } catch (err) { record('R5', false, `error: ${err.message}`); }
rowR6();
rowR7();
await rowR8();
record('R1', rows.length === 8, `${rows.length} rows executed`);

const fatal = rows.filter(r => !r.ok && !r.known);
console.log(`\n${rows.filter(r => r.ok).length} green, ${rows.filter(r => r.known).length} known-open, ${fatal.length} fatal`);
if (fatal.length) console.log(`FATAL: ${fatal.map(r => r.id).join(', ')}`);
process.exit(fatal.length ? 1 : 0);
