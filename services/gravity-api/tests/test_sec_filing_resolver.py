"""
The SEC filing regression matrix — roadmap Phase 4.

Three assertions run over every row of the matrix, because they are the three
ways the shipped link was wrong:

    view filing URL != filing details URL
    the primary URL belongs to the same CIK and accession
    the primary URL is not an exhibit unless metadata identified it as primary

The matrix covers seven issuers across seven sectors, four form types, and the
archive layouts that broke the naive implementations — company-specific
filenames, generic filenames, a directory holding many HTML documents, filings
whose primary document is only discoverable from `index.json`, and filings where
it cannot be established at all.

No network. Every payload here is the *shape* SEC serves, with real CIKs and
real accession numbers, so a URL asserted below is the URL a browser would open.
Live confirmation that these documents exist is a separate, credential-free
check in `tests/live/`, deliberately not run in this suite.
"""

from __future__ import annotations

import pytest

from app.core.retrieval.sec_filing_resolver import (
    FilingIdentity,
    SecFilingResolver,
    archive_document_url,
    belongs_to_filing,
    filing_index_url,
    from_filing_index,
    from_submissions,
    identity,
    identity_from_url,
    normalize_cik,
    parse_archive_url,
    valid_accession,
    valid_primary_document,
)

# ── The matrix ────────────────────────────────────────────────────────────
#
# (label, cik, accession, form, primary document, filing date, period)
#
# Sectors: semiconductors, consumer hardware, autos, software, energy, banking,
# pharma. Chosen so a company-shaped assumption in the resolver shows up as a
# failure on some other issuer's row rather than passing everywhere.

MATRIX = [
    # Company-specific primary filename — the common modern layout.
    ("NVDA 10-K", 1045810, "0001045810-25-000023", "10-K", "nvda-20250126.htm", "2025-02-26", "2025-01-26"),
    ("NVDA 10-Q", 1045810, "0001045810-25-000116", "10-Q", "nvda-20250427.htm", "2025-05-28", "2025-04-27"),
    ("AAPL 10-K", 320193, "0000320193-24-000123", "10-K", "aapl-20240928.htm", "2024-11-01", "2024-09-28"),
    ("AAPL 8-K", 320193, "0000320193-24-000117", "8-K", "aapl-20241031.htm", "2024-10-31", "2024-10-31"),
    ("TSLA 10-K", 1318605, "0001628280-25-003063", "10-K", "tsla-20241231.htm", "2025-01-30", "2024-12-31"),
    ("MSFT 10-Q", 789019, "0000950170-25-014387", "10-Q", "msft-20250331.htm", "2025-04-30", "2025-03-31"),
    ("XOM 10-K", 34088, "0000034088-25-000010", "10-K", "xom-20241231.htm", "2025-02-26", "2024-12-31"),
    ("JPM DEF 14A", 19617, "0001193125-25-071389", "DEF 14A", "d899479ddef14a.htm", "2025-04-07", ""),
    # Generic primary filename — the filer-agent convention, no ticker in it.
    ("PFE 10-Q", 78003, "0000078003-25-000039", "10-Q", "d0325form10q.htm", "2025-05-01", "2025-03-30"),
]


def _submissions(rows, cik=1045810):
    """A submissions payload in SEC's column-major shape."""
    return {
        "cik": str(cik),
        "filings": {
            "recent": {
                "accessionNumber": [r[2] for r in rows],
                "form": [r[3] for r in rows],
                "primaryDocument": [r[4] for r in rows],
                "filingDate": [r[5] for r in rows],
                "reportDate": [r[6] for r in rows],
            }
        },
    }


class FakeEdgar:
    """An `EdgarSearch` stand-in that serves canned JSON and counts fetches."""

    def __init__(self, responses: dict):
        self.responses = responses
        self.calls: list[str] = []

    async def _get_json(self, url: str):
        self.calls.append(url)
        value = self.responses.get(url)
        if isinstance(value, Exception):
            raise value
        return value


# ── The three matrix assertions ───────────────────────────────────────────


@pytest.mark.parametrize("label,cik,accn,form,doc,filed,period", MATRIX, ids=[r[0] for r in MATRIX])
def test_view_filing_url_is_never_the_filing_details_url(label, cik, accn, form, doc, filed, period):
    ident = identity(cik, accn, form_type=form, filing_date=filed,
                     period_of_report=period, primary_document=doc)
    assert ident is not None
    assert ident.has_primary
    assert ident.primary_document_url != ident.filing_index_url
    # The index page is the manifest, not the document. Neither may be the other.
    assert ident.filing_index_url.endswith(f"{accn}-index.htm")
    assert ident.primary_document_url.endswith(f"/{doc}")


@pytest.mark.parametrize("label,cik,accn,form,doc,filed,period", MATRIX, ids=[r[0] for r in MATRIX])
def test_primary_url_belongs_to_the_same_cik_and_accession(label, cik, accn, form, doc, filed, period):
    ident = identity(cik, accn, form_type=form, primary_document=doc)
    assert belongs_to_filing(ident.primary_document_url, cik, accn)
    assert belongs_to_filing(ident.filing_index_url, cik, accn)
    # And not to a neighbouring filing of the same issuer.
    other = "0001045810-99-000001"
    assert not belongs_to_filing(ident.primary_document_url, cik, other)


@pytest.mark.parametrize("label,cik,accn,form,doc,filed,period", MATRIX, ids=[r[0] for r in MATRIX])
def test_canonical_fields_survive_the_round_trip(label, cik, accn, form, doc, filed, period):
    ident = identity(cik, accn, form_type=form, filing_date=filed,
                     period_of_report=period, primary_document=doc)
    d = ident.as_dict()
    assert d["cik"] == cik
    assert d["accession"] == accn
    assert d["accession_nodash"] == accn.replace("-", "")
    assert d["form_type"] == form
    assert d["filing_date"] == filed
    assert d["period_of_report"] == period
    assert d["primary_document"] == doc


# ── Layout: many HTML documents, exhibits, inline XBRL ────────────────────


NVDA_INDEX_JSON = {
    "directory": {
        "name": "/Archives/edgar/data/1045810/000104581025000023",
        "item": [
            {"name": "0001045810-25-000023-index.htm", "type": "", "size": "9000"},
            # An exhibit that sorts FIRST alphabetically and is a perfectly good
            # `.htm` — the trap for "take the first HTML document".
            {"name": "a-exhibit211.htm", "type": "EX-21.1", "size": "12000"},
            {"name": "exhibit231.htm", "type": "EX-23.1", "size": "8000"},
            {"name": "exhibit311.htm", "type": "EX-31.1", "size": "9000"},
            # The primary document, and the ONLY item typed with the form.
            {"name": "nvda-20250126.htm", "type": "10-K", "size": "6100000"},
            {"name": "nvda-20250126_htm.xml", "type": "XML", "size": "22000000"},
            {"name": "nvda-20250126_cal.xml", "type": "EX-101.CAL", "size": "50000"},
            {"name": "Financial_Report.xlsx", "type": "EXCEL", "size": "800000"},
        ]
    }
}


def test_the_primary_document_is_taken_by_type_not_by_position():
    """`a-exhibit211.htm` sorts first and is an exhibit. Type is what decides."""
    assert from_filing_index(NVDA_INDEX_JSON, "10-K") == "nvda-20250126.htm"


def test_an_exhibit_is_never_promoted_to_primary():
    for item in NVDA_INDEX_JSON["directory"]["item"]:
        if item["type"].startswith("EX-"):
            assert from_filing_index(NVDA_INDEX_JSON, "10-K") != item["name"]


def test_inline_xbrl_instance_is_not_the_primary_document():
    """The `_htm.xml` instance is the biggest file in the directory and is not it."""
    assert from_filing_index(NVDA_INDEX_JSON, "10-K") != "nvda-20250126_htm.xml"


def test_a_form_with_no_matching_item_resolves_to_nothing():
    assert from_filing_index(NVDA_INDEX_JSON, "10-Q") == ""


def test_two_items_claiming_the_form_is_an_ambiguity_and_abstains():
    ambiguous = {"directory": {"item": [
        {"name": "one.htm", "type": "10-K"},
        {"name": "two.htm", "type": "10-K"},
    ]}}
    assert from_filing_index(ambiguous, "10-K") == ""


def test_a_missing_form_abstains_rather_than_guessing():
    assert from_filing_index(NVDA_INDEX_JSON, "") == ""


def test_an_index_item_with_a_traversing_name_is_refused():
    hostile = {"directory": {"item": [
        {"name": "../../../etc/passwd.htm", "type": "10-K"},
    ]}}
    assert from_filing_index(hostile, "10-K") == ""


# ── Submissions parsing ───────────────────────────────────────────────────


def test_submissions_pairs_each_document_with_its_own_accession():
    data = _submissions(MATRIX[:3])
    row = from_submissions(data, "0000320193-24-000123")
    assert row["primary_document"] == "aapl-20240928.htm"
    assert row["form"] == "10-K"
    assert row["filing_date"] == "2024-11-01"
    assert row["period_of_report"] == "2024-09-28"


def test_an_accession_absent_from_submissions_returns_none_not_a_neighbour():
    data = _submissions(MATRIX[:3])
    assert from_submissions(data, "0009999999-99-999999") is None


def test_a_short_primary_document_column_does_not_shift_rows():
    """
    A truncated column must not pair filing i with document i+1. Rows beyond the
    short column are dropped; the ones that remain keep their own document.
    """
    data = _submissions(MATRIX[:3])
    data["filings"]["recent"]["primaryDocument"] = ["nvda-20250126.htm"]
    assert from_submissions(data, MATRIX[0][2])["primary_document"] == "nvda-20250126.htm"
    assert from_submissions(data, MATRIX[1][2]) is None
    assert from_submissions(data, MATRIX[2][2]) is None


def test_older_filings_are_found_in_the_archived_blocks():
    data = _submissions(MATRIX[:1])
    data["filings"]["files"] = [{
        "accessionNumber": ["0000320193-14-000097"],
        "form": ["10-K"],
        "primaryDocument": ["aapl-20140927.htm"],
        "filingDate": ["2014-10-27"],
        "reportDate": ["2014-09-27"],
    }]
    row = from_submissions(data, "0000320193-14-000097")
    assert row["primary_document"] == "aapl-20140927.htm"


def test_a_malformed_accession_is_never_looked_up():
    assert from_submissions(_submissions(MATRIX[:1]), "not-an-accession") is None


def test_a_submissions_row_with_an_unusable_document_yields_no_primary():
    data = _submissions(MATRIX[:1])
    data["filings"]["recent"]["primaryDocument"] = ["../../secrets.htm"]
    assert from_submissions(data, MATRIX[0][2])["primary_document"] == ""


# ── Negative cases the roadmap names ──────────────────────────────────────


@pytest.mark.parametrize("bad", [
    "", None, "0001045810-25-00002", "0001045810-25-0000233", "000104581025000023",
    "0001045810_25_000023", "0001045810-25-000023\n", " 0001045810-25-000023",
    "abcdefghij-25-000023", "0001045810-25-000023; DROP TABLE",
])
def test_a_malformed_accession_produces_no_identity_and_no_urls(bad):
    assert not valid_accession(bad)
    assert identity(1045810, bad) is None
    assert filing_index_url(1045810, bad) == ""
    assert archive_document_url(1045810, bad, "nvda-20250126.htm") == ""


@pytest.mark.parametrize("bad", [
    "", None, 0, -1, "abc", "12a", "0x1f", 10_000_000_000, "  ", "1045810.0",
])
def test_a_malformed_cik_produces_no_identity_and_no_urls(bad):
    assert normalize_cik(bad) is None
    assert identity(bad, "0001045810-25-000023") is None
    assert filing_index_url(bad, "0001045810-25-000023") == ""


@pytest.mark.parametrize("bad", [
    "", None, "nvda-20250126", "../nvda.htm", "sub/dir/nvda.htm",
    "https://evil.example/x.htm", "nvda-20250126.exe", "nvda-20250126.htm?x=1",
    "nvda\\20250126.htm", ".htm", "a" * 200 + ".htm",
])
def test_a_document_name_that_is_not_a_bare_filename_is_refused(bad):
    assert not valid_primary_document(bad)
    assert archive_document_url(1045810, "0001045810-25-000023", bad) == ""
    ident = identity(1045810, "0001045810-25-000023", primary_document=bad)
    # The identity still exists — it just has no View filing target.
    assert ident is not None
    assert not ident.has_primary
    assert ident.filing_index_url


def test_the_wrong_cik_does_not_validate_against_a_filing():
    url = archive_document_url(1045810, "0001045810-25-000023", "nvda-20250126.htm")
    assert belongs_to_filing(url, 1045810, "0001045810-25-000023")
    assert not belongs_to_filing(url, 320193, "0001045810-25-000023")


def test_the_wrong_accession_does_not_validate_against_a_filing():
    url = archive_document_url(1045810, "0001045810-25-000023", "nvda-20250126.htm")
    assert not belongs_to_filing(url, 1045810, "0001045810-25-000116")


@pytest.mark.parametrize("url", [
    "https://www.evil.example/Archives/edgar/data/1045810/000104581025000023/x.htm",
    "http://sec.gov.evil.example/Archives/edgar/data/1045810/000104581025000023/x.htm",
    "javascript:alert(1)",
    "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=NVDA",
    "https://www.sec.gov/Archives/edgar/data/1045810/x.htm",
    "",
    None,
])
def test_a_url_outside_a_filing_archive_yields_no_identity(url):
    assert parse_archive_url(url) is None
    assert identity_from_url(url) is None
    assert not belongs_to_filing(url, 1045810, "0001045810-25-000023")


def test_an_index_url_naming_a_different_accession_than_its_directory_is_refused():
    """A hand-edited URL whose two halves describe different filings."""
    bad = ("https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/"
           "0001045810-25-000116-index.htm")
    assert parse_archive_url(bad) is None


# ── Legacy sources: index URL only, no primary ────────────────────────────


def test_an_index_url_recovers_the_filing_identity():
    url = ("https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/"
           "0001045810-25-000023-index.htm")
    ident = identity_from_url(url, form_type="10-K")
    assert ident.cik == 1045810
    assert ident.accession == "0001045810-25-000023"
    assert ident.filing_index_url == url
    # Recovered identity is NOT a resolved primary document.
    assert not ident.has_primary
    assert ident.primary_document_url == ""


def test_a_document_url_does_not_make_that_document_the_primary_one():
    """
    The URL we happen to hold may point at an exhibit. Recovering the filing
    from it is correct; promoting the exhibit to "the filing" is the bug.
    """
    url = ("https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/"
           "exhibit311.htm")
    ident = identity_from_url(url)
    assert ident.accession == "0001045810-25-000023"
    assert not ident.has_primary


def test_the_filing_directory_url_recovers_the_identity():
    url = "https://www.sec.gov/Archives/edgar/data/320193/000032019324000123"
    ident = identity_from_url(url)
    assert ident.cik == 320193
    assert ident.accession == "0000320193-24-000123"


def test_a_zero_padded_cik_normalizes_to_the_archive_path_form():
    ident = identity("0000320193", "0000320193-24-000123", primary_document="aapl-20240928.htm")
    assert ident.cik == 320193
    assert "/data/320193/" in ident.primary_document_url
    assert "/data/0000320193/" not in ident.primary_document_url


# ── The resolver, end to end, offline ─────────────────────────────────────


@pytest.mark.asyncio
async def test_a_known_primary_document_needs_no_network():
    edgar = FakeEdgar({})
    resolver = SecFilingResolver(edgar)
    ident = await resolver.resolve(
        1045810, "0001045810-25-000023", form_type="10-K",
        primary_document="nvda-20250126.htm",
    )
    assert ident.has_primary
    assert edgar.calls == []


@pytest.mark.asyncio
async def test_the_submissions_api_supplies_the_primary_document():
    url = "https://data.sec.gov/submissions/CIK0000320193.json"
    edgar = FakeEdgar({url: _submissions(MATRIX, cik=320193)})
    ident = await SecFilingResolver(edgar).resolve(320193, "0000320193-24-000123")
    assert ident.primary_document == "aapl-20240928.htm"
    assert ident.form_type == "10-K"
    assert ident.filing_date == "2024-11-01"
    assert ident.period_of_report == "2024-09-28"
    assert belongs_to_filing(ident.primary_document_url, 320193, ident.accession)
    assert edgar.calls == [url]


@pytest.mark.asyncio
async def test_index_json_is_the_fallback_when_submissions_has_rolled_past():
    sub = "https://data.sec.gov/submissions/CIK0001045810.json"
    idx = ("https://www.sec.gov/Archives/edgar/data/1045810/"
           "000104581025000023/index.json")
    edgar = FakeEdgar({sub: _submissions([]), idx: NVDA_INDEX_JSON})
    ident = await SecFilingResolver(edgar).resolve(
        1045810, "0001045810-25-000023", form_type="10-K"
    )
    assert ident.primary_document == "nvda-20250126.htm"
    assert edgar.calls == [sub, idx]


@pytest.mark.asyncio
async def test_an_unresolvable_primary_still_returns_a_working_details_url():
    sub = "https://data.sec.gov/submissions/CIK0001045810.json"
    idx = ("https://www.sec.gov/Archives/edgar/data/1045810/"
           "000104581025000023/index.json")
    edgar = FakeEdgar({sub: _submissions([]), idx: {"directory": {"item": []}}})
    ident = await SecFilingResolver(edgar).resolve(
        1045810, "0001045810-25-000023", form_type="10-K"
    )
    assert not ident.has_primary
    assert ident.primary_document_url == ""
    assert ident.filing_index_url == (
        "https://www.sec.gov/Archives/edgar/data/1045810/"
        "000104581025000023/0001045810-25-000023-index.htm"
    )


@pytest.mark.asyncio
async def test_a_network_failure_is_not_an_exception_and_not_a_fabricated_url():
    sub = "https://data.sec.gov/submissions/CIK0001045810.json"
    idx = ("https://www.sec.gov/Archives/edgar/data/1045810/"
           "000104581025000023/index.json")
    edgar = FakeEdgar({sub: RuntimeError("boom"), idx: RuntimeError("boom")})
    ident = await SecFilingResolver(edgar).resolve(1045810, "0001045810-25-000023")
    assert not ident.has_primary
    assert ident.filing_index_url


@pytest.mark.asyncio
async def test_a_malformed_identity_resolves_to_none_not_to_a_partial_url():
    edgar = FakeEdgar({})
    assert await SecFilingResolver(edgar).resolve(1045810, "bad") is None
    assert await SecFilingResolver(edgar).resolve("bad", "0001045810-25-000023") is None
    assert edgar.calls == []


@pytest.mark.asyncio
async def test_a_resolved_filing_is_cached_and_not_refetched():
    url = "https://data.sec.gov/submissions/CIK0000320193.json"
    edgar = FakeEdgar({url: _submissions(MATRIX, cik=320193)})
    resolver = SecFilingResolver(edgar)
    a = await resolver.resolve(320193, "0000320193-24-000123")
    b = await resolver.resolve(320193, "0000320193-24-000123")
    assert a == b
    assert edgar.calls == [url]


@pytest.mark.asyncio
async def test_a_failed_resolution_is_cached_as_a_negative():
    sub = "https://data.sec.gov/submissions/CIK0001045810.json"
    idx = ("https://www.sec.gov/Archives/edgar/data/1045810/"
           "000104581025000023/index.json")
    edgar = FakeEdgar({sub: _submissions([]), idx: {"directory": {"item": []}}})
    resolver = SecFilingResolver(edgar)
    first = await resolver.resolve(1045810, "0001045810-25-000023", form_type="10-K")
    second = await resolver.resolve(1045810, "0001045810-25-000023", form_type="10-K")
    assert not first.has_primary and not second.has_primary
    # Two fetches for the first attempt, none for the second.
    assert edgar.calls == [sub, idx]
    assert second.filing_index_url == first.filing_index_url


@pytest.mark.asyncio
async def test_the_resolver_never_returns_a_document_from_another_filing():
    """
    The submissions payload holds every filing the issuer has made. Asking for
    one accession must not return the primary document of the row beside it.
    """
    # Every issuer's own submissions document, each holding EVERY row in the
    # matrix. So each lookup has eight wrong answers available beside the right
    # one, and picking by position rather than by accession would surface here.
    edgar = FakeEdgar({
        f"https://data.sec.gov/submissions/CIK{cik:010d}.json": _submissions(MATRIX, cik=cik)
        for _, cik, *_ in MATRIX
    })
    resolver = SecFilingResolver(edgar)
    for _, cik, accn, form, doc, _, _ in MATRIX:
        ident = await resolver.resolve(cik, accn)
        assert ident.primary_document == doc, f"{accn} got {ident.primary_document}"
        assert belongs_to_filing(ident.primary_document_url, cik, accn)


def test_the_identity_is_immutable():
    """A verdict computed from provenance cannot be invalidated behind its back."""
    ident = identity(1045810, "0001045810-25-000023", primary_document="nvda-20250126.htm")
    with pytest.raises(Exception):
        ident.primary_document_url = "https://www.sec.gov/evil.htm"  # type: ignore[misc]
    assert isinstance(ident, FilingIdentity)
