// PA-3 · a PDF viewer on the pdfjs-dist 6 we already ship — no new dependency.
//
// Each page is a canvas (the picture) under a layer of transparent, selectable
// spans (the text). Both are produced only when the page scrolls near the viewport,
// so opening a 300-page filing does not parse 300 pages up front. The text layer is
// our own (pdfTextLayout.ts), because pdf.js's TextLayer cannot run under jsdom and
// PA-4's highlights need its geometry in plain numbers.
import { useEffect, useRef, useState } from 'react';
import { layoutTextItems, type TextItemLike, type TextSpan } from './pdfTextLayout';

export interface PdfPageLike {
    getViewport(opts: { scale: number }): { width: number; height: number; transform: number[] };
    getTextContent(): Promise<{ items: TextItemLike[] }>;
    render?(opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
}

export interface PdfDocLike {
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
    /** Injected in tests, where the Node build of pdf.js stands in for the browser one. */
    loadDocument?: LoadDocument;
}

interface PageSize { pageNumber: number; width: number; height: number }

export default function PdfViewer({ data, scale = 1.5, loadDocument = loadWithPdfjs }: Props) {
    const [doc, setDoc] = useState<PdfDocLike | null>(null);
    const [sizes, setSizes] = useState<PageSize[]>([]);
    const [error, setError] = useState<string | null>(null);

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
                if (!cancelled) { setDoc(loaded); setSizes(pages); }
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            }
        })();
        return () => { cancelled = true; void loaded?.destroy?.(); };
    }, [data, scale, loadDocument]);

    if (error) return <p className="p-6 text-sm text-red-400" data-pdf-error>Could not open this PDF: {error}</p>;
    if (!doc) return <p className="p-6 text-sm text-[#A7B0C8]">Opening PDF…</p>;

    return (
        <div data-pdf-viewer className="py-4">
            {sizes.map(size => <PdfPage key={size.pageNumber} doc={doc} scale={scale} {...size} />)}
        </div>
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

function PdfPage({ doc, pageNumber, width, height, scale }: PageSize & { doc: PdfDocLike; scale: number }) {
    const boxRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    // No IntersectionObserver (jsdom, very old browsers): render every page at once.
    const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
    const [spans, setSpans] = useState<TextSpan[] | null>(null);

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
            let ctx: CanvasRenderingContext2D | null = null;
            try { ctx = canvasRef.current?.getContext('2d') ?? null; } catch { ctx = null; }
            if (ctx && page.render) await page.render({ canvasContext: ctx, viewport }).promise;
            const content = await page.getTextContent();
            if (!cancelled) setSpans(layoutTextItems(content.items, viewport.transform));
        })().catch(() => { if (!cancelled) setSpans([]); });
        return () => { cancelled = true; };
    }, [visible, doc, pageNumber, scale]);

    return (
        <div ref={boxRef} data-page={pageNumber} className="relative mx-auto mb-4 bg-white shadow-lg" style={{ width, height }}>
            <canvas ref={canvasRef} width={width} height={height} className="absolute inset-0" />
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
        </div>
    );
}
