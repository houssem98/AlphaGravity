// PA-4 · selection -> stored highlight, and click -> highlight. Pure geometry,
// because jsdom does no layout; the browser half is PA-6's job.
import { describe, it, expect } from 'vitest';
import { mergeLineRects, selectionToPdfRects, highlightAt, MAX_RECTS, type Highlight } from './pdfHighlight';

// A4 at scale 1.5, measured from __fixtures__/probe.pdf.
const VIEWPORT = [1.5, 0, 0, -1.5, 0, 1262.835];

describe('mergeLineRects', () => {
    it('merges the per-span boxes of one line into one box', () => {
        const spans = [
            { left: 72, top: 74.1, width: 120, height: 21 },
            { left: 192, top: 74.3, width: 150, height: 21 },
            { left: 343, top: 74.1, width: 129.2, height: 21 },
        ];
        const [line] = mergeLineRects(spans);
        expect(mergeLineRects(spans)).toHaveLength(1);
        expect(line.left).toBe(72);
        expect(line.left + line.width).toBeCloseTo(472.2, 5);
    });

    it('keeps separate lines separate and drops zero-size boxes browsers emit at line ends', () => {
        const rects = [
            { left: 72, top: 74, width: 400, height: 21 },
            { left: 72, top: 111, width: 300, height: 16.5 },
            { left: 472, top: 74, width: 0, height: 21 },
        ];
        expect(mergeLineRects(rects)).toHaveLength(2);
    });

    it('does not bridge a real gap between two runs on the same line', () => {
        const rects = [
            { left: 72, top: 74, width: 50, height: 21 },
            { left: 300, top: 74, width: 50, height: 21 },
        ];
        expect(mergeLineRects(rects)).toHaveLength(2);
    });
});

describe('selectionToPdfRects', () => {
    it('stores the heading\'s selection as the PDF points it was drawn from', () => {
        // The page element sits at (200, 50) in the window; the selection box is in
        // window coordinates, exactly as getClientRects() reports it.
        const [rect] = selectionToPdfRects([{ left: 272, top: 124.1, width: 400.2, height: 21 }], { left: 200, top: 50 }, VIEWPORT);
        [48, 778.49, 314.8, 792.49].forEach((v, i) => expect(rect[i]).toBeCloseTo(v, 2));
    });

    it('never exceeds the 200 rectangles the table accepts', () => {
        const many = Array.from({ length: 450 }, (_, i) => ({ left: 10, top: i * 30, width: 50, height: 20 }));
        expect(selectionToPdfRects(many, { left: 0, top: 0 }, VIEWPORT)).toHaveLength(MAX_RECTS);
    });
});

describe('highlightAt', () => {
    const h = (id: string, rect: [number, number, number, number]): Highlight =>
        ({ id, page: 1, rects: [rect], quote: id, color: 'yellow', note: null });
    const heading = h('heading', [48, 778.49, 314.8, 792.49]);

    it('finds the highlight under a click, in page pixels', () => {
        expect(highlightAt([heading], 100, 85, VIEWPORT)?.id).toBe('heading');
    });

    it('misses a click outside every highlight', () => {
        expect(highlightAt([heading], 100, 400, VIEWPORT)).toBeNull();
    });

    it('prefers the newest of two overlapping highlights', () => {
        expect(highlightAt([heading, h('newer', [48, 778.49, 314.8, 792.49])], 100, 85, VIEWPORT)?.id).toBe('newer');
    });
});
