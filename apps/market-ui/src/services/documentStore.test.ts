// PA-2 · keeping the original PDF. The live behaviour — a real owner round-trip and
// a second user denied — is graded by scripts/annotation-probe.mjs (R2, R3) against
// the actual bucket. This pins the client's side of the contract: the path the
// bucket policies check, what is skipped, and that a failed copy never throws.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const upload = vi.fn();
const download = vi.fn();
let userId: string | null = 'user-1';

vi.mock('./supabase', () => ({
    supabase: { storage: { from: (bucket: string) => ({ upload: (...a: unknown[]) => upload(bucket, ...a), download: (...a: unknown[]) => download(bucket, ...a) }) } },
    getCurrentUserId: () => userId,
}));

const { storeOriginalPdf, loadStoredPdf, storedPdfPath, DOCUMENTS_BUCKET } = await import('./documentStore');

const pdf = new File([new Uint8Array([37, 80, 68, 70])], 'q3.pdf', { type: 'application/pdf' });

beforeEach(() => {
    upload.mockReset().mockResolvedValue({ error: null });
    download.mockReset();
    userId = 'user-1';
});

describe('storeOriginalPdf', () => {
    it('writes to {user_id}/{document_id}.pdf in the documents bucket — the path its policies check', async () => {
        const result = await storeOriginalPdf(pdf, 'doc-9');

        expect(result).toEqual({ stored: true, path: 'user-1/doc-9.pdf' });
        expect(upload).toHaveBeenCalledWith(DOCUMENTS_BUCKET, 'user-1/doc-9.pdf', pdf, { contentType: 'application/pdf', upsert: true });
        expect(storedPdfPath('u', 'd')).toBe('u/d.pdf');
    });

    it('skips non-PDFs without calling storage, since only PDFs are ever rendered', async () => {
        const docx = new File(['x'], 'a.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        expect(await storeOriginalPdf(docx, 'doc-9')).toEqual({ stored: false, reason: 'only PDFs are kept' });
        expect(upload).not.toHaveBeenCalled();
    });

    it('does not attempt an anonymous upload when nobody is signed in', async () => {
        userId = null;
        expect(await storeOriginalPdf(pdf, 'doc-9')).toEqual({ stored: false, reason: 'not signed in' });
        expect(upload).not.toHaveBeenCalled();
    });

    it('reports a storage failure instead of throwing, so a good ingest never turns into an error', async () => {
        upload.mockResolvedValue({ error: { message: 'new row violates row-level security policy' } });
        expect(await storeOriginalPdf(pdf, 'doc-9')).toEqual({ stored: false, reason: 'new row violates row-level security policy' });
    });
});

describe('loadStoredPdf', () => {
    it('returns the stored bytes for the signed-in user\'s own path', async () => {
        download.mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
        const bytes = await loadStoredPdf('doc-9');

        expect(download).toHaveBeenCalledWith(DOCUMENTS_BUCKET, 'user-1/doc-9.pdf');
        expect(Array.from(bytes!)).toEqual([1, 2, 3]);
    });

    it('returns null when there is no stored copy, e.g. a document uploaded before PA-2', async () => {
        download.mockResolvedValue({ data: null, error: { message: 'Object not found' } });
        expect(await loadStoredPdf('old-doc')).toBeNull();
    });

    it('returns null when signed out, without asking storage', async () => {
        userId = null;
        expect(await loadStoredPdf('doc-9')).toBeNull();
        expect(download).not.toHaveBeenCalled();
    });
});
