# Report Editor Roadmap

Ledger for the loop that turns a finished Deep Research report into a Gamma-style
editable document: every paragraph editable by hand or by AI, add any block, make a
chart or a diagram from what is already there, and download the result as a PDF.
Task IDs `RE-n`. Contract: `docs/LOOP_CONVENTIONS.md`. Start it with `/loop /report-editor`.

## 1. Measured truth — 2026-09-18

**The report is one markdown string, and everything downstream reads it.**
`ResearchReport` (`apps/market-ui/src/services/deepResearchService.ts:421`) carries
`markdown: string`. The on-screen report, the section layouts, the citation checks
and the PDF are all derived from that string. So an editor that edits the markdown
gets the PDF, the checks and the citations for free.

- **No editing exists.** `apps/market-ui/src/components/research/ResearchReport.tsx`
  is 1,179 lines with zero edit handlers (`contentEditable`, `onEdit`, `setMarkdown`,
  `editing`: 0 matches).
- **The PDF download** opens from `ResearchReport.tsx:1175` into
  `apps/market-ui/src/components/research/PdfPreview.tsx`, which calls
  `generatePdfBlob(report)` (line 24). Pass it an edited report and it exports the edit.
- **Reports persist** in the Supabase table `research_reports`: `SearchPage.tsx`
  writes it, `HistoryPage.tsx`, `DashboardPage.tsx` and `ReportViewerPage.tsx` read it.
- **Guards to reuse, not rebuild:** `apps/market-ui/src/services/exhibitExtract.ts`
  exports `parseMarkdownTables` (74), `extractExhibits` (122) and
  `exhibitValueViolations` (180), which already check that chart values appear
  verbatim in the text. `ExhibitChart.tsx` draws a bar chart from a markdown table as
  inline SVG with no dependency.
- **Dependencies:** `react-markdown ^10.1.0` and `remark-gfm ^4.0.1`. No rich-text
  editor, no diagram library, no HTML sanitizer.
- **AI path:** every model call goes through market-server `/api/llm/chat`
  (`deepResearchService.ts:1044`), which is authenticated and metered. **Only DeepSeek
  answers today** (Anthropic 401, Groq 401, Gemini key empty — measured 2026-09-18).
- **What the earlier Gamma loop shipped** (`GAMMA_LOOP_TASK.md`, `GAMMA_PROGRESS.md`):
  the *automatic* half — a 7-layout whitelist per section, SVG exhibit charts, three
  themes, an exemplar bank. It also **measured the automatic layout pass as a
  regression and reverted it** (G1d). This roadmap is the other half: the user edits,
  and AI helps only when asked.

## 2. Anchors

| Piece | Lands in |
|---|---|
| Block model (split + join) | new pure module beside `sectionLayout.ts` |
| Edit mode | `ResearchReport.tsx`, toggled next to the PDF button |
| AI actions | existing `/api/llm/chat`, one call per action |
| Charts | `exhibitExtract.ts` guard + `ExhibitChart.tsx` renderer |
| Save | `research_reports` |
| Gate | `scripts/editor-probe.mjs` (RE-1); rows R1–R6 in `apps/market-ui/eval/reportEditor.probe.ts` + `reportEditor.ui.probe.tsx`, module and UI contract pinned in `apps/market-ui/eval/reportEditor.fixtures.ts` |

## 3. Doctrine

1. **Markdown stays the source of truth.** The editor is a view over
   `report.markdown`, not a new document format. That is what keeps the PDF, the
   citation checks and the saved history in sync with what the user sees.
2. **AI never invents a number or a citation.** A rewrite keeps exactly the citation
   markers it was given. A chart uses only numbers already in its section, checked by
   `exhibitValueViolations`. A research product that fabricates in its editor has lost
   the only thing it sells.
3. **AI picks from a list, never writes markup.** Diagrams are a fixed set of block
   types the model fills with data (carried over from the Gamma loop). The model never
   emits HTML, CSS or SVG — that is both a design rule and an injection rule.
4. **No new dependency in v1.** Block cards with a textarea and `react-markdown` give
   the Gamma feel; a rich-text engine (`tiptap`, `lexical`) or `mermaid` is E-DEP.
5. **Nothing restyles itself.** The automatic layout pass measured worse and was
   reverted, so the editor changes only what the user or a user-triggered AI action
   changes.

## 4. Budget and resource caps

- **8 tasks**, **24 iterations**, **$5** of LLM spend (DeepSeek), whichever comes first.
- Every iteration that calls a model prints its spend and the running total.

## 5. Gaps

- **G1** — a finished report cannot be edited at all.
- **G2** — no AI action on a single paragraph (rewrite, shorten, expand, custom ask).
- **G3** — charts appear only when the report already contains a table; nothing turns
  a paragraph's numbers into a chart.
- **G4** — no diagrams (timeline, comparison, process, key figures).
- **G5** — edits cannot be saved or undone.
- **G6** — out of scope: multi-user editing, AI images, slide/PPT export.

## 6. Acceptance rows

All owned by the probe RE-1 writes, unless noted.

| Row | Assertion |
|---|---|
| R1 | the probe runs end to end and exits non-zero on any failing row |
| R2 | split-then-join returns every archived report's markdown byte-identical when nothing is edited |
| R3 | text changed in the editor appears in the downloaded PDF, read back with `pdfjs-dist` |
| R4 | an AI rewrite that drops, adds or renumbers a citation marker is rejected; an accepted one keeps the exact same markers; a rewrite that introduces a number absent from its input is rejected (§3.2, added by RE-1) |
| R5 | every value in an AI chart appears verbatim in its source section; a chart with an invented value is rejected |
| R6 | an AI diagram is valid against the fixed block schema or rejected, and renders both on screen and in the PDF; a diagram carrying a number absent from its source section is rejected (§3.2, added by RE-1) |
| R7 | no new npm dependency beyond the approved list, `apps/market-ui/api` ≤12 functions, no new API route |
| R8 | full `market-ui` vitest suite green, `tsc -p tsconfig.app.json` clean, LLM spend printed and ≤ the §4 cap |

## 7. Task ledger

- [x] **RE-1 · The gate. Write the probe — one assertion per §6 row, non-zero exit on any failure, rows owned by an open task report KNOWN (the `reach-probe` pattern). Until it exists, writing it IS the task. `review: auto`. Rows R1, R7, R8. ceiling: 3**
- [x] **RE-2 · Block model. Pure functions that split `report.markdown` into blocks (heading, paragraph, list, table, quote, diagram) and join them back. Unedited, the join must be byte-identical to the input across the archived reports. `review: auto`. Rows R2, R8. ceiling: 3**
- [x] **RE-3 · Edit mode. An Edit toggle beside the PDF button. Each block becomes a card with a hover toolbar: edit in place, delete, move up/down, add a block below. Undo and redo. The PDF preview receives the edited report. `review: auto`. Rows R3, R7, R8. ceiling: 4**
- [x] **RE-4 · AI on a paragraph. Rewrite, Shorten, Expand, Simplify, and a free-text "Ask AI" on any block, one `/api/llm/chat` call each, shown as a before/after the user accepts or rejects. The citation guard rejects any result whose markers differ from the input's. `review: auto`. Rows R4, R8. ceiling: 4**
- [x] **RE-5 · AI chart. "Chart this" on a section asks the model for a markdown table built only from that section's numbers; `exhibitValueViolations` rejects any value not found verbatim; `ExhibitChart.tsx` draws it. A section with fewer than two numbers refuses instead of guessing. `review: auto`. Rows R5, R8. ceiling: 3**
- [x] **RE-6 · AI diagram. A fixed set — timeline, comparison, process steps, key figures — that the model fills as JSON, validated against a schema, stored in the markdown as a fenced `diagram` block, and drawn by our own components on screen and in the PDF. `review: auto`. Rows R6, R3, R8. ceiling: 4**
- [x] **RE-7 · Save and version. Save writes the edited report back to `research_reports` without losing the original. If that needs a new column or table, the SQL is shown and applied only on approval (E-DDL). `review: human`. Rows R3, R8. ceiling: 3**
- [x] **RE-8 · Sweep. Run the probe and the full suite once, record every §6 row's final state and the §4 readings, and say plainly which of §5 G1–G5 remain open. `review: auto`. Rows R1–R8. ceiling: 2**

## 8. Progress log

Grammar, one line per iteration: `- RE-n · iter k · R1 green, R4 red · <measured numbers>  [· fail: <mode>]`.
`iter k` counts iterations **of that task**. Escalations: `- ESCALATION · RE-n · <what was asked, what came back>`.

- RE-0 · iter 0 · R1 n/a · baseline from §1: 0 edit handlers in 1,179 lines, PDF built from `report.markdown`, guards present in `exhibitExtract.ts`, only DeepSeek live, Vercel functions 12/12, LLM spend $0.00
- RE-1 · iter 1 · R1 green, R7 green, R8 green, R2–R6 KNOWN · `node scripts/editor-probe.mjs` exit 0 in 91s: 15 spec tests (node 11, dom 4, 22s), instruments 2/2 (pdfjs reads `QWVK` + `130.5B` from a react-pdf render; DOM harness captures the report `generatePdfBlob` receives, byte-equal to input); R2 1/4 (corpus 21 archived reports in `eval/out`, all CRLF, gitignored so the count is asserted ≥20), R3 0/2, R4 0/3, R5 0/1, R6 0/3 — all "module not found" or raw JSON in PDF/DOM; R7 0 new deps across 3 package.json vs `3894d7f`, 12/12 functions, vercel.json unchanged, market-server routes 54/54; R8 vitest 1572 pass / 0 fail / 0 broken, tsc clean, $0.00 of $5; `--self-check` 13/13. Mutation run (+`mermaid` dep, +`api/newfn.ts`, RE-2 ticked): R7 13/12 + new dep + new fn caught, R2 RED, exit 1. Finding about the ledger: R4 and R6 extended with §3.2's number rule (Expand and key-figures are the invention vectors the citation-only text missed) · fail: git grep with `--untracked` after the pattern parsed it as a revision, counted 0 routes and passed "no new route" vacuously — now options-first, and a grep error is NaN, which fails the row
- RE-2 · iter 1 · R2 green, R8 green · `apps/market-ui/src/services/reportBlocks.ts` splitBlocks/joinBlocks: 21/21 archived reports byte-identical (1,024,476 chars, all CRLF) → 1,561 blocks (paragraph 1040, heading 298, list 89, rule 80, table 39, quote 15); heading blocks = ATX heading lines in every report; one-paragraph edit equals `md.replace` in ≥20 reports; 10 edge cases (CRLF, no trailing newline, leading blanks, fence with a blank line inside, `diagram` fence, quote, table, rule, empty) round-trip. Probe exit 0: 4 green, 4 known-open, 0 fatal; R3 moved 0/2 → 1/2 (edited block text reaches the react-pdf render, read back by pdfjs); vitest 1583 pass / 0 fail, tsc clean, $0.00. `pdfMarkdown.parseMarkdown` not reused: it trims lines and drops blanks, so it cannot round-trip
- RE-3 · iter 1 · R3 green, R7 green, R8 green · `BlockEditor.tsx` + Edit/Undo/Redo in `ResearchReport.tsx`; the component's `report` is now the source report carrying `history.present`, so PDF, deck, copy, exhibits and contents all read the edit. R3 2/2: DOM — Edit → "Edit block" on the QWVK paragraph → textarea holds its raw markdown → typed ZQXJ → blur → Share & Export → Export to PDF: `generatePdfBlob` received markdown with ZQXJ and without QWVK; PDF — pdfjs text has ZQXJ, not QWVK. `reportBlocks.test.ts` 7 tests (replace keeps CRLF, empty text deletes, delete never glues neighbours, move then opposite move = byte-identical, insert mid/end, undo/redo/clear-redo). Probe exit 0: 5 green, 3 known-open, 0 fatal; vitest 1597 pass / 0 fail; tsc clean; 12/12 functions; $0.00. Not checked in a real browser (hover toolbar, layout) — see the escalation below
- ESCALATION · RE-3 · gate 6 (`vercel --prod` + live probe) withheld: the newest market-ui production deployment is 40 days old (`vercel ls market-ui --prod`, 2026-09-18), so deploying this branch ships ~40 days of other loops' unshipped market-ui work with RE-3 — the annotation loop's `PdfViewer` inside `DocumentsPage.tsx`, the plans loop's client gates. Asked: approve one batched market-ui deploy (proposed at RE-8), or name the branch prod should follow. Came back: pending. Until then UI tasks are verified in jsdom only
- RE-4 · iter 1 · R4 green, R8 green · Rewrite, Shorten, Expand, Simplify and Ask AI on every paragraph/list/quote/heading/table block; one `/api/llm/chat` call each through the shared `llmChat` (now takes a model: `deepseek-chat`, 1,500 tokens — not the reasoning `deepseek-v4-flash`); `citationGuard` in `editorGuards.ts` (marker multiset exact, numbers ⊆ input, no markup, non-empty) gates every reply before it shows as Before/After with Accept/Reject. R4 3/3: fixtures — dropped, added, renumbered, duplicated, renamed markers and 2 invented numbers all rejected, reorder accepted; DOM — a reply dropping `[1]` shows "Rejected", no Accept, 1 call, PDF export still gets the original paragraph; a marker-preserving reply shows Accept, and after it the export gets the new text. Live, seeded (`RUN_EDITOR_AI=1 npx vitest run eval/editorAi.live.test.ts`, 8 paragraphs with ≥2 markers and 200–900 chars from the 5 top-level archived reports, DeepSeek direct with the same prompt, model and cap): 36 calls, 34 accepted, 2 real rejections caught — an Expand that turned `[Analyst Synthesis]` ×3 into ×6, and a Simplify that rewrote `[Semianalysis, Seeking Alpha]` as `[Semanalalysis, Seeking Alpha]`; rewrite 8/8, shorten 8/8, expand 7/8, simplify 7/8, ask 4/4; $0.0108 (from DeepSeek's own token counts), running total $0.0108 of $5 in `scripts/editor-spend.json`, detail in `docs/editor-ai-eval.json`. Probe exit 0: 6 green, 2 known-open, 0 fatal; vitest 1597 pass / 0 fail; tsc clean. The live run bypasses the proxy's auth, so the proxied path is exercised only by the mocked DOM test until the deploy escalation is answered · fail: the first rejection message read "a marker was repeated or removed", which tells a user nothing — now names the marker and its count change; two literal NUL bytes landed in `editorGuards.ts` from a `'\u0000'` separator (git staged it as binary) and a literal U+200B in `BlockEditor.tsx` — both replaced (JSON compare, `'\u200b'` escape), all loop files scanned 0/0; one probe run went 5 fatal with 105 of 105 vitest files broken while an OmniRoute install ran in the same tree — halted, re-ran after it finished: exit 0, 1597/0
- RE-5 · iter 1 · R5 green, R8 green · "Chart this" on every heading: `sectionAt` (heading → next heading) feeds `chartPrompt`; `canChart` refuses a section with fewer than two figures (marker ids, years and the digit in Q4/H1/FY excluded) before any call; `chartGuard` rejects markup, a table with no plottable one-unit series, any number token absent from the section, and anything `exhibitValueViolations` flags; an accepted table is inserted at the end of the section and previewed with `ExhibitChart`. `exhibitValueViolations` itself now matches whole number tokens — 30.5 inside $130.5B and 2.2 inside $12.2B were passing as "found" (5 new assertions, 73 still matches 73.0%, 1024 matches 1,024; exhibitExtract 21/21). R5 1/1: invented $171.9B, substring $30.5B, nothing plottable and a markup cell all rejected; 0- and 1-figure sections refused. Live, seeded (`RUN_EDITOR_AI=charts npx vitest run eval/editorAi.live.test.ts`, first two chartable `##` sections ≤4,000 chars per top-level archived report): 61 sections, 1 refused without a call, 10 calls, 10 accepted, 0 NONE, 0 rejected, $0.0039; running total $0.0147 of $5 (46 calls). Spot-check of 3 accepted tables: values verbatim in all, but the guard does not grade meaning — one AAPL table puts a €1.84 Bn row beside $ rows (the majority-unit rule leaves it out of the plotted series) and the NVDA table mixes actuals, forecasts and a peer's TAM. Probe exit 0: 7 green, 1 known-open, 0 fatal; vitest 1598 pass / 0 fail; tsc clean
- RE-6 · iter 1 · R6 green, R3 green, R8 green · "Diagram" on every heading: the model picks timeline / comparison / process / key-figures and fills `{type, title, items[{label, value?, detail?}]}`; `parseDiagram` = `readDiagram` (exact keys, known type, title, 1–12 items, strings only, ≤200 chars, no markup; one wrapping ```json fence is unwrapped, nothing inside changed) + every number a token of the section. Stored as a ```diagram fence of the re-serialised JSON; drawn on screen by `DiagramView.tsx` (a `pre` override in ResearchReport) and in the PDF by `PdfDiagram` (`pdfMarkdown.parseMarkdown` now emits a `diagram` block) — an unreadable block renders as "could not be read", never as JSON. R6 3/3: 7 bad replies rejected (not JSON, type `pie`, empty items, unknown key `html`, `<img onerror>` label, invented 75.0%, invented Q3 FY2027); labels in DOM and pdfjs text with no `"items"` or `{"type"`. Live, seeded (`RUN_EDITOR_AI=diagrams npx vitest run eval/editorAi.live.test.ts`, first two `##` sections ≤4,000 chars per top-level archived report): 10 calls, 10 accepted (key-figures 7, comparison 2, timeline 1), 0 rejected, $0.0062; running total $0.0209 of $5 (56 calls). Spot-check: numbers verbatim, but the guard does not grade type fit — the one "timeline" is a list of figures, not dated events in order. Probe exit 0: 8 green, 0 known-open, 0 fatal; vitest 1598 pass / 0 fail; tsc clean
- RE-7 · iter 1 · R3 green, R8 green · measured live (read-only SQL on the shared project): `research_reports` has 10 columns, 177 rows, and viewer policies for INSERT and SELECT only — no UPDATE, no version or parent column. So Save, in edit mode beside Undo/Redo, inserts the edited report as a new row titled "<title> (edited)" and never touches the original; it is disabled until the markdown differs from the original, and reads "Saved as new version" until the next edit. `ResearchReport.save.test.tsx` (jsdom, mocked client): Save disabled before any edit, then exactly 1 call — an insert into `research_reports` with the viewer's id, the "(edited)" title and the edited markdown byte-for-byte — and 0 updates, 0 deletes. Probe exit 0: 8 green, 0 known-open, 0 fatal; vitest 1599 pass / 0 fail / 10 skipped (all 10 opt-in live evals); tsc clean · fail: one probe run read 1591 pass / 0 fail / 0 broken (8 fewer tests with nothing failing); a direct JSON run and a second probe run both read 1599 — not reproduced, cause unknown, recorded rather than explained away
- ESCALATION · RE-7 · `review: human`. Asked: (1) accept "save = new row, original untouched", which needs no schema change, or approve DDL for linked versions (a `parent_id` column) or in-place saving (an UPDATE policy plus an `original_markdown` column) — E-DDL, nothing applied; (2) the live insert was not exercised, because it would write a row to the shared production table — it rides the same INSERT policy SearchPage already uses on every report. Came back: pending
- RE-8 · iter 1 · R1 green, R2 green, R3 green, R4 green, R5 green, R6 green, R7 green, R8 green · sweep after `68bde9f`: `node scripts/editor-probe.mjs` exit 0 — R1 instruments 2/2 + 8/8 rows, R2 4/4, R3 2/2, R4 3/3, R5 1/1, R6 3/3, R7 0 new deps / 12 of 12 functions / vercel.json unchanged / market-server routes 54 of 54, R8 vitest 1599 pass / 0 fail / 0 broken, tsc clean; `--self-check` 13/13; gate-guard clean; graph-lint 0 drifted; governance 0 violations. §4 readings: 8 of 8 tasks, 8 of 24 iterations, $0.0209 of $5 over 56 DeepSeek calls (RE-4 $0.0108, RE-5 $0.0039, RE-6 $0.0062). §5 gaps: G1 closed (edit mode), G2 closed (5 AI actions), G3 closed (Chart this), G4 closed (4 diagram types) — each proven in jsdom and react-pdf, none yet in a real browser; G5 half open — undo/redo closed, save closed only as "new row, original untouched" pending the RE-7 review. Open: the deploy escalation (RE-3) — none of this is in production, which still runs the 40-day-old build — and the RE-7 design/DDL question
- STOP · TARGET — no `[ ]` remains in §7 and the RE-8 sweep ran with the probe exiting 0. Two escalations stay open for the user: the batched market-ui deploy, and RE-7's save design

## 9. Stop — three conditions, name which fired

- **TARGET** — no `[ ]` remains in §7 **and** the RE-8 sweep ran with the probe exiting 0.
- **BUDGET** — 8 tasks, 24 iterations, or $5 of LLM spend, whichever comes first.
- **STALL** — 3 consecutive iterations with no §6 row changing state and no new failure mode.

## 10. Escalations — halt, do not decide alone

- **E-DEP** — any new npm dependency: a rich-text editor, `mermaid`, a sanitizer.
- **E-DDL** — any change to `research_reports` or a new table on the shared Supabase project.
- **E-V** — a thirteenth Vercel function, a new API route, or any edit to `vercel.json`.
- **E-D** — any deploy beyond `vercel --prod` on `market-ui`, and any `git push`.
- **E-K** — any paid model key; spend past the §4 cap.

## 11. Cadence

**120s.** Every iteration is work this loop performs itself.

## 12. Loop graph

```mermaid
flowchart TD
    W["wakeup · 120s · §11"] --> G["gate: node scripts/graph-lint.mjs + governance.mjs + scripts/editor-probe.mjs (RE-1)"]
    G -->|non-zero| K["§9 KILL · halt, log the failing row in §8"]
    G -->|zero| T["first unchecked task in §7 · RE-1..RE-8"]
    T --> A{"does the change keep markdown the source of truth? §3"}
    A -->|no| L["redesign · log the failure mode in §8"]
    A -->|yes| B{"AI output passes its guard? citations R4 · chart values R5 · diagram schema R6"}
    B -->|no| L
    B -->|yes| C["commit · run the global gate-guard · tick §8"]
    C --> S{"§9 stop fired?"}
    S -->|TARGET or BUDGET or STALL| R["report which one · RE-8 sweep"]
    S -->|no| W
    L --> W
    K --> R
    D["new dependency · schema change · deploy: §10"] --> R
    N["reads: deepResearchService.ts · ResearchReport.tsx · PdfPreview.tsx · exhibitExtract.ts · ExhibitChart.tsx"] --> T
```
