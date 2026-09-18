-- 0008 · PA-2 · keep uploaded PDFs, readable only by the user who uploaded them.
--
-- NOT APPLIED. This changes the one Supabase project that production and local
-- development share (docs/PDF_ANNOTATION_ROADMAP.md §10 E-DDL), so it is applied
-- only after the user approves this exact file.
--
-- Why it exists: /v1/documents/ingest indexes an upload and discards the original,
-- so there are no bytes for a viewer to render. The browser will upload the PDF
-- here with the signed-in user's token; no new API route (the Vercel cap is 12/12).

-- A private bucket. 50 MB matches MAX_UPLOAD_SIZE in
-- services/gravity-api/app/api/routes/documents.py, so nothing the ingest route
-- accepts is refused here. PDF only: DOCX/TXT/HTML are indexed but never rendered.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

-- Objects are stored at {user_id}/{document_id}.pdf. The first path segment is the
-- owner, and every policy checks it against the caller's own id. There is no
-- policy for `anon`, so a signed-out request gets nothing; the service role
-- bypasses RLS as it always does, which is how the probe measures storage size.
create policy "documents: owner reads"
    on storage.objects for select to authenticated
    using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "documents: owner uploads"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "documents: owner replaces"
    on storage.objects for update to authenticated
    using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "documents: owner deletes"
    on storage.objects for delete to authenticated
    using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
