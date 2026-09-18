// Report-editor probe, node half. Run through scripts/editor-probe.mjs, which maps
// each test to the §6 row its title starts with (docs/REPORT_EDITOR_ROADMAP.md).
// Not in the default vitest include: rows owned by open tasks fail by design.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import React from 'react';
import {
    BLOCKS_MODULE, GUARDS_MODULE, FIXTURE_MD, DIAGRAM_MD, DIAGRAM_SOURCE, DIAGRAM_JSON, fixtureReport,
} from './reportEditor.fixtures';

const HERE = dirname(fileURLToPath(import.meta.url));
// A module a later task writes may not exist yet; a variable specifier keeps that
// failure inside the row that needs it instead of failing the whole file.
const load = (p: string) => import(/* @vite-ignore */ p);

// The archived reports: eval/out is gitignored, so the count is asserted — an
// empty or missing corpus must fail R2, not pass it vacuously.
const CORPUS_DIR = join(HERE, 'out');
const CORPUS_MIN = 20;
const corpus = () => readdirSync(CORPUS_DIR, { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.md'))
    .map(f => ({ name: f, md: readFileSync(join(CORPUS_DIR, f), 'utf8') }));

const EDGE: Record<string, string> = {
    crlf: '# T\r\n\r\nPara one [1].\r\n\r\n- a\r\n- b\r\n',
    noTrailingNewline: '## H\n\nLast para',
    leadingBlank: '\n\n## H\n\nText\n',
    trailingSpaces: '## H  \n\nText with two trailing spaces  \nsecond line\n',
    manyBlank: '## H\n\n\n\nText\n\n\n',
    fence: '## H\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter\n',
    quote: '> quoted [2]\n> more\n\nText\n',
    table: '| A | B |\n|---|---|\n| 1 | 2 |\n',
    rule: 'Text\n\n---\n\n\tindented\n',
    empty: '',
};

async function pdfText(markdown: string): Promise<string> {
    const { renderToBuffer } = await import('@react-pdf/renderer');
    const PdfDocument = (await import('../src/components/research/PdfDocument')).default;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const buffer = await renderToBuffer(React.createElement(PdfDocument, { report: fixtureReport(markdown) as any }) as any);
    const require = createRequire(import.meta.url);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
    const task = pdfjs.getDocument({ data: new Uint8Array(buffer), disableFontFace: true });
    const doc = await task.promise;
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
        const content = await (await doc.getPage(p)).getTextContent();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pages.push(content.items.map((item: any) => item.str ?? '').join(' '));
    }
    await task.destroy();
    return pages.join(' ').replace(/\s+/g, ' ');
}

describe('report editor probe · node', () => {
    it('R1 the PDF reader sees the body text of a rendered report', async () => {
        const text = await pdfText(FIXTURE_MD);
        expect(text).toContain('QWVK');
        expect(text).toContain('130.5B');
    }, 60_000);

    it(`R2 the archived corpus holds at least ${CORPUS_MIN} reports`, () => {
        expect(corpus().length).toBeGreaterThanOrEqual(CORPUS_MIN);
    });

    it('R2 every archived report round-trips byte-identical and splits into real blocks', async () => {
        const { splitBlocks, joinBlocks } = await load(BLOCKS_MODULE);
        for (const { name, md } of corpus()) {
            const blocks = splitBlocks(md);
            expect(joinBlocks(blocks), name).toBe(md);
            // A one-block split round-trips trivially; the headings pin granularity.
            const headingLines = md.split('\n').filter(l => /^#{1,6}\s/.test(l)).length;
            expect(blocks.filter((b: { type: string }) => b.type === 'heading').length, name).toBe(headingLines);
            expect(blocks.length, name).toBeGreaterThanOrEqual(10);
            for (const b of blocks.filter((x: { type: string }) => x.type === 'heading')) {
                expect(b.text, name).toMatch(/^#{1,6}\s/);
            }
        }
    });

    it('R2 editing one block changes only that block', async () => {
        const { splitBlocks, joinBlocks } = await load(BLOCKS_MODULE);
        let checked = 0;
        for (const { name, md } of corpus()) {
            const blocks = splitBlocks(md);
            const k = blocks.findIndex((b: { type: string; text: string }) =>
                b.type === 'paragraph' && !b.text.trim().includes('\n') && md.split(b.text).length === 2);
            if (k < 0) continue;
            const old = blocks[k].text;
            const edited = blocks.map((b: object, i: number) => (i === k ? { ...b, text: 'Sentinel ZQXJ paragraph.' } : b));
            expect(joinBlocks(edited), name).toBe(md.replace(old, 'Sentinel ZQXJ paragraph.'));
            checked += 1;
        }
        expect(checked).toBeGreaterThanOrEqual(CORPUS_MIN);
    });

    it('R2 edge cases round-trip and fenced blocks stay whole', async () => {
        const { splitBlocks, joinBlocks } = await load(BLOCKS_MODULE);
        for (const [name, md] of Object.entries(EDGE)) expect(joinBlocks(splitBlocks(md)), name).toBe(md);
        const fence = splitBlocks(EDGE.fence).filter((b: { text: string }) => b.text.includes('const a'));
        expect(fence).toHaveLength(1);
        expect(fence[0].text).toContain('const b');
        const types = (md: string) => splitBlocks(md).map((b: { type: string }) => b.type);
        expect(types(EDGE.quote)).toContain('quote');
        expect(types(EDGE.table)).toContain('table');
        expect(types(EDGE.crlf)).toEqual(expect.arrayContaining(['heading', 'paragraph', 'list']));
        expect(types(DIAGRAM_MD)).toContain('diagram');
    });

    it('R3 an edited block reaches the rendered PDF text', async () => {
        const { splitBlocks, joinBlocks } = await load(BLOCKS_MODULE);
        // R1 proves the reader sees QWVK when present, so its absence below means something.
        const blocks = splitBlocks(FIXTURE_MD);
        const k = blocks.findIndex((b: { text: string }) => b.text.includes('QWVK'));
        expect(k).toBeGreaterThanOrEqual(0);
        const edited = blocks.map((b: object, i: number) => (i === k ? { ...b, text: 'Margins widened for reason ZQXJ [1].' } : b));
        const text = await pdfText(joinBlocks(edited));
        expect(text).toContain('ZQXJ');
        expect(text).not.toContain('QWVK');
    }, 60_000);

    it('R4 citation guard accepts identical markers and rejects any change', async () => {
        const { citationGuard } = await load(GUARDS_MODULE);
        const before = 'Revenue grew 12% [1] while margins held [2, 3]. Demand is firm [Analyst Synthesis, Consolidated Data Points].';
        expect(citationGuard(before, before).ok).toBe(true);
        expect(citationGuard(before,
            'Demand is firm [Analyst Synthesis, Consolidated Data Points]. Margins held [2, 3] as revenue grew 12% [1].').ok).toBe(true);
        const rejected: Record<string, string> = {
            dropped: 'Revenue grew 12% while margins held [2, 3]. Demand is firm [Analyst Synthesis, Consolidated Data Points].',
            added: 'Revenue grew 12% [1] while margins held [2, 3] [4]. Demand is firm [Analyst Synthesis, Consolidated Data Points].',
            renumbered: 'Revenue grew 12% [1] while margins held [2, 4]. Demand is firm [Analyst Synthesis, Consolidated Data Points].',
            duplicated: 'Revenue grew 12% [1] [1] while margins held [2, 3]. Demand is firm [Analyst Synthesis, Consolidated Data Points].',
            renamed: 'Revenue grew 12% [1] while margins held [2, 3]. Demand is firm [Analyst Synthesis].',
        };
        for (const [name, after] of Object.entries(rejected)) {
            const r = citationGuard(before, after);
            expect(r.ok, name).toBe(false);
            expect(r.reason, name).toBeTruthy();
        }
    });

    it('R4 a rewrite that introduces a number not in its input is rejected (§3.2)', async () => {
        const { citationGuard } = await load(GUARDS_MODULE);
        const before = 'Revenue grew 12% [1] in Q4 FY2025 [2].';
        expect(citationGuard(before, 'In Q4 FY2025 [2], revenue rose 12% [1].').ok).toBe(true);
        expect(citationGuard(before, 'Revenue grew 15% [1] in Q4 FY2025 [2].').ok).toBe(false);
        expect(citationGuard(before, 'Revenue grew 12% [1] in Q4 FY2025 [2], reaching $9.1B.').ok).toBe(false);
    });

    it('R5 chart guard keeps only values found verbatim in the section', async () => {
        const { chartGuard, canChart } = await load(GUARDS_MODULE);
        const section = 'Data center revenue reached $130.5B in FY2025, up from $47.5B in FY2024 [1]. Gaming revenue was $11.4B [2].';
        const table = (rows: string[]) => ['| Segment | Revenue |', '|---|---|', ...rows].join('\n');
        expect(canChart(section)).toBe(true);
        expect(canChart('Demand stayed firm across regions [1].')).toBe(false);
        expect(canChart('Revenue grew 12% in the quarter [1].')).toBe(false);
        expect(chartGuard(section, table(['| DC FY2025 | $130.5B |', '| DC FY2024 | $47.5B |', '| Gaming | $11.4B |'])).ok).toBe(true);
        const rejected: Record<string, string> = {
            invented: table(['| DC FY2025 | $130.5B |', '| DC FY2026 | $171.9B |']),
            substring: table(['| DC FY2025 | $130.5B |', '| DC FY2023 | $30.5B |']),
            nothingPlottable: '| Segment | Note |\n|---|---|\n| DC | strong |\n| Gaming | steady |',
            markup: table(['| <img src=x onerror=alert(1)> | $130.5B |', '| DC FY2024 | $47.5B |']),
        };
        for (const [name, t] of Object.entries(rejected)) {
            const r = chartGuard(section, t);
            expect(r.ok, name).toBe(false);
            expect(r.reason, name).toBeTruthy();
        }
    });

    it('R6 diagram JSON is valid against the fixed schema or rejected', async () => {
        const { parseDiagram } = await load(GUARDS_MODULE);
        const ok = parseDiagram(DIAGRAM_JSON, DIAGRAM_SOURCE);
        expect(ok.ok).toBe(true);
        expect(ok.diagram.type).toBe('timeline');
        expect(parseDiagram(JSON.stringify({ type: 'key-figures', title: 'Margins', items: [{ label: 'Gross margin', value: '73.0%' }] }), DIAGRAM_SOURCE).ok).toBe(true);
        const d = (o: object) => JSON.stringify({ type: 'timeline', title: 'Roadmap', items: [{ label: 'Blackwell' }], ...o });
        const rejected: Record<string, string> = {
            notJson: 'Here is your timeline: Blackwell then Rubin',
            unknownType: d({ type: 'pie' }),
            emptyItems: d({ items: [] }),
            unknownKey: d({ html: '<b>x</b>' }),
            markup: d({ items: [{ label: '<img src=x onerror=alert(1)>' }] }),
            inventedFigure: JSON.stringify({ type: 'key-figures', title: 'Margins', items: [{ label: 'Gross margin', value: '75.0%' }] }),
            inventedDate: d({ items: [{ label: 'Rubin Ultra', detail: 'Q3 FY2027' }] }),
        };
        for (const [name, json] of Object.entries(rejected)) {
            const r = parseDiagram(json, DIAGRAM_SOURCE);
            expect(r.ok, name).toBe(false);
            expect(r.reason, name).toBeTruthy();
        }
    });

    it('R6 a diagram block renders into the PDF as a diagram, not as JSON', async () => {
        const text = await pdfText(DIAGRAM_MD);
        expect(text).toContain('Blackwell');
        expect(text).toContain('Rubin');
        expect(text).not.toContain('"items"');
        expect(text).not.toContain('{"type"');
    }, 60_000);
});
