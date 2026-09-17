# AGENT_REACH_LOOP — port the keyless half of agent-reach. Start it with three words:
#
#   /loop /agent-reach
#
# That slash command is generated from the last line of this file. If it is
# missing or the listing says STALE, regenerate:
#   node ~/.claude/scripts/loop-prompt.mjs --install
#
# The raw form still works: /loop $(tail -1 AGENT_REACH_LOOP.sh)
#
# Ledger:   docs/AGENT_REACH_ROADMAP.md  (tasks AR-1..AR-7, gaps G1-G5,
#           rows R1-R8 in §6, budget §4, escalations §10, loop graph §12)
# Contract: docs/LOOP_CONVENTIONS.md — done-criteria, truth rules, repo hard
#           constraints, escalation, cadence, stop conditions, persistence.
#           The prompt below carries only what is true of THIS loop.
# Why:      agent-reach (82k stars, MIT) is an installer and a doctor, not a
#           library — its CLI has no fetch and no search, and its MCP server
#           exposes one tool, get_status. The capability is the endpoints its
#           SKILL.md teaches. Two of them were measured keyless on 2026-09-17:
#           r.jina.ai returned a SEC page as markdown and a Yahoo quote in
#           8.97s/58,300 bytes, and https://mcp.exa.ai/mcp listed web_search_exa
#           over plain JSON-RPC with no auth. Those two replace a dead Tavily
#           and a fallback-less fetch path. The cookie channels — Twitter,
#           Reddit, Xiaohongshu, Facebook, Instagram, LinkedIn — replay a
#           personal login and are forbidden in a paid product (§3.1).
# Live:     measured 2026-09-17 — Vercel functions 12/12 (Hobby cap),
#           market-server-prod is scale-to-zero and answered /api/health 200,
#           gravity-api-prod frozen at v228 (2026-07-07), Fly's builder 403s on
#           an overdue invoice, and the working branch is 1085 commits ahead of
#           main with 140 touching services/.
# Check:    npm run loops   (graph-lint -> governance -> gate-guard -> loop-lint)
#           node scripts/reach-probe.mjs   (exists once AR-1 lands)
Read docs/AGENT_REACH_ROADMAP.md IN FULL FIRST — §1 measured truth, §2 anchors, §3 doctrine, §4 budget, §6 rows, §9 stop, §10 escalation, §11 cadence and the §12 loop graph all bind and are NOT repeated here. Then do the first unchecked [ ] task in §7 under the standard loop contract in docs/LOOP_CONVENTIONS.md. Commit scope reach, task IDs AR-n. ONLY WHAT NEITHER FILE STATES: (1) AR-1 IS THE GATE — scripts/reach-probe.mjs is this loop's kill authority; run it plus node scripts/graph-lint.mjs docs/AGENT_REACH_ROADMAP.md FIRST every wakeup, and a non-zero exit halts the loop whatever §7 says. Until the probe exists, writing it IS the task. (2) KEYLESS OR ESCALATE — every path added must run with the provider environment unset (R4); a path needing a paid key is E-K, never a task, and that includes reviving Tavily. (3) NO COOKIE CHANNELS EVER — §3.1 forbids Twitter, Reddit, Xiaohongshu, Facebook, Instagram, LinkedIn and Boss because they replay a personal login into a product we charge for; R6 greps the repo for TWITTER_AUTH_TOKEN, TWITTER_CT0, xhs_cookie and rdt_cookie, and an iteration that thinks it found an exception logs E-S instead of deciding. (4) TWELVE IS THE CAP — apps/market-ui/api is at 12 of 12 Vercel Hobby functions, so a new route joins a dispatcher and a thirteenth file is E-V; a new dispatcher path missing from the vercel.json rewrite exclusion is swallowed by Fly. (5) PROD IS READ-ONLY — measure against market-server-prod.fly.dev and gravity-api-prod.fly.dev, change code locally, and deploying is E-D because Fly's builder is 403 on an unpaid invoice. (6) THE PROBE NEVER SHRINKS — deleting or loosening an assertion to make a task pass is what gate-guard catches; run node ~/.claude/scripts/gate-guard.mjs before every commit claiming green. (7) AR-6 STOPS AT A SPEC — the transcript path needs a deploy (E-D) and a residential proxy (E-P), both user-only. DONE ALSO REQUIRES, beyond the standard gates: probe exit 0, the §6 row IDs the task claims, and the measured numbers pasted into §8 — bytes and seconds for a fetch, result count and resolvable URLs for a search, function count, cumulative dollars. BUDGET: 7 tasks, 18 iterations or $10 of spend, whichever comes first.
