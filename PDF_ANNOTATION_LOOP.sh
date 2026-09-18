# PDF_ANNOTATION_LOOP — highlight and annotate uploaded PDFs. Start it with three words:
#
#   /loop /pdf-annotation
#
# That slash command is generated from the last line of this file. If it is
# missing or the listing says STALE, regenerate:
#   node ~/.claude/scripts/loop-prompt.mjs --install
#
# The raw form still works: /loop $(tail -1 PDF_ANNOTATION_LOOP.sh)
#
# Ledger:   docs/PDF_ANNOTATION_ROADMAP.md  (tasks PA-1..PA-7, gaps G1-G5,
#           rows R1-R8 in §6, budget §4, escalations §10, loop graph §12)
# Contract: docs/LOOP_CONVENTIONS.md — done-criteria, truth rules, repo hard
#           constraints, escalation, cadence, stop conditions, persistence.
#           The prompt below carries only what is true of THIS loop.
# Why:      Xournal++ (C++/GTK3, GPL-2.0) is a desktop program, so it can be
#           neither embedded nor copied — market-ui's JavaScript is shipped to
#           browsers, and GPL code in it would put the app under the GPL. The
#           feature worth taking is text-selection highlighting with notes. The
#           blocker found on 2026-09-18 comes first: /documents/ingest indexes
#           an upload and DISCARDS the original, so there are no bytes to render
#           until PA-2 stores them.
# Live:     measured 2026-09-18 — pdfjs-dist 6.1.200 installed but only used for
#           report QA text extraction; no PDF viewer in the app; Vercel
#           functions 12/12; Supabase DB 294 MB of 500 MB; filings not readable
#           in-app (FilingsTab lists rows linking out).
# Check:    npm run loops   (graph-lint -> governance -> gate-guard -> loop-lint)
Read docs/PDF_ANNOTATION_ROADMAP.md IN FULL FIRST — §1 measured truth, §2 anchors, §3 doctrine, §4 budget, §6 rows, §9 stop, §10 escalation, §11 cadence and the §12 loop graph all bind and are NOT repeated here. Then do the first unchecked [ ] task in §7 under the standard loop contract in docs/LOOP_CONVENTIONS.md. Commit scope annotate, task IDs PA-n. ONLY WHAT NEITHER FILE STATES: (1) PA-1 IS THE GATE — the probe it writes is this loop's kill authority; run it plus node scripts/graph-lint.mjs docs/PDF_ANNOTATION_ROADMAP.md and node scripts/governance.mjs docs/PDF_ANNOTATION_ROADMAP.md FIRST every wakeup, and a non-zero exit halts the loop whatever §7 says. Until the probe exists, writing it IS the task. (2) IDEAS NOT CODE — Xournal++ is GPL-2.0; no line of it enters this repo. (3) THE SHARED PROJECT IS NOT YOURS — the bucket, its storage policies and the document_annotations table all change the one Supabase project prod and local share (E-DDL): write the SQL, show it, and apply it only after the user approves; while waiting, log the ESCALATION and move to the next unblocked task rather than polling. (4) OWNER-ONLY OR IT DOES NOT SHIP — R3 must show a second signed-in user getting no bytes and 0 rows; a highlight feature that leaks another user's notes is worse than none. (5) NO NEW DEPENDENCY — pdfjs-dist 6 is enough; react-pdf-highlighter ships a second pdf.js and pdf-lib is out of scope, both E-DEP. (6) TWELVE IS THE CAP — the browser talks to Supabase with the user's token, never through a new API route (E-V). (7) THE PROBE NEVER SHRINKS — run node ~/.claude/scripts/gate-guard.mjs before every commit claiming green, and every §8 iter line carries its fail: mode when it found one, because iter k counts iterations of THAT task. DONE ALSO REQUIRES, beyond the standard gates: probe exit 0, the §6 row IDs the task claims, and the measured numbers pasted into §8 — sha256 match for a stored file, rows returned to the second user, pages rendered, coordinate drift in PDF points, storage MB. BUDGET: 7 tasks, 20 iterations or $0 of LLM spend, whichever comes first.
