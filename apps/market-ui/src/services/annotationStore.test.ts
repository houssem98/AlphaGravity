// PA-4 · the shape of the rows annotationStore reads and writes. Isolation between
// users is row-level security's job and is proven live by the probe's R3; this
// pins what the client sends and that failures surface instead of vanishing.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: Array<[string, ...unknown[]]> = [];
let result: { data: unknown; error: { message: string } | null } = { data: null, error: null };

// A chainable stand-in for supabase.from(table): records every call, resolves to `result`.
function chain(): any {
    const proxy: any = new Proxy(() => {}, {
        get: (_t, prop) => {
            if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
            return (...args: unknown[]) => { calls.push([String(prop), ...args]); return proxy; };
        },
    });
    return proxy;
}

vi.mock('./supabase', () => ({
    supabase: { from: (table: string) => { calls.push(['from', table]); return chain(); } },
}));

const store = await import('./annotationStore');

beforeEach(() => {
    calls.length = 0;
    result = { data: null, error: null };
});

describe('annotationStore', () => {
    it('lists one document\'s highlights in page order', async () => {
        result = { data: [{ id: 'a', page: 2, rects: [[1, 2, 3, 4]], quote: 'q', color: 'green', note: null }], error: null };
        const rows = await store.listHighlights('doc-7');

        expect(calls[0]).toEqual(['from', 'document_annotations']);
        expect(calls).toContainEqual(['eq', 'document_id', 'doc-7']);
        expect(calls).toContainEqual(['order', 'page', { ascending: true }]);
        expect(rows).toEqual([{ id: 'a', page: 2, rects: [[1, 2, 3, 4]], quote: 'q', color: 'green', note: null }]);
    });

    it('inserts the document id with the draft and never sends a user_id — the database sets it from auth.uid()', async () => {
        result = { data: { id: 'new', page: 1, rects: [[1, 2, 3, 4]], quote: 'q', color: 'yellow', note: null }, error: null };
        const draft = { page: 1, rects: [[1, 2, 3, 4]] as [number, number, number, number][], quote: 'q', color: 'yellow' as const, note: null };
        const saved = await store.createHighlight('doc-7', draft);

        const insert = calls.find(c => c[0] === 'insert')!;
        expect(insert[1]).toEqual({ document_id: 'doc-7', ...draft });
        expect(insert[1]).not.toHaveProperty('user_id');
        expect(saved.id).toBe('new');
    });

    it('stores a blank note as null rather than an empty string', async () => {
        await store.updateHighlightNote('a', '   ');
        const update = calls.find(c => c[0] === 'update')!;
        expect((update[1] as { note: unknown }).note).toBeNull();
        expect(calls).toContainEqual(['eq', 'id', 'a']);
    });

    it('surfaces a database refusal instead of reporting success', async () => {
        result = { data: null, error: { message: 'new row violates row-level security policy' } };
        await expect(store.deleteHighlight('a')).rejects.toThrow(/row-level security/);
    });
});
