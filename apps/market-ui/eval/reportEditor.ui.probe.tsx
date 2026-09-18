// @vitest-environment jsdom
//
// Report-editor probe, DOM half: the rows that are only true if the real
// ResearchReport component does them. Run through scripts/editor-probe.mjs.
// The UI contract these tests pin is written out in reportEditor.fixtures.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FIXTURE_MD, ORIGINAL_PARAGRAPH, DIAGRAM_MD, fixtureReport } from './reportEditor.fixtures';

// Every report the PDF preview is asked to render. generatePdfBlob(report) is the
// only input the real PDF has, so the last capture IS what the download contains.
const captured: { markdown: string }[] = [];
vi.mock('../src/services/pdfExport', () => ({
    generatePdfBlob: vi.fn(async (report: { markdown: string }) => { captured.push(report); return new Blob(['%PDF-1.4']); }),
    exportReportToPDF: vi.fn(async () => {}),
}));
vi.mock('../src/services/supabase', () => ({
    authHeader: async () => ({}),
    getAccessToken: async () => null,
    getCurrentUserId: () => null,
    supabase: {},
}));

// LLM replies are queued per test; everything else the page fetches gets a 404.
const llmReplies: string[] = [];
let llmCalls = 0;
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fakeFetch = vi.fn(async (url: RequestInfo | URL) => {
    const u = String(url);
    if (u.includes('/api/llm/providers')) return json({ providers: [{ id: 'deepseek', available: true }] });
    if (u.includes('/api/llm/chat')) { llmCalls += 1; return json({ text: llmReplies.shift() ?? '' }); }
    return json({ error: 'not found' }, 404);
});

const nameOf = (el: Element) =>
    (el.getAttribute('aria-label') || el.textContent?.trim() || el.getAttribute('title') || '').trim();
const buttons = (root: ParentNode, re: RegExp) =>
    [...root.querySelectorAll('button')].filter(b => re.test(nameOf(b)));

async function tick(ms = 20) {
    await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}
async function until<T>(fn: () => T | null | undefined | false, what: string, timeout = 4000): Promise<T> {
    const t0 = Date.now();
    for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${what}`);
        await tick();
    }
}
async function click(el: Element) {
    await act(async () => { (el as HTMLElement).click(); });
}

// The block card holding `text`: climb from the deepest element containing it to
// the first ancestor that also holds a button named like `re`. Hover first, in
// case the toolbar only mounts on mouseenter.
async function cardButton(container: HTMLElement, text: string, re: RegExp): Promise<HTMLButtonElement> {
    const holder = await until(() => [...container.querySelectorAll<HTMLElement>('*')]
        .filter(el => el.textContent?.includes(text))
        .pop(), `an element containing "${text}"`);
    await act(async () => { holder.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    let el: HTMLElement | null = holder;
    while (el && el !== container) {
        const hit = buttons(el, re)[0];
        if (hit) return hit;
        el = el.parentElement;
    }
    throw new Error(`no ${re} button on the block containing "${text}"`);
}

async function typeInto(area: HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
        setter.call(area, value);
        area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { area.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
}

async function openPdf(container: HTMLElement): Promise<string> {
    const before = captured.length;
    await click(await until(() => buttons(container, /share & export/i)[0], 'Share & Export'));
    await click(await until(() => buttons(document.body, /^export to pdf$/i)[0], 'Export to PDF'));
    await until(() => captured.length > before, 'the PDF preview to request a render');
    // Close it, so the next open mounts a fresh preview and captures again.
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    return captured[captured.length - 1].markdown;
}

let container: HTMLElement;
let root: Root;

async function mount(markdown: string) {
    const ResearchReport = (await import('../src/components/research/ResearchReport')).default;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await act(async () => { root.render(React.createElement(ResearchReport, { report: fixtureReport(markdown) as any, instant: true })); });
    await tick();
}

beforeEach(() => {
    captured.length = 0;
    llmReplies.length = 0;
    llmCalls = 0;
    vi.stubGlobal('fetch', fakeFetch);
    // jsdom has no IntersectionObserver; the report uses it only for scroll-spy.
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });
    URL.createObjectURL = vi.fn(() => 'blob:probe');
    URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
    vi.unstubAllGlobals();
});

describe('report editor probe · dom', () => {
    it('R1 the DOM harness captures exactly the report the PDF export receives', async () => {
        await mount(FIXTURE_MD);
        expect(await openPdf(container)).toBe(FIXTURE_MD);
    }, 30_000);

    it('R3 text changed in the editor is the text the PDF export receives', async () => {
        await mount(FIXTURE_MD);
        await click(await until(() => buttons(container, /^edit$/i)[0], 'the Edit toggle'));
        await click(await cardButton(container, 'QWVK', /^edit block$/i));
        const area = await until(() => container.querySelector('textarea'), 'a block textarea');
        expect(area.value).toContain('QWVK');
        await typeInto(area, 'Margins widened for reason ZQXJ [1].');
        const md = await openPdf(container);
        expect(md).toContain('Margins widened for reason ZQXJ [1].');
        expect(md).not.toContain('QWVK');
    }, 30_000);

    it('R4 a rewrite that changes a citation is shown as rejected and never applied', async () => {
        await mount(FIXTURE_MD);
        await click(await until(() => buttons(container, /^edit$/i)[0], 'the Edit toggle'));

        llmReplies.push('Revenue grew 12% while margins held [2]. Token QWVK marks this paragraph.');
        await click(await cardButton(container, 'QWVK', /^rewrite$/i));
        await until(() => /rejected/i.test(container.textContent ?? ''), 'a rejection notice');
        expect(llmCalls).toBe(1);
        expect(buttons(document.body, /^accept$/i)).toHaveLength(0);
        expect(await openPdf(container)).toContain(ORIGINAL_PARAGRAPH);

        llmReplies.push('Margins held [2] as revenue grew 12% [1]. Token RWXJ marks this paragraph.');
        await click(await cardButton(container, 'QWVK', /^rewrite$/i));
        await click(await until(() => buttons(document.body, /^accept$/i)[0], 'an Accept button'));
        expect(llmCalls).toBe(2);
        const md = await openPdf(container);
        expect(md).toContain('Margins held [2] as revenue grew 12% [1]. Token RWXJ marks this paragraph.');
        expect(md).not.toContain('QWVK');
    }, 30_000);

    it('R6 a diagram block renders on screen as a diagram, not as JSON', async () => {
        await mount(DIAGRAM_MD);
        const text = container.textContent ?? '';
        expect(text).toContain('Blackwell');
        expect(text).toContain('Rubin');
        expect(text).not.toContain('"items"');
        expect(text).not.toContain('{"type"');
    }, 30_000);
});
