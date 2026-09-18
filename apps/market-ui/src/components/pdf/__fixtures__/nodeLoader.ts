// Test-only: open a PDF with pdf.js's Node ("legacy") build.
//
// The browser build needs DOMMatrix, which jsdom lacks; the legacy build fills it
// in through @napi-rs/canvas, which pdf.js already installs as its own optional
// dependency. Its worker must be a file: URL, because jsdom turns a relative URL
// into http:. Shared by every viewer test so the workaround lives in one place.
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { LoadDocument, PdfDocLike } from '../PdfViewer';

const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

export const nodeLoader: LoadDocument = async (data) => {
    const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(PDFJS_DIR, 'legacy/build/pdf.worker.mjs')).href;
    return pdfjs.getDocument({
        data,
        disableFontFace: true,
        standardFontDataUrl: pathToFileURL(join(PDFJS_DIR, 'standard_fonts/')).href,
    }).promise as Promise<PdfDocLike>;
};
