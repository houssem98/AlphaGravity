// PA-4 · highlights and notes, stored in public.document_annotations (0009).
//
// Every call runs as the signed-in user through the Supabase client, so row-level
// security — not this file — is what keeps one user's highlights from another:
// user_id defaults to auth.uid() on insert and every policy checks it. The probe's
// R3 proves that live with a second account; this file only shapes the rows.
import { supabase } from './supabase';
import type { Highlight, HighlightDraft } from '../components/pdf/pdfHighlight';

const TABLE = 'document_annotations';
const COLUMNS = 'id, page, rects, quote, color, note';

type Row = { id: string; page: number; rects: Highlight['rects']; quote: string; color: Highlight['color']; note: string | null };

const toHighlight = (r: Row): Highlight => ({ id: r.id, page: r.page, rects: r.rects, quote: r.quote, color: r.color, note: r.note });

export async function listHighlights(documentId: string): Promise<Highlight[]> {
    const { data, error } = await supabase
        .from(TABLE)
        .select(COLUMNS)
        .eq('document_id', documentId)
        .order('page', { ascending: true })
        .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data as Row[] ?? []).map(toHighlight);
}

export async function createHighlight(documentId: string, draft: HighlightDraft): Promise<Highlight> {
    const { data, error } = await supabase
        .from(TABLE)
        .insert({ document_id: documentId, ...draft })
        .select(COLUMNS)
        .single();
    if (error) throw new Error(error.message);
    return toHighlight(data as Row);
}

export async function updateHighlightNote(id: string, note: string | null): Promise<void> {
    const { error } = await supabase
        .from(TABLE)
        .update({ note: note && note.trim() ? note : null, updated_at: new Date().toISOString() })
        .eq('id', id);
    if (error) throw new Error(error.message);
}

export async function deleteHighlight(id: string): Promise<void> {
    const { error } = await supabase.from(TABLE).delete().eq('id', id);
    if (error) throw new Error(error.message);
}
