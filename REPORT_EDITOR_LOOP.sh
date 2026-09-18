# REPORT_EDITOR_LOOP — make Deep Research reports editable, Gamma-style. Start it with three words:
#
#   /loop /report-editor
#
# That slash command is generated from the last line of this file. If it is
# missing or the listing says STALE, regenerate:
#   node ~/.claude/scripts/loop-prompt.mjs --install
#
# The raw form still works: /loop $(tail -1 REPORT_EDITOR_LOOP.sh)
#
# Ledger:   docs/REPORT_EDITOR_ROADMAP.md  (tasks RE-1..RE-8, gaps G1-G6,
#           rows R1-R8 in §6, budget §4, escalations §10, loop graph §12)
# Contract: docs/LOOP_CONVENTIONS.md — done-criteria, truth rules, repo hard
#           constraints, escalation, cadence, stop conditions, persistence.
#           The prompt below carries only what is true of THIS loop.
# Why:      the user wants the report behind the PDF download to work like
#           gamma.app — edit any paragraph, ask AI to change it, add charts and
#           diagrams. The earlier Gamma loop (GAMMA_LOOP_TASK.md) shipped only the
#           automatic half and measured its automatic layout pass as a
#           regression. The report is one markdown string that the screen, the
#           citation checks and the PDF all read, so editing that string is the
#           whole design.
# Live:     measured 2026-09-18 — ResearchReport.tsx 1,179 lines, 0 edit
#           handlers; PDF built by generatePdfBlob(report); guards already in
#           exhibitExtract.ts; only DeepSeek answers; Vercel functions 12/12.
# Check:    npm run loops   (graph-lint -> governance -> gate-guard -> loop-lint)
Read docs/REPORT_EDITOR_ROADMAP.md IN FULL FIRST — §1 measured truth, §2 anchors, §3 doctrine, §4 budget, §6 rows, §9 stop, §10 escalation, §11 cadence and the §12 loop graph all bind and are NOT repeated here. Then do the first unchecked [ ] task in §7 under the standard loop contract in docs/LOOP_CONVENTIONS.md. Commit scope editor, task IDs RE-n. ONLY WHAT NEITHER FILE STATES: (1) RE-1 IS THE GATE — the probe it writes is this loop's kill authority; run it plus node scripts/graph-lint.mjs docs/REPORT_EDITOR_ROADMAP.md and node scripts/governance.mjs docs/REPORT_EDITOR_ROADMAP.md FIRST every wakeup, and a non-zero exit halts the loop whatever §7 says. Until the probe exists, writing it IS the task. (2) MARKDOWN IS THE DOCUMENT — never introduce a second document format; if a feature cannot be expressed in report.markdown, it waits. (3) THE AI NEVER INVENTS — a rewrite keeps exactly its input's citation markers, a chart uses only numbers found verbatim in its section via exhibitValueViolations, and a diagram is JSON against a fixed schema; any output that fails its guard is rejected and shown as rejected, never silently repaired. (4) THE AI NEVER WRITES MARKUP — no HTML, CSS or SVG from a model reaches the DOM or the PDF. (5) BUILD ON WHAT SHIPPED — sectionLayout.ts, ExhibitChart.tsx, exhibitExtract.ts and reportTheme.ts exist; grep before writing anything that sounds like them. (6) TWELVE IS THE CAP AND DEPENDENCIES ARE FROZEN — AI actions reuse /api/llm/chat, and any new package is E-DEP. (7) THE PROBE NEVER SHRINKS — run node ~/.claude/scripts/gate-guard.mjs before every commit claiming green, and every §8 iter line carries its fail: mode when it found one, because iter k counts iterations of THAT task. DONE ALSO REQUIRES, beyond the standard gates: probe exit 0, the §6 row IDs the task claims, and the measured numbers pasted into §8 — reports round-tripped, guard rejections caught, PDF text matched, dollars spent. BUDGET: 8 tasks, 24 iterations or $5 of LLM spend, whichever comes first.
