// PA-4 · the half of R5 that needs no database: a highlight converted from screen
// pixels to PDF points and back must land in the same place, at any zoom.
//
// The live half — save to document_annotations, read back, compare within 1 pt —
// is in scripts/annotation-probe.mjs, and stays red until the table exists and a
// signed-in test user does. This file alone cannot turn R5 green, by design.
import { describe, it, expect } from 'vitest';
import { invert, multiply, pdfRectToScreen, screenRectToPdf, layoutTextItems, type PdfRect } from './pdfTextLayout';

// Measured from page 1 of __fixtures__/probe.pdf through pdf.js: A4 at scale 1.5.
const VIEWPORT_15 = [1.5, 0, 0, -1.5, 0, 1262.835];
const VIEWPORT_2 = [2, 0, 0, -2, 0, 1683.78];
const heading = { str: 'ALPHAGRAVITY PROBE PHRASE page 1', transform: [14, 0, 0, 14, 48, 781.29], width: 266.8 };

const close = (a: number[], b: number[], digits: number) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], digits));

describe('screen <-> PDF highlight geometry', () => {
    it('stores the heading\'s on-screen box as the PDF points it came from', () => {
        const [span] = layoutTextItems([heading], VIEWPORT_15);
        const rect = screenRectToPdf(VIEWPORT_15, { left: span.left, top: span.top, width: span.width, height: span.fontSize });
        // x: 48 .. 48 + 266.8. y: baseline 781.29, box from 0.8 em above to 0.2 em below.
        close(rect, [48, 781.29 - 14 * 0.2, 314.8, 781.29 + 14 * 0.8], 2);
    });

    it('round-trips a stored highlight to screen and back with no drift', () => {
        const stored: PdfRect = [48, 778.49, 314.8, 792.49];
        close(screenRectToPdf(VIEWPORT_15, pdfRectToScreen(VIEWPORT_15, stored)), stored, 9);
    });

    it('lands on the same PDF points at a different zoom, which is the point of storing points', () => {
        const stored: PdfRect = [48, 778.49, 314.8, 792.49];
        const at15 = pdfRectToScreen(VIEWPORT_15, stored);
        const at2 = pdfRectToScreen(VIEWPORT_2, stored);
        expect(at2.width / at15.width).toBeCloseTo(2 / 1.5, 9);
        close(screenRectToPdf(VIEWPORT_2, at2), stored, 9);
    });

    it('normalises a box dragged upwards so x0 < x1 and y0 < y1', () => {
        const [x0, y0, x1, y1] = screenRectToPdf(VIEWPORT_15, { left: 300, top: 120, width: -200, height: -40 });
        expect(x0).toBeLessThan(x1);
        expect(y0).toBeLessThan(y1);
    });

    it('invert undoes the viewport exactly', () => {
        close(multiply(VIEWPORT_15, invert(VIEWPORT_15)), [1, 0, 0, 1, 0, 0], 12);
    });
});
