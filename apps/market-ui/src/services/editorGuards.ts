// Guards between a model's output and the report (docs/REPORT_EDITOR_ROADMAP.md §3).
// Pure: each takes the text the model was given and what it returned, and says
// whether that output may be offered to the user. A failing output is rejected
// with its reason and shown as rejected — never repaired.
import { CITATION_TAG } from './sectionLayout';
import { extractExhibits, exhibitValueViolations } from './exhibitExtract';

export type GuardResult = { ok: true } | { ok: false; reason: string };

const reject = (reason: string): GuardResult => ({ ok: false, reason });

// Every bracketed tag counts, markdown links included: a rewrite that adds a
// link has added a source.
export const citationMarkers = (text: string): string[] => (text.match(CITATION_TAG) ?? []).slice().sort();

// Digits inside markers are ids, not figures.
const numbersIn = (text: string): string[] => text.replace(CITATION_TAG, ' ').match(/\d+(?:[.,]\d+)*/g) ?? [];

const MARKUP = /<\s*\/?\s*[a-z!]/i;

export function citationGuard(before: string, after: string): GuardResult {
    if (!after.trim()) return reject('the model returned nothing');
    if (MARKUP.test(after) && !MARKUP.test(before)) return reject('the model returned markup');
    const was = citationMarkers(before);
    const now = citationMarkers(after);
    if (JSON.stringify(was) !== JSON.stringify(now)) {
        const count = (xs: string[], m: string) => xs.filter(x => x === m).length;
        const changes = [...new Set([...was, ...now])]
            .filter(m => count(was, m) !== count(now, m))
            .map(m => `${m} ×${count(was, m)} → ×${count(now, m)}`);
        return reject(`citation markers changed (${changes.join(', ')})`);
    }
    const known = new Set(numbersIn(before));
    const invented = numbersIn(after).filter(n => !known.has(n));
    if (invented.length) return reject(`introduced numbers not in the original: ${[...new Set(invented)].join(', ')}`);
    return { ok: true };
}

// ─── Charts (RE-5) ──────────────────────────────────────────────────────────

// Quantities a chart could plot: not marker ids, not years, not the digit in
// "Q4" or "H1" or "FY2025".
const YEAR = /^(?:19|20)\d{2}$/;
const figuresIn = (text: string): string[] =>
    (text.replace(CITATION_TAG, ' ').match(/(?<![A-Za-z\d.,])\d[\d,]*(?:\.\d+)?/g) ?? []).filter(n => !YEAR.test(n));

export const canChart = (section: string): boolean => new Set(figuresIn(section)).size >= 2;

export function chartGuard(section: string, table: string): GuardResult {
    if (MARKUP.test(table)) return reject('the model returned markup');
    const specs = extractExhibits(table, 10);
    if (specs.length === 0) return reject('the table has no series of two or more numbers in one unit to plot');
    // Every number the table would put into the report, labels included, must be
    // a number the section already states — as a whole token, so 30.5 is not
    // found inside 130.5.
    const known = new Set(numbersIn(section));
    const invented = [...new Set(numbersIn(table).filter(n => !known.has(n)))];
    if (invented.length) return reject(`numbers not in the section: ${invented.join(', ')}`);
    const violations = exhibitValueViolations(section, specs);
    if (violations.length) return reject(violations[0]);
    return { ok: true };
}

// ─── Diagrams (RE-6) ────────────────────────────────────────────────────────
// A diagram is data for one of our own components, never markup: a fixed type,
// a title, and 1–12 items of plain strings. Stored in the markdown as a fenced
// `diagram` block holding exactly this JSON.

export const DIAGRAM_TYPES = ['timeline', 'comparison', 'process', 'key-figures'] as const;
export type DiagramType = typeof DIAGRAM_TYPES[number];
export interface DiagramItem { label: string; value?: string; detail?: string }
export interface Diagram { type: DiagramType; title: string; items: DiagramItem[] }
export type DiagramResult = { ok: true; diagram: Diagram } | { ok: false; reason: string };

const MAX_ITEMS = 12;
const MAX_CHARS = 200;
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);

/** Schema only — what the renderers use on a stored block. */
export function readDiagram(text: string): DiagramResult {
    let data: unknown;
    try { data = JSON.parse(text); } catch { return { ok: false, reason: 'the diagram is not valid JSON' }; }
    if (!isPlainObject(data)) return { ok: false, reason: 'the diagram is not a JSON object' };
    const extra = Object.keys(data).filter(k => !['type', 'title', 'items'].includes(k));
    if (extra.length) return { ok: false, reason: `unknown keys: ${extra.join(', ')}` };
    if (!DIAGRAM_TYPES.includes(data.type as DiagramType)) return { ok: false, reason: `unknown diagram type: ${String(data.type)}` };
    if (typeof data.title !== 'string' || !data.title.trim()) return { ok: false, reason: 'the diagram has no title' };
    const items = data.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
        return { ok: false, reason: `a diagram needs 1 to ${MAX_ITEMS} items` };
    }
    const strings: string[] = [data.title];
    for (const item of items) {
        if (!isPlainObject(item)) return { ok: false, reason: 'an item is not an object' };
        const bad = Object.keys(item).filter(k => !['label', 'value', 'detail'].includes(k));
        if (bad.length) return { ok: false, reason: `unknown item keys: ${bad.join(', ')}` };
        if (typeof item.label !== 'string' || !item.label.trim()) return { ok: false, reason: 'an item has no label' };
        for (const k of ['label', 'value', 'detail'] as const) {
            if (item[k] === undefined) continue;
            if (typeof item[k] !== 'string') return { ok: false, reason: `item ${k} is not text` };
            strings.push(item[k] as string);
        }
    }
    if (strings.some(s => s.length > MAX_CHARS)) return { ok: false, reason: `a diagram string is longer than ${MAX_CHARS} characters` };
    if (strings.some(s => MARKUP.test(s))) return { ok: false, reason: 'the diagram contains markup' };
    return { ok: true, diagram: data as unknown as Diagram };
}

/** A model's reply for a section: the schema, plus no number the section does not state. */
export function parseDiagram(json: string, source: string): DiagramResult {
    // One wrapping ```json fence is transport, not content; nothing inside is changed.
    const body = json.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1');
    const read = readDiagram(body);
    if (!read.ok) return read;
    const { title, items } = read.diagram;
    const text = [title, ...items.flatMap(i => [i.label, i.value ?? '', i.detail ?? ''])].join(' ');
    const known = new Set(numbersIn(source));
    const invented = [...new Set(numbersIn(text).filter(n => !known.has(n)))];
    if (invented.length) return { ok: false, reason: `numbers not in the section: ${invented.join(', ')}` };
    return read;
}

export const diagramFence = (d: Diagram): string => `\`\`\`diagram\n${JSON.stringify(d)}\n\`\`\``;
