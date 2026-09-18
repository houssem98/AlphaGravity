// Our own PDF text layer: where each run of text sits on screen, as plain numbers.
//
// pdf.js ships a TextLayer, but it cannot run under jsdom (it throws "Invalid value
// used as weak map key" and never resolves), so it could not be tested. Owning the
// geometry also matters for PA-4: a highlight has to be stored in PDF coordinates
// and redrawn on screen, which means converting in both directions with arithmetic
// we can test, not through a DOM we cannot inspect.
//
// Matrices are PDF's [a, b, c, d, e, f] affine form — the same one pdf.js uses for
// both a page viewport and a text item.

export type Matrix = [number, number, number, number, number, number];

export interface TextItemLike {
    str?: string;
    transform: number[];
    /** Advance width in PDF user-space units, before the viewport scale. */
    width: number;
}

export interface TextSpan {
    text: string;
    left: number;
    top: number;
    fontSize: number;
    /** On-screen width the rendered glyphs should occupy, in CSS pixels. */
    width: number;
}

// pdf.js positions text by its baseline. A span's box starts at the top of the
// glyphs, which sits roughly 0.8 em above the baseline for the Latin fonts in
// filings. Only the vertical placement of the selectable box depends on this.
const ASCENT = 0.8;

export function multiply(m1: readonly number[], m2: readonly number[]): Matrix {
    return [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
}

/** Inverse of an affine matrix — the viewport maps points to pixels, this maps back. */
export function invert(m: readonly number[]): Matrix {
    const det = m[0] * m[3] - m[1] * m[2];
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

const apply = (m: readonly number[], x: number, y: number): [number, number] =>
    [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** A highlight rectangle as stored: PDF points, [x0, y0, x1, y1] with x0 < x1 and y0 < y1. */
export type PdfRect = [number, number, number, number];

export interface ScreenRect { left: number; top: number; width: number; height: number }

/**
 * A selection's box on screen, relative to its page, -> PDF points. PA-4 stores
 * highlights this way so they land on the same words at any zoom or screen size.
 */
export function screenRectToPdf(viewportTransform: readonly number[], r: ScreenRect): PdfRect {
    const inv = invert(viewportTransform);
    const [ax, ay] = apply(inv, r.left, r.top);
    const [bx, by] = apply(inv, r.left + r.width, r.top + r.height);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

/** A stored highlight -> its box on screen at the current viewport. */
export function pdfRectToScreen(viewportTransform: readonly number[], [x0, y0, x1, y1]: PdfRect): ScreenRect {
    const [ax, ay] = apply(viewportTransform, x0, y0);
    const [bx, by] = apply(viewportTransform, x1, y1);
    return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

/** Place every non-blank text item of one page in viewport (CSS pixel) space. */
export function layoutTextItems(items: readonly TextItemLike[], viewportTransform: readonly number[]): TextSpan[] {
    const scale = Math.hypot(viewportTransform[0], viewportTransform[1]);
    return items
        .filter(item => item.str && item.str.trim())
        .map(item => {
            const t = multiply(viewportTransform, item.transform);
            const fontSize = Math.hypot(t[2], t[3]);
            return {
                text: item.str as string,
                left: t[4],
                top: t[5] - fontSize * ASCENT,
                fontSize,
                width: item.width * scale,
            };
        });
}
