"""
The provenance a citation must carry when the number came out of a filing.

`edgar_search` already resolves the exact accession, the exact filing URL, the
XBRL concept, the dimensional context and the verified period, and hangs all of
it on `RetrievalResult.metadata`. `_normalize_citations` then built the citation
from *attributes* of the passage only — and `RetrievalResult` has no attribute
for any of it. So every field was resolved, verified, persisted, and then thrown
away one step before the user could see it, and the citation URL fell back to a
generic `browse-edgar?action=getcompany` company listing while the exact filing
index URL sat unread in `metadata["filing_url"]`.

This module is the join. It reads the metadata a SEC-authoritative passage
carries and returns the canonical evidence object, so the accession survives:

    SEC client -> evidence -> retrieval metadata -> answer generation
    -> citation generation -> API response -> UI

Two rules it enforces, both of which the tests pin:

**The exact filing URL wins.** A generic EDGAR browse URL is a fallback for
passages that never named a filing. When an accession is known, silently
substituting the company listing for the filing is a downgrade of the evidence,
not a convenience.

**Nothing is fabricated.** A field absent from the metadata is absent from the
citation. `provenance()` returns `None` for a passage that is not an
authoritative filing fact, so prose chunks and news are unaffected.
"""

from __future__ import annotations

import re

from app.core.retrieval.sec_filing_resolver import (
    belongs_to_filing,
    identity as _identity,
)
from app.core.retrieval.sec_filing_resolver import filing_index_url as _filing_index_url

# EDGAR accession numbers are `NNNNNNNNNN-NN-NNNNNN`, always. The format is
# checked before the value is interpolated into a URL path or shown to a user:
# it arrives from a parsed JSON document, and "it came from sec.gov" is an
# assumption about the network, not a property of the string.
#
# `\Z`, not `$`: `$` also matches immediately before a trailing newline, so
# an accession with a trailing newline would validate and then be
# interpolated into a URL path.
ACCESSION_RE = re.compile(r"\A\d{10}-\d{2}-\d{6}\Z")

# The instance document's filename comes out of the filing's own index.json and
# is interpolated into an Archives URL. A name with a path separator, a scheme,
# or a parent-directory hop would point the fetch somewhere other than the
# filing archive, so only a plain filename is accepted.
INSTANCE_NAME_RE = re.compile(r"\A[A-Za-z0-9._-]{1,128}\.xml\Z")


def valid_accession(accn) -> bool:
    """Whether this string is an accession number, rather than merely truthy."""
    return bool(ACCESSION_RE.match(str(accn or "")))


def valid_instance_name(name) -> bool:
    """Whether this is a bare filename safe to append to an archive URL."""
    n = str(name or "")
    return bool(INSTANCE_NAME_RE.match(n)) and ".." not in n


def _clean(value):
    """Drop the empties so an absent field is absent, not an empty string."""
    return value if value not in (None, "", [], {}) else None


def provenance(metadata: dict | None, *, ticker: str = "") -> dict | None:
    """
    The canonical evidence object for one passage, or `None` when the passage is
    not an authoritative SEC filing fact.

    The accession is the discriminator: a passage without one cannot name the
    filing it came from, and a citation that cannot name its filing has no
    provenance to carry. That is deliberately stricter than "channel == edgar" —
    a channel label is a claim about plumbing, an accession is a claim about a
    document.
    """
    m = metadata or {}
    if not valid_accession(m.get("accn")):
        # A passage from the local corpus is a `financials` row, not a live SEC
        # result: the identity is there, encoded in `source_section`, but under
        # different keys. Rehydrating it here is what stops the second, locally
        # answered ask of the same question from producing a citation with no
        # accession — the exact failure the persistence layer exists to avoid.
        m = rehydrate(m)
    accn = str(m.get("accn") or "")
    if not valid_accession(accn):
        return None

    # The canonical filing identity — roadmap Phase 1. `filing_index_url` is
    # rebuilt from CIK + accession rather than trusted from the metadata, so the
    # details link cannot disagree with the accession the citation states.
    # `primary_document` is only ever what authoritative metadata supplied; this
    # call never invents one.
    ident = _identity(
        m.get("cik"),
        accn,
        form_type=str(m.get("form") or ""),
        filing_date=str(m.get("filed") or ""),
        # SEC's `reportDate` for the filing. NOT `period_end`, which is the
        # period of the individual fact — a Q1 figure quoted from a 10-K has a
        # period_end of March and a period_of_report of December.
        period_of_report=str(m.get("period_of_report") or ""),
        primary_document=str(m.get("primary_document") or ""),
    )

    dims = [d for d in (m.get("dimensions") or []) if isinstance(d, dict)]
    out = {
        "issuer": _clean(m.get("issuer")),
        "ticker": (ticker or m.get("ticker") or "").upper() or None,
        "cik": _clean(m.get("cik")),
        "filing_form": _clean(m.get("form")),
        "filing_date": _clean(m.get("filed")),
        "accession": accn,
        "fiscal_year": _clean(m.get("fiscal_year")),
        "fiscal_quarter": _clean(m.get("fiscal_quarter")),
        "period_start": _clean(m.get("period_start")),
        "period_end": _clean(m.get("period_end")),
        "xbrl_concept": _clean(m.get("tag")),
        # Axis and member travel apart as well as together: a citation states
        # "Data Center", an auditor needs `srt:ProductOrServiceAxis`.
        "dimension": _clean([d.get("axis") for d in dims if d.get("axis")]),
        "dimension_value": _clean([d.get("member") for d in dims if d.get("member")]),
        "unit": _clean(m.get("unit")),
        "value": _clean(m.get("value")),
        "verification_status": _clean(m.get("verification_status")),
        "source_url": _clean(m.get("source_url")),
        "filing_url": _clean(m.get("filing_url")),
        # ── The two destinations, kept apart on purpose ──────────────────
        # `filing_index_url` is EDGAR's manifest for the filing and is always
        # available once the accession is valid. `primary_document_url` is the
        # document itself and is empty whenever authoritative metadata did not
        # name it — the caller then offers details alone rather than a guess.
        "accession_nodash": _clean(ident.accession_nodash if ident else None),
        "period_of_report": _clean(ident.period_of_report if ident else None),
        "primary_document": _clean(ident.primary_document if ident else None),
        "primary_document_url": _clean(ident.primary_document_url if ident else None),
        "filing_index_url": _clean(
            (ident.filing_index_url if ident else "") or m.get("filing_url")
        ),
        # The document the figure was actually read from, kept alongside the
        # filing index rather than collapsed into it: the index is what a source
        # click opens, this is where the number lives.
        "document_url": _clean(m.get("document_url")),
        "evidence_location": _clean(evidence_location(m)),
        "extraction_method": _clean(m.get("extraction_method")),
        "parser_version": _clean(m.get("parser_version")),
        "scope": "segment" if dims else "consolidated",
        "restated": bool(m.get("restated")),
        "is_amendment": bool(m.get("is_amendment")),
        "superseded": _clean(m.get("superseded")),
    }
    out["provenance_chain"] = _chain(out)
    return {k: v for k, v in out.items() if v is not None}


# `financials` provenance key -> live-result metadata key. The two shapes exist
# because one is a database column budget and the other is a fetch result; this
# is the single place that reconciles them.
_STORED_KEYS = {
    "accn": "accn",
    "cik": "cik",
    "issuer": "issuer",
    "concept": "tag",
    "fy": "fiscal_year",
    "fq": "fiscal_quarter",
    "start": "period_start",
    "end": "period_end",
    "unit": "unit",
    "form": "form",
    "filed": "filed",
    "ver": "verification_status",
    "pv": "parser_version",
    "meth": "extraction_method",
    "ctx": "context_id",
}


def rehydrate(row: dict) -> dict:
    """
    A stored `financials` row back into the metadata shape a live SEC result
    carries, so one provenance builder serves both paths.

    Returns the row unchanged when it holds no provenance of ours — the legacy
    companyfacts backfill and the table scrapes, which have no accession and
    therefore no citation provenance to recover.
    """
    from app.core.retrieval.evidence_gate import decode_provenance

    prov = decode_provenance(str(row.get("source_section") or ""))
    if not prov:
        return row

    out = dict(row)
    for src, dst in _STORED_KEYS.items():
        if prov.get(src):
            out[dst] = prov[src]
    if prov.get("dim"):
        # The axis is not stored — the column budget is one text field — so the
        # member is carried alone rather than paired with a fabricated axis.
        out["dimensions"] = [{"member": prov["dim"]}]
    if row.get("value_float") is not None:
        out["value"] = row["value_float"]
    out["restated"] = prov.get("restated") == "1"

    cik, accn = prov.get("cik"), prov.get("accn")
    if cik and valid_accession(accn):
        from app.ingestion.sources.sec_quarterly import filing_url

        out["filing_url"] = filing_url(cik, accn)
        # Only the instance filename is stored; CIK and accession reconstruct
        # the rest of the archive path exactly.
        if valid_instance_name(prov.get("loc")):
            out["document_url"] = (
                f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/"
                f"{accn.replace('-', '')}/{prov['loc']}"
            )
        out.setdefault("source_url", out.get("document_url") or out["filing_url"])
    return out


def evidence_location(metadata: dict) -> str:
    """
    Where inside the source artefact this figure was read.

    For a dimensional fact that is the instance document plus the XBRL context
    element that pins the period and the members — the two together are what
    make the reading reproducible by hand. For a consolidated fact it is the
    companyconcept response, which has no internal address.
    """
    doc = metadata.get("document_url") or ""
    ctx = metadata.get("context_id") or ""
    if doc and ctx:
        return f"{doc}#{ctx}"
    return doc or ctx or ""


def _chain(p: dict) -> list[str]:
    """
    The resolution path, in the order it was walked, for a citation that has to
    be defensible without re-running the query.
    """
    steps = [
        ("issuer", p.get("issuer") or p.get("ticker")),
        ("cik", p.get("cik")),
        ("fiscal_period", _period_label(p)),
        ("form", p.get("filing_form")),
        ("accession", p.get("accession")),
        ("filing", p.get("filing_url")),
        ("xbrl_concept", p.get("xbrl_concept")),
        ("dimension", _dim_label(p)),
        ("value", _value_label(p)),
        ("verification", p.get("verification_status")),
    ]
    return [f"{k}={v}" for k, v in steps if v]


def payload(prov: dict | None) -> dict:
    """
    The flat provenance fields a source or citation object carries, so the
    frontend never has to reconstruct a SEC URL from an untrusted string.

    Empty for a passage that is not an authoritative filing fact, so prose
    chunks and news are unaffected and nothing is invented for them.
    """
    if not prov:
        return {}
    return {
        # Names the source class explicitly rather than leaving the consumer to
        # infer it from which fields happen to be present. The web payload
        # carries the same key, so a frontend branches on one field instead of
        # probing for an accession.
        "source_class": "SEC_EVIDENCE",
        "issuer": prov.get("issuer", ""),
        "cik": prov.get("cik"),
        "form": prov.get("filing_form", ""),
        "filing_date": prov.get("filing_date", ""),
        "fiscal_period": _period_label(prov),
        "accession": prov["accession"],
        # The specification names this field `accession_number`; the shipped
        # `Citation` model already calls it `accession`. Both are emitted rather
        # than renaming a field other tests and clients already depend on.
        "accession_number": prov["accession"],
        "filing_url": prov.get("filing_url", ""),
        "document_url": prov.get("document_url", ""),
        "source_url": prov.get("source_url", ""),
        "evidence_location": prov.get("evidence_location", ""),
        "verification_status": prov.get("verification_status", ""),
        # The canonical click target, decided on the backend. A client that
        # honours this never needs the priority rules.
        "canonical_url": source_click_url(prov),
        # ── The two actions the UI renders — roadmap Phase 3 ─────────────
        # Emitted as distinct fields rather than left for the client to derive,
        # because deriving them is how the frontend ended up building EDGAR
        # URLs out of a ticker. `primary_document_url` is "" when the primary
        # document could not be established, and "" is the instruction to hide
        # **View filing** rather than to fall back to something.
        "accession_nodash": prov.get("accession_nodash", ""),
        "period_of_report": prov.get("period_of_report", ""),
        "primary_document": prov.get("primary_document", ""),
        "primary_document_url": view_filing_url(prov),
        "filing_index_url": filing_details_url(prov),
    }


def _period_label(p: dict) -> str:
    fy, fq = p.get("fiscal_year"), p.get("fiscal_quarter")
    if not fy:
        return ""
    return f"FY{fy}" + (f"Q{fq}" if fq else "")


def _dim_label(p: dict) -> str:
    axes, members = p.get("dimension") or [], p.get("dimension_value") or []
    if not members:
        return "consolidated"
    pairs = [f"{a}={m}" for a, m in zip(axes, members)] or list(members)
    return ",".join(str(x) for x in pairs)


def _value_label(p: dict) -> str:
    v, u = p.get("value"), p.get("unit")
    if v is None:
        return ""
    return f"{v} {u}".strip()


# The only hosts a citation link may point at. SEC serves filings from
# www.sec.gov, the structured APIs from data.sec.gov, and full-text search from
# efts.sec.gov; nothing else is authoritative for a filing citation.
SEC_HOSTS = frozenset({"www.sec.gov", "sec.gov", "data.sec.gov", "efts.sec.gov"})


def is_trusted_sec_url(url) -> bool:
    """
    Whether this URL is safe to turn into a clickable external citation link.

    A citation link is rendered from data that has passed through an LLM and a
    database, so the check is a host allow-list rather than a scheme check: a
    `https://` URL pointing anywhere else is exactly as wrong as a `javascript:`
    one for something labelled "the SEC filing this number came from".
    """
    from urllib.parse import urlparse

    try:
        p = urlparse(str(url or ""))
    except ValueError:
        return False
    return p.scheme == "https" and p.hostname in SEC_HOSTS


def source_click_url(prov: dict | None) -> str:
    """
    The URL a source card should open, given verified provenance.

    Priority, and the reasoning for it:

    1. **`filing_url`** — the exact filing index page, built from the verified
       CIK and accession. This is the landing point that names the filing and
       links its documents, and it is the URL the specification asserts.
    2. **`document_url`**, when SEC itself served it out of `/Archives/` — the
       actual document the figure was read from.
    3. **`source_url`**, any remaining authoritative SEC URL.

    The exact evidence location is never *lost* by preferring (1): it stays on
    the provenance object as `document_url` and `evidence_location`. What (1)
    avoids is opening a 1.2 MB raw XBRL instance in a browser tab and calling
    that "the filing".

    Returns "" when nothing trusted is available, which is what stops a generic
    company listing from being substituted for a filing that is actually known.
    """
    if not prov:
        return ""
    for key in ("filing_url", "document_url", "source_url"):
        url = prov.get(key)
        if url and is_trusted_sec_url(url):
            return str(url)
    return ""


def view_filing_url(prov: dict | None) -> str:
    """
    What **View filing** opens: the primary document, or nothing.

    Deliberately has no fallback chain. `document_url` is not a substitute —
    for an XBRL fact it is the companyconcept API response, and for a
    dimensional one it is a multi-megabyte raw instance document. Neither is
    "the filing" to a reader, and offering either under this label would be the
    same category error as the company listing this work removed.

    An empty return is an instruction: hide the action.
    """
    if not prov:
        return ""
    url = str(prov.get("primary_document_url") or "")
    if not url or not is_trusted_sec_url(url):
        return ""
    # The URL must name the filing this provenance claims. A primary document
    # belonging to a different accession is the failure the identity check in
    # `sec_filing_resolver` exists for, and it survives a host allow-list.
    if not belongs_to_filing(url, prov.get("cik"), prov.get("accession")):
        return ""
    return url


def filing_details_url(prov: dict | None) -> str:
    """
    What **Filing details** opens: EDGAR's `-index.htm` manifest.

    Available for every filing with a valid CIK and accession, which is every
    filing this system can cite. Falls back to a trusted `filing_url` already on
    the provenance for legacy rows whose CIK did not survive.
    """
    if not prov:
        return ""
    built = _filing_index_url(prov.get("cik"), prov.get("accession"))
    if built:
        return built
    legacy = str(prov.get("filing_index_url") or prov.get("filing_url") or "")
    return legacy if is_trusted_sec_url(legacy) else ""


# ── Web sources ───────────────────────────────────────────────────────────
#
# A web citation is a different dialect of the same object, not a different
# object. It is built here, beside the SEC one, for the reason the specification
# gives in §11 and §32: two citation architectures means two places where a URL
# can be wrong, two schemas the frontend has to branch on, and eventually two
# answers to "what does this number come from".
#
# What it does NOT share is the trust rule. `is_trusted_sec_url` is a host
# allow-list because a filing citation may only ever point at SEC. A web
# citation points at the open web by definition, so the check is that the URL is
# a well-formed https/http URL that survived the SSRF guard at fetch time —
# a source that was never fetched has no evidence and therefore no citation.


def is_renderable_web_url(url) -> bool:
    """
    Whether this URL may be rendered as a clickable web citation.

    Not the SSRF guard — that governs what the server fetches and has already
    run by the time a citation exists. This governs what goes into an `href` in
    a browser, where the risk is `javascript:` and `data:` rather than internal
    network access.
    """
    from urllib.parse import urlparse

    try:
        p = urlparse(str(url or ""))
    except ValueError:
        return False
    return p.scheme in ("https", "http") and bool(p.hostname)


def web_payload(prov: dict | None) -> dict:
    """
    The flat provenance fields a web source or citation carries.

    Mirrors `payload()`: stated fields only, empties omitted, nothing invented.
    Every field §11 requires of a web citation is here — URL, title, domain,
    publication date when available, retrieval timestamp, source type, evidence
    location — plus the claim linkage the caller attaches.

    Returns `{}` when the URL is not renderable, so a malformed URL produces a
    source with no link rather than a broken or dangerous one.
    """
    p = prov or {}
    url = p.get("url") or p.get("canonical_url") or ""
    if not is_renderable_web_url(url):
        return {}
    out = {
        "source_class": "WEB_EVIDENCE",
        "url": url,
        "canonical_url": p.get("canonical_url", ""),
        "title": p.get("title", ""),
        "domain": p.get("domain", ""),
        "published_at": p.get("published_at", ""),
        "retrieved_at": p.get("retrieved_at", ""),
        "source_type": p.get("source_type", "web_page"),
        "evidence_location": p.get("evidence_location", ""),
        "fetch_provider": p.get("fetch_provider", ""),
        "search_provider": p.get("search_provider", ""),
    }
    return {k: v for k, v in out.items() if v not in ("", None)}


def source_payload(metadata: dict | None, *, ticker: str = "") -> dict:
    """
    The provenance payload for one passage, whichever kind of source it is.

    The single entry point the pipeline calls, so a new source class is added in
    one place rather than at every call site. SEC provenance is tried first: a
    passage carrying an accession is a filing fact regardless of what else is on
    its metadata, and that is the stronger claim.
    """
    m = metadata or {}
    sec = payload(provenance(m, ticker=ticker))
    if sec:
        return sec
    if m.get("web_evidence") or m.get("source_class") == "WEB_EVIDENCE":
        return web_payload(m)
    return {}


def click_url(metadata: dict | None, *, ticker: str = "", fallback: str = "") -> str:
    """
    The URL a source card opens, for any source class (§24).

    SEC sources resolve to the exact filing and never to a generic company
    listing; web sources resolve to the exact canonical page they were read
    from. A passage with neither gets the caller's fallback, which for a local
    corpus chunk is correctly empty.
    """
    m = metadata or {}
    exact = source_click_url(provenance(m, ticker=ticker))
    if exact:
        return exact
    web = web_payload(m) if (m.get("web_evidence")
                             or m.get("source_class") == "WEB_EVIDENCE") else {}
    if web:
        return web.get("url", "") or fallback
    return fallback


def citation_url(prov: dict | None, fallback: str = "") -> str:
    """
    The URL a citation should point at.

    The exact filing index page when the filing is known, the authoritative URL
    the SEC resolver returned otherwise, and only then whatever generic fallback
    the caller supplies. Never the generic one while an exact one exists.
    """
    exact = source_click_url(prov)
    return exact or fallback
