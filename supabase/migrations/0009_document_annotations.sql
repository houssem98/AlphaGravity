-- 0009 · PA-4 · highlights and notes on uploaded PDFs, readable only by their author.
--
-- NOT APPLIED. Same shared-project rule as 0008 (docs/PDF_ANNOTATION_ROADMAP.md §10
-- E-DDL): applied only after the user approves this exact file.
--
-- A highlight is stored in PDF user-space points, never in screen pixels: the
-- same highlight must land on the same words at any zoom and on any screen, so
-- the viewer converts pixels -> points on save and points -> pixels on draw
-- (apps/market-ui/src/components/pdf/pdfTextLayout.ts).

create table if not exists public.document_annotations (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
    -- The id /v1/documents/ingest returns; the stored PDF is {user_id}/{document_id}.pdf.
    document_id text not null,
    page        integer not null check (page >= 1),
    -- One highlight can span several lines, so several rectangles:
    -- [[x0, y0, x1, y1], ...] in PDF points, x0 < x1 and y0 < y1.
    rects       jsonb not null check (jsonb_typeof(rects) = 'array' and jsonb_array_length(rects) between 1 and 200),
    -- The selected text, kept so a highlight still means something if the page is
    -- re-rendered differently, and so "answer from my highlights" can read it.
    quote       text not null check (char_length(quote) between 1 and 5000),
    color       text not null default 'yellow' check (color in ('yellow', 'green', 'blue', 'pink')),
    note        text check (note is null or char_length(note) <= 5000),
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create index if not exists document_annotations_owner_doc
    on public.document_annotations (user_id, document_id, page);

alter table public.document_annotations enable row level security;

-- Owner-only in every direction. There is no policy for `anon`, and none that
-- reads across users: sharing with a team is a later, separate decision.
create policy "annotations: owner reads"
    on public.document_annotations for select to authenticated
    using (user_id = auth.uid());

create policy "annotations: owner creates"
    on public.document_annotations for insert to authenticated
    with check (user_id = auth.uid());

create policy "annotations: owner edits"
    on public.document_annotations for update to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "annotations: owner deletes"
    on public.document_annotations for delete to authenticated
    using (user_id = auth.uid());
