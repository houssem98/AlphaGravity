// Guards between a model's output and the report (docs/REPORT_EDITOR_ROADMAP.md §3).
// Pure: each takes the text the model was given and what it returned, and says
// whether that output may be offered to the user. A failing output is rejected
// with its reason and shown as rejected — never repaired.
import { CITATION_TAG } from './sectionLayout';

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
