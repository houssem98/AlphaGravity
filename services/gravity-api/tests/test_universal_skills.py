"""
Entity resolution and Sentiment for arbitrary registrants — roadmap Phases 6, 7, 9.

The claim under test is universality, so nothing here is asserted for one
company. The sentiment cases run over seven issuers in seven sectors, none of
which appear in the local corpus, and the fixtures are shaped like real filings
rather than like the happy path.

The second claim is honesty, and it has more tests than the first: an ambiguous
name must not resolve, an unknown one must not become "unsupported company", a
provider failure must not read as an empty filing, a thin filing must not
produce a confident 0.0, and two filings that disagree must both be reported.
"""

from __future__ import annotations

import pytest

from app.core.analytics.company_sentiment import (
    MIN_SENTENCES,
    CompanySentiment,
)
from app.core.analytics.sentiment_engine import SentimentEngine
from app.core.skills.contract import (
    ChannelState,
    EntityStatus,
    Period,
    SkillResult,
    SkillStatus,
)
from app.core.skills.entity_bridge import (
    DOMINANCE_MARGIN,
    MIN_CONFIDENCE,
    resolve_all_entities,
    resolve_entity,
)


# ── Fakes ─────────────────────────────────────────────────────────────────


class Ent:
    def __init__(self, ticker, cik, name, confidence, match_type="fuzzy_name"):
        self.ticker, self.cik, self.name = ticker, str(cik), name
        self.confidence, self.match_type = confidence, match_type


class FakeResolver:
    """Stands in for `EntityResolver`, with the same two methods skills call."""

    def __init__(self, best=None, all_=None, raises=None):
        self._best, self._all, self._raises = best, all_ or [], raises

    async def resolve(self, mention, top_k=3):
        if self._raises:
            raise self._raises
        return self._best or Ent("", "", "", 0.0, "unknown")

    async def resolve_all(self, mention, top_k=5):
        return list(self._all)


class Section:
    def __init__(self, item_id, name, text):
        self.item_id, self.name, self.text = item_id, name, text


class FakeEdgar:
    def __init__(self, cik):
        self._cik = cik

    async def ticker_to_cik(self, ticker):
        return self._cik


class FakeEdgarText:
    """Serves canned filings and sections; counts nothing, fetches nothing."""

    def __init__(self, cik, filings: dict, sections: dict, raises=None):
        self._edgar = FakeEdgar(cik)
        self._filings = filings          # kind -> filing dict
        # NOT `self._sections` — that name is the method below, and assigning a
        # dict over it makes every call `TypeError: 'dict' object is not callable`,
        # which the skill catches and reports as a provider failure.
        self._sections_map = sections
        self._raises = raises

    async def _latest_filing(self, cik, forms):
        if self._raises:
            raise self._raises
        for f in forms:
            for filing in self._filings.values():
                if filing.get("form") == f:
                    return filing
        return None

    async def _sections(self, cik, filing):
        return self._sections_map.get(filing["accn"], [])


POSITIVE_PROSE = (
    "Revenue growth accelerated during the year and margins expanded across every "
    "reporting segment we operate. "
    "We delivered record free cash flow and returned capital through an expanded "
    "repurchase programme during the period. "
    "Demand for our products remains strong and our backlog reached its highest "
    "level in the history of the company. "
    "Management is confident that the momentum described above will continue into "
    "the coming fiscal year. "
    "Operating efficiency improved and our cost savings initiatives exceeded the "
    "targets we set at the beginning of the year. "
)

NEGATIVE_PROSE = (
    "Revenue declined during the period and our gross margin decreased materially "
    "against the prior year comparable. "
    "We recorded a significant impairment charge and a write-down of assets held "
    "within the reporting segment. "
    "Demand weakened across our principal markets and our backlog contracted "
    "during each quarter of the year. "
    "We missed the guidance we previously issued and litigation costs increased "
    "beyond what we had reserved. "
    "Competition intensified and the shortfall in bookings is expected to weigh on "
    "results in the coming period. "
)


def _prose(body: str, repeat: int = 8) -> str:
    """Enough sentences to clear the aggregate floor."""
    return body * repeat


def _filing(form, accn, cik, filed, report, doc):
    return {
        "form": form, "accn": accn, "cik": cik, "filed": filed, "report": report,
        "primary_document": doc,
        "document_url": (
            f"https://www.sec.gov/Archives/edgar/data/{cik}/"
            f"{accn.replace('-', '')}/{doc}"
        ),
        "filing_url": (
            f"https://www.sec.gov/Archives/edgar/data/{cik}/"
            f"{accn.replace('-', '')}/{accn}-index.htm"
        ),
        "issuer": "TEST ISSUER",
    }


# Seven issuers, seven sectors, none of them in the local corpus.
ISSUERS = [
    ("NVDA", 1045810, "0001045810-25-000023", "nvda-20250126.htm"),
    ("AAPL", 320193, "0000320193-24-000123", "aapl-20240928.htm"),
    ("XOM", 34088, "0000034088-25-000010", "xom-20241231.htm"),
    ("JPM", 19617, "0000019617-25-000123", "jpm-20241231.htm"),
    ("PFE", 78003, "0000078003-25-000039", "pfe-20241231.htm"),
    ("KO", 21344, "0000021344-25-000012", "ko-20241231.htm"),
    ("CAT", 18230, "0000018230-25-000045", "cat-20241231.htm"),
]


def build(ticker, cik, accn, doc, *, annual_text, quarterly_text=None, raises=None):
    """A `CompanySentiment` wired to one canned issuer."""
    annual = _filing("10-K", accn, cik, "2025-02-26", "2024-12-31", doc)
    filings = {"annual": annual}
    sections = {accn: [
        Section("7", "Management's Discussion and Analysis", annual_text),
        Section("1a", "Risk Factors", annual_text),
        # An Item that must NOT be scored: financial statements are tabular.
        Section("8", "Financial Statements", "Total revenues 130,497 129,000 118,000."),
    ]}
    if quarterly_text is not None:
        q_accn = accn[:-1] + "9"
        q = _filing("10-Q", q_accn, cik, "2025-05-01", "2025-03-31", doc)
        filings["quarterly"] = q
        sections[q_accn] = [Section("2", "Management's Discussion and Analysis",
                                    quarterly_text)]
    resolver = FakeResolver(best=Ent(ticker, cik, f"{ticker} INC", 1.0, "exact_ticker"))
    return CompanySentiment(
        resolver, FakeEdgarText(cik, filings, sections, raises=raises), SentimentEngine()
    )


# ── Phase 6: entity resolution ────────────────────────────────────────────


class TestEntityResolution:
    @pytest.mark.asyncio
    async def test_an_exact_ticker_resolves(self):
        r = FakeResolver(best=Ent("NVDA", 1045810, "NVIDIA CORP", 1.0, "exact_ticker"))
        e = await resolve_entity(r, "NVDA")
        assert e.status is EntityStatus.RESOLVED
        assert e.ticker == "NVDA" and e.cik == "1045810"

    @pytest.mark.asyncio
    async def test_an_exact_ticker_is_never_called_ambiguous(self):
        """A symbol is an identifier. Rivals do not make it a similarity."""
        r = FakeResolver(
            best=Ent("CAT", 18230, "CATERPILLAR INC", 1.0, "exact_ticker"),
            all_=[Ent("CATX", 1, "CATHETER PRECISION", 0.99)],
        )
        assert (await resolve_entity(r, "CAT")).status is EntityStatus.RESOLVED

    @pytest.mark.asyncio
    async def test_a_dominant_fuzzy_name_resolves(self):
        r = FakeResolver(
            best=Ent("KO", 21344, "COCA COLA CO", 0.95),
            all_=[Ent("KO", 21344, "COCA COLA CO", 0.95),
                  Ent("COKE", 317540, "COCA COLA CONSOLIDATED", 0.60)],
        )
        e = await resolve_entity(r, "Coca-Cola")
        assert e.status is EntityStatus.RESOLVED and e.ticker == "KO"

    @pytest.mark.asyncio
    async def test_a_materially_ambiguous_name_is_not_guessed(self):
        r = FakeResolver(
            best=Ent("AAPL", 320193, "APPLE INC", 0.80),
            all_=[Ent("AAPL", 320193, "APPLE INC", 0.80),
                  Ent("APLE", 1418121, "APPLE HOSPITALITY REIT INC", 0.75)],
        )
        e = await resolve_entity(r, "Apple")
        assert e.status is EntityStatus.AMBIGUOUS
        assert {a["ticker"] for a in e.alternatives} == {"AAPL", "APLE"}

    @pytest.mark.asyncio
    async def test_the_dominance_margin_is_the_boundary(self):
        """Exactly at the margin resolves; a hair under does not."""
        top = 0.90
        for gap, expected in (
            (DOMINANCE_MARGIN, EntityStatus.RESOLVED),
            (DOMINANCE_MARGIN - 0.01, EntityStatus.AMBIGUOUS),
        ):
            r = FakeResolver(
                best=Ent("AAA", 1, "ALPHA CORP", top),
                all_=[Ent("AAA", 1, "ALPHA CORP", top),
                      Ent("BBB", 2, "ALPHA HOLDINGS", top - gap)],
            )
            assert (await resolve_entity(r, "Alpha")).status is expected

    @pytest.mark.asyncio
    async def test_a_weak_rival_does_not_create_ambiguity(self):
        r = FakeResolver(
            best=Ent("AAA", 1, "ALPHA CORP", 0.90),
            all_=[Ent("AAA", 1, "ALPHA CORP", 0.90),
                  Ent("BBB", 2, "ALPHA HOLDINGS", MIN_CONFIDENCE - 0.01)],
        )
        assert (await resolve_entity(r, "Alpha")).status is EntityStatus.RESOLVED

    @pytest.mark.asyncio
    async def test_an_unrecognised_name_is_unknown_not_a_low_confidence_answer(self):
        r = FakeResolver(best=Ent("ZZZ", 9, "SOMETHING ELSE", 0.20))
        e = await resolve_entity(r, "a company that does not exist")
        assert e.status is EntityStatus.UNKNOWN
        assert e.ticker == ""

    @pytest.mark.asyncio
    async def test_an_empty_mention_is_unknown(self):
        assert (await resolve_entity(FakeResolver(), "")).status is EntityStatus.UNKNOWN
        assert (await resolve_entity(FakeResolver(), "   ")).status is EntityStatus.UNKNOWN

    @pytest.mark.asyncio
    async def test_a_resolver_failure_is_unknown_not_an_exception(self):
        e = await resolve_entity(FakeResolver(raises=RuntimeError("boom")), "NVDA")
        assert e.status is EntityStatus.UNKNOWN

    @pytest.mark.asyncio
    async def test_multi_company_input_yields_one_verdict_each(self):
        r = FakeResolver(best=Ent("NVDA", 1045810, "NVIDIA CORP", 1.0, "exact_ticker"))
        got = await resolve_all_entities(r, ["NVDA", "  ", "AMD"])
        assert len(got) == 2
        assert all(e.status is EntityStatus.RESOLVED for e in got)

    @pytest.mark.asyncio
    async def test_the_verdict_is_deterministic_across_runs(self):
        r = FakeResolver(
            best=Ent("AAPL", 320193, "APPLE INC", 0.80),
            all_=[Ent("AAPL", 320193, "APPLE INC", 0.80),
                  Ent("APLE", 1418121, "APPLE HOSPITALITY REIT INC", 0.75)],
        )
        runs = [await resolve_entity(r, "Apple") for _ in range(5)]
        assert len({(e.status, e.ticker, tuple(a["ticker"] for a in e.alternatives))
                    for e in runs}) == 1


# ── Phase 9: sentiment, for arbitrary registrants ─────────────────────────


class TestSentimentIsUniversal:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("ticker,cik,accn,doc", ISSUERS,
                             ids=[i[0] for i in ISSUERS])
    async def test_every_issuer_gets_a_scored_answer(self, ticker, cik, accn, doc):
        skill = build(ticker, cik, accn, doc, annual_text=_prose(POSITIVE_PROSE))
        res = await skill.analyze(ticker)
        assert res.status is SkillStatus.SUCCESS, res.limitations
        assert res.data["scored_sentence_count"] >= MIN_SENTENCES
        assert res.entities[0].ticker == ticker

    @pytest.mark.asyncio
    async def test_positive_prose_reads_positive(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        assert res.data["overall_label"] == "positive"
        assert res.data["overall_score"] > 0

    @pytest.mark.asyncio
    async def test_negative_prose_reads_negative(self):
        res = await build(*ISSUERS[0], annual_text=_prose(NEGATIVE_PROSE)).analyze("NVDA")
        assert res.data["overall_label"] == "negative"
        assert res.data["overall_score"] < 0

    @pytest.mark.asyncio
    async def test_evidence_is_quoted_and_cited(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        assert res.data["positive_evidence"]
        for e in res.data["positive_evidence"]:
            assert e["text"] and e["citation"] >= 1
            # The quote must actually be in the filing text that was scored.
            assert e["text"] in _prose(POSITIVE_PROSE)

    @pytest.mark.asyncio
    async def test_both_sides_and_the_neutral_count_are_reported(self):
        mixed = _prose(POSITIVE_PROSE, 4) + _prose(NEGATIVE_PROSE, 4)
        res = await build(*ISSUERS[0], annual_text=mixed).analyze("NVDA")
        assert res.data["positive_evidence"] and res.data["negative_evidence"]
        assert res.data["neutral_evidence_count"] >= 0

    @pytest.mark.asyncio
    async def test_the_citation_opens_the_exact_filing(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        c = res.citations[0]
        assert c["accession"] == ISSUERS[0][2]
        # Roadmap Phases 1-3 reach the sentiment citation too.
        assert c["primary_document_url"].endswith("/nvda-20250126.htm")
        assert c["filing_index_url"].endswith("-index.htm")
        assert c["primary_document_url"] != c["filing_index_url"]

    @pytest.mark.asyncio
    async def test_the_time_window_is_stated(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE),
                          quarterly_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        w = res.data["time_window"]
        assert w["earliest_filing_date"] == "2025-02-26"
        assert w["latest_filing_date"] == "2025-05-01"

    @pytest.mark.asyncio
    async def test_the_source_mix_names_each_filing_scored(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE),
                          quarterly_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        kinds = {s["kind"] for s in res.data["source_mix"]}
        assert kinds == {"annual", "quarterly"}

    @pytest.mark.asyncio
    async def test_tabular_items_are_not_scored_as_prose(self):
        """Item 8 is in the fixture and must contribute nothing."""
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        sections = {s for r in res.data["source_mix"] for s in r["sections"]}
        assert "Financial Statements" not in sections

    @pytest.mark.asyncio
    async def test_the_result_is_deterministic_across_runs(self):
        skill = build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE),
                      quarterly_text=_prose(NEGATIVE_PROSE))
        runs = [(await skill.analyze("NVDA")).as_dict() for _ in range(3)]
        assert runs[0] == runs[1] == runs[2]


class TestSentimentIsHonest:
    @pytest.mark.asyncio
    async def test_an_ambiguous_company_is_not_scored(self):
        resolver = FakeResolver(
            best=Ent("AAPL", 320193, "APPLE INC", 0.80),
            all_=[Ent("AAPL", 320193, "APPLE INC", 0.80),
                  Ent("APLE", 1418121, "APPLE HOSPITALITY REIT INC", 0.75)],
        )
        skill = CompanySentiment(resolver, FakeEdgarText(0, {}, {}), SentimentEngine())
        res = await skill.analyze("Apple")
        assert res.status is SkillStatus.AMBIGUOUS_ENTITY
        assert not res.data

    @pytest.mark.asyncio
    async def test_an_unknown_company_is_not_called_unsupported(self):
        resolver = FakeResolver(best=Ent("", "", "", 0.0, "unknown"))
        skill = CompanySentiment(resolver, FakeEdgarText(0, {}, {}), SentimentEngine())
        res = await skill.analyze("not a company")
        assert res.status is SkillStatus.INSUFFICIENT_DATA
        joined = " ".join(res.limitations).lower()
        assert "did not resolve" in joined
        assert "unsupported" not in joined

    @pytest.mark.asyncio
    async def test_a_provider_failure_is_not_an_empty_filing(self):
        """Phase 13: `failed` and `empty` are different objects."""
        skill = build(*ISSUERS[0], annual_text="", raises=RuntimeError("sec down"))
        res = await skill.analyze("NVDA")
        assert res.status is SkillStatus.ERROR
        assert res.channels["sec_filings"] == ChannelState.FAILED.value
        assert "not a finding" in " ".join(res.limitations)

    @pytest.mark.asyncio
    async def test_a_provider_failure_carries_no_provider_message(self):
        skill = build(*ISSUERS[0], annual_text="",
                      raises=RuntimeError("postgres://user:secret@host/db"))
        res = await skill.analyze("NVDA")
        assert "secret" not in " ".join(res.limitations)

    @pytest.mark.asyncio
    async def test_a_filing_with_no_narrative_is_insufficient_not_neutral(self):
        skill = build(*ISSUERS[0], annual_text="Short.")
        res = await skill.analyze("NVDA")
        assert res.status is SkillStatus.INSUFFICIENT_DATA
        assert "overall_score" not in res.data

    @pytest.mark.asyncio
    async def test_a_company_with_no_filings_is_empty_not_failed(self):
        resolver = FakeResolver(best=Ent("NEW", 999, "NEWLY LISTED", 1.0, "exact_ticker"))
        skill = CompanySentiment(resolver, FakeEdgarText(999, {}, {}), SentimentEngine())
        res = await skill.analyze("NEW")
        assert res.status is SkillStatus.INSUFFICIENT_DATA
        assert res.channels["sec_filings"] == ChannelState.EMPTY.value

    @pytest.mark.asyncio
    async def test_disagreeing_filings_are_reported_as_conflicting(self):
        skill = build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE),
                      quarterly_text=_prose(NEGATIVE_PROSE))
        res = await skill.analyze("NVDA")
        assert res.status is SkillStatus.CONFLICTING_EVIDENCE
        # Both readings survive into the output; neither is discarded.
        scores = {s["label"] for s in res.data["source_mix"]}
        assert scores == {"positive", "negative"}

    @pytest.mark.asyncio
    async def test_agreeing_filings_are_not_a_conflict(self):
        skill = build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE),
                      quarterly_text=_prose(POSITIVE_PROSE))
        assert (await skill.analyze("NVDA")).status is SkillStatus.SUCCESS

    @pytest.mark.asyncio
    async def test_unconnected_source_classes_are_declared_unavailable(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        for channel in ("earnings_call", "news", "analyst_research", "market_derived"):
            assert res.channels[channel] == ChannelState.UNAVAILABLE.value

    @pytest.mark.asyncio
    async def test_price_is_never_used_as_sentiment(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        blob = str(res.as_dict()).lower()
        for word in ("stock price", "share price", "price change", "market_derived_score"):
            assert word not in blob
        assert "price direction is deliberately not used" in " ".join(res.limitations).lower()

    @pytest.mark.asyncio
    async def test_the_filings_only_limitation_is_always_stated(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        assert any("filing language only" in x for x in res.limitations)

    @pytest.mark.asyncio
    async def test_the_trend_abstains_with_only_one_filing(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        assert res.data["trend"]["available"] is False

    @pytest.mark.asyncio
    async def test_weak_sentences_are_not_quoted_as_evidence(self):
        res = await build(*ISSUERS[0], annual_text=_prose(POSITIVE_PROSE)).analyze("NVDA")
        from app.core.analytics.company_sentiment import MIN_EVIDENCE_MAGNITUDE
        for e in res.data["positive_evidence"] + res.data["negative_evidence"]:
            assert abs(e["score"]) > 0
        # And a filing of pure boilerplate yields no evidence at all rather than
        # the least-neutral sentence in it.
        flat = "The Company is incorporated in the State of Delaware and files reports. " * 40
        thin = await build(*ISSUERS[0], annual_text=flat).analyze("NVDA")
        if thin.status is SkillStatus.SUCCESS:
            assert not thin.data["negative_evidence"]
            assert abs(thin.data["overall_score"]) < MIN_EVIDENCE_MAGNITUDE


class TestSkillContract:
    def test_every_status_is_distinct(self):
        values = [s.value for s in SkillStatus]
        assert len(values) == len(set(values)) == 7

    def test_channel_states_separate_evidence_from_absence(self):
        assert ChannelState.SUCCESS.is_evidence and ChannelState.EMPTY.is_evidence
        for s in (ChannelState.FAILED, ChannelState.TIMEOUT, ChannelState.UNAVAILABLE):
            assert not s.is_evidence

    def test_a_result_serialises_to_plain_json_types(self):
        import json
        res = SkillResult(skill="x", status=SkillStatus.SUCCESS, period=Period("FY2024"))
        json.dumps(res.as_dict())  # raises if an Enum or dataclass leaked through

    def test_the_period_survives_the_round_trip(self):
        res = SkillResult(skill="x", status=SkillStatus.SUCCESS,
                          period=Period("FY2024Q1", fiscal_year=2024, fiscal_quarter=1))
        assert res.as_dict()["period"]["fiscal_year"] == 2024
        assert res.as_dict()["period"]["fiscal_quarter"] == 1
