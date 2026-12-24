# Company feature — external re-audit prompt (V3)

Paste everything below the line into ChatGPT. **Attach the files it names** (or paste
them in batches when it asks). The audit is only as good as the source it actually
read — an audit written from this description alone is worthless and the prompt says so.

---

You are auditing one feature of a financial research product for defects. You are not
reviewing style, architecture taste, or test coverage. You are looking for the places
where the feature **tells the user something untrue**.

## The product

A company-intelligence page. A user types a ticker and gets: headline P&L for the
latest reported period, a metric trend chart, a table of exact XBRL figures, the
company's SEC filings, an AI-written brief, a sentiment read, and a "devil's advocate"
counter-argument. Every number is supposed to be an exact figure from an SEC filing,
carrying the period it covers, the unit it is denominated in, and the filing it came
from.

## Architecture

```
Browser
 └── market-ui (Vite/React :5173)
       ├── REST → market-server (Express :3001)
       │            ├── /api/gravity/*  → proxies gravity-api, injects a service key
       │            └── /api/llm/chat   → proxies Anthropic / Gemini / DeepSeek / Groq
       └── REST → gravity-api (FastAPI :8000) for company routes
                    ├── /v1/company/{t}/filings     SEC submissions + local chunk index
                    ├── /v1/company/{t}/financials  exact XBRL rows from Supabase
                    ├── /v1/company/{t}/trend       a metric across periods
                    └── /v1/company/{t}/sentiment
```

Data: Supabase Postgres. The `financials` table holds ~150,596 exact-XBRL rows across
501 tickers, ingested from SEC `companyfacts`. Filing prose lives in a `chunks` table.
There is no vector DB in the company path.

## Files to read

Ask for these and read them before writing anything. Line counts are current.

**Client — the company page**
```
apps/market-ui/src/pages/CompanyPage.tsx                       314
apps/market-ui/src/components/company/CompanyBrief.tsx         363
apps/market-ui/src/components/company/useCompanyData.ts        229
apps/market-ui/src/components/company/SentimentTab.tsx         185
apps/market-ui/src/components/company/TickerEntry.tsx          137
apps/market-ui/src/components/company/DevilsAdvocate.tsx       123
apps/market-ui/src/components/company/LatestQuarterCard.tsx    116
apps/market-ui/src/components/company/OverviewTab.tsx          110
apps/market-ui/src/components/company/types.ts                 105
apps/market-ui/src/components/company/TranscriptSummary.tsx    103
apps/market-ui/src/components/company/surfaces.ts               99
apps/market-ui/src/components/company/DataTab.tsx               90
apps/market-ui/src/components/company/presentation.tsx          72
apps/market-ui/src/components/company/FilingsTab.tsx            23
apps/market-ui/src/lib/figures.ts
apps/market-ui/src/lib/periods.ts
apps/market-ui/src/lib/secUrl.ts
```

**Server**
```
services/gravity-api/app/api/routes/company.py                 699
services/gravity-api/app/core/analytics/longitudinal_tracker.py
services/gravity-api/app/api/middleware/auth.py
services/gravity-api/app/billing/tiers.py
services/gravity-api/app/billing/capabilities.py
services/market-server/src/routes/gravity.ts
services/market-server/src/routes/llm.ts
```

## What is already fixed — do not report these again

Two prior audit rounds closed 31 rows. Re-reporting a closed row is a false positive
and costs you credibility on the ones that are real.

**Round 1 (CF, 23 rows), the relevant ones:**
- CF-2 — the service API key no longer ships in the browser bundle
- CF-9 — `CompanyPage.tsx` split into per-tab components
- CF-10 — every company route sits behind one auth dependency
- CF-11 — an empty LLM completion is a failed call, not a 200 with `""`
- CF-15 — the trend reads the exact-XBRL rows; `financial_statements` does not exist
- CF-18/19 — SEC fallback when the local index has no filings, and it writes no rows
- CF-20 — a metric this channel cannot resolve is absent, never another metric's value
- CF-21 — a filer reporting no revenue line gets the line it does report, **labelled**
- CF-24 — a mistyped ticker says so instead of rendering a blank profile
- CF-25 — a search that timed out is not reported as an empty corpus
- CF-28 — the trend's periods are fetched together, not one at a time

**Round 2 (V2, 8 rows, all closed 2026-09-11):**
- V2-1 — charts render the unit the server sent (`formatFinancialValue`), not USD billions
- V2-2 — the RatioEngine path returns a value only when the returned key IS the requested metric
- V2-3 — YoY compares to the period the LABEL names, not `points[i-4]`
- V2-4 — CAGR compounds over elapsed years from the labels, not `len(values)/4`
- V2-5 — annual / quarterly / TTM are separated before comparison (`lib/periods.ts`)
- V2-6 — `/api/llm/chat` requires auth, meters per viewer, caps `max_tokens` server-side
- V2-7 — internal service keys resolve a finite `service` tier (600/min, 20k/day)
- V2-8 — each figure resolves its filing by (form, period end) against SEC's index and
  links to it; a fact with no single filing states why

## What counts as a defect

Ranked. Report in this order.

1. **The feature states something false.** A wrong number, a right number under the
   wrong label, a unit that is not the figure's unit, a delta between two things that
   are not comparable, a citation pointing at a filing that does not contain the claim.
2. **The feature hides that it does not know.** An empty result presented as "this
   company has none", a failure presented as an absence, a default silently standing in
   for a missing value, a `catch` that swallows the reason.
3. **The feature spends or exposes without a check.** An unauthenticated path to a paid
   provider, a credential with more rights than its job, a limit that never refuses.
4. **The feature is slow in a way the user pays for.** Serial calls that could be
   parallel, a timeout shorter than the client's patience.

Explicitly NOT defects for this audit: naming, file layout, missing tests, TypeScript
strictness, dependency choices, "consider extracting a hook".

## Verification rule — this is the part that matters

**Verify every claim against the source before you write it down.** For each finding,
quote the exact lines that prove it, with the file path and line numbers. If you cannot
point at the lines, do not report it. If you suspect something but the file you need was
not provided, say "unverified — need `<path>`" and list it separately rather than
asserting it.

A previous round of this audit was right on all 8 of its P0 claims because every one was
checked against the source first. Match that bar. An audit with 20 findings of which 6
are wrong is worse than one with 8 that are all real.

Also: **a comment describing a bug is not the bug.** Several of these files carry long
comments explaining defects that were already fixed. Read the code, not the prose around
it.

## Output format

A markdown table, ordered by what misleads the user most, not by what is easiest to fix.

| # | Task | Gate (binary) | Status |
|---|------|---------------|--------|
| V3-1 | One sentence: the true statement the feature should make | The defect in one or two sentences with `file.ts:line` and the quoted lines that prove it. Then `Gate:` and a **binary, runnable** condition — something a script can check and that FAILS on today's code. | OPEN |

Rules for the gate column:
- It must be **falsifiable today**. Write it so that running it against the current code
  fails. A gate that already passes grades nothing.
- It must not be satisfiable by a comment. If the check is "the code no longer does X",
  say that the source must be checked **with comments stripped**.
- Prefer a behavioural assertion with real inputs and expected outputs over a source
  grep. Give the fixture: which ticker, which period, which expected value.
- Where a fix changes what the user is allowed to do, say so in the gate — that is a
  decision for the owner, not a detail.

After the table, add:

**Escalations** — anything where fixing it requires a decision that is not the
engineer's to make: revoking or scoping a credential, deploying, spending money on a
vendor, deleting data, or a change that removes a capability from existing users. Name
what breaks under each option.

**Unverified** — anything you suspected but could not confirm from the files provided,
with the path you would need.

Do not write code. Do not fix anything. Produce the ledger.
