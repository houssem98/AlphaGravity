// LIVE measurement for RE-4: real DeepSeek replies to the editor's block prompts,
// graded by the same citationGuard the UI uses. Spends money, so it only runs on
// request:
//
//   RUN_EDITOR_AI=1 npx vitest run eval/editorAi.live.test.ts
//
// Seeded selection: from each top-level archived report in eval/out, the first two
// paragraphs carrying at least two citation markers and 200–900 characters. Calls
// DeepSeek directly with DEEPSEEK_API_KEY from the repo .env — same model, prompt
// and token cap as the product path through /api/llm/chat, which needs a signed-in
// viewer. Writes docs/editor-ai-eval.json and adds its spend to scripts/editor-spend.json.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitBlocks, sectionAt } from '../src/services/reportBlocks';
import { citationGuard, citationMarkers, canChart, chartGuard, parseDiagram } from '../src/services/editorGuards';
import { blockPrompt, chartPrompt, diagramPrompt, EDITOR_MODEL, EDITOR_MAX_TOKENS, type BlockAction } from '../src/services/editorAi';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const ACTIONS: BlockAction[] = ['rewrite', 'shorten', 'expand', 'simplify'];
const ASK = 'Make it more direct.';
const USD_PER_M_IN = 0.28;
const USD_PER_M_OUT = 1.10;
const CONCURRENCY = 4;

function deepseekKey(): string {
    if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
    const line = readFileSync(join(ROOT, '.env'), 'utf8').split(/\r?\n/).find(l => l.startsWith('DEEPSEEK_API_KEY='));
    const key = line?.slice('DEEPSEEK_API_KEY='.length).trim();
    if (!key) throw new Error('DEEPSEEK_API_KEY missing from env and .env');
    return key;
}

function paragraphs(): { file: string; text: string }[] {
    const dir = join(HERE, 'out');
    return readdirSync(dir).filter(f => f.endsWith('.md') && f.startsWith('baseline-')).sort().flatMap(file =>
        splitBlocks(readFileSync(join(dir, file), 'utf8'))
            .filter(b => b.type === 'paragraph' && citationMarkers(b.text).length >= 2 && b.text.length >= 200 && b.text.length <= 900)
            .slice(0, 2)
            .map(b => ({ file, text: b.text })));
}

async function call(key: string, prompt: string) {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: EDITOR_MODEL, messages: [{ role: 'user', content: prompt }], max_tokens: EDITOR_MAX_TOKENS }),
        signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const usd = (data.usage.prompt_tokens * USD_PER_M_IN + data.usage.completion_tokens * USD_PER_M_OUT) / 1e6;
    return { text: String(data.choices[0].message.content ?? '').trim(), usd };
}

describe.skipIf(process.env.RUN_EDITOR_AI !== '1')('editor AI · live DeepSeek', () => {
    it('grades every reply with citationGuard and records the spend', async () => {
        const key = deepseekKey();
        const picked = paragraphs();
        expect(picked.length).toBeGreaterThanOrEqual(8);
        const jobs = [
            ...picked.flatMap(p => ACTIONS.map(action => ({ ...p, action, ask: '' }))),
            ...picked.slice(0, 4).map(p => ({ ...p, action: 'ask' as BlockAction, ask: ASK })),
        ];

        const results: { file: string; action: BlockAction; ok: boolean; reason: string; before: string; after: string; usd: number }[] = [];
        for (let k = 0; k < jobs.length; k += CONCURRENCY) {
            await Promise.all(jobs.slice(k, k + CONCURRENCY).map(async job => {
                const reply = await call(key, blockPrompt(job.action, job.text, job.ask));
                const verdict = citationGuard(job.text, reply.text);
                results.push({
                    file: job.file, action: job.action, ok: verdict.ok, reason: verdict.ok ? '' : verdict.reason,
                    before: job.text, after: reply.text, usd: reply.usd,
                });
            }));
        }

        const usd = results.reduce((s, r) => s + r.usd, 0);
        const byAction = Object.fromEntries([...ACTIONS, 'ask'].map(a => {
            const rs = results.filter(r => r.action === a);
            return [a, `${rs.filter(r => r.ok).length}/${rs.length}`];
        }));
        const reasons: Record<string, number> = {};
        for (const r of results.filter(x => !x.ok)) {
            const kind = r.reason.split(' (')[0].split(':')[0];
            reasons[kind] = (reasons[kind] ?? 0) + 1;
        }
        const summary = {
            ranAt: new Date().toISOString(), model: EDITOR_MODEL, calls: results.length,
            accepted: results.filter(r => r.ok).length, rejected: results.filter(r => !r.ok).length,
            byAction, reasons, usd: Number(usd.toFixed(4)),
            command: 'RUN_EDITOR_AI=1 npx vitest run eval/editorAi.live.test.ts',
        };
        console.log(JSON.stringify(summary, null, 2));
        writeFileSync(join(ROOT, 'docs', 'editor-ai-eval.json'), JSON.stringify({
            ...summary,
            rejections: results.filter(r => !r.ok).map(({ file, action, reason, before, after }) => ({ file, action, reason, before, after })),
        }, null, 2) + '\n');

        const ledgerPath = join(ROOT, 'scripts', 'editor-spend.json');
        const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : { total_usd: 0, calls: 0, runs: [] };
        ledger.total_usd = Number((ledger.total_usd + usd).toFixed(4));
        ledger.calls += results.length;
        ledger.runs.push({ at: summary.ranAt, task: 'RE-4', calls: results.length, usd: summary.usd, command: summary.command });
        writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n');

        expect(results).toHaveLength(jobs.length);
        for (const r of results.filter(x => x.ok)) expect(citationMarkers(r.after)).toEqual(citationMarkers(r.before));
        expect(ledger.total_usd).toBeLessThanOrEqual(5);
    }, 600_000);
});

// RE-5 · RUN_EDITOR_AI=charts npx vitest run eval/editorAi.live.test.ts
// Seeded: in each top-level archived report, the first two `##` sections of at
// most 4,000 characters that canChart accepts. Every other `##` section is
// counted as refused without a call.
describe.skipIf(process.env.RUN_EDITOR_AI !== 'charts')('editor AI · live DeepSeek charts', () => {
    it('grades every table with chartGuard and records the spend', async () => {
        const key = deepseekKey();
        const dir = join(HERE, 'out');
        let sections = 0;
        let refused = 0;
        const picked: { file: string; section: string }[] = [];
        for (const file of readdirSync(dir).filter(f => f.endsWith('.md') && f.startsWith('baseline-')).sort()) {
            const blocks = splitBlocks(readFileSync(join(dir, file), 'utf8'));
            const mine: string[] = [];
            blocks.forEach((b, i) => {
                if (b.type !== 'heading' || !b.text.startsWith('## ')) return;
                sections += 1;
                const { text } = sectionAt(blocks, i);
                if (!canChart(text)) refused += 1;
                else if (text.length <= 4000 && mine.length < 2) mine.push(text);
            });
            picked.push(...mine.map(section => ({ file, section })));
        }
        expect(picked.length).toBeGreaterThanOrEqual(8);

        const results: { file: string; ok: boolean; none: boolean; reason: string; table: string; usd: number }[] = [];
        for (let k = 0; k < picked.length; k += CONCURRENCY) {
            await Promise.all(picked.slice(k, k + CONCURRENCY).map(async ({ file, section }) => {
                const reply = await call(key, chartPrompt(section));
                const none = reply.text === 'NONE';
                const verdict = none ? { ok: false as const, reason: 'NONE' } : chartGuard(section, reply.text);
                results.push({ file, ok: verdict.ok, none, reason: verdict.ok ? '' : verdict.reason, table: reply.text, usd: reply.usd });
            }));
        }

        const usd = results.reduce((s, r) => s + r.usd, 0);
        const summary = {
            ranAt: new Date().toISOString(), model: EDITOR_MODEL, sections, refusedWithoutCall: refused,
            calls: results.length, accepted: results.filter(r => r.ok).length,
            none: results.filter(r => r.none).length, rejected: results.filter(r => !r.ok && !r.none).length,
            usd: Number(usd.toFixed(4)),
            command: 'RUN_EDITOR_AI=charts npx vitest run eval/editorAi.live.test.ts',
        };
        console.log(JSON.stringify(summary, null, 2));
        writeFileSync(join(ROOT, 'docs', 'editor-chart-eval.json'), JSON.stringify({
            ...summary,
            outcomes: results.map(({ file, ok, reason, table }) => ({ file, ok, reason, table })),
        }, null, 2) + '\n');

        const ledgerPath = join(ROOT, 'scripts', 'editor-spend.json');
        const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
        ledger.total_usd = Number((ledger.total_usd + usd).toFixed(4));
        ledger.calls += results.length;
        ledger.runs.push({ at: summary.ranAt, task: 'RE-5', calls: results.length, usd: summary.usd, command: summary.command });
        writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n');

        expect(results).toHaveLength(picked.length);
        expect(ledger.total_usd).toBeLessThanOrEqual(5);
    }, 600_000);
});

// RE-6 · RUN_EDITOR_AI=diagrams npx vitest run eval/editorAi.live.test.ts
// Seeded: in each top-level archived report, the first two `##` sections of at
// most 4,000 characters.
describe.skipIf(process.env.RUN_EDITOR_AI !== 'diagrams')('editor AI · live DeepSeek diagrams', () => {
    it('grades every diagram with parseDiagram and records the spend', async () => {
        const key = deepseekKey();
        const dir = join(HERE, 'out');
        const picked: { file: string; section: string }[] = [];
        for (const file of readdirSync(dir).filter(f => f.endsWith('.md') && f.startsWith('baseline-')).sort()) {
            const blocks = splitBlocks(readFileSync(join(dir, file), 'utf8'));
            picked.push(...blocks
                .map((b, i) => (b.type === 'heading' && b.text.startsWith('## ') ? sectionAt(blocks, i).text : ''))
                .filter(t => t && t.length <= 4000)
                .slice(0, 2)
                .map(section => ({ file, section })));
        }
        expect(picked.length).toBeGreaterThanOrEqual(8);

        const results: { file: string; ok: boolean; type: string; reason: string; reply: string; usd: number }[] = [];
        for (let k = 0; k < picked.length; k += CONCURRENCY) {
            await Promise.all(picked.slice(k, k + CONCURRENCY).map(async ({ file, section }) => {
                const reply = await call(key, diagramPrompt(section));
                const read = parseDiagram(reply.text, section);
                results.push({
                    file, ok: read.ok, type: read.ok ? read.diagram.type : '', reason: read.ok ? '' : read.reason,
                    reply: reply.text, usd: reply.usd,
                });
            }));
        }

        const usd = results.reduce((s, r) => s + r.usd, 0);
        const types: Record<string, number> = {};
        for (const r of results.filter(x => x.ok)) types[r.type] = (types[r.type] ?? 0) + 1;
        const summary = {
            ranAt: new Date().toISOString(), model: EDITOR_MODEL, calls: results.length,
            accepted: results.filter(r => r.ok).length, rejected: results.filter(r => !r.ok).length,
            types, usd: Number(usd.toFixed(4)),
            command: 'RUN_EDITOR_AI=diagrams npx vitest run eval/editorAi.live.test.ts',
        };
        console.log(JSON.stringify(summary, null, 2));
        writeFileSync(join(ROOT, 'docs', 'editor-diagram-eval.json'), JSON.stringify({
            ...summary,
            outcomes: results.map(({ file, ok, type, reason, reply }) => ({ file, ok, type, reason, reply })),
        }, null, 2) + '\n');

        const ledgerPath = join(ROOT, 'scripts', 'editor-spend.json');
        const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
        ledger.total_usd = Number((ledger.total_usd + usd).toFixed(4));
        ledger.calls += results.length;
        ledger.runs.push({ at: summary.ranAt, task: 'RE-6', calls: results.length, usd: summary.usd, command: summary.command });
        writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n');

        expect(results).toHaveLength(picked.length);
        expect(ledger.total_usd).toBeLessThanOrEqual(5);
    }, 600_000);
});
