// @vitest-environment jsdom
//
// S9: test the actual source-click behaviour, not only the citation object.
//
// The component is really rendered into a real DOM, the anchor is really
// clicked, and the assertion is on the navigation target the browser would
// follow — `HTMLAnchorElement.href` at click time, which is the resolved
// absolute URL a click navigates to.
//
// jsdom does not perform the navigation itself (it logs "Not implemented"),
// so the click handler below captures the target instead. That is the same
// value the browser would use; nothing about the target is simulated.
//
// Two bugs are pinned here.
//
// **The original.** This component fetched `/v1/documents/filing-url` to resolve
// the link, gravity-api had no such route, so the fetch 404'd on every render
// and the anchor always carried
// `browse-edgar?action=getcompany&CIK=EOG&type=10-K`.
//
// **The one this pass removes.** The surviving link opened the filing INDEX
// under a label promising the filing, so "view the filing" landed on a listing
// of thirty documents. The component now renders TWO actions, and this file
// asserts they are different pages:
//
//     View filing     -> the primary document  (`data-action="view-filing"`)
//     Filing details  -> `<accession>-index.htm` (`data-action="filing-details"`)
//
// ONE ASSERTION WAS DELIBERATELY INVERTED, and it is called out rather than
// quietly dropped. The old suite asserted that a ticker with no provenance
// "still offers the company search", pinning a `browse-edgar` URL the frontend
// built out of the ticker. The roadmap forbids the frontend constructing SEC
// URLs from ticker or company data, so the assertion below now requires that
// case to render NOTHING. The behaviour it protected — never showing an
// attacker's or a wrong host's URL — is still asserted, and more strictly.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import EdgarLink, { filingActions } from './EdgarLink';

// Supabase pulls a browser client in at import time; the token is only read on
// the resolver path, which provenance skips entirely.
vi.mock('../services/supabase', () => ({ getAccessToken: async () => null }));

const CIK = 821189;
const ACCN = '0000821189-25-000011';
const BASE = 'https://www.sec.gov/Archives/edgar/data/821189/000082118925000011';
/** EDGAR's manifest — what **Filing details** opens. */
const INDEX = `${BASE}/0000821189-25-000011-index.htm`;
/** The primary document EDGAR names for this accession — what **View filing** opens. */
const PRIMARY = `${BASE}/eog-20241231.htm`;

// Exactly what gravity-api now puts on an EOG source / citation.
const EOG_PROVENANCE = {
    issuer: 'EOG RESOURCES INC',
    cik: CIK,
    form: '10-K',
    filing_date: '2025-02-27',
    fiscal_period: 'FY2024',
    accession: ACCN,
    accession_number: ACCN,
    filing_url: INDEX,
    canonical_url: INDEX,
    filing_index_url: INDEX,
    primary_document: 'eog-20241231.htm',
    primary_document_url: PRIMARY,
    verification_status: 'verified',
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // Answer 404 by default: a test that passes must be passing without the
    // resolver endpoint, exactly as it must when SEC or the API is down.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

async function render(ui: React.ReactElement) {
    await act(async () => { root.render(ui); });
    return {
        view: container.querySelector('a[data-action="view-filing"]') as HTMLAnchorElement | null,
        details: container.querySelector('a[data-action="filing-details"]') as HTMLAnchorElement | null,
        group: container.querySelector('[data-testid="edgar-link-group"]') as HTMLElement | null,
    };
}

/** Click the anchor for real and return where the browser would navigate. */
function clickAndCaptureTarget(a: HTMLAnchorElement): string {
    let target = '';
    a.addEventListener('click', (e) => {
        target = (e.currentTarget as HTMLAnchorElement).href;
        e.preventDefault(); // jsdom cannot navigate; the target is what we assert
    });
    a.click();
    return target;
}

describe('EdgarLink — the two actions are two different pages', () => {
    it('View filing opens the primary document', async () => {
        const { view } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        expect(view).not.toBeNull();
        expect(clickAndCaptureTarget(view!)).toBe(PRIMARY);
    });

    it('Filing details opens the SEC -index.htm page', async () => {
        const { details } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        expect(details).not.toBeNull();
        expect(clickAndCaptureTarget(details!)).toBe(INDEX);
    });

    it('the two targets are never the same URL', async () => {
        const { view, details } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        expect(clickAndCaptureTarget(view!)).not.toBe(clickAndCaptureTarget(details!));
    });

    it('the primary document is not the index page', async () => {
        const { view } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        expect(clickAndCaptureTarget(view!)).not.toContain('-index.htm');
    });

    it('neither target is the generic EDGAR company page', async () => {
        const { view, details } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        for (const a of [view!, details!]) {
            const target = clickAndCaptureTarget(a);
            expect(target).not.toContain('browse-edgar');
            expect(target).not.toContain('getcompany');
        }
    });

    it('both targets belong to the cited accession', async () => {
        const { view, details } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        for (const a of [view!, details!]) {
            expect(clickAndCaptureTarget(a)).toContain('/000082118925000011/');
        }
    });

    it('never asks the backend to resolve a link it already has', async () => {
        await render(<EdgarLink ticker="EOG" filingType="10-K" filingDate="2025-02-27" provenance={EOG_PROVENANCE} />);
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('opens in a new tab, safely', async () => {
        const { view, details } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        for (const a of [view!, details!]) {
            expect(a.target).toBe('_blank');
            expect(a.rel).toContain('noopener');
        }
    });

    it('names the accession it opens', async () => {
        const { group } = await render(<EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} />);
        expect(group!.textContent).toContain(ACCN);
        expect(group!.dataset.exactFiling).toBe('true');
    });
});

describe('EdgarLink — when the primary document is unknown', () => {
    // A legacy payload carries the identity and no primary document. The
    // details link must still work; View filing must be ABSENT rather than
    // pointed at the index page under a label that promises the document.
    const LEGACY = { cik: CIK, accession: ACCN };

    it('offers Filing details, rebuilt from CIK + accession', async () => {
        const { details } = await render(<EdgarLink ticker="EOG" provenance={LEGACY} />);
        expect(clickAndCaptureTarget(details!)).toBe(INDEX);
    });

    it('hides View filing rather than substituting the index page', async () => {
        const { view, group } = await render(<EdgarLink ticker="EOG" provenance={LEGACY} />);
        expect(view).toBeNull();
        expect(group!.dataset.exactFiling).toBe('false');
    });

    it('ignores a stored generic browse-edgar URL when an accession exists', async () => {
        const { view, details } = await render(
            <EdgarLink
                ticker="EOG"
                provenance={{
                    url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=EOG&type=10-K',
                    cik: CIK,
                    accession: ACCN,
                }}
            />,
        );
        expect(view).toBeNull();
        expect(clickAndCaptureTarget(details!)).toBe(INDEX);
    });

    it('refuses a primary document belonging to a different filing', async () => {
        // A real sec.gov URL, a real document, the wrong accession. A host
        // allow-list cannot catch this; the identity check must.
        const { view, details } = await render(
            <EdgarLink
                ticker="EOG"
                provenance={{
                    cik: CIK,
                    accession: ACCN,
                    primary_document_url:
                        'https://www.sec.gov/Archives/edgar/data/821189/000082118925000099/other.htm',
                }}
            />,
        );
        expect(view).toBeNull();
        expect(clickAndCaptureTarget(details!)).toBe(INDEX);
    });

    it('refuses an untrusted URL even when it arrives as the primary field', async () => {
        const { view, details, group } = await render(
            <EdgarLink ticker="EOG" provenance={{ primary_document_url: 'https://evil.example/x.htm' }} />,
        );
        expect(view).toBeNull();
        expect(details).toBeNull();
        expect(group).toBeNull();
    });

    it('refuses an untrusted URL even when it arrives as the canonical field', async () => {
        const { group } = await render(
            <EdgarLink ticker="EOG" provenance={{ canonical_url: 'https://evil.example/x' }} />,
        );
        expect(group?.innerHTML ?? '').not.toContain('evil.example');
    });
});

describe('EdgarLink — text fragments', () => {
    it('does not append a text fragment to a synthesized XBRL snippet', async () => {
        const { view } = await render(
            <EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} snippet="[EXACT FILING FIGURE] EOG revenue for FY2024 (10-K): $23,698,000,000" />,
        );
        expect(clickAndCaptureTarget(view!)).toBe(PRIMARY);
    });

    it('scrolls to a verbatim prose citation inside the primary document', async () => {
        const { view } = await render(
            <EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} snippet="Total operating revenues increased" />,
        );
        const target = clickAndCaptureTarget(view!);
        expect(target.startsWith(PRIMARY)).toBe(true);
        expect(target).toContain('#:~:text=');
    });

    it('never puts a text fragment on the details link', async () => {
        const { details } = await render(
            <EdgarLink ticker="EOG" provenance={EOG_PROVENANCE} snippet="Total operating revenues increased" />,
        );
        // An index page has no prose to scroll to.
        expect(clickAndCaptureTarget(details!)).not.toContain('#:~:text=');
    });
});

describe('EdgarLink — the frontend never builds a SEC URL from a ticker', () => {
    // INVERTED FROM THE PREVIOUS SUITE. It used to assert this rendered a
    // `browse-edgar` company listing. The roadmap forbids constructing SEC URLs
    // from ticker or company data, so the correct result is no link.
    it('renders nothing for a ticker alone', async () => {
        const { group } = await render(<EdgarLink ticker="EOG" filingType="10-K" />);
        expect(group).toBeNull();
    });

    it('renders nothing at all when there is neither a ticker nor a filing', async () => {
        const { group } = await render(<EdgarLink />);
        expect(group).toBeNull();
    });

    it('emits no browse-edgar URL under any props combination', async () => {
        for (const props of [
            { ticker: 'EOG' },
            { ticker: 'EOG', filingType: '10-K' },
            { ticker: 'EOG', filingType: '10-K', allowLatest: true },
            { ticker: 'EOG', filingDate: '2025-02-27' },
        ]) {
            const { group } = await render(<EdgarLink {...props} />);
            expect(group?.innerHTML ?? '').not.toContain('browse-edgar');
        }
    });

    it('uses the resolver answer when the backend supplies one', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                cik: CIK,
                accession: ACCN,
                primary_document_url: PRIMARY,
                filing_index_url: INDEX,
            }),
        })));
        const { view, details } = await render(
            <EdgarLink ticker="EOG" filingType="10-K" allowLatest />,
        );
        expect(clickAndCaptureTarget(view!)).toBe(PRIMARY);
        expect(clickAndCaptureTarget(details!)).toBe(INDEX);
    });

    it('renders nothing when the resolver answers with an untrusted host', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ primary_document_url: 'https://evil.example/x.htm' }),
        })));
        const { group } = await render(<EdgarLink ticker="EOG" filingType="10-K" allowLatest />);
        expect(group).toBeNull();
    });
});

describe('filingActions — the decision, without a DOM', () => {
    it('provenance beats every other input', () => {
        expect(
            filingActions({
                provenance: EOG_PROVENANCE,
                resolved: {
                    cik: CIK,
                    accession: ACCN,
                    primary_document_url: `${BASE}/other.htm`,
                    filing_index_url: INDEX,
                },
            }),
        ).toEqual({ viewFiling: PRIMARY, filingDetails: INDEX });
    });

    it('yields nothing at all when nothing exact exists', () => {
        expect(filingActions({})).toEqual({ viewFiling: '', filingDetails: '' });
    });

    it('refuses an untrusted resolver answer', () => {
        const { viewFiling, filingDetails } = filingActions({
            resolved: { primary_document_url: 'https://evil.example/x.htm' },
        });
        expect(viewFiling).toBe('');
        expect(filingDetails).toBe('');
    });

    it('keeps the details link when only the primary document is unusable', () => {
        const { viewFiling, filingDetails } = filingActions({
            provenance: { cik: CIK, accession: ACCN, primary_document_url: 'not a url' },
        });
        expect(viewFiling).toBe('');
        expect(filingDetails).toBe(INDEX);
    });
});
