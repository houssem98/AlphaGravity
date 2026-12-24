// Deep-link to an EDGAR filing — as two actions, because it is two pages.
//
//     View filing      -> the primary document, the 10-K a person reads
//     Filing details   -> `<accession>-index.htm`, EDGAR's manifest
//
// What this replaces, in order of how wrong it was:
//
// 1. A single link labelled "View on SEC EDGAR" that opened the filing INDEX —
//    a listing of thirty documents, exhibits and XBRL fragments included — and
//    left the reader to guess which one held the number just quoted.
// 2. A fallback that built `browse-edgar?action=getcompany&CIK=<ticker>` out of
//    the ticker whenever provenance was missing, landing on a company listing.
//    The frontend does not construct SEC URLs any more; the backend resolves
//    them from authoritative metadata and ships both, and when it cannot
//    establish the primary document the action is HIDDEN rather than pointed
//    somewhere plausible.
// 3. A resolver fetch to `/v1/documents/filing-url`, which did not exist in
//    gravity-api, so it 404'd on every render and (2) was taken 100% of the
//    time. That endpoint now exists and returns the same canonical object.
//
// Appends a #:~:text= fragment so supporting browsers scroll to and highlight
// the cited passage — now on the primary document, where the passage actually
// is, rather than on an index page that has nothing to scroll.
import { useState, useEffect } from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import { safeUrl } from '../lib/safeUrl';
import { viewFilingUrl, filingDetailsUrl, type SecProvenance } from '../lib/secUrl';
import { getAccessToken } from '../services/supabase';

const GRAVITY_API = import.meta.env.VITE_GRAVITY_API_URL || 'http://localhost:8000';

// Pull the form type and filing date out of a document title like
// "TSLA 10-K 2025-01-29" — the shape gravity-api returns.
export function parseFilingTitle(title: string | undefined): { filingType: string; filingDate: string } {
    const t = title ?? '';
    return {
        filingType: t.match(/\b(10-K|10-Q|8-K|DEF 14A|S-1|20-F|6-K|40-F|13F-HR|SC 13[DG]|4)\b/)?.[0] ?? '',
        filingDate: t.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '',
    };
}

export interface FilingActions {
    /** The primary document. '' means render no "View filing" action. */
    viewFiling: string;
    /** The `-index.htm` manifest. '' means the filing identity is unknown. */
    filingDetails: string;
}

/**
 * The two hrefs this component will render for a given set of props.
 *
 * Exported so link targets can be asserted without a DOM, and so the decision
 * lives in one place rather than being re-derived inside JSX. `resolved` is the
 * backend resolver's answer, consulted only when provenance carries neither.
 *
 * There is no ticker branch. A caller with nothing but a ticker gets `''` for
 * both, and renders nothing — which is the honest result, and is what stops a
 * company listing from being shown under a label that promises a filing.
 */
export function filingActions({
    provenance,
    snippet,
    resolved,
}: {
    provenance?: SecProvenance | null;
    snippet?: string;
    resolved?: SecProvenance | null;
}): FilingActions {
    const from = (p?: SecProvenance | null): FilingActions => ({
        viewFiling: viewFilingUrl(p),
        filingDetails: filingDetailsUrl(p),
    });

    const own = from(provenance);
    // Provenance wins whole, not field by field: mixing a resolved primary
    // document into a different filing's identity is the substitution this
    // whole change exists to prevent.
    const actions = own.viewFiling || own.filingDetails ? own : from(resolved);

    // Scroll-to-text: only for verbatim prose, and only on the document itself.
    // A synthesized XBRL snippet ("[EXACT FILING FIGURE] ...") does not appear
    // in the filing, so a fragment for it would silently fail to match.
    const snip = (snippet ?? '').trim();
    if (actions.viewFiling && snip && !snip.startsWith('[')) {
        const frag = snip.split(/\s+/).slice(0, 10).join(' ');
        actions.viewFiling += `#:~:text=${encodeURIComponent(frag).replace(/-/g, '%2D')}`;
    }
    return actions;
}

export default function EdgarLink({
    ticker,
    snippet,
    filingType,
    filingDate,
    provenance,
    allowLatest = false,
    className,
}: {
    ticker?: string;
    snippet?: string;
    filingType?: string;
    filingDate?: string;
    // Verified filing provenance from the API: primary_document_url /
    // filing_index_url / accession / cik. When present nothing is fetched.
    provenance?: SecProvenance | null;
    // Without an exact filed date the resolver returns the company's LATEST
    // filing of that type. That is what a "latest 10-K" button wants; for a
    // citation of an older filing it is a different document, so citations must
    // opt out.
    allowLatest?: boolean;
    className?: string;
}) {
    const [resolved, setResolved] = useState<SecProvenance | null>(null);
    const own = filingActions({ provenance, snippet });
    const haveOwn = Boolean(own.viewFiling || own.filingDetails);
    const canResolve = !haveOwn && (Boolean(filingDate) || allowLatest);

    useEffect(() => {
        let alive = true;
        setResolved(null);
        if (!ticker || !canResolve) return;
        (async () => {
            try {
                const tok = await getAccessToken();
                const qs = new URLSearchParams({
                    ticker,
                    filing_type: filingType ?? '',
                    filing_date: filingDate ?? '',
                });
                const res = await fetch(`${GRAVITY_API}/v1/documents/filing-url?${qs}`, {
                    headers: tok ? { Authorization: `Bearer ${tok}` } : {},
                });
                const data = res.ok ? await res.json() : null;
                // The response is a canonical provenance object. It is passed
                // through the same validators as any other, so a bad payload
                // yields no link rather than an unchecked href.
                if (alive && data) setResolved(data as SecProvenance);
            } catch { /* no link is the honest outcome */ }
        })();
        return () => { alive = false; };
    }, [ticker, filingType, filingDate, canResolve]);

    const { viewFiling, filingDetails } = filingActions({ provenance, snippet, resolved });
    if (!viewFiling && !filingDetails) return null;

    const accession = provenance?.accession ?? provenance?.accession_number
        ?? resolved?.accession ?? '';
    const base = className
        ?? 'flex items-center gap-1.5 text-xs text-[var(--accent)] hover:text-[var(--accent)] transition-colors';

    return (
        <span
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
            data-testid="edgar-link-group"
            data-exact-filing={viewFiling ? 'true' : 'false'}
            data-accession={accession || undefined}
        >
            {viewFiling && (
                <a
                    href={safeUrl(viewFiling)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="edgar-link"
                    data-action="view-filing"
                    className={base}
                >
                    <FileText className="w-3.5 h-3.5" />
                    View filing
                </a>
            )}
            {filingDetails && (
                <a
                    href={safeUrl(filingDetails)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="edgar-details-link"
                    data-action="filing-details"
                    className={base}
                >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Filing details
                </a>
            )}
            {accession && (
                <span className="font-mono text-[10px] text-[var(--text-2)]">{accession}</span>
            )}
        </span>
    );
}
