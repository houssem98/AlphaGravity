"""
One entity layer for every skill — roadmap Phase 6.

`EntityResolver` already reads SEC's own `company_tickers.json`, so coverage is
every registrant SEC lists, not a curated set. What it did not have was a
verdict: `resolve()` returns the single best candidate and a confidence, and a
caller that reads only `.ticker` cannot tell a certainty from a coin-flip.
"Apple" and "Apple Hospitality REIT" both exist, and picking the more famous one
silently is the failure the roadmap names.

This module adds the three-state verdict on top, without changing the resolver:

    RESOLVED    one registrant, and it is materially ahead of the runner-up
    AMBIGUOUS   several plausible, none dominant — reported, never guessed
    UNKNOWN     nothing above the floor

The thresholds are constants rather than a model so the verdict is reproducible:
the same mention returns the same state on every run, which is what Phase 12's
determinism requirement needs of everything upstream of it.
"""

from __future__ import annotations

import structlog

from app.core.skills.contract import EntityStatus, ResolvedEntityRef

logger = structlog.get_logger()

#: Below this, the best candidate is not good enough to be an answer at all.
MIN_CONFIDENCE = 0.55
#: A fuzzy match must beat the runner-up by this much to be called RESOLVED.
#: Two candidates within a nose of each other is the definition of ambiguous.
DOMINANCE_MARGIN = 0.15
#: An exact ticker or a curated alias is unambiguous by construction — the
#: symbol IS the identifier, so no margin test applies.
_UNAMBIGUOUS_MATCHES = frozenset({"exact_ticker", "exact_cik"})


def _ref(query: str, e, status: EntityStatus, alternatives=None) -> ResolvedEntityRef:
    return ResolvedEntityRef(
        query=query,
        status=status,
        ticker=getattr(e, "ticker", "") or "",
        cik=str(getattr(e, "cik", "") or ""),
        name=getattr(e, "name", "") or "",
        confidence=float(getattr(e, "confidence", 0.0) or 0.0),
        alternatives=list(alternatives or []),
    )


def unknown(query: str, alternatives=None) -> ResolvedEntityRef:
    return ResolvedEntityRef(
        query=query, status=EntityStatus.UNKNOWN, alternatives=list(alternatives or [])
    )


async def resolve_entity(resolver, mention: str) -> ResolvedEntityRef:
    """
    One mention -> one verdict.

    Accepts a ticker, a company name, a legal name, a curated alias, or a former
    name — whatever `EntityResolver` indexes — and returns which of the three
    states it landed in rather than a bare best guess.

    A resolver failure returns UNKNOWN rather than raising: a skill that cannot
    name the company should say so, not 500. The exception type is logged; the
    message is not, because it can carry a URL with credentials.
    """
    q = (mention or "").strip()
    if not q:
        return unknown(q)

    try:
        best = await resolver.resolve(q)
    except Exception as e:
        logger.warning("entity_resolve_failed", error=type(e).__name__)
        return unknown(q)

    match_type = getattr(best, "match_type", "") or ""
    confidence = float(getattr(best, "confidence", 0.0) or 0.0)

    # A symbol is an identifier, not a similarity. No margin test.
    if match_type in _UNAMBIGUOUS_MATCHES and getattr(best, "ticker", ""):
        return _ref(q, best, EntityStatus.RESOLVED)

    if not getattr(best, "ticker", "") or confidence < MIN_CONFIDENCE:
        return unknown(q, _alternatives(await _candidates(resolver, q), skip=None))

    # Fuzzy: the winner has to be materially ahead of whatever is second.
    cands = await _candidates(resolver, q)
    rivals = [
        c for c in cands
        if (getattr(c, "ticker", "") or "") != best.ticker
        and float(getattr(c, "confidence", 0.0) or 0.0) >= MIN_CONFIDENCE
    ]
    if rivals and (confidence - float(rivals[0].confidence or 0.0)) < DOMINANCE_MARGIN:
        logger.info(
            "entity_ambiguous", mention=q, top=best.ticker,
            rival=getattr(rivals[0], "ticker", ""),
        )
        return _ref(q, best, EntityStatus.AMBIGUOUS, _alternatives([best] + rivals))

    return _ref(q, best, EntityStatus.RESOLVED)


async def _candidates(resolver, mention: str) -> list:
    """Every plausible match, best first. Empty when the resolver has no such API."""
    fn = getattr(resolver, "resolve_all", None)
    if fn is None:
        return []
    try:
        cands = await fn(mention)
    except Exception as e:
        logger.warning("entity_candidates_failed", error=type(e).__name__)
        return []
    return sorted(
        cands or [], key=lambda c: float(getattr(c, "confidence", 0.0) or 0.0), reverse=True
    )


def _alternatives(candidates, skip=None) -> list[dict]:
    """The candidate list as plain dicts, for a client that must offer a choice."""
    out = []
    for c in candidates or []:
        ticker = getattr(c, "ticker", "") or ""
        if not ticker or ticker == skip:
            continue
        out.append({
            "ticker": ticker,
            "cik": str(getattr(c, "cik", "") or ""),
            "name": getattr(c, "name", "") or "",
            "confidence": round(float(getattr(c, "confidence", 0.0) or 0.0), 3),
        })
    return out[:5]


async def resolve_all_entities(resolver, mentions: list[str]) -> list[ResolvedEntityRef]:
    """
    Several mentions, one verdict each — roadmap Phase 10's multi-company input.

    Resolved sequentially rather than gathered: the resolver shares one SEC
    ticker map and one HTTP client, and a multi-company question is two or three
    names, not two hundred.
    """
    return [await resolve_entity(resolver, m) for m in mentions if (m or "").strip()]
