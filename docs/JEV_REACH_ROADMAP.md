# JEV_REACH_ROADMAP — browser-use/jev-ultrafast in alphagravity

Ledger for `JEV_LOOP.sh`. Tasks JEV-1..JEV-8, gaps G1-G6, rows R1-R8 in §6.
Contract: `docs/LOOP_CONVENTIONS.md`. Doctrine: `~/.claude/LOOP_SPEC.md`.

---

## 1. Measured truth

Everything here was read from the upstream repo or this repo on 2026-09-21.
Nothing in this section is inferred.

**What jev-ultrafast is.** MIT-licensed Python browser agent from Browser Use +
TypeSafe. One decision per cycle over a dynamic indexed action space —
operation (`CLICK`, `TYPE_TEXT`, `SELECT`, `SCROLL`, `WAIT`, `DONE`, `BLOCKED`)
plus a target element — with no per-cycle screenshot. Public API is a context
manager:

```python
from jev_ultrafast import Agent
with Agent(url, goals, record_dir=None, screenshots=False) as agent:
    for state in agent.run():
        print(state["elapsed_ms"], state["status"])
```

`state` carries `goal, page, decision, history, status, plan, plan_index,
decisions, text_calls, elapsed_ms, started_at, record, browser`. `status` is one
of `ready | predicted | done | blocked`.

**The credential wall — this decides the loop.** `model.py` reads
`TYPESAFE_MODEL` (default `jev-latest`), `TYPESAFE_API_KEY`,
`TEXT_MODEL_API_KEY`, `TEXT_MODEL_BASE_URL` (default
`https://api.deepseek.com/v1`), `TEXT_MODEL` (default `deepseek-chat`),
`TEXT_MODEL_REASONING`.

- The **Jev decision endpoint is hardcoded** to `https://api.typesafe.ai/v1/systemone`.
  It is **not** configurable by env var or constructor arg.
- `api.typesafe.ai` direct access is **waitlisted** (console.typesafe.ai).
- Published price: **$0.042 / 1M input tokens, output free, no free tier.**
- The text half needs no new spend: the default is already `deepseek-chat`, and
  `DEEPSEEK_API_KEY` is one of the two live keys in this repo.

**Routes, live-probed 2026-09-21 by `scripts/jev-probe.mjs --routes`.** Secondary
commentary claimed OpenRouter, Vercel AI Gateway and Cloudflare all served Jev
without the waitlist. The APIs say otherwise, and the APIs win:

| Route | Measured | Consequence |
|---|---|---|
| `api.typesafe.ai/v1/systemone` | **HTTP 405** to a GET | endpoint is alive and POST-only; needs the waitlisted key |
| OpenRouter `/api/v1/models` | **HTTP 200, 446 models, zero matching `/jev\|typesafe/`** | **does not serve Jev.** The no-waitlist claim is false |
| Cloudflare Workers AI | documents `typesafe/jev`, version `jev-1.13.0`, third-party | real route; needs a Cloudflare account id + API token |

So the patch in G2 is **not** a one-line URL swap. Cloudflare's
`/client/v4/accounts/$ID/ai/run/typesafe/jev` takes its own request and response
shape, so reaching it means a URL change **plus** a body adapter whose size has
not been measured. Sizing that adapter is the first thing JEV-2 does if E-KEY
resolves toward Cloudflare.

**What upstream actually measured.** Median task time 9.450s → 7.092s (25%),
browser protocol calls 1,092 → 101, Google Flights Zürich→London 7.1s, Wikipedia
2.798s, hotel filter 1.896s. The success rate behind those numbers is **three
repeats of one task on one browser profile**. That is a demo, not a reliability
benchmark, and this ledger never cites it as one.

**Declared upstream limitations, verbatim in scope terms:** no shadow roots, no
frames, no canvas, no file upload, no pop-up tabs, no nested scrolling, no custom
keyboard widgets; the accessible-name spec is not fully implemented; and
`DONE` does not mean the task succeeded — "outcome verification requires
independent checks".

**What this repo already has.** `scripts/reach-eval.mjs` grades a keyless reader
against `scripts/reach-queries.json` — 12 dev / 8 holdout, pre-registered and
hash-locked. `scripts/reach-probe.mjs` is the kill authority for
`docs/AGENT_REACH_ROADMAP.md`, whose **R5 is red and whose loop is STOPPED on an
escalation** that names exactly this gap: no reader that survives bot walls
without a paid subscription. Firecrawl was measured reading PDFs and Reuters at
~7 credits. Keyless Jina is blind to PDFs, 403s on Reuters, and rate-limits at
~36 fetches.

---

## 2. Anchors

| Thing | Where |
|---|---|
| Upstream | `https://github.com/browser-use/jev-ultrafast` (MIT) |
| This loop's kill authority | `scripts/jev-probe.mjs` (`--routes`, `--self-check`) |
| Reader eval harness | `scripts/reach-eval.mjs` |
| Pre-registered split | `scripts/reach-queries.json` |
| Sibling kill authority | `scripts/reach-probe.mjs` |
| The loop this unblocks | `docs/AGENT_REACH_ROADMAP.md` (R5 red, STOPPED) |
| Python host service | `services/gravity-api` |
| Ingestion entry | `pipeline.py`, source `news.py` |
| Loop contract | `docs/LOOP_CONVENTIONS.md` |

---

## 3. Doctrine

1. **JEV-1 is the gate.** It writes `scripts/jev-probe.mjs`. Until that probe
   exists, writing it *is* the task. A non-zero exit halts the loop whatever §7
   says.
2. **A browser is the last resort, never the first.** Any URL a plain GET,
   `r.jina.ai` or Firecrawl already reads stays on that path. jev-ultrafast is
   for what those cannot reach: login walls, bot walls, and pages whose content
   only exists after an interaction. A browser used where a GET works is a
   20×-slower regression that will not show up as an error.
3. **`DONE` is not success.** Upstream says so. Every jev call in this repo is
   graded by an independent check on the returned text — never by `status`.
4. **No new paid credential without an escalation.** §4 of
   `docs/LOOP_CONVENTIONS.md` and LOOP_SPEC both bind. The Jev key is an
   escalation on its first iteration, not a decision the loop makes.
5. **Patching upstream is a vendored fork, read before it enters.** The one-line
   base-URL change is the only sanctioned patch. Any file entering the repo the
   loop did not write must be read first — that is an §4 escalation trigger.
6. **Reuse the eval, do not build one.** `scripts/reach-eval.mjs` and its
   hash-locked split already encode the pre-registration discipline. jev enters
   as another reader arm inside it. A fresh harness would be a fresh chance to
   tune the analysis.
7. **Interim looks are descriptive.** A 12-query dev split checked every
   iteration is repeated peeking. Report a trend; the holdout decides.

---

## 4. Budget

- **8 tasks, 24 iterations, or $5 of model spend, whichever comes first.**
- Jev is billed input-only at $0.042/1M — the dominant cost is wall-clock browser
  time, not tokens. Log seconds as well as dollars in §8.
- $0 of new subscriptions. A key, a proxy or an invoice is an escalation.

---

## 5. Gaps

- **G1 — no reader survives a bot wall.** `docs/AGENT_REACH_ROADMAP.md` R5 is red
  across 3 iterations: bot-gated head resolver, evidence discarded on empty,
  keyless Jina rate limit. The loop stopped rather than buy a reader.
- **G2 — the Jev endpoint is hardcoded, and the cheap way round it does not
  exist.** No env var reaches a gateway. OpenRouter was live-probed and does not
  carry Jev at all. The only non-waitlist route measured is Cloudflare Workers
  AI (`typesafe/jev`), which needs a URL patch **and** a request/response adapter
  this repo would own — not the one-liner the commentary implied.
- **G3 — `DONE` is unverified by construction.** Upstream states outcome
  verification is the caller's job; nothing in this repo does it yet.
- **G4 — the escalation queue is drained by hand.** `hyperresearch escalation
  list --status queued` is worked by a human-driven Chrome agent today.
- **G5 — paywalled news is silently missing, not flagged.** `news.py` has no
  path that distinguishes "no article" from "403 at the wall".
- **G6 — no cost ceiling exists for a browser reader.** A per-fetch wall-clock
  and dollar cap has to exist before the path is reachable from ingestion.

---

## 6. Rows — the gate

Binary. One assertion each. `scripts/jev-probe.mjs` owns every row. A row whose
owner task in §7 is still `[ ]` reports KNOWN and does not exit non-zero.

| Row | Assertion | Owner |
|---|---|---|
| R1 | A Jev decision call returns HTTP 200 for a fixed minimal payload, and the probe prints which route served it (`typesafe` \| `cloudflare`) and the measured cost. Absent a key, R1 is RED and the loop escalates — it never stubs. **Owner moved JEV-1 → JEV-2** on 2026-09-21 when E-KEY resolved to Cloudflare: JEV-1 can measure which routes exist, but the decision call itself needs JEV-2's body adapter. Assertion text unchanged. | JEV-2 |
| R2 | `jev_ultrafast.Agent` imports and drives a local browser to `status == "done"` on one fixed offline fixture page, no network beyond the model calls. | JEV-2 |
| R3 | For a fixed bot-walled URL that keyless Jina 403s on, the jev reader returns ≥2 KB of text within 60s, and that text contains a pre-registered literal string from the page. | JEV-3 |
| R4 | `DONE` is never trusted: the probe asserts a jev result carrying `status == "done"` with empty or fixture-mismatched text is rejected by the independent check and reported as rejected, not as success. | JEV-4 |
| R5 | On the 12-query dev split in `scripts/reach-queries.json`, the jev arm scores ≥ the keyless-Jina arm on queries-passed, with the queries-file hash unchanged. Descriptive only. | JEV-5 |
| R6 | Every jev fetch is bounded: exceeding the per-fetch wall-clock or dollar cap aborts and returns a typed failure, proven by a forced-timeout fixture. | JEV-6 |
| R7 | A URL the plain GET path already reads never reaches jev — proven by a counter the probe reads, asserting 0 browser calls on an all-reachable batch. | JEV-7 |
| R8 | The 8-query holdout runs once, at the sweep, unmodified, and its numbers are pasted into §8. | JEV-8 |

---

## 7. Tasks

- [x] **JEV-1 · The gate.** Write `scripts/jev-probe.mjs` with all eight rows,
      R1 live and R2-R8 reporting KNOWN against their open owners. Measure the
      Jev route: try `api.typesafe.ai` with any existing key, then determine
      exactly what an OpenRouter route costs in patch surface. Do not buy
      anything. Escalate with the two routes, their prices and the patch diff.
      `review: human` · `ceiling: 3`
- [ ] **JEV-2 · Vendor it, read it, adapt it, run it offline.** Bring
      jev-ultrafast in under `services/gravity-api` via `uv`, read every file
      that enters, and drive one fixed local fixture page to `done`. No live
      site yet. **Now also owns R1**, because E-KEY resolved to Cloudflare on
      2026-09-21 and a decision call needs the adapter: size the request and
      response shapes against
      `/client/v4/accounts/$ID/ai/run/typesafe/jev` before writing anything, and
      report the diff as E-FORK. The decision call is blocked until
      `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` exist; the
      vendor-read-and-size half is not blocked. `ceiling: 3`
- [ ] **JEV-3 · The reader.** One function: URL in, page text out, typed failure
      on block. Wired behind the existing GET → Jina → Firecrawl chain as the
      last arm only. Prove R3 on the pre-registered bot-walled URL. `ceiling: 4`
- [ ] **JEV-4 · Independent verification.** The check that grades a jev result
      on returned text and rejects a lying `DONE`. Prove R4. `ceiling: 3`
- [ ] **JEV-5 · Grade it on the dev split.** Add the jev arm to
      `scripts/reach-eval.mjs`, run the 12 dev queries, report the trend. Do not
      call a result. `ceiling: 3`
- [ ] **JEV-6 · Caps.** Per-fetch wall-clock and dollar ceilings, a forced-timeout
      fixture, and the typed abort. Prove R6. `ceiling: 3`
- [ ] **JEV-7 · Last resort, enforced.** The counter proving a reachable batch
      makes 0 browser calls, plus the `news.py` path that flags a 403 wall
      instead of dropping the article. Prove R7. `ceiling: 3`
- [ ] **JEV-8 · Sweep.** Run the 8-query holdout once, unmodified. Paste every
      number into §8: queries passed, seconds per fetch, dollars spent, browser
      calls avoided. Then report which stop condition fired. `review: human` ·
      `ceiling: 2`

---

## 8. Progress log

Format: `- JEV-n · iter k · R1 green, R3 red · <measured numbers> [· fail: <mode>]`
Escalations: `- ESCALATION · JEV-n · <what was asked, what came back>`

- JEV-1 · iter 1 · R1 KNOWN, R4 green, R2/R3/R5/R6/R7/R8 KNOWN · `scripts/jev-probe.mjs`
  written, 8 rows, 18 self-checks green, probe exit 0. Routes measured unauthenticated,
  $0 spent: `api.typesafe.ai/v1/systemone` HTTP 405 (alive, POST-only, waitlisted key);
  OpenRouter `/api/v1/models` HTTP 200, **446 models, 0 matching `/jev|typesafe/`**;
  Cloudflare Workers AI documents `typesafe/jev` v1.13.0 (third-party). Keys in repo:
  `DEEPSEEK_API_KEY` present, `TYPESAFE_API_KEY` / `OPENROUTER_API_KEY` /
  `CLOUDFLARE_API_TOKEN` all absent.
  **Finding against §1 as first written:** the claim that OpenRouter and Vercel AI
  Gateway serve Jev without a waitlist came from secondary commentary and is false
  against the live API; §1, §5 G2 and §10 E-FORK corrected, and the Cloudflare route is
  a URL patch **plus** an unmeasured body adapter, not one line.
  **Probe defect found and fixed before the commit claiming green:**
  `AbortSignal.timeout` left a live timer and Node on Windows aborted teardown with
  `!(handle->flags & UV_HANDLE_CLOSING)` — exit 127 on a run whose rows all passed. A
  gate whose exit code is decided by a teardown race is not a gate. Owned timer +
  `clearTimeout`; exit 0. Self-checks 14 → 18, none removed. · fail: no-jev-credential
- **ESCALATION · JEV-1 · §10 E-KEY.** Every remaining task needs one Jev decision call
  and no route to one exists without a purchase. Asked: which route, if any. Measured
  options — (a) join the typesafe.ai waitlist, unknown wait, price $0.042/1M input,
  output free, no free tier; (b) Cloudflare Workers AI `typesafe/jev`, available now,
  needs a CF account id + token **and** the E-FORK body adapter; (c) decline, and close
  this path per §9 — `docs/AGENT_REACH_ROADMAP.md` R5 then stays red with no reader.
  The loop halts here on escalation, not on TARGET.
- **ESCALATION RESOLVED · JEV-1 · the user chose (b) Cloudflare Workers AI on
  2026-09-21.** That authorises E-FORK. Two consequences recorded rather than assumed:
  (i) **R1's owner moved JEV-1 → JEV-2.** On the Cloudflare route a decision call is
  impossible until the body adapter exists, and the adapter is JEV-2's work. Leaving R1
  on JEV-1 would have armed it the instant JEV-1 ticked and halted the loop on a missing
  instrument — the ordering fault `scripts/reach-probe.mjs` records for R5 moving
  AR-4 → AR-5. The §6 assertion text is unchanged, R1 must still be green before the
  JEV-8 sweep, and `scripts/jev-probe.mjs --self-check` now asserts both the new owner
  and that this ledger documents the move, so a silent re-point fails the checker.
  Self-checks 18 → 20: the single case `R1 owner is the gate task` was replaced by
  three — owner-is-the-task-that-can-measure-it, ledger-records-the-move, and
  no-row-owned-by-a-task-that-cannot-exist. That is the one check removed in this
  loop's history, and it was removed because it asserted a fact this escalation
  changed; `gate-guard` reports the file clean. (ii) **JEV-1 ticks; the loop is not
  unblocked.**
  `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are still absent from the repo, so
  JEV-2 proceeds only as far as vendor-read-and-size until the user supplies them.

---

## 9. Stop

- **TARGET** — no `[ ]` remains **and** JEV-8's holdout sweep actually ran.
- **BUDGET** — 8 tasks, 24 iterations, or $5, whichever comes first.
- **STALL** — 3 consecutive iterations, no row changing state, no new failure
  mode. Report the stuck row. Do not widen scope.
- **KILL** — `node scripts/governance.mjs docs/JEV_REACH_ROADMAP.md` non-zero, or
  `scripts/jev-probe.mjs` non-zero, halts the loop whatever §7 says.

A closed path is a valid output. If R1 cannot go green without a purchase the
user declines, the correct end is: say the work is finished, say why, recommend
stopping. Do not invent a second reader to keep the loop alive.

---

## 10. Escalations

Halt and ask, never decide alone:

- **E-KEY** — any `TYPESAFE_API_KEY`, OpenRouter balance, or gateway account.
  Price is known ($0.042/1M input, no free tier); the decision is not the loop's.
- **E-FORK** — the hardcoded-URL patch plus the Cloudflare body adapter, because
  it is a code change to a third-party file this repo would then own, and it is
  larger than one line.
- **E-VENDOR** — every upstream file entering the repo, per §4 of
  `docs/LOOP_CONVENTIONS.md`.
- **E-DEP** — any new npm or Python dependency beyond the vendored package.
- **E-DEPLOY** — anything requiring a Fly deploy. Fly is invoice-blocked; this
  work is local until that clears.
- **E-SCOPE** — any request to point jev at a site with a login the user owns.
  Credentials in a browser agent are the user's call, every time.

---

## 11. Cadence

This loop **works**, it does not watch: every iteration is edit → run probe →
log. Schedule the next wakeup at **120 seconds**. The exception is a jev run over
the dev split, which is minutes of wall clock — background it and use a
1200–1800s fallback heartbeat rather than polling.

---

## 12. Loop graph

```mermaid
flowchart TD
    W["wake · 120s"] --> P["gate · JEV-1 writes the probe, modelled on scripts/reach-probe.mjs"]
    P --> G{"probe exit 0?"}
    G -->|no| H["halt · §9 KILL"]
    G -->|yes| K{"R1 · Jev route reachable?"}
    K -->|no| E["§10 escalation · E-KEY or E-FORK"]
    K -->|yes| T["first unchecked task · §7"]
    T --> C["chain: GET then r.jina.ai then Firecrawl then jev · §3"]
    C --> V["verify returned text · never status done · §6 R4"]
    V --> D["grade on scripts/reach-queries.json via scripts/reach-eval.mjs"]
    D --> L["log numbers · §8"]
    L --> N["node scripts/governance.mjs · node scripts/graph-lint.mjs"]
    N --> S{"§9 · TARGET, BUDGET or STALL?"}
    S -->|no| W
    S -->|yes| X["stop · name the condition · unblocks docs/AGENT_REACH_ROADMAP.md R5"]
    E --> H
    C -.->|"reader arms feed"| news_source
    C -.->|"never SEC, edgartools owns it"| sec_edgar
    D -.->|"downstream consumer"| deepResearchService
```
