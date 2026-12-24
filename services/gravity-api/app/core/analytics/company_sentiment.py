"""
Sentiment for any registrant, from the filings — roadmap Phase 9.

What was there before was not limited to a list of companies; it was limited to
nothing. `GET /v1/analytics/sentiment/{ticker}` reads a Redis cache keyed by a
`document_id` the caller has to already know, and nothing in the product ever
POSTs a document to be scored. So the tab answered

    "No sentiment score for NVDA."

for NVDA, for Apple, and for every one of the ~10,000 registrants SEC lists —
equally, and for the same reason. The engine underneath is a financial lexicon
over sentences and has never cared which company the text came from. The missing
piece was a source of text.

This module is that piece. Ticker -> CIK -> latest annual and quarterly filing
-> the narrative Items -> sentence scoring -> evidence. The filing fetch is
`EdgarTextSearch`, which reads sec.gov at query time and indexes nothing, so
coverage is every registrant rather than the 39 tickers in the local corpus.

**What it deliberately does not do.** The roadmap asks for management tone, SEC
filing language, news, analyst research and market-derived sentiment kept apart.
Exactly one of those has a source connected in this repository, so exactly one
is reported, and the other four are named in `limitations` as absent. The
alternative — deriving "sentiment" from price direction, or letting a model
narrate a mood from the filings — would fill the section and mean nothing.
Price is not consulted at all: a stock that fell on a good quarter has not made
the filing negative.
"""

from __future__ import annotations

import re

import structlog

from app.core.retrieval.citation_provenance import payload as sec_payload, provenance
from app.core.skills.contract import (
    ChannelState,
    Claim,
    EntityStatus,
    Period,
    SkillResult,
    SkillStatus,
    ambiguous,
    failed,
    insufficient,
)
from app.core.skills.entity_bridge import resolve_entity

logger = structlog.get_logger()

SKILL = "sentiment"

#: The narrative Items. Management's own account of the period, plus the risks
#: it chose to disclose — the two places a filer writes prose rather than
#: tabulates. Financial-statement Items are excluded: scoring "Total revenues
#: 130,497" produces a number, not a tone.
ANNUAL_ITEMS = {"1a", "7", "7a"}
QUARTERLY_ITEMS = {"1a", "2"}

#: Below this many scored sentences the aggregate is noise, and the honest
#: answer is that there is not enough text — not a confident 0.0.
MIN_SENTENCES = 25
#: A sentence must carry this much signal to be quoted as evidence. Quoting a
#: 0.05-magnitude sentence as "negative evidence" is how a neutral filing gets
#: reported as a mood.
MIN_EVIDENCE_MAGNITUDE = 0.25
MAX_EVIDENCE = 5
#: Beyond this, the aggregate stops moving and the fetch stops being free.
MAX_SENTENCES_PER_SECTION = 400

_NEUTRAL_BAND = 0.1


def _label(score: float) -> str:
    if score > _NEUTRAL_BAND:
        return "positive"
    if score < -_NEUTRAL_BAND:
        return "negative"
    return "neutral"


def _clean(sentence: str) -> str:
    return re.sub(r"\s+", " ", sentence or "").strip()


class CompanySentiment:
    """
    The sentiment skill, composed from parts that are each already universal.

    Takes its collaborators rather than constructing them, so a test can drive
    it with a canned filing and no network, and so the SEC client, its rate
    limiter and its ticker map stay shared with the retrieval channels.
    """

    def __init__(self, entity_resolver, edgar_text, engine):
        self._entities = entity_resolver
        self._edgar_text = edgar_text
        self._engine = engine

    async def analyze(self, mention: str, *, period: Period | None = None) -> SkillResult:
        """
        Sentiment for one company mention, or an honest account of why not.

        Every exit is a named status. There is no path that returns a score
        because a score was expected.
        """
        period = period or Period()
        entity = await resolve_entity(self._entities, mention)

        if entity.status is EntityStatus.AMBIGUOUS:
            return ambiguous(SKILL, entity)
        if entity.status is EntityStatus.UNKNOWN:
            # Not "unsupported company". The company was not identified; that is
            # a resolution outcome, and naming it that way keeps the door open.
            return insufficient(
                SKILL, [entity],
                f"{mention!r} did not resolve to an SEC registrant. "
                "A ticker or the exact registrant name will resolve.",
                period=period,
                channels={"sec_filings": ChannelState.UNAVAILABLE},
            )

        channels: dict[str, ChannelState] = {
            # Named explicitly, and as UNAVAILABLE rather than EMPTY: no source
            # is connected, which is different from having looked and found
            # nothing. Phase 13's distinction, applied to a whole source class.
            "earnings_call": ChannelState.UNAVAILABLE,
            "news": ChannelState.UNAVAILABLE,
            "analyst_research": ChannelState.UNAVAILABLE,
            "market_derived": ChannelState.UNAVAILABLE,
        }

        try:
            readings = await self._read_filings(entity)
        except Exception as e:
            logger.warning("sentiment_filing_fetch_failed", error=type(e).__name__)
            channels["sec_filings"] = ChannelState.FAILED
            return failed(
                SKILL, [entity], _channel_dict(channels),
                "SEC could not be reached, so no conclusion about this company's "
                "filing tone is available. This is not a finding that none exists.",
            )

        if not readings:
            channels["sec_filings"] = ChannelState.EMPTY
            return insufficient(
                SKILL, [entity],
                f"{entity.ticker} has no annual or quarterly filing with readable "
                "narrative sections, so there is no filing language to score.",
                period=period, channels=_channel_dict(channels),
            )

        scored = [r for r in readings if r["sentences"]]
        total = sum(len(r["sentences"]) for r in scored)
        if total < MIN_SENTENCES:
            channels["sec_filings"] = ChannelState.EMPTY
            return insufficient(
                SKILL, [entity],
                f"Only {total} scoreable sentences were found in {entity.ticker}'s "
                f"filings; {MIN_SENTENCES} is the minimum for an aggregate that "
                "means anything.",
                period=period, channels=_channel_dict(channels),
            )

        channels["sec_filings"] = ChannelState.SUCCESS
        return self._build(entity, scored, period, channels)

    # ── Reading ───────────────────────────────────────────────────────────

    async def _read_filings(self, entity) -> list[dict]:
        """
        The latest annual and quarterly filing, each reduced to scored sentences.

        Both are read because they answer different questions: the 10-K is the
        considered account of a year, the 10-Q is what management said most
        recently. Reporting only one would hide a change of tone, and reporting
        them merged would hide a disagreement.
        """
        cik = int(entity.cik) if str(entity.cik or "").isdigit() else None
        if cik is None:
            cik = await self._edgar_text._edgar.ticker_to_cik(entity.ticker)
        if not cik:
            return []

        out = []
        for forms, items, kind in (
            (("10-K", "20-F", "40-F"), ANNUAL_ITEMS, "annual"),
            (("10-Q",), QUARTERLY_ITEMS, "quarterly"),
        ):
            filing = await self._edgar_text._latest_filing(int(cik), forms)
            if not filing:
                continue
            sections = await self._edgar_text._sections(int(cik), filing)
            reading = self._score_filing(entity, filing, sections, items, kind)
            if reading:
                out.append(reading)
        return out

    def _score_filing(self, entity, filing, sections, items, kind) -> dict | None:
        """One filing's narrative Items, scored sentence by sentence."""
        sentences = []
        used_sections = []
        for s in sections or []:
            item_id = str(getattr(s, "item_id", "") or "").lower()
            if item_id not in items:
                continue
            text = getattr(s, "text", "") or ""
            picked = self._score_text(text, getattr(s, "name", "") or item_id)
            if not picked:
                continue
            used_sections.append(getattr(s, "name", "") or f"Item {item_id}")
            sentences.extend(picked)

        if not sentences:
            return None
        score = round(sum(x["score"] for x in sentences) / len(sentences), 4)
        return {
            "kind": kind,
            "filing": filing,
            "sections": used_sections,
            "sentences": sentences,
            "score": score,
            "label": _label(score),
        }

    def _score_text(self, text: str, section_name: str) -> list[dict]:
        """
        Sentences with enough signal to carry, each keeping where it came from.

        The engine's own splitter and scorer are used unchanged — this module
        supplies text and provenance, it does not re-implement sentiment.
        """
        out = []
        for raw in self._engine._split_sentences(text)[:MAX_SENTENCES_PER_SECTION]:
            body = _clean(raw)
            # Very short fragments are headings and cross-references, and score
            # on a single lexicon hit with no context around it.
            if len(body) < 40:
                continue
            s = self._engine.score_sentence_sync(body)
            out.append({
                "text": body,
                "score": float(s.score),
                "magnitude": float(s.magnitude),
                "label": s.label,
                "section": section_name,
                "positive_terms": list(s.positive_terms or []),
                "negative_terms": list(s.negative_terms or []),
                "forward_looking": bool(getattr(s, "is_forward_looking", False)),
            })
        return out

    # ── Result assembly ───────────────────────────────────────────────────

    def _build(self, entity, readings, period, channels) -> SkillResult:
        citations, by_filing = self._citations(readings)

        every = [(s, r) for r in readings for s in r["sentences"]]
        overall = round(sum(s["score"] for s, _ in every) / len(every), 4)

        positive = self._evidence(every, by_filing, want=1)
        negative = self._evidence(every, by_filing, want=-1)
        neutral_count = sum(1 for s, _ in every if s["label"] == "neutral")

        annual = next((r for r in readings if r["kind"] == "annual"), None)
        quarterly = next((r for r in readings if r["kind"] == "quarterly"), None)
        conflict = self._conflict(annual, quarterly)
        trend = self._trend(annual, quarterly)

        limitations = [
            "Scored from SEC filing language only — the narrative Items of the "
            "most recent annual and quarterly filings.",
            "No earnings-call transcript source is connected, so management tone "
            "on the call is not represented.",
            "No news, analyst-research or market-derived sentiment source is "
            "connected. Price direction is deliberately not used as a proxy.",
            "Lexicon scoring over sentences: it measures the words a filing "
            "chooses, not whether the business is doing well.",
        ]
        if conflict:
            limitations.append(conflict["note"])

        window = self._window(readings)
        data = {
            "overall_score": overall,
            "overall_label": _label(overall),
            "positive_evidence": positive,
            "negative_evidence": negative,
            "neutral_evidence_count": neutral_count,
            "scored_sentence_count": len(every),
            "trend": trend,
            "source_mix": [
                {
                    "kind": r["kind"],
                    "form": r["filing"].get("form", ""),
                    "filed": r["filing"].get("filed", ""),
                    "sections": r["sections"],
                    "score": r["score"],
                    "label": r["label"],
                    "sentence_count": len(r["sentences"]),
                }
                for r in readings
            ],
            "time_window": window,
        }

        claims = [
            Claim(
                text=(
                    f"{entity.ticker} filing language is {_label(overall)} "
                    f"({overall:+.3f}) across {len(every)} sentences from "
                    f"{len(readings)} filing(s)."
                ),
                citations=list(range(1, len(citations) + 1)),
                # The aggregate is computed here, from the cited passages, and is
                # reproducible from them. It is not a model's assertion, so it is
                # not sent through NLI verification — it is arithmetic.
                verification="computed",
            )
        ]

        return SkillResult(
            skill=SKILL,
            status=SkillStatus.CONFLICTING_EVIDENCE if conflict else SkillStatus.SUCCESS,
            entities=[entity],
            period=period,
            claims=claims,
            data=data,
            citations=citations,
            verification={
                "method": "lexicon_aggregate",
                "deterministic": True,
                "evidence_sentences": len(every),
            },
            limitations=limitations,
            channels=_channel_dict(channels),
        )

    def _citations(self, readings) -> tuple[list[dict], dict]:
        """One citation per filing, carrying the same provenance a figure does."""
        citations: list[dict] = []
        by_filing: dict[int, int] = {}
        for r in readings:
            f = r["filing"]
            prov = provenance({
                "accn": f.get("accn"),
                "cik": f.get("cik") or r.get("cik"),
                "issuer": f.get("issuer", ""),
                "form": f.get("form", ""),
                "filed": f.get("filed", ""),
                "period_of_report": f.get("report", ""),
                "primary_document": f.get("primary_document", ""),
                "filing_url": f.get("filing_url", ""),
                "document_url": f.get("document_url", ""),
            })
            entry = sec_payload(prov) if prov else {}
            entry.update({
                "id": len(citations) + 1,
                "form": f.get("form", ""),
                "filing_date": f.get("filed", ""),
                "sections": r["sections"],
            })
            citations.append(entry)
            by_filing[id(r)] = len(citations)
        return citations, by_filing

    def _evidence(self, every, by_filing, want: int) -> list[dict]:
        """
        The strongest quotes on one side, each cited to its filing.

        Sorted by magnitude and then by text so the same filing always yields
        the same evidence in the same order — the determinism Phase 12 requires,
        applied here because a tie broken by dict order is a tie broken
        differently on the next run.
        """
        side = [
            (s, r) for s, r in every
            if (s["score"] > 0 if want > 0 else s["score"] < 0)
            and s["magnitude"] >= MIN_EVIDENCE_MAGNITUDE
        ]
        side.sort(key=lambda p: (-abs(p[0]["score"]), -p[0]["magnitude"], p[0]["text"]))
        return [
            {
                "text": s["text"],
                "score": round(s["score"], 4),
                "section": s["section"],
                "terms": s["positive_terms"] if want > 0 else s["negative_terms"],
                "forward_looking": s["forward_looking"],
                "citation": by_filing.get(id(r), 0),
                "form": r["filing"].get("form", ""),
                "filed": r["filing"].get("filed", ""),
            }
            for s, r in side[:MAX_EVIDENCE]
        ]

    def _conflict(self, annual, quarterly) -> dict | None:
        """
        Whether the two filings genuinely disagree, rather than both being flat.

        The test is on the LABELS, not on a second threshold. An aggregate is a
        mean over hundreds of sentences and lives close to zero, so a separate
        "materiality" cutoff picked for raw scores silently disagreed with the
        neutral band the same numbers are reported under — a result could be
        shown as positive-vs-negative and simultaneously judged not to conflict.
        One definition of neutral, used by both.
        """
        if not annual or not quarterly:
            return None
        a, q = annual["score"], quarterly["score"]
        if annual["label"] == "neutral" or quarterly["label"] == "neutral":
            return None
        if annual["label"] == quarterly["label"]:
            return None
        return {
            "note": (
                f"The {annual['filing'].get('form', 'annual')} filed "
                f"{annual['filing'].get('filed', '')} reads {annual['label']} "
                f"({a:+.3f}) while the {quarterly['filing'].get('form', 'quarterly')} "
                f"filed {quarterly['filing'].get('filed', '')} reads "
                f"{quarterly['label']} ({q:+.3f}). Both are reported; neither is "
                "presented as the answer."
            )
        }

    def _trend(self, annual, quarterly) -> dict:
        """Change from the annual reading to the most recent quarterly one."""
        if not annual or not quarterly:
            return {"available": False,
                    "reason": "Both an annual and a quarterly filing are needed."}
        delta = round(quarterly["score"] - annual["score"], 4)
        return {
            "available": True,
            "from": {"form": annual["filing"].get("form", ""),
                     "filed": annual["filing"].get("filed", ""), "score": annual["score"]},
            "to": {"form": quarterly["filing"].get("form", ""),
                   "filed": quarterly["filing"].get("filed", ""), "score": quarterly["score"]},
            "delta": delta,
            "direction": "improving" if delta > 0.05 else
                         ("deteriorating" if delta < -0.05 else "unchanged"),
        }

    def _window(self, readings) -> dict:
        dates = sorted(
            d for d in (r["filing"].get("filed", "") for r in readings) if d
        )
        return {
            "earliest_filing_date": dates[0] if dates else "",
            "latest_filing_date": dates[-1] if dates else "",
            "basis": "filing dates of the documents scored",
        }


def _channel_dict(channels: dict) -> dict:
    return {k: (v.value if isinstance(v, ChannelState) else v) for k, v in channels.items()}
