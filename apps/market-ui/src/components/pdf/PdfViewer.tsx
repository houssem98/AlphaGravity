// PA-3 · a PDF viewer on the pdfjs-dist 6 we already ship — no new dependency.
//
// Each page is a canvas (the picture) under a layer of transparent, selectable
// spans (the text). Both are produced only when the page scrolls near the viewport,
// so opening a 300-page filing does not parse 300 pages up front. The text layer is
// our own (pdfTextLayout.ts), because pdf.js's TextLayer cannot run under jsdom and
// PA-4's highlights need its geometry in plain numbers.
import { useEffect, useRef, useState } from 'react';
import { layoutTextItems, type TextItemLike, type TextSpan } from './pdfTextLayout';
import { resolveOutline, type OutlineDoc, type OutlineEntry } from './pdfOutline';
import { pdfRectToScreen } from './pdfTextLayout';
import {
    HIGHLIGHT_FILL, highlightAt, selectionToPdfRects,
    type Highlight, type HighlightColor, type HighlightDraft,
} from './pdfHighlight';

export interface PdfPageLike {
    getViewport(opts: { scale: number }): { width: number; height: number; transform: number[] };
    getTextContent(): Promise<{ items: TextItemLike[] }>;
    render?(opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
}

export interface PdfDocLike extends OutlineDoc {
    numPages: number;
    getPage(pageNumber: number): Promise<PdfPageLike>;
    destroy?(): Promise<void>;
}

export type LoadDocument = (data: Uint8Array) => Promise<PdfDocLike>;

/** The browser path: the same lazy import and worker wiring as pdfPostRenderQa.ts. */
export const loadWithPdfjs: LoadDocument = async (data) => {
    const pdfjs = await import('pdfjs-dist');
    if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    }
    return (await pdfjs.getDocument({ data }).promise) as unknown as PdfDocLike;
};

interface Props {
    data: Uint8Array;
    scale?: number;
    /** Page thumbnails plus the PDF's own table of contents, beside the pages. */
    sidebar?: boolean;
    /** Injected in tests, where the Node build of pdf.js stands in for the browser one. */
    loadDocument?: LoadDocument;
    /** PA-4: highlights to draw. Without `onCreateHighlight` the viewer is read-only. */
    highlights?: Highlight[];
    // Each may return a promise. The note editor waits for it and closes only once it
    // resolves: closing on click let a reload abort the save in flight, and the note
    // was lost without a word (found by PA-6's browser test). A rejection keeps it open.
    onCreateHighlight?: (draft: HighlightDraft) => Promise<void> | void;
    onUpdateNote?: (id: string, note: string | null) => Promise<void> | void;
    onDeleteHighlight?: (id: string) => Promise<void> | void;
}

type HighlightHandlers = Pick<Props, 'onCreateHighlight' | 'onUpdateNote' | 'onDeleteHighlight'>;

interface PageSize { pageNumber: number; width: number; height: number }

const THUMB_SCALE = 0.2;

export default function PdfViewer({
    data, scale = 1.5, sidebar = true, loadDocument = loadWithPdfjs,
    highlights = [], onCreateHighlight, onUpdateNote, onDeleteHighlight,
}: Props) {
    const [doc, setDoc] = useState<PdfDocLike | null>(null);
    const [sizes, setSizes] = useState<PageSize[]>([]);
    const [outline, setOutline] = useState<OutlineEntry[]>([]);
    const [error, setError] = useState<string | null>(null);
    const pagesRef = useRef<HTMLDivElement>(null);

    const jumpTo = (pageNumber: number) => {
        pagesRef.current?.querySelector(`[data-page="${pageNumber}"]`)?.scrollIntoView?.({ block: 'start' });
    };

    useEffect(() => {
        let cancelled = false;
        let loaded: PdfDocLike | null = null;
        (async () => {
            try {
                // pdf.js takes ownership of the buffer it is given, so hand it a copy
                // and leave the caller's bytes usable.
                loaded = await loadDocument(data.slice());
                const pages: PageSize[] = [];
                for (let n = 1; n <= loaded.numPages; n++) {
                    const vp = (await loaded.getPage(n)).getViewport({ scale });
                    pages.push({ pageNumber: n, width: vp.width, height: vp.height });
                }
                // A broken outline must never block the pages themselves.
                const entries = sidebar ? await resolveOutline(loaded).catch(() => []) : [];
                if (!cancelled) { setDoc(loaded); setSizes(pages); setOutline(entries); }
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            }
        })();
        return () => { cancelled = true; void loaded?.destroy?.(); };
    }, [data, scale, sidebar, loadDocument]);

    if (error) return <p className="p-6 text-sm text-red-400" data-pdf-error>Could not open this PDF: {error}</p>;
    if (!doc) return <p className="p-6 text-sm text-[#A7B0C8]">Opening PDF…</p>;

    return (
        <div data-pdf-viewer className="flex h-full">
            {sidebar && (
                <aside data-pdf-sidebar className="w-44 shrink-0 overflow-y-auto border-r border-white/10 p-2 space-y-2">
                    {outline.length > 0 && (
                        <nav data-pdf-outline className="pb-2 mb-2 border-b border-white/10">
                            <p className="px-1 pb-1 text-[10px] uppercase tracking-wider text-[#4A5568]">Contents</p>
                            {outline.map((entry, i) => (
                                <button
                                    key={i}
                                    data-outline-page={entry.pageNumber ?? ''}
                                    disabled={entry.pageNumber === null}
                                    onClick={() => entry.pageNumber && jumpTo(entry.pageNumber)}
                                    className="block w-full truncate rounded px-1 py-0.5 text-left text-xs text-[#A7B0C8] hover:bg-white/10 disabled:opacity-40"
                                    style={{ paddingLeft: 4 + entry.depth * 10 }}
                                    title={entry.title}
                                >
                                    {entry.title}
                                </button>
                            ))}
                        </nav>
                    )}
                    {sizes.map(size => (
                        <PdfThumb key={size.pageNumber} doc={doc} {...size} onClick={() => jumpTo(size.pageNumber)} />
                    ))}
                </aside>
            )}
            <div ref={pagesRef} className="flex-1 overflow-auto py-4">
                {sizes.map(size => (
                    <PdfPage
                        key={size.pageNumber}
                        doc={doc}
                        scale={scale}
                        {...size}
                        highlights={highlights.filter(h => h.page === size.pageNumber)}
                        handlers={{ onCreateHighlight, onUpdateNote, onDeleteHighlight }}
                    />
                ))}
            </div>
        </div>
    );
}

/** A small, lazily painted picture of one page that jumps to it when clicked. */
function PdfThumb({ doc, pageNumber, width, height, onClick }: PageSize & { doc: PdfDocLike; onClick: () => void }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const boxRef = useRef<HTMLButtonElement>(null);
    const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
    // `width`/`height` arrive at the viewer's scale; thumbnails are drawn at THUMB_SCALE.
    const ratio = height / width;

    useEffect(() => {
        if (visible || !boxRef.current) return;
        const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisible(true); io.disconnect(); } }, { rootMargin: '400px 0px' });
        io.observe(boxRef.current);
        return () => io.disconnect();
    }, [visible]);

    useEffect(() => {
        if (!visible) return;
        let cancelled = false;
        (async () => {
            const page = await doc.getPage(pageNumber);
            const viewport = page.getViewport({ scale: THUMB_SCALE });
            let ctx: CanvasRenderingContext2D | null = null;
            try { ctx = canvasRef.current?.getContext('2d') ?? null; } catch { ctx = null; }
            if (!cancelled && ctx && page.render) {
                canvasRef.current!.width = viewport.width;
                canvasRef.current!.height = viewport.height;
                await page.render({ canvasContext: ctx, viewport }).promise;
            }
        })().catch(() => { /* a missing thumbnail still leaves the page number to click */ });
        return () => { cancelled = true; };
    }, [visible, doc, pageNumber]);

    return (
        <button ref={boxRef} data-thumb={pageNumber} onClick={onClick} className="block w-full rounded border border-white/10 bg-white/[0.03] p-1 hover:border-[#00F0FF]/60" aria-label={`Go to page ${pageNumber}`}>
            <canvas ref={canvasRef} className="w-full bg-white" style={{ aspectRatio: `1 / ${ratio}` }} />
            <span className="block pt-1 text-center text-[10px] text-[#A7B0C8]">{pageNumber}</span>
        </button>
    );
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measure(text: string, fontSize: number): number | null {
    if (measureCtx === undefined) {
        try { measureCtx = document.createElement('canvas').getContext('2d'); } catch { measureCtx = null; }
    }
    if (!measureCtx) return null;
    measureCtx.font = `${fontSize}px sans-serif`;
    return measureCtx.measureText(text).width || null;
}

const COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink'];

interface PageProps extends PageSize {
    doc: PdfDocLike;
    scale: number;
    highlights: Highlight[];
    handlers: HighlightHandlers;
}

interface PendingSelection { rects: HighlightDraft['rects']; quote: string; x: number; y: number }

function PdfPage({ doc, pageNumber, width, height, scale, highlights, handlers }: PageProps) {
    const boxRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    // No IntersectionObserver (jsdom, very old browsers): render every page at once.
    const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
    const [spans, setSpans] = useState<TextSpan[] | null>(null);
    // The page's points -> pixels matrix. Highlights are stored in points and can only
    // be drawn, or created, once this is known.
    const [transform, setTransform] = useState<number[] | null>(null);
    const [pending, setPending] = useState<PendingSelection | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const editable = !!handlers.onCreateHighlight;

    useEffect(() => {
        if (visible || !boxRef.current) return;
        const io = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) { setVisible(true); io.disconnect(); }
        }, { rootMargin: '800px 0px' });
        io.observe(boxRef.current);
        return () => io.disconnect();
    }, [visible]);

    useEffect(() => {
        if (!visible) return;
        let cancelled = false;
        (async () => {
            const page = await doc.getPage(pageNumber);
            const viewport = page.getViewport({ scale });
            if (!cancelled) setTransform(viewport.transform);
            let ctx: CanvasRenderingContext2D | null = null;
            try { ctx = canvasRef.current?.getContext('2d') ?? null; } catch { ctx = null; }
            if (ctx && page.render) await page.render({ canvasContext: ctx, viewport }).promise;
            const content = await page.getTextContent();
            if (!cancelled) setSpans(layoutTextItems(content.items, viewport.transform));
        })().catch(() => { if (!cancelled) setSpans([]); });
        return () => { cancelled = true; };
    }, [visible, doc, pageNumber, scale]);

    // A finished selection on this page offers "highlight in <colour>". Only the
    // rectangles that fall on this page count, so a drag across two pages highlights
    // what lies on the page where the mouse was released.
    const onMouseUp = () => {
        if (!editable || !transform || !boxRef.current) return;
        const sel = window.getSelection();
        const quote = sel?.toString().trim() ?? '';
        if (!sel || sel.isCollapsed || !quote || sel.rangeCount === 0) return;
        const box = boxRef.current.getBoundingClientRect();
        const onPage = Array.from(sel.getRangeAt(0).getClientRects()).filter(r => {
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            return cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
        });
        const rects = selectionToPdfRects(onPage, box, transform);
        if (rects.length === 0) return;
        const last = onPage[onPage.length - 1];
        setOpenId(null);
        setPending({ rects, quote: quote.slice(0, 5000), x: last.right - box.left, y: last.bottom - box.top });
    };

    // A plain click on a highlight opens its note.
    const onClick = (e: React.MouseEvent) => {
        if (!transform || !boxRef.current || pending) return;
        if (window.getSelection()?.toString()) return;
        const box = boxRef.current.getBoundingClientRect();
        const hit = highlightAt(highlights, e.clientX - box.left, e.clientY - box.top, transform);
        setOpenId(hit?.id ?? null);
    };

    const create = (color: HighlightColor) => {
        if (!pending) return;
        // The wrapper draws the highlight only once the database confirms it, and says
        // why if it refuses; nothing more to do here than not leave the rejection unhandled.
        void Promise.resolve(handlers.onCreateHighlight?.({ page: pageNumber, rects: pending.rects, quote: pending.quote, color, note: null })).catch(() => {});
        window.getSelection()?.removeAllRanges();
        setPending(null);
    };

    const open = highlights.find(h => h.id === openId) ?? null;

    return (
        <div
            ref={boxRef}
            data-page={pageNumber}
            className="relative mx-auto mb-4 bg-white shadow-lg"
            style={{ width, height }}
            onMouseUp={onMouseUp}
            onClick={onClick}
        >
            <canvas ref={canvasRef} width={width} height={height} className="absolute inset-0" />
            {/* Between the picture and the text, so the text stays selectable on top. */}
            <div data-highlight-layer className="absolute inset-0 pointer-events-none mix-blend-multiply">
                {transform && highlights.flatMap(h => h.rects.map((rect, i) => {
                    const r = pdfRectToScreen(transform, rect);
                    return (
                        <div
                            key={`${h.id}-${i}`}
                            data-highlight={h.id}
                            className="absolute rounded-sm"
                            style={{ left: r.left, top: r.top, width: r.width, height: r.height, background: HIGHLIGHT_FILL[h.color] }}
                        />
                    );
                }))}
            </div>
            <div data-text-layer className="absolute inset-0 overflow-hidden leading-none selection:bg-cyan-400/40">
                {spans?.map((s, i) => {
                    const natural = measure(s.text, s.fontSize);
                    return (
                        <span
                            key={i}
                            className="absolute whitespace-pre text-transparent"
                            style={{
                                left: s.left,
                                top: s.top,
                                fontSize: s.fontSize,
                                transformOrigin: '0 0',
                                // Stretch the browser's glyphs to the PDF's advance width so a
                                // selection covers exactly the text painted on the canvas.
                                transform: natural ? `scaleX(${s.width / natural})` : undefined,
                            }}
                        >
                            {s.text}
                        </span>
                    );
                })}
            </div>

            {pending && (
                <div
                    data-highlight-menu
                    className="absolute z-10 flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1 shadow-xl"
                    style={{ left: Math.min(pending.x, width - 170), top: pending.y + 6 }}
                    onMouseUp={e => e.stopPropagation()}
                    onClick={e => e.stopPropagation()}
                >
                    <span className="pr-1 text-[11px] text-[#A7B0C8]">Highlight</span>
                    {COLORS.map(c => (
                        <button
                            key={c}
                            data-color={c}
                            aria-label={`Highlight ${c}`}
                            onClick={() => create(c)}
                            className="h-4 w-4 rounded-full border border-white/30"
                            style={{ background: HIGHLIGHT_FILL[c].replace('0.35', '0.9') }}
                        />
                    ))}
                    <button aria-label="Cancel" onClick={() => setPending(null)} className="pl-1 text-[11px] text-[#4A5568] hover:text-white">×</button>
                </div>
            )}

            {open && transform && (
                <NoteEditor
                    key={open.id}
                    highlight={open}
                    anchor={pdfRectToScreen(transform, open.rects[open.rects.length - 1])}
                    pageWidth={width}
                    onSave={async note => { await handlers.onUpdateNote?.(open.id, note); setOpenId(null); }}
                    onDelete={async () => { await handlers.onDeleteHighlight?.(open.id); setOpenId(null); }}
                    onClose={() => setOpenId(null)}
                />
            )}
        </div>
    );
}

function NoteEditor({ highlight, anchor, pageWidth, onSave, onDelete, onClose }: {
    highlight: Highlight;
    anchor: { left: number; top: number; width: number; height: number };
    pageWidth: number;
    onSave: (note: string | null) => Promise<void>;
    onDelete: () => Promise<void>;
    onClose: () => void;
}) {
    const [note, setNote] = useState(highlight.note ?? '');
    const [busy, setBusy] = useState<null | 'saving' | 'deleting'>(null);
    // Stays open until the database answers; on a refusal the wrapper shows the reason
    // and the editor keeps the typed note so nothing is lost.
    const attempt = async (kind: 'saving' | 'deleting', action: () => Promise<void>) => {
        setBusy(kind);
        try { await action(); } catch { /* reported by the wrapper; stay open */ } finally { setBusy(null); }
    };
    return (
        <div
            data-note-editor={highlight.id}
            role="dialog"
            aria-label="Highlight note"
            className="absolute z-10 w-64 rounded-lg border border-white/10 bg-[#0B0F17] p-2 shadow-xl"
            style={{ left: Math.min(anchor.left, pageWidth - 264), top: anchor.top + anchor.height + 6 }}
            onMouseUp={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
        >
            <p className="mb-1 line-clamp-2 text-[11px] italic text-[#A7B0C8]">&ldquo;{highlight.quote}&rdquo;</p>
            <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={3}
                maxLength={5000}
                placeholder="Add a note…"
                className="w-full resize-none rounded border border-white/10 bg-black/40 p-1.5 text-xs text-white outline-none focus:border-[#00F0FF]/50"
            />
            <div className="mt-1 flex items-center justify-between">
                <button onClick={() => attempt('deleting', onDelete)} disabled={!!busy} className="text-[11px] text-red-400 hover:text-red-300 disabled:opacity-50">{busy === 'deleting' ? 'Deleting…' : 'Delete highlight'}</button>
                <div className="flex gap-2">
                    <button onClick={onClose} className="text-[11px] text-[#4A5568] hover:text-white">Cancel</button>
                    <button onClick={() => attempt('saving', () => onSave(note))} disabled={!!busy} className="rounded bg-[#00F0FF]/20 px-2 py-0.5 text-[11px] text-[#00F0FF] hover:bg-[#00F0FF]/30 disabled:opacity-50">{busy === 'saving' ? 'Saving…' : 'Save note'}</button>
                </div>
            </div>
        </div>
    );
}
