"""
Whether a requested period can be answered at all — roadmap Phase 12.

The inconsistency this removes: asked for a quarter that has not happened, the
pipeline sometimes abstained and sometimes produced a confident number. Both
outcomes came from the same code. Nothing decided "is this period reportable
yet"; the answer depended on whether retrieval happened to return a passage
mentioning the period, so a comparative column in an older filing, or a
forward-looking sentence in an MD&A, was enough to make a future quarter look
answerable.

Eligibility here is a pure function of four inputs, and of nothing else:

    the requested period
    today's date
    the issuer's fiscal calendar
    the periods actually covered by filings on hand

No model, no retrieval, no heuristics over passage text. The same question on
the same day returns the same verdict, which is what the roadmap's
repeated-run requirement asks for and what a probabilistic gate cannot give.

The distinction that matters to a reader is between two kinds of absence:

    FUTURE             the period has not finished; nobody knows the number
    NOT_YET_REPORTED   the period finished; the filing has not landed

Both abstain. Collapsing them into "no data" would tell someone asking about a
quarter that closed three weeks ago the same thing it tells someone asking
about 2032.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date
from enum import Enum

# A 10-K is due 60-90 days after the fiscal year ends, a 10-Q 40-45 days after a
# quarter. The longest statutory window for a non-accelerated filer is 90 days;
# until it passes, silence is expected rather than missing.
ANNUAL_FILING_WINDOW_DAYS = 90
QUARTERLY_FILING_WINDOW_DAYS = 45


class PeriodStatus(str, Enum):
    #: Evidence covering this period is on hand.
    REPORTED = "reported"
    #: The period has ended, the filing deadline has not passed. Expected silence.
    AWAITING_FILING = "awaiting_filing"
    #: The period has ended, the deadline has passed, still nothing on hand.
    NOT_YET_REPORTED = "not_yet_reported"
    #: The period has not finished. No filing can exist.
    FUTURE = "future"
    #: The fiscal calendar could not be established, so no claim is made either way.
    UNKNOWN = "unknown"

    @property
    def answerable(self) -> bool:
        """Only a reported period may be answered with a figure."""
        return self is PeriodStatus.REPORTED


@dataclass(frozen=True)
class PeriodVerdict:
    status: PeriodStatus
    period_end: str = ""
    reason: str = ""

    @property
    def must_abstain(self) -> bool:
        return not self.status.answerable

    def as_dict(self) -> dict:
        return {
            "status": self.status.value,
            "period_end": self.period_end,
            "reason": self.reason,
            "answerable": self.status.answerable,
        }


def _end_of_month(year: int, month: int) -> date:
    return date(year, month, calendar.monthrange(year, month)[1])


def fiscal_period_end(
    fiscal_year: int,
    fiscal_quarter: int | None = None,
    fiscal_year_end_month: int = 12,
) -> date | None:
    """
    The last day of a fiscal period, on the issuer's own calendar.

    A fiscal year is named for the calendar year its END falls in for most
    filers, and NVIDIA's FY2026 ends in January 2026 — so a fiscal year ending
    in month 1 is a January date of the same numbered year. Getting this wrong
    is how "Q4 FY2026" became a future period for one filer and a past one for
    another on the same day.
    """
    if not fiscal_year or not (1 <= int(fiscal_year_end_month) <= 12):
        return None
    fy_end = _end_of_month(int(fiscal_year), int(fiscal_year_end_month))
    if not fiscal_quarter:
        return fy_end
    q = int(fiscal_quarter)
    if not 1 <= q <= 4:
        return None
    # Quarter q ends (4 - q) * 3 months before the fiscal year end.
    months_back = (4 - q) * 3
    month = fy_end.month - months_back
    year = fy_end.year
    while month < 1:
        month += 12
        year -= 1
    return _end_of_month(year, month)


def _covered(period_end: date, known_period_ends) -> bool:
    """Whether a filing on hand actually reports a period ending on this date."""
    for value in known_period_ends or ():
        text = str(value or "")[:10]
        try:
            if date.fromisoformat(text) == period_end:
                return True
        except ValueError:
            continue
    return False


def eligibility(
    *,
    fiscal_year: int | None,
    fiscal_quarter: int | None = None,
    today: date | None = None,
    fiscal_year_end_month: int = 12,
    known_period_ends=(),
) -> PeriodVerdict:
    """
    The verdict for one requested period.

    `known_period_ends` is the set of period end dates the evidence on hand
    actually covers — the periods XBRL reports, not the periods a passage
    mentions. That distinction is the whole gate: a 10-K's comparative column
    *mentions* the prior year, and mentioning is not reporting.

    Returns UNKNOWN rather than guessing when the year is absent or the calendar
    is unusable; the caller then falls back to its ordinary evidence check
    instead of abstaining on a period it simply could not classify.
    """
    if not fiscal_year:
        return PeriodVerdict(PeriodStatus.UNKNOWN, reason="No fiscal year was requested.")

    end = fiscal_period_end(fiscal_year, fiscal_quarter, fiscal_year_end_month)
    if end is None:
        return PeriodVerdict(
            PeriodStatus.UNKNOWN,
            reason="The fiscal calendar for this issuer could not be established.",
        )

    label = f"FY{fiscal_year}" + (f" Q{fiscal_quarter}" if fiscal_quarter else "")
    iso = end.isoformat()
    now = today or date.today()

    # Evidence first: a period that IS reported is answerable regardless of what
    # the calendar says about it. A late-filed period and a restated one both
    # land here, and neither should be refused because arithmetic on dates
    # disagreed with a document that exists.
    if _covered(end, known_period_ends):
        return PeriodVerdict(PeriodStatus.REPORTED, iso,
                             f"{label} ended {iso} and is covered by a filing on hand.")

    if end > now:
        return PeriodVerdict(
            PeriodStatus.FUTURE, iso,
            f"{label} ends {iso}, which is in the future. No filing reports it "
            "and no figure for it exists.",
        )

    window = QUARTERLY_FILING_WINDOW_DAYS if fiscal_quarter else ANNUAL_FILING_WINDOW_DAYS
    elapsed = (now - end).days
    if elapsed <= window:
        return PeriodVerdict(
            PeriodStatus.AWAITING_FILING, iso,
            f"{label} ended {iso}, {elapsed} days ago. The filing deadline is "
            f"about {window} days after period end, so the report is not due yet.",
        )

    return PeriodVerdict(
        PeriodStatus.NOT_YET_REPORTED, iso,
        f"{label} ended {iso} and no filing covering it is on hand.",
    )


def abstention_message(verdict: PeriodVerdict, entity: str = "") -> str:
    """
    What to tell the reader instead of a number.

    Names the period and why it cannot be answered, so the reply is falsifiable:
    someone who knows the filing landed yesterday can tell that the system is
    behind, rather than being told only that there is "no data".
    """
    who = f"{entity} " if entity else ""
    if verdict.status is PeriodStatus.FUTURE:
        return (f"That period has not ended yet, so {who}has not reported it and "
                f"no figure exists. {verdict.reason}")
    if verdict.status is PeriodStatus.AWAITING_FILING:
        return (f"That period has ended but {who}has not filed for it yet. "
                f"{verdict.reason}")
    if verdict.status is PeriodStatus.NOT_YET_REPORTED:
        return (f"No filing covering that period is available for {who}here. "
                f"{verdict.reason}")
    return verdict.reason
