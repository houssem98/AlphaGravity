# JEV_REACH_ROADMAP — browser-use/jev-ultrafast in alphagravity

Ledger for `JEV_LOOP.sh`. Tasks JEV-1..JEV-8, gaps G1-G6, rows R1-R9 in §6.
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

JEV-1 warned here that reaching Cloudflare therefore meant a URL change plus a
body adapter of unmeasured size. **JEV-2 measured it and that warning was too
pessimistic** — see "The Cloudflare adapter, sized" below. The warning is kept
rather than deleted because it is what the loop believed when it asked the user
to choose a route.

**What upstream actually measured.** Median task time 9.450s → 7.092s (25%),
browser protocol calls 1,092 → 101, Google Flights Zürich→London 7.1s, Wikipedia
2.798s, hotel filter 1.896s. The success rate behind those numbers is **three
repeats of one task on one browser profile**. That is a demo, not a reliability
benchmark, and this ledger never cites it as one.

**The dependency surface, measured 2026-09-21 from `pyproject.toml` and PyPI.**
`jev-ultrafast` is not one package. It requires `browser-harness==0.1.13`, which
in turn hard-pins `cdp-use==1.4.5`, `fetch-use==0.4.0`, `pillow==12.3.0` and
`websockets==15.0.1`. Two consequences:

- **It may not share gravity-api's venv.** That venv runs `websockets 16.0`, and
  `requirements.txt` carries `websockets>=12.0  # Binance live market WS streams`.
  `browser-harness`'s `==15.0.1` would **downgrade the package the live market
  data path depends on**. `pillow` would move 12.2.0 → 12.3.0 as well. So jev
  gets its **own `uv` venv and runs out-of-process**, called as a subprocess that
  returns JSON — which is also the simpler design, since it drives a browser.
- **`browser-harness` drives a real Chrome over CDP**, not Playwright, and
  describes itself as controlling "your real browser". There is no headless
  server story here. Combined with Fly being invoice-blocked, this work is
  local-only and is not a prod ingestion path in its current form.

Host env checked: Python 3.12.10 (upstream needs ≥3.12), `uv` 0.12.3, `httpx`
0.28.1 and `h2` 4.3.0 already present.

**The Cloudflare adapter, sized 2026-09-21 — smaller than §1 first warned.** The
Cloudflare model page documents the *same* systemone contract: `state` +
`questions` in, `answers` with `choice` / `probabilities` / `confidence` out. So
the fork is not a body rewrite. Measured delta, all inside `model.py`:

1. the URL, currently the literal `https://api.typesafe.ai/v1/systemone` at one
   call site in `choose()`, becomes `…/client/v4/accounts/$ID/ai/run/typesafe/jev`;
2. the bearer becomes `CLOUDFLARE_API_TOKEN` — `post_json` already sends
   `Authorization: Bearer …`, so it needs no change;
3. Cloudflare wraps replies in `{result, success, errors, messages}`, so
   `result["answers"]` and `result["model"]` must be read one level down. `model`
   is the only field that may be absent, and `agent.py` never reads it — only
   `decision["usage"]`, `["probabilities"]`, `["confidence"]`, `["latency_ms"]`.

Roughly six lines at one call site, not an adapter. **And JEV-2 then found that
even those six need not be a fork**: `post_json` is a module global called bare at
both call sites, so `services/jev-reach/jev_cf.py` replaces the global and upstream
stays pristine, installed from a pinned git ref. **Unverified**: whether
Cloudflare accepts `state` as an *object* (upstream sends `{page, elements,
recent_actions}`; the documented example passes a string). That cannot be settled
without a token, and it is the one thing that could still make this expensive.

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
| jev home (isolated venv, out-of-process) | `services/jev-reach` |
| Cloudflare redirect shim | `services/jev-reach/jev_cf.py` |
| Shim's offline tests | `services/jev-reach/test_jev_cf.py` |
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
| R9 | **The isolation invariant.** `services/gravity-api/requirements.txt` never names `browser-harness`, `jev-ultrafast`, `cdp-use` or `fetch-use`, and never pins `websockets` to 15.x. Added by JEV-2 on 2026-09-21 after measuring that `browser-harness`'s `websockets==15.0.1` would downgrade the 16.0 the Binance market WS path runs on. Added, not weakened: it guards a failure this loop could otherwise cause in a service it does not own. | JEV-2 |

---

## 7. Tasks

- [x] **JEV-1 · The gate.** Write `scripts/jev-probe.mjs` with all eight rows,
      R1 live and R2-R8 reporting KNOWN against their open owners. Measure the
      Jev route: try `api.typesafe.ai` with any existing key, then determine
      exactly what an OpenRouter route costs in patch surface. Do not buy
      anything. Escalate with the two routes, their prices and the patch diff.
      `review: human` · `ceiling: 3`
- [ ] **JEV-2 · Vendor it, read it, adapt it, run it offline.** Bring
      jev-ultrafast in via `uv` **into its own isolated venv, never
      gravity-api's** — `browser-harness` pins `websockets==15.0.1` against the
      16.0 the Binance market WS path runs on (§1) — and call it
      out-of-process. Read every file that enters, and drive one fixed local
      fixture page to `done`. Upstream ships `jev_ultrafast/static/fixture.html`
      and `tests/test_agent.py`; use them rather than authoring a fixture. No live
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
- JEV-2 · iter 1 · R1 KNOWN, R2 KNOWN · vendor review done in the scratchpad clone, nothing
  entered the repo. Upstream is 38 files; the runtime package is 8 (~1,000 lines):
  `agent.py` 194, `browser.py` 194, `model.py` 198, `demo.py` 145, `questions.py` 26,
  `snapshot.js` 107, `static/app.js` 244, `__init__.py` 6. Read in full: `model.py`,
  `questions.py`, `.env.example`, `pyproject.toml`, `__init__.py`; read by grep for the
  points that matter: `agent.py` (consumes `decision["usage"|"probabilities"|"confidence"|
  "latency_ms"]`, never `decision["model"]`), `browser.py` (CDP via `browser_harness`).
  **Cloudflare adapter sized: ~6 lines at one call site in `model.py`, not a body rewrite** —
  the CF model page documents the same `state`+`questions` → `answers{choice,probabilities,
  confidence}` contract, so only the URL, the bearer env var and CF's
  `{result,success,errors,messages}` envelope differ. This CORRECTS the JEV-1 entry's
  "unmeasured body adapter". One thing stays unverified without a token: CF's documented
  example passes `state` as a string while upstream sends an object.
  **Dependency conflict found:** `browser-harness==0.1.13` hard-pins `websockets==15.0.1`;
  gravity-api runs 16.0 under `websockets>=12.0  # Binance live market WS streams`, so
  sharing that venv would downgrade the live market data path. Also pulls `cdp-use==1.4.5`,
  `fetch-use==0.4.0`, `pillow==12.3.0` (installed 12.2.0). Resolution: isolated `uv` venv,
  out-of-process, logged under §10 E-DEP. Host env fine — Python 3.12.10, uv 0.12.3.
  · fail: shared-venv-would-downgrade-binance-websockets
- JEV-2 · iter 2 · R1 KNOWN, R2 KNOWN, R4 green, R9 green · **no fork was needed.**
  `post_json` is a module global called bare at both call sites in `model.py` (lines 119
  and 170), so replacing `jev_ultrafast.model.post_json` redirects the decision call and
  leaves upstream pristine. E-FORK therefore does not fire: `services/jev-reach/jev_cf.py`
  is 40 lines that delegate to upstream's own `post_json` for HTTP, retries and HTTP/2
  rather than reimplementing them. Installed from a pinned git ref
  (`1231850a0bf1a0c0341fe408ef1668dbbfdfac46`) into an isolated `uv` venv at
  `services/jev-reach/.venv`, which is gitignored — so no upstream file entered the repo
  and E-VENDOR does not fire either. **Isolation verified by measurement, not assumed:**
  gravity-api's venv still reports `websockets 16.0` / `pillow 12.2.0`; jev-reach's
  reports `15.0.1` / `12.3.0`. `Agent(url, goals, *, record_dir, screenshots)` imports and
  `jev_cf.install()` routes. Offline tests `services/jev-reach/test_jev_cf.py` **10 passed
  in 0.44s**, no credentials and no network: URL rewritten, CF token swapped in, body
  forwarded unchanged, envelope unwrapped, `success: false` raised rather than unwrapped
  into something shaped like answers, text-model call passed through, and the upstream URL
  literal pinned against `inspect.getsource(model.choose)` so upstream drift cannot
  silently un-route the redirect.
  **Probe repointed and a new row added.** R2/R3's paths still named
  `services/gravity-api`, which the isolation decision abandoned — a gate pointing at an
  abandoned path can never go green. Repointed to `services/jev-reach`, and **R9 added**
  to guard the isolation invariant. Self-checks 20 → 25.
  **The self-check caught its own author:** `gravityIsClean` built its regex in a template
  literal as `` `^\s*${p}` ``, where `\s` is just "s" and `` is a backspace, so the
  detector matched nothing and two R9 cases failed. Fixed to `` `^\s*${p}\b` ``.
  Probe now 2/9 green, 7 KNOWN, 0 RED, exit 0. · fail: template-literal-escape-in-detector
- JEV-2 · iter 3 · R1 KNOWN, R2 KNOWN, R4 green, R9 green · **upstream's own suite passes
  against the isolated install: 31 passed in 0.71s**, offline, no credentials. A first run
  showed 4 failed / 27 passed, all four `ModuleNotFoundError: No module named 'examples'`
  — a cwd artifact, not a package defect; re-run with the clone as rootdir, 31/31.
  **Independent confirmation of the shim's seam:** upstream's own tests stub the model with
  `monkeypatch.setattr(model, "post_json", post)` at five call sites. Replacing that module
  global is the seam upstream itself tests through, not a trick this loop invented.
  **JEV-2 cannot close, and the reason is now precise rather than assumed.** R2 requires
  driving a fixture page to `status == "done"`. Upstream's `scripts/smoke.py` documents
  itself as "Explicit live smoke: local fixtures + paid model APIs. Not run by pytest." —
  the fixture drive needs a real decision call, so it needs the Cloudflare token. Offline
  testing cannot reach it, and JEV-2 is at its `ceiling: 3`.
  · fail: fixture-drive-needs-paid-decision-call
- **ESCALATION · JEV-2 · every remaining task is blocked on one credential.** JEV-3 through
  JEV-8 each need a working Jev decision call or the reader that a decision call produces,
  and JEV-2's last row needs one too. `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
  are absent. Per §9 the loop stops here and says which condition fired — this is not
  TARGET and not STALL; it is a hard block on user-only input, and LOOP_CONVENTIONS §6
  says to name exactly what is needed rather than tick idly. What is needed is those two
  values in `services/jev-reach/.env`. Everything that could be built without them has
  been: the redirect, its 10 offline tests, the isolated venv, the R9 guard, and the probe.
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
  it is a code change to a third-party file this repo would then own.
  **Did not fire, 2026-09-21.** JEV-2 found `post_json` is a module global called
  bare at both call sites, so the redirect lives entirely in this repo's own
  `services/jev-reach/jev_cf.py` and upstream is installed unmodified from a
  pinned ref. No third-party file is edited, so there is nothing to own. If that
  ever stops being true — if upstream inlines the request or renames the function
  — E-FORK fires again, and the test pinning the URL literal against
  `inspect.getsource(model.choose)` is what will notice.
- **E-VENDOR** — every upstream file entering the repo, per §4 of
  `docs/LOOP_CONVENTIONS.md`.
- **E-DEP** — any new npm or Python dependency beyond the vendored package.
  **Raised 2026-09-21:** the vendored package is five, not one —
  `jev-ultrafast` + `browser-harness==0.1.13` + `cdp-use==1.4.5` +
  `fetch-use==0.4.0` + `pillow==12.3.0` + `websockets==15.0.1`, all hard-pinned.
  Resolved *within* the loop by isolation rather than by asking, because an
  isolated venv adds nothing to gravity-api's dependency set and therefore is
  not a new dependency of this repo's services. If isolation ever stops holding
  — if anything wants these in `requirements.txt` — that is a fresh E-DEP and
  the loop halts.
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
