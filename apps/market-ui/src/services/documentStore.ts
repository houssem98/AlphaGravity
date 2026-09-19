// PA-2 · keep the original PDF so it can be opened again later.
//
// /v1/documents/ingest indexes an upload and discards the file, so without this a
// document can only be viewed in the session that uploaded it. The browser stores
// the PDF in the private `documents` bucket with the signed-in user's own token —
// no new API route (Vercel is at 12/12) — under {user_id}/{document_id}.pdf, which
// is exactly the path the bucket's policies check (supabase/migrations/0008).
import { supabase, getCurrentUserId } from './supabase';

export const DOCUMENTS_BUCKET = 'documents';

export const storedPdfPath = (userId: string, documentId: string) => `${userId}/${documentId}.pdf`;

export type StoreResult =
    | { stored: true; path: string }
    | { stored: false; reason: string };

/**
 * Store the original after a successful ingest. Never throws: a failed copy must
 * not turn a successful ingest into an error, so it reports why instead and the
 * caller shows it.
 */
export async function storeOriginalPdf(file: File, documentId: string): Promise<StoreResult> {
    if (file.type !== 'application/pdf') return { stored: false, reason: 'only PDFs are kept' };
    const userId = getCurrentUserId();
    if (!userId) return { stored: false, reason: 'not signed in' };
    const path = storedPdfPath(userId, documentId);
    const { error } = await supabase.storage.from(DOCUMENTS_BUCKET).upload(path, file, {
        contentType: 'application/pdf',
        upsert: true,
    });
    return error ? { stored: false, reason: error.message } : { stored: true, path };
}

/** The stored original, or null when there is none — e.g. uploaded before PA-2. */
export async function loadStoredPdf(documentId: string): Promise<Uint8Array | null> {
    const userId = getCurrentUserId();
    if (!userId) return null;
    const { data, error } = await supabase.storage.from(DOCUMENTS_BUCKET).download(storedPdfPath(userId, documentId));
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
}
