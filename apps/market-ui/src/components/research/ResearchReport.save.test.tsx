// @vitest-environment jsdom
//
// RE-7 · Save writes the edited report as a NEW research_reports row. The table
// lets a viewer insert and read their own rows but not update them, so the
// original row must never see an update or a delete.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const calls: { method: string; table: string; row?: Record<string, unknown> }[] = [];
vi.mock('../../services/supabase', () => ({
    authHeader: async () => ({}),
    getAccessToken: async () => null,
    supabase: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
        from: (table: string) => ({
            insert: async (row: Record<string, unknown>) => { calls.push({ method: 'insert', table, row }); return { error: null }; },
            update: async () => { calls.push({ method: 'update', table }); return { error: null }; },
            delete: () => { calls.push({ method: 'delete', table }); return { eq: async () => ({ error: null }) }; },
        }),
    },
}));

import ResearchReport from './ResearchReport';

const MD = '## Summary\n\nRevenue grew 12% [1]. Token QWVK marks this paragraph.\n';
const REPORT = {
    query: 'q', title: 'Probe Report', summary: 's', markdown: MD,
    citations: [{ id: 1, title: 'One', url: 'https://example.com/1', source: 'Web' }],
    metadata: { sourcesAnalyzed: 1, generatedAt: '2026-09-19T00:00:00.000Z', estimatedReadTime: 1 },
};

const nameOf = (el: Element) => (el.getAttribute('aria-label') || el.textContent?.trim() || '').trim();
const button = (re: RegExp) => [...document.querySelectorAll('button')].find(b => re.test(nameOf(b))) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };

let container: HTMLElement;
let root: Root;

beforeEach(async () => {
    calls.length = 0;
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await act(async () => { root.render(React.createElement(ResearchReport, { report: REPORT as any, instant: true })); });
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe('ResearchReport save (RE-7)', () => {
    it('is disabled until something is edited, then inserts one new row and touches nothing else', async () => {
        await click(button(/^edit$/i));
        expect(button(/^save$/i)?.disabled).toBe(true);

        const paragraph = [...container.querySelectorAll('p')].find(p => p.textContent?.includes('QWVK'))!;
        let card: HTMLElement | null = paragraph;
        while (card && ![...card.querySelectorAll('button')].some(b => nameOf(b) === 'Edit block')) card = card.parentElement;
        await click([...card!.querySelectorAll('button')].find(b => nameOf(b) === 'Edit block'));
        const area = container.querySelector('textarea')!;
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        await act(async () => {
            setter.call(area, 'Revenue grew 12% [1]. Token ZQXJ replaced it.');
            area.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => { area.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });

        await click(button(/^save$/i));
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ method: 'insert', table: 'research_reports' });
        expect(calls[0].row).toMatchObject({ user_id: 'user-1', title: 'Probe Report (edited)', query: 'q' });
        expect(calls[0].row!.markdown).toBe('## Summary\n\nRevenue grew 12% [1]. Token ZQXJ replaced it.\n');
        expect(button(/^saved as new version$/i)?.disabled).toBe(true);
    });
});
