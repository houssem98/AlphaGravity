# PDF Annotation Roadmap

Ledger for the loop that brings Xournal++'s one finance-relevant feature — select
text in a PDF, highlight it, attach a note — into AlphaGravity. Task IDs `PA-n`.
Contract: `docs/LOOP_CONVENTIONS.md`. Start it with `/loop /pdf-annotation`.

Scope is **uploaded PDFs only**. Filings and annotated-PDF export are named gaps in
§5, not tasks, and §3 says why.

## 1. Measured truth — 2026-09-18

Measured on this machine, not recalled.

**Xournal++ gives ideas, not code.** It is C++ on GTK3 (15.4k stars), a desktop
program with no browser build, licensed **GPL-2.0**. `market-ui`'s JavaScript is
shipped to users' browsers, which is distribution, so copying its code in would put
`market-ui` under the GPL. Of its feature list, stylus pressure, LaTeX, compass and
set-square, audio notes, paper backgrounds and Lua plugins do not fit a research
product. Text-selection highlighting, notes, and a page sidebar do.

**What we have:**

- `pdfjs-dist ^6.1.200` is in `apps/market-ui/package.json` but used **only** in
  `apps/market-ui/src/services/pdfPostRenderQa.ts` (lines 102–109) to extract text
  from our own generated reports. Nothing in the app displays a PDF.
- `apps/market-ui/src/pages/DocumentsPage.tsx` accepts `.pdf,.docx,.txt,.html`
  (line 172) and posts to `${GRAVITY_API}/v1/documents/ingest` (line 76).
- **The original file is discarded.** `services/gravity-api/app/api/routes/documents.py`
  lines 170–261 read the upload, call `ingest_bytes`, and return — no storage write.
  A search of `app/ingestion/` for storage, bucket, upload or save found only a
  text-truncation comment. `market-ui` has no `storage.from(...).upload` anywhere.
  **There are no original bytes to render**, which is why PA-2 exists.
- Supabase Storage already works server-side in this repo (the TN blob cache and the
  Dexter journal call `/storage/v1`), so a bucket is a known pattern, not new infra.
- `apps/market-ui/src/components/company/FilingsTab.tsx` is 23 lines: a list of rows
  linking out. Filings cannot be read in-app today.
- `apps/market-ui/api` holds **12 functions** — the Vercel Hobby cap.

## 2. Anchors

| Piece | Lands in |
|---|---|
| Keep the original | `DocumentsPage.tsx` upload path → private bucket `documents` |
| Viewer | new component on `pdfjs-dist` 6 (render + text layer) |
| Highlights | table `document_annotations`, read and written with the user's JWT |
| Gate | the probe, written by PA-1 |

## 3. Doctrine

1. **Ideas, not code.** Xournal++ is GPL-2.0; no line of it enters this repo.
2. **No new npm dependency without approval.** `pdfjs-dist` 6 renders pages and a
   text layer, which is all highlighting needs. `react-pdf-highlighter` would do it
   faster but bundles its own pdf.js, shipping two copies to every user. `pdf-lib`
   (for export) is why export is a gap, not a task.
3. **Owner-only, and proven.** Files and highlights belong to one user. Row-level
   security on the bucket and the table, and R3 must show a second user denied.
4. **No new API route.** The Vercel cap is 12 and we are at 12. The browser talks to
   Supabase directly with the signed-in user's token.
5. **Uploaded PDFs only.** Filings are HTML and are not readable in-app yet; that is
   a different technique (text-quote anchors over HTML) and a separate roadmap.

## 4. Budget and resource caps

- **7 tasks**, **20 iterations**, **$0** of LLM spend (nothing here calls a model).
- Supabase Storage: print bucket usage each writing iteration; **halt at 500 MB**
  (free tier is 1 GB). Database stays under the existing 450 MB ceiling.

## 5. Gaps

- **G1** — uploaded originals are discarded; nothing exists to render.
- **G2** — no PDF viewer anywhere in the app.
- **G3** — no place to store a highlight or a note.
- **G4** — filings cannot be read in-app, so they cannot be annotated. Out of scope (§3.5).
- **G5** — no export of an annotated PDF. Out of scope: needs `pdf-lib` (§3.2).

## 6. Acceptance rows

All owned by the probe PA-1 writes, unless noted.

| Row | Assertion |
|---|---|
| R1 | the probe runs end to end and exits non-zero on any failing row |
| R2 | after an upload, the owner can fetch the original PDF bytes back, byte-identical (sha256 match) |
| R3 | a second signed-in user gets nothing back for the first user's file and annotations — no bytes, 0 rows |
| R4 | the viewer renders every page of the fixture PDF, each with a text layer whose text contains a known phrase |
| R5 | a highlight with a note survives a reload at the same page and the same coordinates, to within 1 PDF point |
| R6 | `apps/market-ui/api` holds ≤12 functions and `package.json` gains no dependency beyond the approved list |
| R7 | full `market-ui` vitest suite green and `tsc -p tsconfig.app.json` clean |
| R8 | storage used printed each writing iteration, ≤ the §4 cap |

## 7. Task ledger

- [x] **PA-1 · The gate. Write the probe — one assertion per §6 row, non-zero exit on any failure, rows owned by an open task report KNOWN instead of failing (the `reach-probe` pattern). Until it exists, writing it IS the task. `review: auto`. Rows R1, R6, R7, R8. ceiling: 3**
- [x] **PA-2 · Keep the original. The upload path in `DocumentsPage.tsx` also stores the file in a private Supabase bucket `documents` under `{user_id}/{document_id}.pdf`, with storage policies that let only the owner read it. Creating the bucket and its policies changes the shared production project, so the migration is written and applied only after the user approves the SQL. `review: human`. Rows R2, R3, R8. ceiling: 3**
- [x] **PA-3 · Viewer. A PDF viewer on `pdfjs-dist` 6 — pages rendered lazily with a text layer — opened from the Documents list. No new dependency. `review: auto`. Rows R4, R6, R7. ceiling: 4**
- [x] **PA-4 · Highlight and note. Selecting text creates a highlight; its screen rectangles are converted to PDF coordinates and saved with the quoted text, colour and an optional note to `document_annotations`, owner-only by row-level security, then redrawn on load. The table is the same shared-project change as PA-2 and needs the same approval. `review: human`. Rows R3, R5, R7. ceiling: 4**
- [x] **PA-5 · Page sidebar. Thumbnails with click-to-jump, plus the PDF's own outline when it has one. `review: auto`. Rows R4, R7. ceiling: 3**
- [x] **PA-6 · End to end. A browser test uploads a fixture PDF, highlights a phrase, reloads, and finds the highlight in place; a second test signs in as another user and finds nothing. `review: auto`. Rows R2, R3, R5. ceiling: 3**
- [x] **PA-7 · Sweep. Run the probe and the full suite once, record every §6 row's final state and the §4 readings, and say plainly which of §5 G1–G5 remain open. `review: auto`. Rows R1–R8. ceiling: 2**

## 8. Progress log

Grammar, one line per iteration: `- PA-n · iter k · R1 green, R4 red · <measured numbers>  [· fail: <mode>]`.
`iter k` counts iterations **of that task**, not of the loop. Escalations: `- ESCALATION · PA-n · <what was asked, what came back>`.

- PA-7 · iter 1 · R1 green, R2 green, R3 green, R4 green, R5 green, R6 green, R7 green, R8 green · **the sweep ran and every §6 row is green: probe exit 0, 9 green, 0 known-open, 0 fatal**, plus the browser test **2 of 2 in 47.6s**. Final readings — **R1** 8 rows executed · **R2** owner upload → download HTTP 200, sha256 `ea3cfe0fbeba4971` on both sides · **R3** second account: **HTTP 400 and 0 bytes** for the file, **0 rows by owner, 0 by id, 0 edited** for the highlights · **R4** 20 viewer tests · **R5** 24 annotation tests plus the live round-trip at **0.000 pt drift**, note kept · **R6** 12/12 Vercel functions, 83 dependencies, **0 unapproved** · **R7** full suite **1,625 passed, 10 skipped, `tsc` 0 errors** · **R8** bucket `documents` **0.0 MB of 500** — the browser test deletes what it creates. **Gaps, plainly: G1 closed** (originals kept in the private bucket; ingest used to discard them). **G2 closed** (a viewer exists; the real-browser screenshot shows pdf.js painting pages and thumbnails, which jsdom could never prove). **G3 closed** (highlights and notes persist, owner-only, proven live against a second account). **G4 open, and deliberately out of scope** (§3.5): filings are HTML and still cannot be read in-app, so they cannot be annotated — a separate roadmap, and the more valuable one, since filings are what users actually read. **G5 open** (§3.2): no export of an annotated PDF, which needs `pdf-lib` (E-DEP). **Two production bugs were fixed on the way**, both pre-existing and both on this page: the API base was hard-coded to localhost, and no request carried a token while both routes require one. **Not deployed — see the escalation below.** Budget: **7 tasks, 10 of 20 iterations, $0.00 of $0.00 LLM spend** (nothing here calls a model). **§9 TARGET fired:** no `[ ]` remains and this sweep ran with the probe exiting 0.
- **ESCALATION · PA-7 · shipping this to production is one command, and one judgement that is yours.** `docs/LOOP_CONVENTIONS.md` §4 pre-authorises `vercel --prod` on `market-ui`, and the working tree is no longer shared — the report-editor loop finished at `fa9cd06`. But the Documents page is served by gravity-api, and **prod still runs the 2026-07-07 image whose `GET /v1/documents` answers 500**, with Fly deploys blocked on the overdue invoice. So a deploy today ships a working upload, viewer, highlights and notes on a page **whose document list stays empty until the backend is redeployed**; a user would upload, view and highlight in that session, and find the list broken. Recommendation: **pay the Fly invoice and deploy gravity-api first, then `vercel --prod`** — or deploy the UI now knowingly, since the upload-then-view path works end to end without the list. Not taken either way.
- PA-6 · iter 1 · R2 green, R3 green, R5 green · fail: note-editor-closed-before-save-confirmed · `e2e/pdfAnnotation.spec.ts`, **2 of 2 passed in real Chromium in 31.6s** against a local dev server (prod does not have this code). **Real:** signing in through `/auth` as the probe accounts, storing the original in the `documents` bucket, pdf.js painting the canvas, a **mouse drag** selecting the heading, the highlight saved to `document_annotations`, **two full page reloads**, and the second account. **Stubbed, and only these:** gravity-api's `POST /v1/documents/ingest` and `GET /v1/documents` — prod runs the 2026-07-07 image whose list route answers 500, Fly deploys are blocked, and a real ingest would file the probe PDF into the shared search corpus; the feature needs nothing from either but a document id. Measured: after a full reload the highlight's box moved **less than 1 px on every edge**; it starts **within 6 px** of the text it was made from; the second account gets **"No stored copy"** and no viewer. The screenshot confirms what jsdom never could — the canvas is painted, the sidebar thumbnails are painted, and the yellow highlight sits on the heading with its note restored. **The browser test caught a real bug on its first run:** the note editor closed the instant Save was clicked, before the database answered, so the reload that followed aborted the save in flight and the note was lost with nothing said — and the same would happen to a user who closes the tab right after saving. Reproduced directly against the table first to rule out the database: an owner `PATCH` returned **HTTP 200 and read back** correctly. Fixed in the client: the editor now shows "Saving…", closes **only once the save is confirmed**, and on a refusal stays open with the typed text while the wrapper says why; delete behaves the same. A new unit test drives a save that is first refused then accepted and asserts the editor stays open, then closes. Its first run also left the gate honest about a cosmetic point: the drawn highlight ends just short of the final "1", because the test's drag stops 2 px inside the text. Unit PDF tests **33 passed**; R4 **20**, R5 **24 plus the live round-trip at 0.000 pt**; full suite **1,625 passed**, `tsc` 0 errors; probe **9 green, 0 fatal**; bucket back to **0.0 MB**, so the test cleans up after itself. Command: `E2E_BASE_URL=http://localhost:5173 npx playwright test e2e/pdfAnnotation.spec.ts --project=chromium`. Spend $0.00
- PA-4 · iter 2 · R5 green, R3 green, R7 green · fail: line-merge-split-on-subpixel-top · the table existed after PA-2's approval, so this iteration built the rest. **Select text → a colour menu (yellow, green, blue, pink) appears beside the selection → the highlight is saved and drawn; click a highlight → its note opens to edit or delete.** `pdfHighlight.ts` turns the browser's per-span selection boxes into merged per-line boxes in PDF points (capped at the table's 200), and hit-tests a click against stored highlights; highlights draw in a layer between the canvas and the text, so text stays selectable on top. `annotationStore.ts` reads and writes `document_annotations` as the signed-in user and **never sends a `user_id`** — the database sets it from `auth.uid()`, so the client cannot claim someone else's row. `AnnotatedPdfViewer.tsx` loads a document's highlights and **only draws or removes one after the database confirms it**, showing the refusal otherwise; the Documents page opens it whenever the document id is known. **The tests caught a real bug in my own merge:** sorting boxes by exact `top` interleaved spans whose tops differ by 0.2 px, so one selected sentence was stored as two boxes — and the merge never moved a box's left edge, so one of them started in the wrong place. Lines are now grouped with a tolerance first, then merged left to right. **18 new tests** across three files (8 geometry, 6 component, 4 store), all passing; R5 now runs **23 annotation tests plus the live round-trip — drift 0.000 pt, note kept**; R4 runs **19** viewer tests; full suite **1,624 passed**, `tsc` 0 errors; probe **9 green, 0 fatal**; gate-guard clean. **Not graded here, on purpose:** making a *new* selection needs real layout — jsdom reports every element at (0, 0) and no text geometry — so selection-to-save is PA-6's browser test, not something this iteration can honestly claim. Spend $0.00
- PA-2 · iter 2 · R2 green, R3 green, R8 green · **approved by the user on 2026-09-19 ("go ahead" to the three-part request) and applied.** Pre-check read-only first: one bucket (`market-data`), no `document_annotations`, no storage policies. Both migration files were byte-identical to the committed ones the user was shown (sha256 `a7420fc6df93f5ca`, `63eb30bce69dc338`). Applied `documents_bucket` and `document_annotations` through the Supabase migration API, then **verified in the database rather than trusting the success flag**: bucket `documents` public=false, 52,428,800-byte limit, `application/pdf` only; **8 policies, every one `to authenticated`**; `document_annotations` rowsecurity=true. Two dedicated accounts created through the admin API — `pdf-annotation-probe-a@example.com` and `…-b@example.com`, `email_confirm: true`, random 24-byte passwords written only to the git-ignored root `.env` as `PA_PROBE_*`, never printed. They are deliberately **not** the Playwright e2e user, so a probe run can never leave highlights in the account the UI tests sign in as. **Live results, all green: R2** owner upload → download **HTTP 200, sha256 `ea3cfe0fbeba4971` both sides**; **R3·file** the second user gets **HTTP 400, 0 bytes**; **R3·notes** 0 by owner, 0 by id, 0 edits; **R5** live round-trip drift **0.000 pt**, note kept. **The gate got stronger again before it could pass:** R3·notes asked "does B see 0 of A's highlights", which is vacuous when A has none — it now creates a highlight as A, requires B to miss it by owner *and* by id, requires B's attempted edit to change 0 rows, then deletes it. **Client:** `services/documentStore.ts` stores the PDF after a successful ingest at `{user_id}/{document_id}.pdf` — the exact path the policies check — and never throws, so a failed copy shows "not kept for later viewing" beside an ingest that still succeeded; every row in the documents list now has **View**, which fetches the stored original or says plainly that documents uploaded before this change have none. **7 new tests, 7 passed.** **Two pre-existing production bugs found on the way, both fixed, both on the page this feature lives in:** `DocumentsPage.tsx` hard-coded `GRAVITY_API = 'http://localhost:8000'`, so in production the page called the visitor's own machine; and it sent **no token** on either request, while both routes require auth — measured on prod: **ingest without a token → HTTP 401**, list → HTTP 500, and **the same ingest with the Supabase session token reached the "Empty file" check (HTTP 400)**, proving the token is accepted by the July image prod still runs. The test used an empty file so nothing was ingested into the shared corpus. It now reads `VITE_GRAVITY_API_URL` like every other caller and sends the session token. Full suite **1,606 passed** (another session's merged work included), `tsc` 0 errors, probe **9 green, 0 known-open, 0 fatal**. Spend $0.00
- **ESCALATION · PA-6 · every remaining task is blocked on the same three approvals, so the loop pauses instead of polling.** PA-2 needs `0008` applied and two test accounts; PA-4 needs `0009`; PA-6's browser test uploads, highlights and reloads, so it needs both; PA-7 needs everything above. `docs/LOOP_CONVENTIONS.md` §6 allows a 3600s heartbeat when all tasks are blocked, but each wake would spend ~2 minutes of gate to re-confirm a block that only a user reply lifts — and that reply arrives in-session anyway. Paused with 3 of 7 closed, 6 of 20 iterations used, $0.00 spent. **To resume:** approve `0008` + `0009` and the test accounts (or supply credentials), then `/loop /pdf-annotation`
- PA-5 · iter 1 · R4 green, R7 green · taken ahead of PA-2 and PA-4, both still waiting on approval. **Built:** a sidebar beside the pages — the PDF's own table of contents on top when it has one, then one lazily painted thumbnail per page; clicking either scrolls the page pane to that page. The pages and the sidebar now scroll independently, so the modal in `DocumentsPage.tsx` stopped scrolling itself. `pdfOutline.ts` flattens pdf.js outline items to `{title, pageNumber, depth}` — explicit destinations resolve through `getPageIndex`, named ones through `getDestination` first — and **an entry whose destination cannot be resolved is kept and shown disabled rather than dropped**, because a heading the author wrote is information even when its link is broken. A failing outline can never block the pages: it resolves to an empty list. **Measured before building:** a second fixture, `__fixtures__/outline.pdf` (4 pages, **4,044 bytes**, sha256 `a561f8e416b37b4f`), generated with bookmarks Summary / Revenue / Risks / Appendix; pdf.js returns all four as **explicit** destinations at page indexes **0, 1, 2, 3**. **7 new tests, 7 passed:** the four entries read back in order and map to pages 1–4; clicking "Risks" then thumbnail 2 scrolls to pages **3 then 2**; a PDF with no outline renders **3 thumbnails and no contents block**; and the resolver handles a named destination (index 4 → page 5), keeps a broken entry as `pageNumber: null`, flattens nesting with depth, and returns nothing for no outline. The Node-pdf.js loader both viewer tests need moved into `__fixtures__/nodeLoader.ts`, so the workaround lives in one place. PDF tests **18 passed**; R4 now runs **13 tests across both viewer files**; full suite **1,590 passed** (1,583 + 7), `tsc` 0 errors; probe **5 green, 4 known-open, 0 fatal**; gate-guard clean. Thumbnail *pixels* are not graded here — jsdom cannot paint — that is PA-6's real-browser check. Spend $0.00
- **ESCALATION · PA-4 · a third approval joins the two pending for PA-2: apply `supabase/migrations/0009_document_annotations.sql`.** One new table, `public.document_annotations` — `user_id` defaults to `auth.uid()` and cascades on account deletion, `document_id`, `page ≥ 1`, `rects` as a JSON array of 1–200 rectangles in PDF points, `quote` up to 5,000 characters, `color` limited to yellow/green/blue/pink, an optional `note` up to 5,000 characters, and an index on `(user_id, document_id, page)`. Row-level security is on, with four owner-only policies for select, insert, update and delete, and **no policy for `anon` and none that reads across users** — sharing with a team is a later, separate decision. It touches no existing table. The same two test accounts PA-2 needs also unlock R5 and R3's annotation half
- PA-4 · iter 1 · R5 red, R3 red · fail: awaiting-ddl-approval · **the gate got stronger before the work it grades.** R5 used to go green whenever any `*annotation*.test.ts` passed, so a test against a mocked store would have "proven" that highlights survive a reload without a database ever being touched. It now needs **both** the unit tests **and** a live round-trip — a signed-in user saves a highlight to `document_annotations`, reads it back, and the rectangles must match within 1 pt, then the probe deletes it. Measured immediately after: **R5 reads "unit 5 passed, but no signed-in user — persistence unmeasured"**, which is exactly the result the old check would have reported as green. **Built, because it needs no table:** `screenRectToPdf`, `pdfRectToScreen` and `invert` in `pdfTextLayout.ts` — a selection's on-screen box becomes PDF points on save and is redrawn from points at any zoom. **5 new tests, 5 passed:** the heading's on-screen box maps back to **x 48 → 314.8, y 778.49 → 792.49 pt** (its measured baseline 781.29 with the box 0.8 em above and 0.2 em below), a stored highlight round-trips screen → points with drift under 10⁻⁹, the same points land correctly at zoom 2 with a width ratio of exactly 2/1.5, an upward drag normalises to x0 < x1 and y0 < y1, and `invert` undoes the viewport exactly. PDF tests **11 passed**; full suite **1,583 passed** (1,578 + 5), `tsc` 0 errors; probe **5 green, 4 known-open, 0 fatal**. The selection UI and saving are not built: saving needs the table, and wiring a Save button to a table that does not exist is code claiming a behaviour nobody has measured. Spend $0.00
- PA-3 · iter 1 · R4 green, R6 green, R7 green · fail: pdfjs-textlayer-needs-canvas · taken ahead of PA-2, which is escalated and blocked; the loop contract says to move to the next unblocked task rather than poll. **Built:** `PdfViewer.tsx` on the installed `pdfjs-dist` 6 — each page is a canvas plus a layer of transparent, selectable spans, and both are produced only when the page scrolls within 800px of the viewport, so a long filing is not parsed up front; `pdfTextLayout.ts` places each text run with plain matrix arithmetic. A **View** button on every finished PDF upload in `DocumentsPage.tsx` opens it — the browser still holds the file at that moment, so this works today, before PA-2 keeps originals. **Three measured dead ends shaped the design, and the first changed it.** (a) pdf.js 6's browser build needs `DOMMatrix`, which jsdom lacks: `ReferenceError: DOMMatrix is not defined`. (b) Its Node build fills `DOMMatrix` in through `@napi-rs/canvas` — already installed as pdf.js's own optional dependency, so **no new package and R6 stays 83/83** — but its worker must be a `file:` URL, since jsdom turns a relative URL into `http:`. (c) **pdf.js's own `TextLayer` cannot run under jsdom at all** — `TypeError: Invalid value used as weak map key`, then a 5s timeout — so the viewer draws its own text layer from pdf.js's raw text positions. That is the better design anyway: PA-4 stores highlights in PDF coordinates and must convert both ways with arithmetic it can test, not through a DOM it cannot inspect. **Fixture:** `__fixtures__/probe.pdf`, 3 pages, **3,243 bytes**, sha256 `a545a8ff1bcb6358`, made with the `@react-pdf/renderer` we already ship, each page carrying "ALPHAGRAVITY PROBE PHRASE page N". **Geometry measured, then asserted:** A4 at scale 1.5 is **893 × 1263 px**; the 14 pt heading at PDF (48, 781.29) lands at **x 72.0, baseline y 90.9, 21.0 px font, 400.2 px wide**. **Tests: 6 new, 6 passed** — all 3 pages rendered, each text layer holds its own page's phrase, the caller's bytes survive pdf.js taking ownership of its copy, an unopenable PDF says so instead of showing an empty viewer, and the layout matches the measured geometry to 0.1 px. Full suite **1,578 passed** (1,572 + these 6), 7 skipped; `tsc` **0 errors**; probe **5 green, 4 known-open, 0 fatal**. **Not done, on purpose:** the contract's deploy-and-probe step. `vercel --prod` ships the working tree, and another session's report-editor loop has uncommitted edits in that same tree right now — this iteration's first gate run went fatal when `mermaid` appeared in `package.json` mid-run and was gone again by 08:36:02. Deploying would publish that session's unfinished work. The real-browser check, including the canvas painting jsdom cannot do, is PA-6's job. Spend $0.00
- **ESCALATION · PA-2 · two approvals needed before PA-2 can go green, both writes to the shared Supabase project.** **(1) Apply `supabase/migrations/0008_documents_bucket.sql`** — a private bucket `documents` (50 MB per file to match the ingest route's `MAX_UPLOAD_SIZE`, PDF only) and four owner-only policies on `storage.objects`, each checking that the first path segment equals `auth.uid()`. No policy exists for `anon`; the service role bypasses RLS as usual. It adds nothing to any existing table and touches no existing bucket. **(2) Test accounts for R2 and R3.** R2 needs one signed-in user and R3 needs a second; the probe reads `E2E_EMAIL`/`E2E_PASSWORD` and `E2E_EMAIL_2`/`E2E_PASSWORD_2`, and none of them is anywhere the probe can read. Either supply existing test credentials, or approve creating two dedicated probe accounts through the admin API with `email_confirm: true` and their passwords written only to the local root `.env`. Until both land, R2 and R3 stay red and PA-2 stays `[ ]`; the loop moves to PA-3, which needs neither
- PA-2 · iter 1 · R2 red, R3 red, R8 green · fail: awaiting-ddl-approval · migration **written, not applied**: `supabase/migrations/0008_documents_bucket.sql`, the first storage policy anywhere in `supabase/migrations/` (a search for `storage.objects`/`storage.buckets` found none). Storage today holds one bucket, `market-data`, private. The client upload in `DocumentsPage.tsx` is **deliberately not written yet**: it could not be verified against a bucket that does not exist, and landing it now would be code claiming a behaviour nobody has measured. It comes with the approval, together with R2's round-trip. Gate before the work: probe exit 0, **4 green, 5 known-open, 0 fatal**, full suite 1,572 passed in 63s, tsc 0 errors. Spend $0.00
- PA-1 · iter 1 · R1 green, R6 green, R7 green, R8 green · `scripts/annotation-probe.mjs` written and run, **exit 0 — 4 green, 5 known-open, 0 fatal**, self-check **8/8**. Measured: **R6** 12/12 Vercel functions, 83 dependencies, 0 unapproved against a frozen snapshot of today's list (adding a name to it IS the approval, so it only happens in a commit that records a yes). **R7** full `market-ui` suite **1,572 passed, 7 skipped**, `tsc -p tsconfig.app.json` **0 errors**, **115s** — the slow row by design, well inside the 10-minute tool cap. **R8** bucket `documents` absent, 0.0 MB of 500. Storage currently holds one bucket, `market-data` (private). **R2 and R3 cannot pass on a proxy**: a bucket existing is not "the owner gets their bytes back", so R2 needs a real signed-in upload → download → sha256 match → delete, and R3 needs a second signed-in user getting no bytes and 0 rows. R3 has **two halves with separate owners** — the file can be isolated at PA-2, but annotations only exist from PA-4, so neither task is asked to prove what it cannot build. R4 and R5 arm themselves the moment a `PdfViewer*.test.tsx` or an `*annotation*.test.ts` exists. **Finding for PA-2: there are no test-user credentials anywhere the probe can read.** `e2e/auth.setup.ts` takes `E2E_EMAIL`/`E2E_PASSWORD` from the shell at run time, the root `.env` has neither, and R3 needs a *second* user (`E2E_EMAIL_2`/`E2E_PASSWORD_2`) that does not exist yet. Creating one is a write to the shared auth project, so it belongs to PA-2's approval, not to this task. Spend $0.00
- PA-0 · iter 0 · R1 n/a · baseline from §1: originals discarded, no viewer, no annotation store, `pdfjs-dist` 6.1.200 present, Vercel functions 12/12, LLM spend $0.00

## 9. Stop — three conditions, name which fired

- **TARGET** — no `[ ]` remains in §7 **and** the PA-7 sweep ran with the probe exiting 0.
- **BUDGET** — 7 tasks, 20 iterations, or $0 of LLM spend exceeded, whichever comes first.
- **STALL** — 3 consecutive iterations with no §6 row changing state and no new failure mode.

## 10. Escalations — halt, do not decide alone

- **E-DDL** — any bucket, table or policy change on the shared Supabase project. Show the SQL; apply only on approval.
- **E-DEP** — any new npm dependency, including `pdf-lib` and `react-pdf-highlighter`.
- **E-V** — a thirteenth Vercel function, or any edit to `vercel.json`.
- **E-D** — any deploy beyond `vercel --prod` on `market-ui`, and any `git push`.
- **E-S** — storage past the §4 cap.

## 11. Cadence

**120s.** Every iteration is work this loop performs itself. An escalation waiting on
the user is not something to poll: log it and move to the next unblocked task.

## 12. Loop graph

```mermaid
flowchart TD
    W["wakeup · 120s · §11"] --> G["gate: node scripts/graph-lint.mjs + governance.mjs + the probe (PA-1)"]
    G -->|non-zero| K["§9 KILL · halt, log the failing row in §8"]
    G -->|zero| T["first unchecked task in §7 · PA-1..PA-7"]
    T --> H{"touches the shared Supabase project?"}
    H -->|yes: PA-2, PA-4| E["§10 E-DDL · show the SQL, wait for approval"]
    H -->|no| M["build locally against §1 · no new dependency (§3)"]
    M --> A{"§6 row green?"}
    A -->|no| L["log the failure mode in §8 · retry under the task ceiling"]
    A -->|yes| C["commit · run the global gate-guard · tick §8"]
    C --> S{"§9 stop fired?"}
    S -->|TARGET or BUDGET or STALL| R["report which one · PA-7 sweep"]
    S -->|no| W
    L --> W
    K --> R
    E --> W
    N["contract: docs/LOOP_CONVENTIONS.md · upload path DocumentsPage.tsx · pdfPostRenderQa.ts"] --> T
```
