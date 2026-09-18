// @vitest-environment jsdom
// PA-3 · R4 — the viewer renders every page of the fixture PDF, each with a text
// layer whose text contains a known phrase.
//
// The fixture (__fixtures__/probe.pdf, 3 pages, 3,243 bytes) was generated with the
// @react-pdf/renderer we already ship; each page carries "ALPHAGRAVITY PROBE PHRASE
// page N". The browser build of pdf.js needs DOMMatrix, which jsdom lacks, so the
// test injects pdf.js's Node ("legacy") build — the component code under test is
// the same either way. jsdom cannot paint a canvas, so this grades the text layer,
// which is the part highlighting depends on.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import PdfViewer, { type LoadDocument, type PdfDocLike } from './PdfViewer';
import { layoutTextItems, multiply } from './pdfTextLayout';

const FIXTURE = new Uint8Array(readFileSync(join(__dirname, '__fixtures__/probe.pdf')));
const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

const nodeLoader: LoadDocument = async (data) => {
    const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(PDFJS_DIR, 'legacy/build/pdf.worker.mjs')).href;
    return pdfjs.getDocument({
        data,
        disableFontFace: true,
        standardFontDataUrl: pathToFileURL(join(PDFJS_DIR, 'standard_fonts/')).href,
    }).promise as Promise<PdfDocLike>;
};

let root: Root | null = null;
let host: HTMLDivElement;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    // jsdom has no canvas; without this it logs "Not implemented" for every page.
    HTMLCanvasElement.prototype.getContext = (() => null) as any;
});

afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    host?.remove();
});

async function render(element: ReturnType<typeof createElement>) {
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => {
        root = createRoot(host);
        root.render(element);
    });
}

/** Wait on real async work (pdf.js parsing) instead of guessing a sleep. */
async function until(check: () => boolean, ms = 20_000) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error('timed out waiting for the viewer');
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    }
}

describe('PdfViewer · R4', () => {
    it('renders every page, each with a text layer carrying that page\'s phrase', async () => {
        await render(createElement(PdfViewer, { data: FIXTURE, loadDocument: nodeLoader }));
        const pages = () => [...host.querySelectorAll<HTMLElement>('[data-page]')];
        await until(() => pages().length === 3
            && pages().every(p => (p.querySelector('[data-text-layer]')?.textContent ?? '').includes('PROBE')));

        expect(pages()).toHaveLength(3);
        pages().forEach((page, i) => {
            const layer = page.querySelector('[data-text-layer]')!;
            expect(layer.textContent).toContain(`ALPHAGRAVITY PROBE PHRASE page ${i + 1}`);
            expect(layer.querySelectorAll('span').length).toBeGreaterThanOrEqual(2);
            // A4 at the default 1.5 scale: 595.28 x 841.89 pt -> 893 x 1263 px.
            expect(Math.round(parseFloat(page.style.width))).toBe(893);
            expect(Math.round(parseFloat(page.style.height))).toBe(1263);
        });
    }, 30_000);

    it('leaves the caller\'s bytes intact, because pdf.js takes ownership of what it is given', async () => {
        const bytes = FIXTURE.slice();
        await render(createElement(PdfViewer, { data: bytes, loadDocument: nodeLoader }));
        await until(() => host.querySelectorAll('[data-page]').length === 3);
        expect(bytes.byteLength).toBe(FIXTURE.byteLength);
    }, 30_000);

    it('says so when a PDF cannot be opened, instead of showing an empty viewer', async () => {
        const failing: LoadDocument = async () => { throw new Error('Invalid PDF structure'); };
        await render(createElement(PdfViewer, { data: new Uint8Array([1, 2, 3]), loadDocument: failing }));
        await until(() => !!host.querySelector('[data-pdf-error]'));
        expect(host.querySelector('[data-pdf-error]')!.textContent).toContain('Invalid PDF structure');
    });
});

describe('layoutTextItems — measured against the fixture', () => {
    // Real numbers read from page 1 of probe.pdf through pdf.js on 2026-09-18:
    // viewport at scale 1.5 on A4, and the 14 pt heading at PDF (48, 781.29).
    const viewport = [1.5, 0, 0, -1.5, 0, 1262.835];
    const heading = { str: 'ALPHAGRAVITY PROBE PHRASE page 1', transform: [14, 0, 0, 14, 48, 781.29], width: 266.8 };

    it('places the heading where pdf.js puts it on screen', () => {
        const [span] = layoutTextItems([heading], viewport);
        expect(span.left).toBeCloseTo(72.0, 1);
        expect(span.fontSize).toBeCloseTo(21.0, 1);
        expect(span.width).toBeCloseTo(400.2, 1);
        // Baseline measured at y = 90.9; the box starts 0.8 em above it.
        expect(span.top).toBeCloseTo(90.9 - 21 * 0.8, 1);
    });

    it('drops blank runs rather than emitting empty selectable boxes', () => {
        const blank = { str: '   ', transform: heading.transform, width: 3 };
        expect(layoutTextItems([blank, heading], viewport)).toHaveLength(1);
    });

    it('multiplies with the identity as a no-op', () => {
        expect(multiply([1, 0, 0, 1, 0, 0], heading.transform)).toEqual(heading.transform);
    });
});
