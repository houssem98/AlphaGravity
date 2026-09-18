// Shared fixtures for the report-editor probe (scripts/editor-probe.mjs).
//
// Sentinels are letters only on purpose: the number guard (R4, R6) treats any
// digit run as a number, so a sentinel like "QWV5" would read as an invented 5.

// Module contract the probe grades. Pinned here, before the tasks that write
// them, so no task authors its own pass mark (docs/LOOP_CONVENTIONS.md §1).
//
//   reportBlocks.ts  (RE-2)  splitBlocks(md): { type: string; text: string }[]
//                             joinBlocks(blocks): string
//                             text = the block's raw markdown; types include
//                             heading, paragraph, list, table, quote, diagram
//   editorGuards.ts  (RE-4..6)
//                             every guard returns { ok: true, ... } | { ok: false, reason: string }
//                             citationGuard(before, after)
//                             canChart(section): boolean
//                             chartGuard(section, tableMarkdown)
//                             parseDiagram(json, source) -> { ok: true, diagram } | { ok: false, reason }
//                             diagram = { type: 'timeline'|'comparison'|'process'|'key-figures',
//                                         title: string, items: { label, value?, detail? }[] }
//
// UI contract (RE-3, RE-4) — accessible names, read from aria-label, else text, else title:
//   "Edit"            toggle beside Share & Export
//   "Edit block"      per block; opens a <textarea> holding the block's markdown,
//                     committed on blur
//   "Rewrite"         per block; before/after with "Accept", or a notice
//                     containing "Rejected" and no "Accept"
//   "Share & Export" -> "Export to PDF"   unchanged; PdfPreview gets the edited report

export const BLOCKS_MODULE = '../src/services/reportBlocks';
export const GUARDS_MODULE = '../src/services/editorGuards';

export const ORIGINAL_PARAGRAPH =
    'Revenue grew 12% [1] while margins held [2]. Token QWVK marks this paragraph.';

export const FIXTURE_MD = [
    '# Probe Report',
    '',
    '## Summary',
    '',
    ORIGINAL_PARAGRAPH,
    '',
    '## Detail',
    '',
    'Data center revenue reached $130.5B in FY2025, up from $47.5B in FY2024 [1].',
    '',
].join('\n');

export const DIAGRAM_SOURCE =
    'Blackwell shipped in Q4 FY2025 and Rubin follows in 2026 [1]. Gross margin was 73.0% [2].';

export const DIAGRAM_JSON = JSON.stringify({
    type: 'timeline',
    title: 'Roadmap',
    items: [
        { label: 'Blackwell', detail: 'Q4 FY2025' },
        { label: 'Rubin', detail: '2026' },
    ],
});

export const DIAGRAM_MD = [
    '## Roadmap',
    '',
    DIAGRAM_SOURCE,
    '',
    '```diagram',
    DIAGRAM_JSON,
    '```',
    '',
].join('\n');

export function fixtureReport(markdown: string) {
    return {
        query: 'probe',
        title: 'Probe Report',
        summary: 'Probe summary.',
        markdown,
        citations: [
            { id: 1, title: 'Source one', url: 'https://example.com/one', source: 'Web' },
            { id: 2, title: 'Source two', url: 'https://example.com/two', source: 'Web' },
        ],
        metadata: {
            sourcesAnalyzed: 2,
            generatedAt: '2026-09-18T00:00:00.000Z',
            estimatedReadTime: 1,
            confidence: 'Medium' as const,
        },
    };
}
