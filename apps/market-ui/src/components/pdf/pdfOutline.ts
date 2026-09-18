// PA-5 · a PDF's own table of contents, flattened into "title -> page number".
//
// pdf.js hands back outline items whose destination is either explicit (an array
// whose first element points at a page) or named (a string to look up first). Both
// resolve to a 0-based page index. A destination that cannot be resolved keeps its
// entry with pageNumber null, so the sidebar shows it disabled instead of dropping
// a heading the author put there.

export interface OutlineItemLike {
    title: string;
    dest: unknown;
    items?: OutlineItemLike[];
}

export interface OutlineDoc {
    getOutline?(): Promise<OutlineItemLike[] | null>;
    getDestination?(name: string): Promise<unknown[] | null>;
    getPageIndex?(ref: unknown): Promise<number>;
}

export interface OutlineEntry {
    title: string;
    pageNumber: number | null;
    depth: number;
}

async function pageOf(doc: OutlineDoc, dest: unknown): Promise<number | null> {
    try {
        const explicit = typeof dest === 'string' ? await doc.getDestination?.(dest) : dest;
        if (!Array.isArray(explicit) || explicit.length === 0 || !doc.getPageIndex) return null;
        return (await doc.getPageIndex(explicit[0])) + 1;
    } catch {
        return null;
    }
}

export async function resolveOutline(doc: OutlineDoc): Promise<OutlineEntry[]> {
    const top = (await doc.getOutline?.()) ?? [];
    const entries: OutlineEntry[] = [];
    const walk = async (items: OutlineItemLike[], depth: number) => {
        for (const item of items) {
            entries.push({ title: item.title, pageNumber: await pageOf(doc, item.dest), depth });
            if (item.items?.length) await walk(item.items, depth + 1);
        }
    };
    await walk(top, 0);
    return entries;
}
