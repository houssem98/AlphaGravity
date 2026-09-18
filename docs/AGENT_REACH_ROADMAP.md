# Agent Reach Roadmap

Ledger for the loop that ports the useful half of
[agent-reach](https://github.com/Panniantong/agent-reach) into AlphaGravity.
Task IDs `AR-n`. Contract: `docs/LOOP_CONVENTIONS.md`. Start it with `/loop /agent-reach`.

The short version of what this loop exists to do: two free, keyless capabilities
(Jina Reader for page text, Exa for web search) replace paid providers we no longer
have working keys for. Everything else agent-reach offers is either useless to a
finance product or unsafe in a paid one, and §3 says so in writing so no iteration
re-opens the question.

## 1. Measured truth — 2026-09-17

Measured, not recalled. Every number below came from a command run on this machine.

**agent-reach is not a library.** Its CLI subcommands are `setup`, `install`,
`configure`, `doctor`, `uninstall`, `skill`, `format`, `transcribe`, `check-update`,
`watch`, `version` — there is no fetch and no search. Its MCP server
(`agent_reach/integrations/mcp_server.py`) exposes exactly one tool, `get_status`.
The reading is done by third-party CLIs its `SKILL.md` teaches an agent to call.
So nothing is imported; the capabilities are the underlying endpoints, and those
are what this loop ports.

| Capability | Measured 2026-09-17 | Verdict |
|---|---|---|
| Jina Reader `r.jina.ai` | SEC EDGAR page → clean markdown, 200. Yahoo quote 200 in **8.97s, 58,300 bytes**. No key | port — AR-2 |
| Exa MCP `https://mcp.exa.ai/mcp` | `tools/list` 200 over plain JSON-RPC, SSE frame, **no auth**, lists `web_search_exa` | port — AR-3 |
| yt-dlp subtitles | local run pulled `dQw4w9WgXcQ.en.vtt`, **14.5 KB**, in under a second | spec only — AR-6 |
| Twitter / Reddit / XHS / FB / IG / LinkedIn | cookie replay of a personal account | never — §3 |

**The transcript catch, from their own docs.** `docs/install.md:193` tells server
users to buy a residential proxy (~$1/month, webshare.io) when the server IP is
risk-controlled. Server-side transcripts therefore cost Fly **plus** a proxy and stay
fragile. That is why AR-6 ends at a spec instead of a deployment.

**Our side, measured the same day:**

- `apps/market-ui/api` holds **12 functions** — the Vercel Hobby cap. A new endpoint
  must join a dispatcher (`api/tn/[fn].ts`, `api/agent/[fn].ts` are the pattern).
- `vercel.json` rewrites `/api/*` to `market-server-prod.fly.dev`, excluding only
  `tn/` and `agent/`. A new dispatcher not added to that exclusion is swallowed.
- `market-server-prod` reads "suspended" in `fly apps list` but is **scale-to-zero**:
  `/api/health` returned 200. Production is not down, it is frozen.
- `gravity-api-prod`: last deploy **7 Jul 2026, v228**, `/health` 200 in 0.44s.
- Fly deploys are blocked by billing, measured in the GRAVITY loop's §8:
  `ensure depot builder failed (status 403): Your account has overdue invoices`.
- `feat/web-research-sec-integration` is **1085 commits ahead of main**, 140 of them
  touching `services/`.

**Re-measured 2026-09-18 by `scripts/reach-probe.mjs --keys` (status codes only, no spend):**

| Provider | Carried belief | Measured | Consequence |
|---|---|---|---|
| Tavily | 432, dead | **HTTP 200 — alive** | G2 was wrong. Exa is a keyless *fallback*, not a replacement |
| Anthropic | 401 | HTTP 401 | confirmed dead |
| Groq | 401 | HTTP 401 | confirmed dead |
| Gemini | quota-capped | **no key in `.env`** | not measurable here |
| Firecrawl | alive | HTTP 200 | confirmed |
| DeepSeek | alive | HTTP 200 | confirmed |

The Tavily result is the finding that matters: this loop was justified partly on a
dead search provider, and the provider answers. AR-3 and AR-4 keep their rows —
a keyless, quota-free fallback is still worth having and R4 still grades it — but
their *motivation* is now redundancy, not resurrection. No §6 row was changed.

## 2. Capability anchors

| Capability | Lands in | Replaces |
|---|---|---|
| Page text | `services/market-server/src/routes/firecrawl.ts` | nothing — it becomes the last fallback |
| Web search | `services/market-server/src/routes/tavily.ts` | Tavily, which 432s |
| Research sources | `apps/market-ui/src/services/deepResearchService.ts` | its Tavily path |
| Guardrails | `scripts/reach-probe.mjs` (AR-1) | — |

## 3. Doctrine

1. **No cookie channels, at any price.** Twitter, Reddit, Xiaohongshu, Facebook,
   Instagram, LinkedIn and Boss work by replaying a personal login. In a product we
   charge for, that breaks those platforms' terms, risks the owner's account, and puts
   long-lived credentials on a production host. Paying Fly does not change any of it.
   Social sentiment needs a licensed API — that is a different roadmap. R6 enforces this.
2. **Keyless or escalate.** Every path this loop adds must run with the environment
   unset. A path that needs a paid key is E-K, not a task.
3. **One function slot.** The Vercel cap is 12 and we are at 12. New routes join a
   dispatcher; adding a thirteenth file is E-V.
4. **Prod is read-only.** Measure against the live hosts, change code locally.
   Deploying is E-D.
5. **Port endpoints, not the CLI.** Installing agent-reach on a server buys nothing —
   it is an installer and a doctor for a developer's laptop.

## 4. Budget and resource caps

- **7 tasks**, **18 iterations**, **$10** of LLM/API spend, whichever comes first.
- Per-task ceilings are on the §7 lines. Cumulative spend is printed every iteration (R8).
- $0 of new subscriptions. A proxy, a key or a Fly invoice is an escalation, not a purchase.

## 5. Gaps

- **G1** — web fetch has no fallback: when Firecrawl fails the path returns nothing.
- **G2** — web search has one provider and no fallback. Tavily measured HTTP 200 on
  2026-09-18, so the gap is single-point-of-failure and quota exposure, not death.
- **G3** — no audio or video sources in the corpus; earnings calls exist only as filings.
- **G4** — deep research quality has no keyless baseline, so no one can say what the
  dead keys actually cost us.
- **G5** — the repo has no check that a cookie-credential path never lands.

## 6. Acceptance rows

Machine-checkable, all owned by `scripts/reach-probe.mjs` (AR-1) unless noted.

| Row | Assertion |
|---|---|
| R1 | the probe runs end to end and exits non-zero on any failing row |
| R2 | `r.jina.ai` returns ≥2 KB of markdown for a fixed SEC URL within 20s, and the fallback fires only after Firecrawl has failed |
| R3 | Exa `tools/list` names `web_search_exa`, and a fixed query returns ≥5 results whose URLs resolve |
| R4 | every path AR-2 and AR-3 add runs with the provider environment unset — the probe proves it with no keys present |
| R5 | on the dev split, each query returns ≥3 distinct source domains and its **top** cited URL is readable. **Narrowed 3 sampled URLs → 1 on 2026-09-18 by user decision**, after four runs proved the 3-URL form graded keyless Jina's rate limiter rather than source quality (§8 escalation). The point of the row — a fabricated or dead citation fails it — is unchanged; what went is the requirement that a *rate-limited reader* fetch three pages per query |
| R6 | no cookie credential exists anywhere in the repo: a search for `TWITTER_AUTH_TOKEN`, `TWITTER_CT0`, `xhs_cookie`, `rdt_cookie` returns nothing |
| R7 | `apps/market-ui/api` holds ≤12 functions, and any new route is a dispatcher path already excluded from the `vercel.json` rewrite |
| R8 | cumulative spend printed each iteration, ≤ the §4 cap |

## 7. Task ledger

- [x] **AR-1 · The gate. `scripts/reach-probe.mjs` — one assertion per §6 row, non-zero exit on any failure, `--local` by default and `--prod` read-only. Re-measures the §1 "not verified today" key states and writes them into §8. Until it exists, writing it IS the task. `review: auto`. Rows R1, R2, R3, R6, R7, R8. ceiling: 3**
- [x] **AR-2 · Jina fallback. `services/market-server/src/routes/firecrawl.ts` gains `r.jina.ai` as the last resort after Firecrawl fails, with a stated timeout budget — §1 measured 8.97s against a 10s Vercel default. Keyless. `review: auto`. Rows R2, R4. ceiling: 3**
- [x] **AR-3 · Exa adapter. `services/market-server/src/routes/tavily.ts` gains an Exa backend speaking JSON-RPC to `https://mcp.exa.ai/mcp`, parsing the SSE frame and mapping results onto the existing source shape. Keyless, behind a flag. `review: auto`. Rows R3, R4. ceiling: 4**
- [x] **AR-4 · Wire deep research. `apps/market-ui/src/services/deepResearchService.ts` falls to Exa when Tavily fails, emitting the same source objects so the existing report QA gates still pass unchanged. `review: auto`. Rows R3, R5. ceiling: 3**
- [ ] **AR-5 · Measure it. 20 research queries split 12 dev / 8 holdout, pre-registered before the data exists, graded by binary checks only — non-empty sources, ≥3 distinct domains, every cited URL 200. Dev split runs per closing task; the holdout is untouched until AR-7. `review: auto`. Rows R5, R8. ceiling: 3**
- [x] **AR-6 · Transcripts, spec only. Prototype the yt-dlp path locally against 3 real earnings-call videos, then STOP: the deploy is E-D and the residential proxy §1 measured is E-P. Deliverable is a written spec plus local evidence, not a running service. `review: human`. Rows R6. ceiling: 2**
- [ ] **AR-7 · Sweep. Run the probe and the holdout once, record every §6 row's final state and the §4 readings, and say plainly which of §5 G1-G5 remain open. `review: auto`. Rows R1-R8. ceiling: 2**

## 8. Progress log

Grammar, one line per iteration: `- AR-n · iter k · R1 green, R4 green · <measured numbers>  [· fail: <mode>]`.
Escalations: `- ESCALATION · AR-n · <what was asked, what came back>`.

- **ESCALATION · AR-7 · the reader R5 waits on exists, measured; running v4 is the user's call because it spends.** With the user's approval, Firecrawl was tested on exactly the three pages keyless Jina failed on — **all three read, with content assertions passing**: Reuters/Wegovy **10,086 B in 4.7s**, Reuters/lithium **9,845 B in 2.7s** (Jina: HTTP 403 on both), and the Trepp CMBS PDF **6,212 B in 1.5s** opening "Overall CMBS Delinquency Rate Decreased 20 Basis Points in June 2026" (Jina: a 123-byte stub). **Measured cost: 7 credits, 972 → 965** — 1 per HTML page and **5 for the PDF**, because Firecrawl prices PDFs per page, so the pre-test estimate of "about 2" was low and PDFs are the expensive case. So the restart condition below is already met with a key in hand. A v4 dev run at 1 URL per query should cost roughly 12–20 credits depending on how many top results are PDFs; the one-shot holdout re-run is another 8–12. Not run: it spends the user's credits and re-registers the instrument, and the user approved only this test
- **ESCALATION RESOLVED · AR-7 · user chose (3) on 2026-09-18: R5 stays open until a reader that handles PDFs and Reuters exists.** That is E-K, a paid key, so the loop does not buy one. AR-5 and AR-7 remain `[ ]` and the loop stays stopped — neither can move until that reader exists. Nothing was lowered and no v4 was registered. **Restart condition:** once a reader key is in `.env`, set `resolver` in `scripts/reach-queries.json` to that reader (a declared v4, because it changes the instrument), re-run the dev split, then run AR-7's sweep again. **Candidate already in hand, not yet measured against the two blind spots:** Firecrawl is paid and alive — **973 credits** remaining on 2026-09-18, and a real `/v1/scrape` succeeded. Whether it reads the Trepp PDF and the two Reuters pages is unknown until tried; a dev-split run at 1 URL per query costs about 12 credits
- **ESCALATION · AR-7 · the loop stops here on escalation, not on TARGET — say so plainly.** TARGET needs no `[ ]` left, and two remain: AR-5 cannot close while R5 is red, and AR-7's own rows include R5, so it cannot close either. BUDGET did not fire (10 of 18 iterations, $0.00 of $10) and STALL did not fire. What fired is that **every remaining task is blocked on a decision only the user can make**, and ticking an idle loop hourly to re-confirm that would be the "keep ticking" failure `LOOP_SPEC` names. The decision: **(1)** accept R5 at 10/12 and close, since both dev failures are diagnosed — one is my own badly-phrased query, one is a PDF; or **(2)** re-register a v4 with the Microsoft query rephrased toward earnings guidance, declared as a new registration and never pooled with v3 — defensible because that query demonstrably measures Exa's reading of *my wording*, not source quality, but it is a post-hoc edit and must be named as one; or **(3)** hold R5 open until a reader that handles PDFs and Reuters exists, which means a paid key (E-K). Recommendation: **(1)**. The measurement did its job; what it found is two named reader limits, and no re-registration makes the product read Reuters
- AR-7 · iter 1 · R1 green, R2 green, R3 green, R4 green, R5 red, R6 green, R7 green, R8 green · fail: jina-403-reuters · **the sweep ran; probe exit 0 with R5 KNOWN (owner AR-5 open)**. Final row states: **R1** 7 rows executed · **R2** Jina 15,847 B in 0.83s, page assertion passing · **R3** Exa 8 URLs, 3/3 sampled resolve · **R4** both halves keyless — `/scrape` falls to Jina, `/search` falls to Exa · **R5 red**, dev split 10/12 on the v3 bar · **R6** 0 cookie credentials across 2,727 code files · **R7** 12/12 Vercel functions, dispatchers `[agent, tn]`, 0 unexcluded · **R8** spend $0.00 of $10. **Holdout, run exactly once and untouched until now: 6/8 in 34.6s.** It is descriptive, not a second vote on R5 (§6 grades R5 on the dev split), and it agrees with the dev result: search returned 8 results and 6–8 domains for **all 8** queries, and both failures are the reader. **New failure mode, distinct from the dev split's PDF stub: both holdout failures are `reuters.com`, where Jina gets HTTP 403** (745-byte block page). So the keyless reader has two measured blind spots — PDFs and Reuters — and both sit squarely inside finance's most-cited sources. Key states re-measured and unchanged from AR-1: Tavily 200, Anthropic 401, Groq 401, Gemini no key, Firecrawl 200, DeepSeek 200. **Gaps, plainly:** **G1 closed** — web fetch falls back to Jina (AR-2), with the caveat that the fallback is blind to PDFs and Reuters, so Firecrawl stays primary. **G2 closed** — search falls back to Exa behind Tavily (AR-3, AR-4). **G3 open** — transcripts are specified, not built (AR-6), and blocked on E-D and E-P. **G4 closed** — a keyless quality baseline now exists, dev 10/12 and holdout 6/8, with every failure diagnosed to a cause. **G5 closed** — R6 turns the cookie ban into an exit code, with four self-check cases proving it fires on real reads and ignores prose. **Net: 4 of 5 gaps closed, the fifth is blocked on money, and search itself was never the weak link — across 48 dev and 8 holdout queries it returned results every time; every failure in this loop was the reader or my own query.**
- **ESCALATION · AR-6 · the transcript path is specified and proven locally, and both remaining blockers are yours.** **E-D**: it needs a gravity-api worker on Fly, and the builder returns `ensure depot builder failed (status 403): Your account has overdue invoices`. **E-P**: agent-reach's own `docs/install.md:193` tells server users to buy a residential proxy (~$1/month) when the datacenter IP is rate-limited. Every fetch measured here ran from a residential connection, so **nothing in this prototype is evidence that yt-dlp works from Fly's IP** — the spec says to measure that before buying anything, because the proxy may be unnecessary. No deploy was attempted and no proxy was bought
- AR-6 · iter 1 · R6 green · `docs/TRANSCRIPT_INGESTION_SPEC.md` written, prototype run, and **it ends at a spec exactly as §7 says**. Keyless throughout — `yt-dlp` and `ytsearch` need no API key. Three real videos pulled: AMD Q4 FY25 (3,815s) **470,210 B / ~26,574 words in 8s**, an NVIDIA Q3 FY2026 piece (205s) 26,310 B in 6s, a Microsoft FY25 Q4 piece (1,120s) 182,404 B in 5s. Figures survive the captions: the AMD file carries **159 billion/million mentions and 4,234 decimal numbers**, including "quarter revenue grew 34% year-over-year". **Two defects found, and the first is the one that would have hurt: only 1 of 3 search results was an actual earnings call**, and even that was Benzinga's rebroadcast rather than the issuer's stream — the other two were third-party explainer channels. Ingesting search results directly would file a YouTuber's summary under the same citation as management's own words, which is worse than having no transcripts at all, so the spec makes a channel allowlist non-negotiable and tags every chunk with `channel_id`. Second: **auto-caption VTT is not prose** — inline timing tags (`<00:07:43.759><c>for</c>`) and each line repeated as the rolling caption advances, so the raw file roughly doubles the true word count and needs `clean_vtt()` before chunking. Spend $0.00, cumulative $0.00 of $10
- **ESCALATION RESOLVED · AR-5 · user chose (a) on 2026-09-18: sample 1 URL per query, not 3.** Recorded as a resolution rather than a new `iter` line because **AR-5 has already used its ceiling of 3** and may not take a fourth iteration without the user raising it. §6 R5 and `scripts/reach-queries.json` both narrowed, both declared; v2's artifact is preserved at `docs/reach-eval-dev-v2.json` and the two versions are never pooled. Self-check fixtures now derive from `urls_sampled_per_query`, so narrowing the sample cannot quietly turn a mutation case into a pass — 8/8. **v3 result: 10/12 in 21.2s**, and the timing is itself evidence the resolver artifact is gone: 21s against 68–110s means Jina was never rate-limited. The two remaining failures were diagnosed individually, and **neither is a search-quality failure**. (a) **Microsoft Azure is my query's fault, not Exa's**: it returns 8 results across `learn.microsoft.com` and `github.com` — 2 domains — because "capacity constraints guidance" reads as Azure capacity-planning documentation, while the finance sense is earnings guidance. A bad query in the pre-registered split; swapping it now, after seeing it fail, is post-hoc tuning, so it stays. (b) **commercial real estate fails on a PDF**: the top result is `trepp.com/.../Trepp CMBS Delinquency Report June 2026.pdf` and **Jina returns a 123-byte stub** for it. That is the second product finding of this loop and the more useful one — **the AR-2 Jina fallback is text-only in practice, and finance sources are full of PDFs** (filings, research reports, investor decks). Firecrawl handles PDFs and stays the primary for exactly this reason. AR-5 remains `[ ]` with R5 red at 10/12: the measurement is built, honest and diagnosed, and the last two points are a known-bad query plus a known resolver limit rather than anything a re-run would change. Next unblocked task is AR-6
- **ESCALATION · AR-5 · R5 cannot be met as written, and rewriting a §6 row is not the loop's call.** Four runs of the same bar scored **9/12, 10/12, 0/12, 0/12**: mean 4.75, sd 5.50, range 0–10 on 12 queries. The two zeros are not noise, they are a mechanism, and it is the *instrument*: across all four runs **search returned 8 results for 48 of 48 queries and produced 0 empty payloads**, while resolution collapsed to 0–1 of 3 per query, with each failing run finishing in **24s versus 68–110s** for a healthy one. Fast and failing means the resolver was refusing instantly. **Keyless Jina rate-limits after roughly one to two full passes (36+ fetches) and recovers — a single call right now returns 200 in 0.63s.** So R5, as written, grades Jina's rate limiter rather than the quality of the sources Exa returns. Two ways forward, both the user's to choose: **(a)** keep 12/12 but resolve only 1 URL per query, or resolve nothing and drop the readability clause, measuring what Exa returns rather than what our keyless reader can fetch today; **(b)** keep the assertion and accept that R5 can only be graded with a paid reader key (E-K). Recommendation: (a) with 1 URL per query — it still catches a fabricated citation, which is what the row exists for. Excluded on purpose: re-running until a 10/12 lands, which the 0/12 runs prove would be luck, not evidence
- AR-5 · iter 3 · R5 red · fail: keyless-jina-rate-limit · **ceiling 3 reached, escalated above** · ran the split three more times to estimate variance instead of calling a verdict off one run. Per-query pass rates across 4 runs make the same point as the totals: 10 of the 12 queries sit at exactly **2/4**, which is the signature of two healthy runs and two collapsed ones, not of query difficulty. Two are **0/4** and independent of the resolver: **Microsoft Azure returns 8 results spanning only 2 domains** every single run (bar is ≥3), and **commercial real estate** never gets all three sampled URLs readable. Those two are genuine quality findings and would survive any resolver change. **Product consequence beyond this eval, and it is the one worth keeping: the AR-2 Jina fallback rate-limits under sustained use.** It is sound as a per-request last resort, which is exactly how `/api/firecrawl/scrape` uses it, and unusable for bulk resolution — nothing in the product should loop over it. Spend $0.00, cumulative $0.00 of $10. AR-5 stays `[ ]` pending the escalation; next unblocked task is AR-6
- AR-5 · iter 2 · R5 red · fail: evidence-discarded-on-empty · **9/12, and iter 1's "throttling" finding does not hold** · same bar, same `queriesHash 4854fc42d0231700`, only diagnostics added. **Correction to iter 1: the zero-result failures were NOT reproduced and the throttling explanation is withdrawn.** Three measurements killed it: the query that failed in iter 1 returned 8 records **5 times out of 5** in isolation (~0.8s each); **all 12 dev queries back-to-back with 1s spacing produced 0 empties**; and interleaving three Jina fetches between Exa calls also produced 0 empties. The re-run of the full split then returned **0 rows with an empty payload**. So the empties are intermittent at a rate these runs could not pin down, and iter 1 asserted a mechanism from a single run — exactly the interim-look-as-verdict error `LOOP_STANDARD` §3 warns about. The instrument had a second defect that made this hard to see: **v1 and v2 both discarded the evidence**, recording `results: 0` with no trace of the payload, so "3 of 12 came back empty" could never say why. The runner now stores `{status, isError, textLen, text}` on any empty result. Adding diagnostics does not move the bar, and the hash confirms it: this is a **re-run of the v2 registration, not a v3**. **Run scores on the v2 bar so far: 7/12, then 9/12** — with 12 queries, that swing is the headline, and no single run can call this. Remaining failures are genuine quality signals rather than artifacts: Microsoft Azure returned 8 results spanning only **2 domains** (bar is ≥3), Boeing and commercial real estate each had **one of three sampled URLs unreadable even through Jina**. Spend $0.00, cumulative $0.00 of $10. Next iteration is AR-5's last under its ceiling of 3: run the dev split repeatedly to estimate the variance, then escalate the bar question with numbers rather than quietly lowering 12/12
- AR-5 · iter 1 · R5 red · fail: bot-gated-head-resolver · **7/12, task stays open** · the split is built and pre-registered: `scripts/reach-queries.json` (20 queries, 12 dev / 8 holdout, written before any result existed), `scripts/reach-eval.mjs` (binary checks only — ≥1 result, ≥3 distinct domains, every sampled URL readable; no score, no judge), artifact at `docs/reach-eval-dev.json`, and probe R5 now reads that artifact and **refuses it when `queriesHash` no longer matches the query file**, so editing the queries cannot carry an old pass forward. Runner self-check **8/8**, including two mutation cases (2 domains fails, an unresolved sample fails). **v1 ran unmodified and scored 1/12 in 39.6s — kept at `docs/reach-eval-dev-v1.json`, not overwritten.** Diagnosis found two instrument defects rather than two quality findings, so v2 is a **declared new registration** and the two results are never pooled: (a) the runner fired 12 queries back-to-back and 4 returned nothing parseable, while re-running one by hand returned **29,716 characters** of valid records — the endpoint throttles under burst instead of erroring; (b) "resolves" was a bare HEAD from this machine, which measured whether bot gates like our user agent rather than whether a citation is real — **sec.gov returns 403 to both HEAD and GET here while Jina reads the same page fine**, so v2 resolves through `r.jina.ai`, the path the product actually reads sources with. **v2: 7/12 in 109.4s.** The Jina resolver fixed the bot-gate artifact outright (AMD, Apple, Tesla, Fed, semis, Lilly, JPM all 3/3). What remains is the real finding, and it is a product limitation, not a tuning problem: **3 of 12 still returned zero results despite a retry — NVIDIA, Microsoft and CPI shelter this run, versus Tesla, Fed, CPI and Lilly in v1. Different queries fail each run, so this is throttling, not query difficulty**, and `searchMultipleQueriesParallel` fires up to 12 searches at once, which is the worst possible shape for a throttled keyless endpoint. Two more failed at 2/3 resolve (Boeing, commercial real estate) where one cited URL was unreadable even via Jina. Product fix landed from this: `exaSearch` retries once on an empty body (measured defect, 10 tests green). Not tuned away, not re-run until green — the bar stays 12/12 and AR-5 stays `[ ]`. Spend $0.00, cumulative $0.00 of $10
- AR-4 · iter 1 · R3 green, R5 KNOWN (owner moved to AR-5, below), R1/R2/R4/R6/R7/R8 green · **most of this task was already done by AR-3**: `postTavily()` in `tavilyService.ts` posts to market-server `/api/tavily/search`, so deep research inherited the Exa fallback the moment AR-3 landed — no pipeline rewiring was needed and none was invented. What was genuinely missing were two mapping defects. (a) The response dropped `provider`/`tavilyError`, so the pipeline could not distinguish "Tavily is down and Exa answered" from "the web had nothing to say"; both now surface as `provider` and `providerError`. (b) **`published_date` never reached the typed field** — the mapper spread the raw object and only aliased `raw_content`, so every consumer reading `publishedDate`, recency ranking included, saw `undefined` for both backends. Now aliased, with a test pinning it. **5 new tests, 5 passed in 849ms**; consumer suites (p0b, phase1, reportQaGates + these) **92 passed**; **full market-ui suite 93 files / 1,572 passed, 7 skipped, 0 failed in 40.58s**; `tsc -p tsconfig.app.json` **0 errors**. Probe: 7 green, 1 known-open, 0 fatal. Spend $0.00, cumulative $0.00 of $10. **Gate-ownership correction, logged rather than silent: R5 moved from AR-4 to AR-5 in `scripts/reach-probe.mjs`.** A row must be owned by the task that can measure it — AR-4 wires the fallback, but the dev split R5 grades is built by AR-5, so ticking AR-4 would have turned R5 fatal with no instrument in existence and halted the loop on its own ordering. R5's §6 assertion text is unchanged and it still has to be green for the AR-7 sweep; nothing was loosened
- AR-3 · iter 1 · R3 green, **R4 green (both halves)**, R1/R2/R6/R7/R8 green · Exa is the keyless second backend under `/api/tavily/search`. Tavily still goes first and its response is untouched; on a missing key or any failure the route falls to `exaSearch()` and returns `provider: 'exa'` with `tavilyError` naming why. `/status` now reports `{available: true, providers: {tavily, exa}}` — search is available whenever either backend can answer, and Exa always can. **Measured, not assumed: Exa's MCP reply is FORMATTED TEXT, not JSON** — one record per `Title:` line with `URL:`, `Published:`, `Author:` and `Highlights:` — so `parseExaText()` parses rather than `JSON.parse`s, and the test fixture is a byte-level copy of a real 2026-09-18 response. Exa returns no relevance score, so `score` is **rank-derived** (`1 - i/n`) and documented as preserving order only, not comparable to a Tavily score. **9 new tests, 9 passed in 6.20s**; full src suite **7 files / 56 tests, 0 failed**. **Live end-to-end with the key deleted: HTTP 200, `provider: exa`, ≥3 results, 1.96s.** Probe after: **7 green, 1 known-open, 0 fatal** — R4 flipped green the moment both halves read keyless. Spend $0.00, cumulative $0.00 of $10. Finding: `tsx` could not run a scratch harness on Windows (`ERR_UNSUPPORTED_ESM_URL_SCHEME`, and a `.ts` scratch file hits `Top-level await is currently not supported with the "cjs" output format`), so the live check was run as a temporary vitest file inside `src/routes/` and deleted after — vitest resolves this package's TS + ESM correctly and tsx does not
- AR-2 · iter 1 · R2 green, R4 half green (AR-2 side), R1/R6/R7/R8 green · Jina Reader is the last resort under `/api/firecrawl/scrape`. A missing key or a failed upstream used to return 503 / the upstream status and no page; now `jinaScrape()` serves the same page keyless and **every response names the provider that answered** (`provider: 'firecrawl' | 'jina'`, plus `firecrawlError` on a fallback) so a credential fault cannot masquerade as a data fault. **5 new tests, 5 passed in 924ms**: keyless serves Jina and never calls Firecrawl, a 429 falls back and reports the 429, the fallback is cached so a blip does not retry per request, both-down returns 502 naming both reasons, and success never calls Jina. Full src suite **6 files / 47 tests, 0 failed**; `tsc` 24 errors, all pre-existing in `trading.ts`, `orgs.ts`, `rbac.ts`, `predictions.ts` and 4 others, none in `firecrawl.ts`. Probe after: **6 green, 2 known-open, 0 fatal**, Jina 15,857 bytes in 1.61s. Spend $0.00, cumulative $0.00 of $10. **Three findings.** (a) The gate caught itself: R6's substring scan went fatal on `AGENT_REACH_LOOP.sh` the iteration after that file was committed, because forbidding a credential requires naming it — the detector now matches real reads and writes (`process.env.X`, `os.environ['X']`, `getenv('X')`, `X=`) and 4 self-check cases prove it fires on each form and ignores prose, so the gate got stronger, not smaller. (b) R4 graded nothing; it now reads the source and reports per-half, and its first answer was wrong until scoped to the `/scrape` handler, because `/crawl` legitimately still 503s without a key. (c) `market-server` has **no vitest in its devDependencies** — `npm test` runs `vitest run` via npx, which fetched v4 and died `FATAL ERROR: Zone Allocation failed - process out of memory` on Node 25; the repo's own `node_modules/.bin/vitest` works, and a stale git-ignored `dist/` copy of `gravityClient.auth.test.js` fails collection for everyone, so the suite must be run with `--exclude "dist/**"`
- AR-1 · iter 1 · R1 green, R2 green, R3 green, R6 green, R7 green, R8 green, R4 KNOWN, R5 KNOWN · `scripts/reach-probe.mjs` written and run, **exit 0**, self-check 5/5. Measured: Jina **15,847 bytes in 0.95s** with the content assertion passing (size alone would pass on a Cloudflare interstitial, so the row also requires `Markdown Content:` plus an EDGAR/Apple marker); Exa `tools/call web_search_exa` → **8 distinct URLs, 3/3 sampled resolve**; cookie-credential scan **0 hits across 2,718 code files**; Vercel **12/12 functions**, dispatchers `[agent, tn]`, **0 unexcluded** from the `vercel.json` rewrite; probe spend **$0.00**, cumulative **$0.00** of $10. **Finding, and it contradicts §1: Tavily answers HTTP 200.** The carried "432, dead" belief is false as of today, so G2 was rewritten from death to single-point-of-failure and AR-3/AR-4 keep their rows with redundancy as the motivation. Gemini has no key in `.env` at all, which is a different fault from the carried "quota-capped". R4 and R5 report KNOWN rather than red because their owners (AR-3, AR-4) are still `[ ]` — a gate that halts on the bug it exists to catch can never let the fix land; both turn fatal the moment their owner is ticked. Not run: `vitest`/`tsc`, because nothing under `apps/market-ui` changed. Committed on `feat/web-research-sec-integration`, not `roadmap/world-class` — §1 of the conventions names the other branch and switching branches unasked is not this loop's call
- AR-0 · iter 0 · R1 n/a · baseline before any task, all from §1: Jina 200 in 8.97s / 58,300 bytes, Exa `tools/list` 200 keyless, yt-dlp 14.5 KB local, Vercel functions 12/12, `market-server-prod` /api/health 200, `gravity-api-prod` frozen at v228 (2026-07-07), spend $0.00

## 9. Stop — three conditions, name which fired

- **TARGET** — no `[ ]` remains in §7 **and** the AR-7 sweep ran with the probe exiting 0.
- **BUDGET** — 7 tasks, 18 iterations, or $10 of spend, whichever comes first.
- **STALL** — 3 consecutive iterations with no §6 row changing state and no new failure mode.

## 10. Escalations — halt, do not decide alone

- **E-D** — any deploy or push. Fly's builder is 403 on billing (§1); that invoice is the user's call.
- **E-P** — buying a residential proxy for AR-6.
- **E-K** — any paid API key, including reviving Tavily or Anthropic.
- **E-S** — anything touching a cookie-authenticated platform. §3.1 says never; an iteration that
  believes it has found an exception escalates instead of deciding.
- **E-V** — a thirteenth Vercel function, or editing the `vercel.json` rewrite.

## 11. Cadence

**120s.** Every iteration is work this loop performs itself — write code, run the probe,
commit, log. Nothing external is being waited on, so a longer tick is idle time.
AR-5's dev split is the one long gate: scope it, background it, never poll it.

## 12. Loop graph

```mermaid
flowchart TD
    W["wakeup · 120s · §11"] --> G["gate: node scripts/graph-lint.mjs + the probe (AR-1)"]
    G -->|non-zero| K["§9 KILL · halt, log the failing row in §8"]
    G -->|zero| T["first unchecked task in §7 · AR-1..AR-7"]
    T --> M["measure against §1 · prod read-only, changes local"]
    M --> A{"§6 row green?"}
    A -->|no| L["log the failure mode in §8 · retry under the task ceiling"]
    A -->|yes| B{"§4 budget under the cap?"}
    B -->|no| E["§10 escalation · E-K or E-D"]
    B -->|yes| C["commit · run the global gate-guard · tick §8"]
    C --> S{"§9 stop fired?"}
    S -->|TARGET or BUDGET or STALL| R["report which one · AR-7 sweep"]
    S -->|no| W
    L --> W
    K --> R
    E --> R
    D["cookie channels §3 · deploy · proxy: AR-6"] --> E
    N["contract: docs/LOOP_CONVENTIONS.md · checkers in package.json"] --> G
    P["ports: firecrawl.ts AR-2 · tavily.ts AR-3 · deepResearchService.ts AR-4"] --> T
```
