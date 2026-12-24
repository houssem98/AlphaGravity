"""
The shape every Quick Answer skill speaks — roadmap Phase 7.

The architecture this enforces:

    query -> entity resolution -> skill -> capability -> execution
          -> evidence -> verification -> result

and the one it forbids:

    query -> company list -> special case

The distinction that does the actual work is between **no data** and **not
supported**. A skill that answers "unsupported company" when it means "this
registrant has not filed that yet" teaches the reader that the product does not
cover their company, which is false and unrecoverable. `INSUFFICIENT_DATA` names
the first; `UNSUPPORTED_OPERATION` names the second and is about the *operation*,
never about the issuer.

Every status below is reachable and distinguishable. `PARTIAL` exists so a skill
that answered four of five requested metrics does not have to choose between
claiming success and claiming failure.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum


class SkillStatus(str, Enum):
    """The terminal states a skill run can reach."""

    SUCCESS = "success"
    PARTIAL = "partial"
    #: The entity resolved and the operation is supported; the data is not there.
    #: Never used to mean "we do not cover this company".
    INSUFFICIENT_DATA = "insufficient_data"
    #: More than one registrant matches and none dominates. Not a guess.
    AMBIGUOUS_ENTITY = "ambiguous_entity"
    #: The operation itself is not implemented — a property of the skill, not of
    #: the issuer.
    UNSUPPORTED_OPERATION = "unsupported_operation"
    #: Sources that should agree do not, and the disagreement is material.
    CONFLICTING_EVIDENCE = "conflicting_evidence"
    #: A provider failed. Distinct from INSUFFICIENT_DATA: nothing was learned
    #: about whether the data exists — roadmap Phase 13.
    ERROR = "error"


class EntityStatus(str, Enum):
    """Roadmap Phase 6. Three states, and ambiguity is one of them."""

    RESOLVED = "resolved"
    AMBIGUOUS = "ambiguous"
    UNKNOWN = "unknown"


class ChannelState(str, Enum):
    """
    Roadmap Phase 13 — a provider failure must not look like an empty result.

    `EMPTY` is a finding: the channel ran and there was nothing. `FAILED`,
    `TIMEOUT` and `UNAVAILABLE` are absences of a finding. Collapsing the four
    into a falsy list is what let a dead provider read as "this company has no
    filings".
    """

    SUCCESS = "success"
    EMPTY = "empty"
    FAILED = "failed"
    TIMEOUT = "timeout"
    UNAVAILABLE = "unavailable"

    @property
    def is_evidence(self) -> bool:
        """Whether this state licenses a conclusion about the data's existence."""
        return self in (ChannelState.SUCCESS, ChannelState.EMPTY)


@dataclass(frozen=True)
class ResolvedEntityRef:
    """
    One entity as every skill sees it.

    `alternatives` is populated on AMBIGUOUS so the caller can offer a choice
    rather than being told only that the question failed.
    """

    query: str
    status: EntityStatus
    ticker: str = ""
    cik: str = ""
    name: str = ""
    confidence: float = 0.0
    alternatives: list[dict] = field(default_factory=list)

    @property
    def resolved(self) -> bool:
        return self.status is EntityStatus.RESOLVED and bool(self.ticker or self.cik)


@dataclass(frozen=True)
class Period:
    """
    The period a request asks about, carried unchanged to the evidence.

    The roadmap's requirement is that "the requested period must remain attached
    to evidence and claims throughout the pipeline" — a period that is dropped
    at retrieval and re-inferred at generation is how a FY2023 question gets a
    FY2024 answer that verifies against its own citation.
    """

    label: str = "latest"
    fiscal_year: int | None = None
    fiscal_quarter: int | None = None
    start: str = ""
    end: str = ""

    @property
    def is_latest(self) -> bool:
        return not (self.fiscal_year or self.start or self.end)


@dataclass
class SkillRequest:
    skill: str
    entities: list[ResolvedEntityRef] = field(default_factory=list)
    period: Period = field(default_factory=Period)
    filters: dict = field(default_factory=dict)
    output_mode: str = "text"


@dataclass
class SkillCapability:
    """
    What a skill could do for this request, computed BEFORE it runs.

    `executable` is a conjunction of the entity resolving and some data being
    reachable. `limitations` is populated even when executable is True, because
    "this answers from filings only, with no news source connected" is something
    the reader needs whether or not the run succeeds.
    """

    skill: str
    entity_status: EntityStatus
    data_available: bool = False
    source_count: int = 0
    freshness: str = ""
    executable: bool = False
    limitations: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        d = asdict(self)
        d["entity_status"] = self.entity_status.value
        return d


@dataclass
class Claim:
    """One assertion plus the citation indices that support it."""

    text: str
    citations: list[int] = field(default_factory=list)
    verification: str = "unverified"


@dataclass
class SkillResult:
    """
    What every skill returns. Serialised straight to the API.

    `limitations` is not optional decoration: a result that reports filings-only
    coverage without saying so is indistinguishable from one that searched
    everything, and the reader has no way to tell.
    """

    skill: str
    status: SkillStatus
    entities: list[ResolvedEntityRef] = field(default_factory=list)
    period: Period = field(default_factory=Period)
    claims: list[Claim] = field(default_factory=list)
    data: dict = field(default_factory=dict)
    citations: list[dict] = field(default_factory=list)
    verification: dict = field(default_factory=dict)
    limitations: list[str] = field(default_factory=list)
    channels: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return {
            "skill": self.skill,
            "status": self.status.value,
            "entities": [
                {**asdict(e), "status": e.status.value} for e in self.entities
            ],
            "period": asdict(self.period),
            "claims": [asdict(c) for c in self.claims],
            "data": self.data,
            "citations": self.citations,
            "verification": self.verification,
            "limitations": self.limitations,
            "channels": {
                k: (v.value if isinstance(v, ChannelState) else v)
                for k, v in self.channels.items()
            },
        }


def insufficient(
    skill: str,
    entities: list[ResolvedEntityRef],
    reason: str,
    *,
    period: Period | None = None,
    channels: dict | None = None,
) -> SkillResult:
    """
    The honest empty answer.

    A helper rather than a pattern to be re-typed, because the failure it
    prevents is a skill that returns `SUCCESS` with an empty `data` block and
    lets the renderer decide what that means.
    """
    return SkillResult(
        skill=skill,
        status=SkillStatus.INSUFFICIENT_DATA,
        entities=entities,
        period=period or Period(),
        limitations=[reason],
        channels=channels or {},
    )


def ambiguous(skill: str, entity: ResolvedEntityRef) -> SkillResult:
    """An ambiguous entity is reported, never resolved by picking the first."""
    names = ", ".join(
        str(a.get("name") or a.get("ticker") or "?") for a in entity.alternatives[:5]
    )
    return SkillResult(
        skill=skill,
        status=SkillStatus.AMBIGUOUS_ENTITY,
        entities=[entity],
        limitations=[
            f"{entity.query!r} matches more than one registrant"
            + (f": {names}" if names else "")
            + ". Name the ticker to disambiguate."
        ],
    )


def failed(
    skill: str,
    entities: list[ResolvedEntityRef],
    channels: dict,
    reason: str = "",
) -> SkillResult:
    """
    A provider failed. NOT the same object as an empty result — Phase 13.

    The reason carries an exception TYPE at most. A provider message can contain
    a DSN, a key or an internal host, and this string reaches the client.
    """
    return SkillResult(
        skill=skill,
        status=SkillStatus.ERROR,
        entities=entities,
        limitations=[reason or "A source could not be reached; this is not a finding "
                     "that the data is absent."],
        channels=channels,
    )
