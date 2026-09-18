// @vitest-environment jsdom
// PA-5 · the page sidebar — thumbnails that jump to their page, and the PDF's own
// table of contents when it has one. Named PdfViewer.* so the probe's R4 runs it.
//
// __fixtures__/outline.pdf (4 pages, 4,044 bytes) was generated with bookmarks
// Summary / Revenue / Risks / Appendix on pages 1-4. pdf.js returns them as
// explicit destinations resolving to page indexes 0-3 (measured 2026-09-18).
// probe.pdf has no outline, which is the case most uploads will be.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PdfViewer from './PdfViewer';
import { resolveOutline, type OutlineDoc } from './pdfOutline';
import { nodeLoader } from './__fixtures__/nodeLoader';

const OUTLINED = new Uint8Array(readFileSync(join(__dirname, '__fixtures__/outline.pdf')));
const PLAIN = new Uint8Array(readFileSync(join(__dirname, '__fixtures__/probe.pdf')));

let root: Root | null = null;
let host: HTMLDivElement;
const scrolledTo: string[] = [];

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLCanvasElement.prototype.getContext = (() => null) as any;
    // jsdom does not implement scrolling; record which page each jump targeted.
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
        scrolledTo.push(this.getAttribute('data-page') ?? '?');
    });
});

afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    host?.remove();
    scrolledTo.length = 0;
});

async function render(data: Uint8Array) {
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => {
        root = createRoot(host);
        root.render(createElement(PdfViewer, { data, loadDocument: nodeLoader }));
    });
}

async function until(check: () => boolean, ms = 20_000) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error('timed out waiting for the viewer');
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    }
}

const click = async (el: Element) => act(async () => { (el as HTMLElement).click(); });

describe('PdfViewer sidebar · R4', () => {
    it('lists the PDF\'s own contents, each entry mapped to its page', async () => {
        await render(OUTLINED);
        await until(() => host.querySelectorAll('[data-outline-page]').length === 4);

        const entries = [...host.querySelectorAll<HTMLButtonElement>('[data-outline-page]')];
        expect(entries.map(e => e.textContent)).toEqual(['Summary', 'Revenue', 'Risks', 'Appendix']);
        expect(entries.map(e => e.dataset.outlinePage)).toEqual(['1', '2', '3', '4']);
    }, 30_000);

    it('jumps to the right page from a contents entry and from a thumbnail', async () => {
        await render(OUTLINED);
        await until(() => host.querySelectorAll('[data-outline-page]').length === 4 && host.querySelectorAll('[data-thumb]').length === 4);

        await click([...host.querySelectorAll('[data-outline-page]')].find(e => e.textContent === 'Risks')!);
        await click(host.querySelector('[data-thumb="2"]')!);
        expect(scrolledTo).toEqual(['3', '2']);
    }, 30_000);

    it('shows one thumbnail per page and no contents block when the PDF has no outline', async () => {
        await render(PLAIN);
        await until(() => host.querySelectorAll('[data-thumb]').length === 3);

        expect(host.querySelector('[data-pdf-outline]')).toBeNull();
        expect(host.querySelectorAll('[data-page]')).toHaveLength(3);
    }, 30_000);
});

describe('resolveOutline', () => {
    const ref = { num: 7 };

    it('resolves a named destination through getDestination', async () => {
        const doc: OutlineDoc = {
            getOutline: async () => [{ title: 'Named', dest: 'chapter-2' }],
            getDestination: async (name) => (name === 'chapter-2' ? [ref, { name: 'XYZ' }] : null),
            getPageIndex: async (r) => (r === ref ? 4 : -1),
        };
        expect(await resolveOutline(doc)).toEqual([{ title: 'Named', pageNumber: 5, depth: 0 }]);
    });

    it('keeps an unresolvable entry, disabled, instead of dropping the heading', async () => {
        const doc: OutlineDoc = {
            getOutline: async () => [{ title: 'Broken', dest: 'missing' }],
            getDestination: async () => null,
            getPageIndex: async () => 0,
        };
        expect(await resolveOutline(doc)).toEqual([{ title: 'Broken', pageNumber: null, depth: 0 }]);
    });

    it('flattens nested entries with their depth', async () => {
        const doc: OutlineDoc = {
            getOutline: async () => [{ title: 'Part', dest: [ref], items: [{ title: 'Section', dest: [ref] }] }],
            getPageIndex: async () => 0,
        };
        expect((await resolveOutline(doc)).map(e => `${e.depth}:${e.title}`)).toEqual(['0:Part', '1:Section']);
    });

    it('returns nothing for a PDF with no outline', async () => {
        expect(await resolveOutline({ getOutline: async () => null })).toEqual([]);
    });
});
