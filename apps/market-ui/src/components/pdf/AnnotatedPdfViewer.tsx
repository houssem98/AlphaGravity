// PA-4 · the viewer with persistence: one document's highlights loaded from
// document_annotations and every create / note edit / delete written back.
//
// PdfViewer stays storage-free so its tests need no database; this wrapper is the
// only place that knows highlights live in Supabase. A failed save is shown and the
// highlight is not drawn — drawing one the database refused would be a highlight
// that silently vanishes on the next reload.
import { useCallback, useEffect, useState } from 'react';
import PdfViewer from './PdfViewer';
import type { Highlight, HighlightDraft } from './pdfHighlight';
import * as store from '../../services/annotationStore';

type Store = Pick<typeof store, 'listHighlights' | 'createHighlight' | 'updateHighlightNote' | 'deleteHighlight'>;

interface Props {
    documentId: string;
    data: Uint8Array;
    /** Injected in tests; the real one talks to Supabase. */
    annotationStore?: Store;
    loadDocument?: Parameters<typeof PdfViewer>[0]['loadDocument'];
}

export default function AnnotatedPdfViewer({ documentId, data, annotationStore = store, loadDocument }: Props) {
    const [highlights, setHighlights] = useState<Highlight[]>([]);
    const [problem, setProblem] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setProblem(null);
        annotationStore.listHighlights(documentId)
            .then(rows => { if (!cancelled) setHighlights(rows); })
            .catch(err => { if (!cancelled) setProblem(`Highlights could not be loaded: ${err.message}`); });
        return () => { cancelled = true; };
    }, [documentId, annotationStore]);

    const run = useCallback(async (what: string, action: () => Promise<void>) => {
        setProblem(null);
        try {
            await action();
        } catch (err) {
            setProblem(`${what} failed: ${err instanceof Error ? err.message : String(err)}`);
            // Rethrown so the note editor stays open with the user's text still in it.
            throw err;
        }
    }, []);

    const onCreateHighlight = (draft: HighlightDraft) => run('Saving the highlight', async () => {
        const saved = await annotationStore.createHighlight(documentId, draft);
        setHighlights(prev => [...prev, saved]);
    });

    const onUpdateNote = (id: string, note: string | null) => run('Saving the note', async () => {
        await annotationStore.updateHighlightNote(id, note);
        setHighlights(prev => prev.map(h => (h.id === id ? { ...h, note: note && note.trim() ? note : null } : h)));
    });

    const onDeleteHighlight = (id: string) => run('Deleting the highlight', async () => {
        await annotationStore.deleteHighlight(id);
        setHighlights(prev => prev.filter(h => h.id !== id));
    });

    return (
        <div className="flex h-full flex-col">
            {problem && <p role="alert" data-annotation-problem className="px-4 py-2 text-xs text-red-400 bg-red-500/10">{problem}</p>}
            <div className="min-h-0 flex-1">
                <PdfViewer
                    data={data}
                    loadDocument={loadDocument}
                    highlights={highlights}
                    onCreateHighlight={onCreateHighlight}
                    onUpdateNote={onUpdateNote}
                    onDeleteHighlight={onDeleteHighlight}
                />
            </div>
        </div>
    );
}
