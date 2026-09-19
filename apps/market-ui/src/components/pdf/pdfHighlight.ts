// PA-4 · turning a text selection into a stored highlight, and a click back into it.
//
// A browser selection over our text layer yields one rectangle per span per line —
// often dozens for a sentence. They are merged per line, converted to PDF points
// (pdfTextLayout.ts), and capped at the 200 the table allows. Everything here is
// pure, because jsdom does no layout: the geometry is tested with numbers, and
// the live save is graded by the probe against the real table.
import { pdfRectToScreen, screenRectToPdf, type PdfRect, type ScreenRect } from './pdfTextLayout';

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface Highlight {
    id: string;
    page: number;
    rects: PdfRect[];
    quote: string;
    color: HighlightColor;
    note: string | null;
}

export type HighlightDraft = Omit<Highlight, 'id'>;

export const HIGHLIGHT_FILL: Record<HighlightColor, string> = {
    yellow: 'rgba(250, 204, 21, 0.35)',
    green: 'rgba(74, 222, 128, 0.35)',
    blue: 'rgba(96, 165, 250, 0.35)',
    pink: 'rgba(244, 114, 182, 0.35)',
};

/** The table's check constraint: 1..200 rectangles per highlight. */
export const MAX_RECTS = 200;

/** Collapse the per-span rectangles of one line into one box per contiguous run. */
export function mergeLineRects(rects: readonly ScreenRect[], gap = 2): ScreenRect[] {
    // Group into lines first, with a tolerance: spans on one visual line differ in
    // `top` by fractions of a pixel, so sorting on exact `top` interleaved them and
    // split a single selected sentence into two boxes (caught by the test below).
    const lines: ScreenRect[][] = [];
    for (const r of rects.filter(r => r.width >= 1 && r.height >= 1).slice().sort((a, b) => a.top - b.top)) {
        const line = lines.find(l => Math.abs(l[0].top - r.top) < Math.min(l[0].height, r.height) / 2);
        if (line) line.push(r); else lines.push([r]);
    }
    return lines.flatMap(line => {
        const runs: ScreenRect[] = [];
        for (const r of line.sort((a, b) => a.left - b.left)) {
            const last = runs[runs.length - 1];
            if (last && r.left <= last.left + last.width + gap) {
                const left = Math.min(last.left, r.left);
                const right = Math.max(last.left + last.width, r.left + r.width);
                const top = Math.min(last.top, r.top);
                const bottom = Math.max(last.top + last.height, r.top + r.height);
                Object.assign(last, { left, top, width: right - left, height: bottom - top });
            } else {
                runs.push({ ...r });
            }
        }
        return runs;
    });
}

/**
 * The selection's client rectangles, which are viewport-relative, -> PDF points on
 * one page. `pageBox` is that page element's own client rectangle.
 */
export function selectionToPdfRects(
    clientRects: readonly ScreenRect[],
    pageBox: { left: number; top: number },
    viewportTransform: readonly number[],
): PdfRect[] {
    const local = clientRects.map(r => ({ left: r.left - pageBox.left, top: r.top - pageBox.top, width: r.width, height: r.height }));
    return mergeLineRects(local).slice(0, MAX_RECTS).map(r => screenRectToPdf(viewportTransform, r));
}

/** Which highlight, if any, a click at page-relative (x, y) landed on. Latest wins. */
export function highlightAt(
    highlights: readonly Highlight[],
    x: number,
    y: number,
    viewportTransform: readonly number[],
): Highlight | null {
    for (let i = highlights.length - 1; i >= 0; i--) {
        const hit = highlights[i].rects.some(rect => {
            const s = pdfRectToScreen(viewportTransform, rect);
            return x >= s.left && x <= s.left + s.width && y >= s.top && y <= s.top + s.height;
        });
        if (hit) return highlights[i];
    }
    return null;
}
