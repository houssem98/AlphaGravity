// Which SEC URL a source click opens, and whether it is safe to open at all.
//
// The bug this exists to remove: a source card carried no URL, so `EdgarLink`
// rebuilt one from the ticker and landed the user on
// `browse-edgar?action=getcompany&CIK=EOG&type=10-K` — a company listing — while
// the exact accession (0000821189-25-000011) was already known upstream, had
// already been verified, and had already been persisted.
//
// The backend now resolves the canonical URL and ships it on the source and the
// citation. This module is the client-side half of the same policy: it prefers
// what the backend decided, reconstructs from CIK + accession only when a
// legacy payload carries the identity but not the URL, and refuses to hand an
// untrusted URL to an `<a href>` at all.
//
// It deliberately mirrors `app/core/retrieval/citation_provenance.py`. Two
// copies of a rule is a real cost; the alternative is a frontend that cannot
// decide a link target without a round trip, which is what the specification
// forbids.

/** The only hosts a filing citation may point at. */
export const SEC_HOSTS = new Set([
    'www.sec.gov',
    'sec.gov',
    'data.sec.gov',
    'efts.sec.gov',
]);

/** `0000821189-25-000011` — the only shape an EDGAR accession takes. */
export const ACCESSION_RE = /^\d{10}-\d{2}-\d{6}$/;

export function isValidAccession(accn?: string | null): boolean {
    return typeof accn === 'string' && ACCESSION_RE.test(accn);
}

/**
 * Whether this URL is safe to render as a clickable citation link.
 *
 * A host allow-list, not a scheme check. Citation URLs pass through an LLM and
 * a database before they reach an anchor, and an `https://` link to somewhere
 * else is exactly as wrong as a `javascript:` one for something labelled "the
 * SEC filing this number came from".
 */
export function isTrustedSecUrl(url?: string | null): boolean {
    if (!url) return false;
    try {
        const u = new URL(url);
        return u.protocol === 'https:' && SEC_HOSTS.has(u.hostname);
    } catch {
        return false;
    }
}

/** True for the generic company-listing URL this whole change exists to stop. */
export function isGenericEdgarUrl(url?: string | null): boolean {
    if (!url) return false;
    return /cgi-bin\/browse-edgar|action=getcompany/i.test(url);
}

/**
 * The exact filing index URL for a verified CIK + accession.
 *
 *   821189 + 0000821189-25-000011
 *   -> https://www.sec.gov/Archives/edgar/data/821189/000082118925000011/0000821189-25-000011-index.htm
 *
 * The path segment strips the hyphens; the visible filing identity keeps them.
 * Returns '' rather than a guess when either input is missing or malformed —
 * an invented URL is worse than no link.
 */
export function filingIndexUrl(
    cik?: number | string | null,
    accession?: string | null,
): string {
    if (!isValidAccession(accession)) return '';
    const n = Number(cik);
    if (!Number.isInteger(n) || n <= 0) return '';
    return (
        `https://www.sec.gov/Archives/edgar/data/${n}/` +
        `${accession!.replace(/-/g, '')}/${accession}-index.htm`
    );
}

/** The provenance fields a source or citation carries. All optional: a prose
 *  chunk has none of them and must not acquire a filing link. */
export interface SecProvenance {
    canonical_url?: string;
    filing_url?: string;
    document_url?: string;
    source_url?: string;
    accession?: string;
    accession_number?: string;
    cik?: number | string | null;
    url?: string;
    // The two destinations, resolved on the backend from authoritative SEC
    // metadata. Both are absent on a legacy payload and on a prose chunk.
    primary_document?: string;
    primary_document_url?: string;
    filing_index_url?: string;
    accession_nodash?: string;
    period_of_report?: string;
    form?: string;
    filing_date?: string;
}

/**
 * The URL a source click must open.
 *
 * Priority:
 *   1. `canonical_url` — what the backend already decided, when it is trusted
 *   2. `filing_url`, then `document_url`, then `source_url`
 *   3. reconstruction from a verified CIK + accession, for legacy payloads that
 *      carry the identity but no URL
 *   4. `url`, but only when it is a trusted SEC URL and NOT the generic listing
 *
 * Returns '' when nothing above holds. An empty result means "no filing link",
 * which is the honest outcome; it is never a reason to fall back to a company
 * page while an exact accession is known.
 */
export function canonicalSecUrl(p?: SecProvenance | null): string {
    if (!p) return '';

    for (const candidate of [
        p.canonical_url,
        p.filing_url,
        p.document_url,
        p.source_url,
    ]) {
        if (isTrustedSecUrl(candidate) && !isGenericEdgarUrl(candidate)) {
            return candidate as string;
        }
    }

    // Legacy rows: the accession survived, the URL did not.
    const rebuilt = filingIndexUrl(p.cik, p.accession ?? p.accession_number);
    if (rebuilt) return rebuilt;

    // A model-emitted `url` is last, and only if it is a real SEC URL that is
    // not the generic listing.
    if (isTrustedSecUrl(p.url) && !isGenericEdgarUrl(p.url)) return p.url as string;

    return '';
}

/** Whether verified filing provenance exists at all. Drives whether the UI may
 *  present the link as "the filing" rather than as a company search. */
export function hasExactFiling(p?: SecProvenance | null): boolean {
    return canonicalSecUrl(p) !== '';
}

// ── The two destinations — roadmap Phase 3 ────────────────────────────────
//
// `View filing` and `Filing details` are different pages, and the difference is
// the point of this section:
//
//     View filing     -> the primary document, the 10-K a person reads
//     Filing details  -> `<accession>-index.htm`, EDGAR's manifest
//
// The backend resolves both from authoritative SEC metadata and ships them as
// explicit fields. Nothing here builds a URL from a ticker or a company name —
// that construction is what put readers on
// `browse-edgar?action=getcompany&CIK=EOG` while the exact accession was known,
// and it is removed rather than re-ordered.

/** `/Archives/edgar/data/<cik>/<18 digits>[/<document>]` — the only shape a
 *  filing URL takes. Mirrors `_ARCHIVE_PATH_RE` in `sec_filing_resolver.py`. */
const ARCHIVE_PATH_RE = /^\/Archives\/edgar\/data\/(\d{1,10})\/(\d{18})(?:\/([^/]+))?\/?$/;

/** The filing identity encoded in an EDGAR archive URL, or null. */
export function parseArchiveUrl(url?: string | null): {
    cik: number;
    accession: string;
    document: string;
} | null {
    if (!url) return null;
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return null;
    }
    if (!SEC_HOSTS.has(u.hostname)) return null;
    const m = ARCHIVE_PATH_RE.exec(u.pathname);
    if (!m) return null;

    const [, cik, nodash, doc] = m;
    const accession = `${nodash.slice(0, 10)}-${nodash.slice(10, 12)}-${nodash.slice(12)}`;
    if (!isValidAccession(accession)) return null;

    let document = '';
    if (doc) {
        if (/-index\.html?$/.test(doc)) {
            // The index page names its own accession. Two halves describing
            // different filings is a tampered URL, not a link.
            if (doc.replace(/-index\.html?$/, '') !== accession) return null;
        } else {
            document = doc;
        }
    }
    return { cik: Number(cik), accession, document };
}

/**
 * Whether `url` sits inside the archive directory of exactly this filing.
 *
 * The check a host allow-list cannot make: a real sec.gov document belonging to
 * a *different* accession is still the wrong document for this citation.
 */
export function belongsToFiling(
    url?: string | null,
    cik?: number | string | null,
    accession?: string | null,
): boolean {
    const parsed = parseArchiveUrl(url);
    const n = Number(cik);
    if (!parsed || !Number.isInteger(n) || n <= 0 || !isValidAccession(accession)) return false;
    return parsed.cik === n && parsed.accession === accession;
}

/**
 * What **View filing** opens: the primary document, or '' meaning hide it.
 *
 * No fallback chain, deliberately. `document_url` is not a substitute — for an
 * XBRL fact it is the companyconcept API response, for a dimensional one a
 * multi-megabyte raw instance — and neither is "the filing" to a reader.
 * Returning '' is an instruction to render no action, which is honest; the
 * details link is still offered beside it.
 */
export function viewFilingUrl(p?: SecProvenance | null): string {
    const url = p?.primary_document_url;
    if (!isTrustedSecUrl(url) || isGenericEdgarUrl(url)) return '';
    // When the identity is known the document must belong to it; when it is
    // not, a trusted archive URL from the backend stands on its own.
    const accession = p?.accession ?? p?.accession_number;
    if (p?.cik && accession && !belongsToFiling(url, p.cik, accession)) return '';
    // A directory or an index page is not a document, whatever field it arrived in.
    return parseArchiveUrl(url)?.document ? (url as string) : '';
}

/**
 * What **Filing details** opens: EDGAR's `-index.htm` manifest.
 *
 * Available for every filing with a valid CIK and accession, so this is the
 * action that survives when the primary document could not be established.
 */
export function filingDetailsUrl(p?: SecProvenance | null): string {
    if (!p) return '';
    if (isTrustedSecUrl(p.filing_index_url) && !isGenericEdgarUrl(p.filing_index_url)) {
        return p.filing_index_url as string;
    }
    const rebuilt = filingIndexUrl(p.cik, p.accession ?? p.accession_number);
    if (rebuilt) return rebuilt;
    const legacy = p.filing_url;
    return isTrustedSecUrl(legacy) && !isGenericEdgarUrl(legacy) ? (legacy as string) : '';
}
