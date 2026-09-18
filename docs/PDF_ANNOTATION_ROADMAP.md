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
- [ ] **PA-2 · Keep the original. The upload path in `DocumentsPage.tsx` also stores the file in a private Supabase bucket `documents` under `{user_id}/{document_id}.pdf`, with storage policies that let only the owner read it. Creating the bucket and its policies changes the shared production project, so the migration is written and applied only after the user approves the SQL. `review: human`. Rows R2, R3, R8. ceiling: 3**
- [x] **PA-3 · Viewer. A PDF viewer on `pdfjs-dist` 6 — pages rendered lazily with a text layer — opened from the Documents list. No new dependency. `review: auto`. Rows R4, R6, R7. ceiling: 4**
- [ ] **PA-4 · Highlight and note. Selecting text creates a highlight; its screen rectangles are converted to PDF coordinates and saved with the quoted text, colour and an optional note to `document_annotations`, owner-only by row-level security, then redrawn on load. The table is the same shared-project change as PA-2 and needs the same approval. `review: human`. Rows R3, R5, R7. ceiling: 4**
- [ ] **PA-5 · Page sidebar. Thumbnails with click-to-jump, plus the PDF's own outline when it has one. `review: auto`. Rows R4, R7. ceiling: 3**
- [ ] **PA-6 · End to end. A browser test uploads a fixture PDF, highlights a phrase, reloads, and finds the highlight in place; a second test signs in as another user and finds nothing. `review: auto`. Rows R2, R3, R5. ceiling: 3**
- [ ] **PA-7 · Sweep. Run the probe and the full suite once, record every §6 row's final state and the §4 readings, and say plainly which of §5 G1–G5 remain open. `review: auto`. Rows R1–R8. ceiling: 2**

## 8. Progress log

Grammar, one line per iteration: `- PA-n · iter k · R1 green, R4 red · <measured numbers>  [· fail: <mode>]`.
`iter k` counts iterations **of that task**, not of the loop. Escalations: `- ESCALATION · PA-n · <what was asked, what came back>`.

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
