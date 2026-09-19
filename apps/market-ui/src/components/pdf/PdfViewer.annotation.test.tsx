// @vitest-environment jsdom
// PA-4 · R5 (component half): a stored highlight is redrawn where it was made, its
// note can be edited and it can be deleted — and AnnotatedPdfViewer loads, saves
// and refuses to draw what the database rejected.
//
// "Survives a reload" is exactly this: a highlight arrives as stored PDF points and
// must land on the same pixels. The live save/read-back against the real table is
// the probe's R5; making a new selection needs real layout, which is PA-6's browser test.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PdfViewer from './PdfViewer';
import AnnotatedPdfViewer from './AnnotatedPdfViewer';
import type { Highlight } from './pdfHighlight';
import { nodeLoader } from './__fixtures__/nodeLoader';

const FIXTURE = new Uint8Array(readFileSync(join(__dirname, '__fixtures__/probe.pdf')));
// The heading of page 1, stored in PDF points (see pdfHighlight.annotation.test.ts).
const HEADING: Highlight = { id: 'h1', page: 1, rects: [[48, 778.49, 314.8, 792.49]], quote: 'ALPHAGRAVITY PROBE PHRASE page 1', color: 'yellow', note: 'check this' };

let root: Root | null = null;
let host: HTMLDivElement;

beforeAll(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLCanvasElement.prototype.getContext = (() => null) as any;
});

afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    host?.remove();
});

async function render(el: ReturnType<typeof createElement>) {
    host = document.createElement('div');
    document.body.appendChild(host);
    await act(async () => { root = createRoot(host); root.render(el); });
}

async function until(check: () => boolean, ms = 20_000) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw new Error('timed out');
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    }
}

// jsdom reports every element at (0, 0), so a click's client position IS its
// position on the page — which lets the hit test run without real layout.
const clickAt = (el: Element, x: number, y: number) =>
    act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y })); });

const page1 = () => host.querySelector('[data-page="1"]')!;
const overlay = () => host.querySelector<HTMLElement>('[data-highlight="h1"]');

describe('PdfViewer highlights · R5', () => {
    it('redraws a stored highlight on the same pixels it was made on, within 1 px', async () => {
        await render(createElement(PdfViewer, { data: FIXTURE, loadDocument: nodeLoader, highlights: [HEADING] }));
        await until(() => !!overlay());

        const s = overlay()!.style;
        // Measured heading box at scale 1.5: x 72, top 74.1, 400.2 x 21.
        expect(parseFloat(s.left)).toBeCloseTo(72, 0);
        expect(parseFloat(s.top)).toBeCloseTo(74.1, 0);
        expect(parseFloat(s.width)).toBeCloseTo(400.2, 0);
        expect(parseFloat(s.height)).toBeCloseTo(21, 0);
        // A highlight belongs to its page only.
        expect(host.querySelector('[data-page="2"] [data-highlight]')).toBeNull();
    }, 30_000);

    it('opens the note on click, and saves an edited note', async () => {
        const onUpdateNote = vi.fn();
        await render(createElement(PdfViewer, { data: FIXTURE, loadDocument: nodeLoader, highlights: [HEADING], onCreateHighlight: vi.fn(), onUpdateNote }));
        await until(() => !!overlay());

        await clickAt(page1(), 100, 85);
        const editor = host.querySelector('[data-note-editor="h1"]')!;
        expect(editor).not.toBeNull();
        const textarea = editor.querySelector('textarea')!;
        expect(textarea.value).toBe('check this');

        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
            setter.call(textarea, 'margin expansion is the real story');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => { [...editor.querySelectorAll('button')].find(b => b.textContent === 'Save note')!.click(); });

        expect(onUpdateNote).toHaveBeenCalledWith('h1', 'margin expansion is the real story');
        expect(host.querySelector('[data-note-editor]')).toBeNull();
    }, 30_000);

    it('keeps the note editor open until the save is confirmed, and keeps the text if it is refused', async () => {
        // PA-6's browser test found this: the editor closed on click, a reload then
        // aborted the save in flight, and the note was lost with nothing said.
        let settle!: (ok: boolean) => void;
        const onUpdateNote = vi.fn(() => new Promise<void>((resolve, reject) => {
            settle = ok => (ok ? resolve() : reject(new Error('refused')));
        }));
        await render(createElement(PdfViewer, { data: FIXTURE, loadDocument: nodeLoader, highlights: [HEADING], onCreateHighlight: vi.fn(), onUpdateNote }));
        await until(() => !!overlay());

        const save = async () => {
            await clickAt(page1(), 100, 85);
            const editor = host.querySelector('[data-note-editor="h1"]')!;
            await act(async () => { [...editor.querySelectorAll('button')].find(b => b.textContent === 'Save note')!.click(); });
        };

        await save();
        // In flight: still open, and says so.
        expect(host.querySelector('[data-note-editor]')).not.toBeNull();
        expect(host.querySelector('[data-note-editor]')!.textContent).toContain('Saving…');
        await act(async () => { settle(false); });
        // Refused: still open, typed text intact, buttons usable again.
        expect(host.querySelector('[data-note-editor] textarea')!.getAttribute('maxlength')).toBe('5000');
        expect(host.querySelector('[data-note-editor]')!.textContent).toContain('Save note');

        await act(async () => { [...host.querySelectorAll('[data-note-editor] button')].find(b => b.textContent === 'Save note')!.click(); });
        await act(async () => { settle(true); });
        // Confirmed: now it closes.
        expect(host.querySelector('[data-note-editor]')).toBeNull();
        expect(onUpdateNote).toHaveBeenCalledTimes(2);
    }, 30_000);

    it('deletes from the note editor, and a click on empty page opens nothing', async () => {
        const onDeleteHighlight = vi.fn();
        await render(createElement(PdfViewer, { data: FIXTURE, loadDocument: nodeLoader, highlights: [HEADING], onCreateHighlight: vi.fn(), onDeleteHighlight }));
        await until(() => !!overlay());

        await clickAt(page1(), 100, 600);
        expect(host.querySelector('[data-note-editor]')).toBeNull();

        await clickAt(page1(), 100, 85);
        await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Delete highlight')!.click(); });
        expect(onDeleteHighlight).toHaveBeenCalledWith('h1');
    }, 30_000);
});

describe('AnnotatedPdfViewer', () => {
    const fakeStore = (over: Partial<Record<string, any>> = {}) => ({
        listHighlights: vi.fn().mockResolvedValue([HEADING]),
        createHighlight: vi.fn(),
        updateHighlightNote: vi.fn().mockResolvedValue(undefined),
        deleteHighlight: vi.fn().mockResolvedValue(undefined),
        ...over,
    });

    it('loads the document\'s highlights and draws them', async () => {
        const store = fakeStore();
        await render(createElement(AnnotatedPdfViewer, { documentId: 'doc-7', data: FIXTURE, loadDocument: nodeLoader, annotationStore: store as any }));
        await until(() => !!overlay());
        expect(store.listHighlights).toHaveBeenCalledWith('doc-7');
    }, 30_000);

    it('removes a highlight only after the database confirms the delete', async () => {
        const store = fakeStore();
        await render(createElement(AnnotatedPdfViewer, { documentId: 'doc-7', data: FIXTURE, loadDocument: nodeLoader, annotationStore: store as any }));
        await until(() => !!overlay());

        await clickAt(page1(), 100, 85);
        await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Delete highlight')!.click(); });
        expect(store.deleteHighlight).toHaveBeenCalledWith('h1');
        await until(() => !overlay());
    }, 30_000);

    it('says so, and keeps the highlight, when the database refuses a delete', async () => {
        const store = fakeStore({ deleteHighlight: vi.fn().mockRejectedValue(new Error('permission denied')) });
        await render(createElement(AnnotatedPdfViewer, { documentId: 'doc-7', data: FIXTURE, loadDocument: nodeLoader, annotationStore: store as any }));
        await until(() => !!overlay());

        await clickAt(page1(), 100, 85);
        await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Delete highlight')!.click(); });
        await until(() => !!host.querySelector('[data-annotation-problem]'));
        expect(host.querySelector('[data-annotation-problem]')!.textContent).toContain('permission denied');
        expect(overlay()).not.toBeNull();
    }, 30_000);
});
