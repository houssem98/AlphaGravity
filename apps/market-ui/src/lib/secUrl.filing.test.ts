// The two destinations, without a DOM — the client half of roadmap Phase 4.
//
// Mirrors `tests/test_sec_filing_resolver.py`. The two implementations are
// deliberately separate (the frontend must decide a link target without a round
// trip) so the matrix is run against both; a rule that holds on the server and
// not in the browser is a rule the user does not have.
import { describe, it, expect } from 'vitest';
import {
    belongsToFiling,
    filingDetailsUrl,
    parseArchiveUrl,
    viewFilingUrl,
} from './secUrl';

const CIK = 1045810;
const ACCN = '0001045810-25-000023';
const DIR = 'https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023';
const INDEX = `${DIR}/0001045810-25-000023-index.htm`;
const PRIMARY = `${DIR}/nvda-20250126.htm`;

/** Seven issuers, seven sectors, four form types — the same matrix as the backend. */
const MATRIX = [
    ['NVDA 10-K', 1045810, '0001045810-25-000023', 'nvda-20250126.htm'],
    ['AAPL 10-K', 320193, '0000320193-24-000123', 'aapl-20240928.htm'],
    ['TSLA 10-K', 1318605, '0001628280-25-003063', 'tsla-20241231.htm'],
    ['MSFT 10-Q', 789019, '0000950170-25-014387', 'msft-20250331.htm'],
    ['XOM 10-K', 34088, '0000034088-25-000010', 'xom-20241231.htm'],
    ['JPM DEF 14A', 19617, '0001193125-25-071389', 'd899479ddef14a.htm'],
    ['PFE 10-Q', 78003, '0000078003-25-000039', 'd0325form10q.htm'],
] as const;

const archive = (cik: number, accn: string, doc: string) =>
    `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, '')}/${doc}`;

describe('the matrix: view filing is never filing details', () => {
    it.each(MATRIX)('%s', (_label, cik, accn, doc) => {
        const prov = {
            cik,
            accession: accn,
            primary_document_url: archive(cik, accn, doc),
            filing_index_url: archive(cik, accn, `${accn}-index.htm`),
        };
        const view = viewFilingUrl(prov);
        const details = filingDetailsUrl(prov);
        expect(view).not.toBe('');
        expect(details).not.toBe('');
        expect(view).not.toBe(details);
        expect(view).toContain(`/${doc}`);
        expect(details).toContain('-index.htm');
        // Both belong to the same filing.
        expect(belongsToFiling(view, cik, accn)).toBe(true);
        expect(belongsToFiling(details, cik, accn)).toBe(true);
    });
});

describe('viewFilingUrl', () => {
    it('returns the primary document', () => {
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, primary_document_url: PRIMARY })).toBe(PRIMARY);
    });

    it('is empty when no primary document was resolved', () => {
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, filing_index_url: INDEX })).toBe('');
    });

    it('never substitutes the index page for the document', () => {
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, primary_document_url: INDEX })).toBe('');
    });

    it('never substitutes document_url, which is an API response or a raw instance', () => {
        expect(viewFilingUrl({
            cik: CIK,
            accession: ACCN,
            document_url: 'https://data.sec.gov/api/xbrl/companyconcept/CIK0001045810/us-gaap/Revenues.json',
        })).toBe('');
    });

    it('refuses a document belonging to a different accession', () => {
        const foreign = archive(CIK, '0001045810-25-000099', 'other.htm');
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, primary_document_url: foreign })).toBe('');
    });

    it('refuses a document belonging to a different CIK', () => {
        const foreign = archive(320193, '0000320193-24-000123', 'aapl-20240928.htm');
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, primary_document_url: foreign })).toBe('');
    });

    it.each([
        'https://evil.example/Archives/edgar/data/1045810/000104581025000023/x.htm',
        'http://sec.gov.evil.example/x.htm',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=NVDA',
        '',
        'not a url',
    ])('refuses %s', (url) => {
        expect(viewFilingUrl({ cik: CIK, accession: ACCN, primary_document_url: url })).toBe('');
    });

    it('is empty for null provenance', () => {
        expect(viewFilingUrl(null)).toBe('');
        expect(viewFilingUrl(undefined)).toBe('');
    });
});

describe('filingDetailsUrl', () => {
    it('returns the index page the backend resolved', () => {
        expect(filingDetailsUrl({ cik: CIK, accession: ACCN, filing_index_url: INDEX })).toBe(INDEX);
    });

    it('rebuilds the index page from CIK + accession for a legacy payload', () => {
        expect(filingDetailsUrl({ cik: CIK, accession: ACCN })).toBe(INDEX);
    });

    it('accepts a zero-padded CIK and emits the archive path form', () => {
        expect(filingDetailsUrl({ cik: '0001045810', accession: ACCN })).toBe(INDEX);
    });

    it('survives when the primary document could not be resolved', () => {
        expect(filingDetailsUrl({ cik: CIK, accession: ACCN, primary_document_url: '' })).toBe(INDEX);
    });

    it('is empty without a usable accession', () => {
        expect(filingDetailsUrl({ cik: CIK })).toBe('');
        expect(filingDetailsUrl({ cik: CIK, accession: 'nope' })).toBe('');
        expect(filingDetailsUrl(null)).toBe('');
    });

    it('never returns a browse-edgar company listing', () => {
        expect(filingDetailsUrl({
            filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=NVDA',
        })).toBe('');
    });
});

describe('parseArchiveUrl', () => {
    it('recovers the identity from an index URL', () => {
        expect(parseArchiveUrl(INDEX)).toEqual({ cik: CIK, accession: ACCN, document: '' });
    });

    it('recovers the identity from a document URL', () => {
        expect(parseArchiveUrl(PRIMARY)).toEqual({
            cik: CIK, accession: ACCN, document: 'nvda-20250126.htm',
        });
    });

    it('recovers the identity from the filing directory', () => {
        expect(parseArchiveUrl(DIR)).toEqual({ cik: CIK, accession: ACCN, document: '' });
    });

    it('refuses an index URL whose accession contradicts its directory', () => {
        expect(parseArchiveUrl(`${DIR}/0001045810-25-000116-index.htm`)).toBeNull();
    });

    it.each([
        'https://www.sec.gov/Archives/edgar/data/1045810/x.htm',
        'https://evil.example/Archives/edgar/data/1045810/000104581025000023/x.htm',
        'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=NVDA',
        'javascript:alert(1)',
        '',
        null,
    ])('refuses %s', (url) => {
        expect(parseArchiveUrl(url)).toBeNull();
    });
});

describe('belongsToFiling', () => {
    it('accepts the filing\'s own document and index', () => {
        expect(belongsToFiling(PRIMARY, CIK, ACCN)).toBe(true);
        expect(belongsToFiling(INDEX, CIK, ACCN)).toBe(true);
    });

    it('rejects the wrong CIK', () => {
        expect(belongsToFiling(PRIMARY, 320193, ACCN)).toBe(false);
    });

    it('rejects the wrong accession', () => {
        expect(belongsToFiling(PRIMARY, CIK, '0001045810-25-000116')).toBe(false);
    });

    it('rejects a malformed accession', () => {
        expect(belongsToFiling(PRIMARY, CIK, 'nope')).toBe(false);
        expect(belongsToFiling(PRIMARY, CIK, null)).toBe(false);
    });

    it('rejects a malformed CIK', () => {
        expect(belongsToFiling(PRIMARY, 0, ACCN)).toBe(false);
        expect(belongsToFiling(PRIMARY, 'abc', ACCN)).toBe(false);
    });
});
