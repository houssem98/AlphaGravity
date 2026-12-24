"""
One filing, two URLs, and the difference between them.

A source card offers two destinations and they are not the same page:

    View filing      -> the primary document, the 10-K a person actually reads
    Filing details   -> `<accession>-index.htm`, EDGAR's manifest for that filing

Before this module only the second existed. `filing_url()` builds the index page
from CIK + accession, and every SEC citation pointed at it, so a reader who
clicked "view the filing" landed on a listing of thirty documents — exhibits,
XBRL fragments, R-files, a correspondence cover — and had to guess which one
held the number just quoted.

Guessing is what the specification forbids, and it forbids the tempting
shortcuts by name: not the first `.htm` in the archive listing (routinely an
exhibit), not `<ticker>-<date>.htm` (a convention many filers ignore and none
guarantee), not the largest file, not anything derived from the company name.

The primary document has an authoritative name and SEC publishes it in two
places, both accepted here and nowhere else:

  1. **The submissions API.** `filings.recent.primaryDocument`, aligned by index
     with `accessionNumber`, `form`, `filingDate` and `reportDate`. This is
     EDGAR's own statement of which document *is* the filing.
  2. **The filing's own `index.json`.** Each item carries a `type`; the item
     whose type equals the form (`10-K` for a 10-K) is the primary document.
     Used when the submissions window has rolled past the accession.

When neither can be read, `primary_document_url` stays empty. That is a
supported state, not a failure: the caller shows "Filing details" alone rather
than inventing a URL. An absent link is honest; a wrong one is a lie with a
cursor on it.

Everything network-free lives in module functions so the URL rules can be tested
without SEC. `SecFilingResolver` is the thin async shell that fetches.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from urllib.parse import urlparse

import structlog

logger = structlog.get_logger()

SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik:010d}.json"
ARCHIVE_DIR_URL = "https://www.sec.gov/Archives/edgar/data/{cik}/{nodash}"
FILING_INDEX_JSON = ARCHIVE_DIR_URL + "/index.json"

# `0000821189-25-000011`. `\A`/`\Z` rather than `^`/`$`: `$` also matches before
# a trailing newline, so `"0000821189-25-000011\n"` would validate and then be
# interpolated into a URL path.
ACCESSION_RE = re.compile(r"\A\d{10}-\d{2}-\d{6}\Z")

# A primary document is a bare filename in the filing's own archive directory.
# No separator, no scheme, no parent hop — each of those would point the link
# somewhere other than the filing. The extension list is what EDGAR serves a
# primary document as: iXBRL/HTML for anything modern, `.txt` for pre-2001
# filings that have no HTML rendition.
PRIMARY_DOC_RE = re.compile(r"\A[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(?:htm|html|txt)\Z", re.I)

_ARCHIVE_PATH_RE = re.compile(
    r"\A/Archives/edgar/data/(\d{1,10})/(\d{18})(?:/(?P<doc>[^/]+))?/?\Z"
)

SEC_ARCHIVE_HOSTS = frozenset({"www.sec.gov", "sec.gov"})


def valid_accession(accn) -> bool:
    """Whether this is an accession number, rather than merely truthy."""
    return bool(ACCESSION_RE.match(str(accn or "")))


def valid_primary_document(name) -> bool:
    """Whether this is a bare filename safe to append to an archive URL."""
    n = str(name or "")
    return bool(PRIMARY_DOC_RE.match(n)) and ".." not in n


def normalize_cik(cik) -> int | None:
    """
    `'0000320193'`, `'320193'`, `320193` -> `320193`; anything else -> `None`.

    EDGAR pads the CIK to ten digits in some payloads and not others, and the
    archive path uses the unpadded form. One normalizer means a citation cannot
    disagree with itself about which company it names.
    """
    s = str(cik if cik is not None else "").strip()
    if not s.isdigit():
        return None
    n = int(s)
    # CIKs are assigned sequentially from 1 and stay below ten digits; 0 is not
    # a registrant.
    return n if 0 < n < 10_000_000_000 else None


def accession_nodash(accession: str) -> str:
    """`0000821189-25-000011` -> `000082118925000011`, the archive path segment."""
    return str(accession or "").replace("-", "")


def filing_index_url(cik, accession) -> str:
    """
    The SEC filing-detail page — what **Filing details** opens.

    Deterministic from a valid CIK plus a valid accession, and therefore
    available for every filing this system can name. Returns `''` rather than a
    guess when either input is malformed.
    """
    n = normalize_cik(cik)
    if n is None or not valid_accession(accession):
        return ""
    return (
        f"https://www.sec.gov/Archives/edgar/data/{n}/"
        f"{accession_nodash(accession)}/{accession}-index.htm"
    )


def archive_document_url(cik, accession, document) -> str:
    """
    The URL of one named document inside a filing's archive directory.

    The document name is validated, never sanitised: a name that is not a bare
    filename is a sign the metadata is not what it claims to be, and quietly
    stripping the path separators out of it would turn a bad input into a
    plausible-looking URL.
    """
    n = normalize_cik(cik)
    if n is None or not valid_accession(accession) or not valid_primary_document(document):
        return ""
    return (
        f"https://www.sec.gov/Archives/edgar/data/{n}/"
        f"{accession_nodash(accession)}/{document}"
    )


def parse_archive_url(url) -> dict | None:
    """
    The filing identity encoded in an EDGAR archive URL, or `None`.

    Accepts the filing directory, the index page and any document inside it, so
    a legacy source carrying only an index URL can still be resolved — roadmap
    Phase 2, "only index URL exists -> extract/validate CIK + accession".

    The accession is reconstructed from the 18-digit path segment and *checked*
    against the URL's own filename where one is present, so a hand-edited URL
    that pairs one filing's directory with another's accession is rejected
    rather than believed.
    """
    try:
        p = urlparse(str(url or ""))
    except ValueError:
        return None
    if p.scheme not in ("https", "http") or p.hostname not in SEC_ARCHIVE_HOSTS:
        return None
    m = _ARCHIVE_PATH_RE.match(p.path)
    if not m:
        return None

    cik, nodash, doc = m.group(1), m.group(2), m.group("doc")
    accession = f"{nodash[:10]}-{nodash[10:12]}-{nodash[12:]}"
    if not valid_accession(accession):
        return None

    document = ""
    if doc:
        if doc.endswith("-index.htm") or doc.endswith("-index.html"):
            # The index page names its own accession. A mismatch means the two
            # halves of the URL describe different filings.
            stated = doc.rsplit("-index.", 1)[0]
            if stated != accession:
                return None
        else:
            document = doc

    return {
        "cik": int(cik),
        "accession": accession,
        "accession_nodash": nodash,
        "document": document,
    }


def belongs_to_filing(url, cik, accession) -> bool:
    """
    Whether `url` is inside the archive directory of exactly this filing.

    The identity check the regression matrix asserts: a primary URL must name
    the same CIK and the same accession as the citation that carries it. A URL
    that points at a real SEC document belonging to a *different* filing is the
    failure this catches, and it is invisible to a host allow-list.
    """
    parsed = parse_archive_url(url)
    n = normalize_cik(cik)
    if not parsed or n is None or not valid_accession(accession):
        return False
    return parsed["cik"] == n and parsed["accession"] == str(accession)


@dataclass(frozen=True)
class FilingIdentity:
    """
    Canonical SEC provenance for one filing — roadmap Phase 1.

    `primary_document` and `primary_document_url` are empty when the primary
    document could not be established from authoritative metadata. That is a
    supported state: `filing_index_url` is always present on a valid identity,
    so the caller can offer **Filing details** and suppress **View filing**
    rather than fabricate a document name.
    """

    cik: int
    accession: str
    accession_nodash: str
    filing_index_url: str
    form_type: str = ""
    filing_date: str = ""
    period_of_report: str = ""
    primary_document: str = ""
    primary_document_url: str = ""

    @property
    def has_primary(self) -> bool:
        return bool(self.primary_document_url)

    def as_dict(self) -> dict:
        return asdict(self)


def identity(
    cik,
    accession,
    *,
    form_type: str = "",
    filing_date: str = "",
    period_of_report: str = "",
    primary_document: str = "",
) -> FilingIdentity | None:
    """
    Build canonical provenance from fields already in hand. No network.

    Returns `None` when CIK or accession is malformed — an identity that cannot
    name its filing is not a partial identity, it is not one at all.

    The primary document is accepted only if it validates as a bare filename;
    an unusable value is dropped rather than repaired, and the resulting
    identity simply has no **View filing** target.
    """
    n = normalize_cik(cik)
    if n is None or not valid_accession(accession):
        return None

    accession = str(accession)
    doc = str(primary_document or "")
    doc_url = archive_document_url(n, accession, doc) if doc else ""
    if not doc_url:
        doc = ""

    return FilingIdentity(
        cik=n,
        accession=accession,
        accession_nodash=accession_nodash(accession),
        filing_index_url=filing_index_url(n, accession),
        form_type=str(form_type or ""),
        filing_date=str(filing_date or ""),
        period_of_report=str(period_of_report or ""),
        primary_document=doc,
        primary_document_url=doc_url,
    )


def identity_from_url(url, **overrides) -> FilingIdentity | None:
    """
    Canonical provenance recovered from an EDGAR archive URL alone.

    For legacy sources that kept a link and lost the fields. The document named
    in the URL is NOT promoted to primary: a link into a filing may well point
    at an exhibit, and "the URL we happen to hold" is not authoritative
    metadata. Pass `primary_document` explicitly when it is genuinely known.
    """
    parsed = parse_archive_url(url)
    if not parsed:
        return None
    return identity(parsed["cik"], parsed["accession"], **overrides)


def _rows(block: dict) -> list[dict]:
    """
    One filing per row from a submissions block's parallel arrays.

    `filings.recent` and each archived file under `filings.files` share this
    column-major shape: `form[i]`, `accessionNumber[i]`, `primaryDocument[i]`
    all describe filing `i`. Zipping is what pairs a document with the accession
    it belongs to; indexing the columns independently is how a filing acquires
    another filing's document.
    """
    keys = ("accessionNumber", "form", "primaryDocument", "filingDate", "reportDate")
    cols = [list(block.get(k) or []) for k in keys]
    if not cols[0]:
        return []
    # Truncate to the shortest column. A short `primaryDocument` array must not
    # silently shift every later row onto the wrong filing.
    width = min(len(c) for c in cols)
    return [dict(zip(keys, vals)) for vals in zip(*(c[:width] for c in cols))]


def from_submissions(data: dict | None, accession: str) -> dict | None:
    """
    The authoritative row for one accession out of a submissions payload.

    Searches `filings.recent` and any inline archived blocks. Returns the
    filing's own `form`, `primaryDocument`, `filingDate` and `reportDate`, or
    `None` when this payload does not contain the accession — which is the
    correct answer for an older filing whose block has rolled off, and is what
    sends the resolver to the filing's `index.json` instead of to a guess.
    """
    if not valid_accession(accession):
        return None
    filings = ((data or {}).get("filings") or {})
    blocks = [filings.get("recent") or {}]
    files = filings.get("files")
    if isinstance(files, list):
        blocks += [f for f in files if isinstance(f, dict) and f.get("accessionNumber")]

    for block in blocks:
        for row in _rows(block):
            if str(row.get("accessionNumber") or "") != str(accession):
                continue
            doc = str(row.get("primaryDocument") or "")
            return {
                "form": str(row.get("form") or ""),
                "primary_document": doc if valid_primary_document(doc) else "",
                "filing_date": str(row.get("filingDate") or ""),
                "period_of_report": str(row.get("reportDate") or ""),
            }
    return None


def from_filing_index(index_json: dict | None, form_type: str = "") -> str:
    """
    The primary document named by a filing's own `index.json`, or `''`.

    EDGAR types every item in the archive directory. The primary document is
    the one whose `type` equals the form — `10-K` in a 10-K, `10-Q` in a 10-Q —
    and an exhibit carries its own type (`EX-31.1`, `GRAPHIC`, `XML`). Matching
    on type is what distinguishes "the filing" from "a file in the filing".

    Returns `''` — never a guess — when the form is not given, when no item
    carries it, or when more than one does. Two documents both claiming to be
    the primary is an ambiguity, and the roadmap's answer to ambiguity is to
    abstain, not to take the first.
    """
    if not form_type:
        return ""
    items = (((index_json or {}).get("directory") or {}).get("item")) or []
    wanted = str(form_type).strip().upper()
    hits = [
        str(it.get("name") or "")
        for it in items
        if isinstance(it, dict)
        and str(it.get("type") or "").strip().upper() == wanted
        and valid_primary_document(it.get("name"))
    ]
    return hits[0] if len(hits) == 1 else ""


class SecFilingResolver:
    """
    The one authoritative path from a filing's identity to its two URLs.

    Composed over an `EdgarSearch` for its configured HTTP client, SEC user
    agent and concurrency semaphore — a second client would be a second thing
    to rate-limit and a second place to get the user agent wrong.

    Results are cached per accession because an accession is immutable: the
    documents of a filed accession never change, so a hit can never be stale.
    A resolution that FAILED is cached too, as a negative, so a filing whose
    primary document genuinely cannot be established does not re-fetch SEC on
    every citation that names it.
    """

    def __init__(self, edgar_search, max_entries: int = 512):
        self._edgar = edgar_search
        self._cache: dict[tuple[int, str], FilingIdentity | None] = {}
        self._max = max_entries

    def _remember(self, key, value):
        if len(self._cache) >= self._max:
            self._cache.pop(next(iter(self._cache)))
        self._cache[key] = value
        return value

    async def _json(self, url: str) -> dict | None:
        try:
            return await self._edgar._get_json(url)
        except Exception as e:
            # A resolver that raises turns a missing link into a failed answer.
            # The exception TYPE is logged; the message can carry a URL with
            # credentials in it and never reaches a log line here.
            logger.warning(
                "sec_filing_resolver_fetch_failed", url=url, error=type(e).__name__
            )
            return None

    async def resolve(
        self,
        cik,
        accession,
        *,
        form_type: str = "",
        filing_date: str = "",
        period_of_report: str = "",
        primary_document: str = "",
    ) -> FilingIdentity | None:
        """
        Canonical provenance for one filing, fetching only what is missing.

        Order, and why:

        1. **A primary document already in hand** — `edgar_text_search` reads it
           straight from `filings.recent`, so there is nothing to look up.
        2. **The submissions API** — EDGAR's own statement of the filing's
           primary document.
        3. **The filing's `index.json`** — for accessions older than the
           submissions window, matched on the item's `type`.

        Returns an identity with an empty `primary_document_url` when all three
        come up empty, and `None` only when CIK or accession is malformed. The
        distinction matters to the caller: the first still has a working
        **Filing details** link, the second has no filing at all.
        """
        base = identity(
            cik,
            accession,
            form_type=form_type,
            filing_date=filing_date,
            period_of_report=period_of_report,
            primary_document=primary_document,
        )
        if base is None:
            return None
        if base.has_primary:
            return base

        key = (base.cik, base.accession)
        if key in self._cache:
            cached = self._cache[key]
            # A negative cache entry still owes the caller its index URL, and
            # the caller may carry a form this lookup never learned.
            return cached if cached is not None else base

        found = await self._json(SUBMISSIONS_URL.format(cik=base.cik))
        row = from_submissions(found, base.accession) or {}
        doc = row.get("primary_document") or ""
        form = row.get("form") or base.form_type

        if not doc:
            listing = await self._json(
                FILING_INDEX_JSON.format(cik=base.cik, nodash=base.accession_nodash)
            )
            doc = from_filing_index(listing, form)

        resolved = identity(
            base.cik,
            base.accession,
            form_type=form,
            filing_date=row.get("filing_date") or base.filing_date,
            period_of_report=row.get("period_of_report") or base.period_of_report,
            primary_document=doc,
        )
        if resolved is None:
            return base
        if not resolved.has_primary:
            logger.info(
                "sec_primary_document_unresolved",
                cik=base.cik, accession=base.accession, form=form,
            )
            self._remember(key, None)
            return resolved
        return self._remember(key, resolved)
