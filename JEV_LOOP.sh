# JEV_LOOP — put browser-use/jev-ultrafast where a headless GET cannot reach.
# Start it with three words:
#
#   /loop /jev
#
# That slash command is generated from the last line of this file. If it is
# missing or the listing says STALE, regenerate:
#   node ~/.claude/scripts/loop-prompt.mjs --install
#
# The raw form still works: /loop $(tail -1 JEV_LOOP.sh)
#
# Ledger:   docs/JEV_REACH_ROADMAP.md  (tasks JEV-1..JEV-8, gaps G1-G6,
#           rows R1-R9 in §6, budget §4, escalations §10, loop graph §12)
# Contract: docs/LOOP_CONVENTIONS.md — done-criteria, truth rules, repo hard
#           constraints, escalation, cadence, stop conditions, persistence.
#           The prompt below carries only what is true of THIS loop.
# Why:      docs/AGENT_REACH_ROADMAP.md R5 is red and that loop is STOPPED on
#           one gap — no reader survives a bot wall without a paid
#           subscription. Keyless Jina is blind to PDFs, 403s on Reuters and
#           rate-limits at ~36 fetches. jev-ultrafast drives a real browser at
#           ~7s a task, so it reaches what a GET cannot. It is the last arm of
#           the chain, never the first.
# Live:     read upstream 2026-09-21 — MIT, Python/uv, Agent(url, goals,
#           record_dir, screenshots), status ready|predicted|done|blocked. The
#           Jev endpoint https://api.typesafe.ai/v1/systemone is HARDCODED in
#           model.py and the direct API is waitlisted; OpenRouter serves
#           typesafe/jev-latest with no waitlist but needs that URL patched.
#           $0.042/1M input, output free, no free tier. The text half already
#           defaults to deepseek-chat, and DEEPSEEK_API_KEY is live.
#           Upstream cannot do shadow DOM, frames, canvas, uploads, pop-ups or
#           nested scroll, and says DONE does not mean the task succeeded.
# Check:    npm run loops   (graph-lint -> governance -> gate-guard -> loop-lint)
Read docs/JEV_REACH_ROADMAP.md IN FULL FIRST — §1 measured truth, §2 anchors, §3 doctrine, §4 budget, §6 rows, §9 stop, §10 escalation, §11 cadence and the §12 loop graph all bind and are NOT repeated here. Then do the first unchecked [ ] task in §7 under the standard loop contract in docs/LOOP_CONVENTIONS.md. Commit scope jev, task IDs JEV-n. ONLY WHAT NEITHER FILE STATES: (1) JEV-1 IS THE GATE — the probe it writes is this loop's kill authority; run it plus node scripts/graph-lint.mjs docs/JEV_REACH_ROADMAP.md and node scripts/governance.mjs docs/JEV_REACH_ROADMAP.md FIRST every wakeup, and a non-zero exit halts the loop whatever §7 says. Until the probe exists, writing it IS the task. (2) MEASURE THE ROUTES, BUY NEITHER — §10 names E-KEY, E-FORK and E-VENDOR; what it does not say is that JEV-1 closes by reporting both routes, their prices and the patch diff to the user and then stopping, because a loop that picks its own paid credential has no gate left. (3) THE PROBE NEVER SHRINKS — run node ~/.claude/scripts/gate-guard.mjs before every commit claiming green, and every §8 iter line carries its fail: mode when it found one, because iter k counts iterations of THAT task. DONE ALSO REQUIRES, beyond the standard gates: probe exit 0, the §6 row IDs the task claims, and the measured numbers pasted into §8 — queries passed, seconds per fetch, browser calls avoided, dollars spent. STOP: TARGET when no [ ] remains and JEV-8's holdout actually ran; BUDGET at 8 tasks, 24 iterations or $5 of model spend, whichever comes first; STALL after 3 iterations with no row changing state and no new failure mode. A closed path is a valid output — if R1 cannot go green without a purchase the user declines, say the work is finished and recommend stopping rather than inventing a second reader.
