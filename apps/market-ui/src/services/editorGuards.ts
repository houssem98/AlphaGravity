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
