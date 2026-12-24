"""Gravity Search — Document Routes
POST /v1/documents/ingest  — upload and index a document
GET  /v1/documents/{id}    — fetch document metadata
GET  /v1/documents         — list documents with pagination
"""

import asyncio
import structlog
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, Response
from typing import Any

from app.api.middleware.auth import require_auth
from app.api.middleware.rate_limit import check_rate_limit

logger = structlog.get_logger()
router = APIRouter()

ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/html",
}
MAX_UPLOAD_SIZE = 50 * 1024 * 1024  # 50 MB


async def get_db():
    from app.db.postgres import async_session
    # `async_session` is a stub (postgres.py) — asyncpg is the live path. Yield None
    # so the route's own handler returns 503 instead of the dependency raising an
    # uncaught TypeError, which strips the CORS headers off the error and reads in
    # the browser as a CORS failure rather than "database unavailable".
    if async_session is None:
        yield None
        return
    async with async_session() as session:
        yield session


@router.get("/documents/chunk/{chunk_id}/context")
async def chunk_context(
    chunk_id: str,
    window: int = Query(default=1, ge=0, le=3),
    auth: dict = Depends(require_auth),
):
    """
    Return a cited chunk plus its neighbouring chunks (same document + level) for
    small-to-big context in the citation panel. Reads from Qdrant payloads (the
    SQLAlchemy ORM is stubbed; chunks live only in Qdrant). {document_id,
    chunks: [{position, text, section, is_cited}]}.
    """
    from qdrant_client import models as qm
    from app.db.qdrant import qdrant_client, collection_for_org

    collection = collection_for_org(None)
    try:
        cited_pts = await qdrant_client.retrieve(
            collection_name=collection, ids=[chunk_id], with_payload=True,
        )
    except Exception as e:
        logger.warning("chunk_context_retrieve_failed", error=str(e))
        return {"document_id": None, "chunks": []}

    if not cited_pts:
        return {"document_id": None, "chunks": []}

    p = cited_pts[0].payload or {}
    doc_id = p.get("document_id")
    pos = p.get("position")
    if doc_id is None or pos is None:
        return {"document_id": doc_id, "chunks": [
            {"position": pos, "text": p.get("text", ""), "section": p.get("section", ""), "is_cited": True}
        ]}

    # Range filter on `position` needs a payload index (not created), so filter by
    # document_id only and slice ±window in Python. position is the global chunk
    # order within a document, so neighbours are position±1 (any level).
    try:
        found, _ = await qdrant_client.scroll(
            collection_name=collection,
            scroll_filter=qm.Filter(must=[
                qm.FieldCondition(key="document_id", match=qm.MatchValue(value=doc_id)),
            ]),
            with_payload=True, with_vectors=False, limit=2000,
        )
    except Exception as e:
        logger.warning("chunk_context_scroll_failed", error=str(e))
        found = cited_pts

    # Keep prose chunks near the cited position; drop XBRL-fact chunks (which share
    # positions with prose and would duplicate each row), then dedupe to one per
    # position (the cited chunk always wins its slot).
    by_pos: dict[int, dict] = {}
    for pt in found:
        pl = pt.payload or {}
        ppos = pl.get("position", -999)
        if abs(ppos - pos) > window:
            continue
        is_cited = str(pt.id) == chunk_id
        if (pl.get("section") == "XBRL Financial Data") and not is_cited:
            continue
        if ppos in by_pos and not is_cited:
            continue  # keep first prose / the cited one
        by_pos[ppos] = {
            "position": ppos,
            "text": pl.get("text", ""),
            "section": pl.get("section", ""),
            "is_cited": is_cited,
        }
    rows = sorted(by_pos.values(), key=lambda r: r["position"])
    return {"document_id": doc_id, "chunks": rows}


@router.post("/audit/export")
async def audit_export(
    format: str = Query(..., description="pdf | xlsx | csv | share_link | email"),
    event_id: str = Query(default="adhoc", description="originating search trace_id, if any"),
    destination: str = Query(default=""),
    bytes_size: int = Query(default=0, ge=0),
    auth: dict = Depends(require_auth),
):
    """
    Record an external export/dissemination of an AI-generated record
    (SEC 17a-4 / FINRA 4511: dissemination is itself a recordable event).

    The per-inference audit log (search pipeline Stage 10) already covers
    generation; this closes the loop for exports, which happen client-side
    (Excel/CSV/share) and were previously unrecorded.
    """
    from app.dependencies import get_search_pipeline
    audit = getattr(get_search_pipeline(), "audit_logger", None)
    if audit is None:
        return {"recorded": False, "reason": "audit_logger_unavailable"}
    try:
        record_hash = await audit.record_export(
            event_id=event_id or "adhoc",
            format=format,
            exported_by=auth["user_id"],
            destination=destination,
            bytes_size=bytes_size,
        )
        return {"recorded": True, "record_hash": record_hash}
    except Exception as e:
        logger.warning("audit_export_failed", error=str(e), format=format)
        return {"recorded": False, "reason": str(e)[:120]}


@router.get("/documents/filing-types")
async def list_filing_types():
    """
    Canonical list of SEC filing types the pipeline supports. The UI renders this
    as a user-selectable list; clients pass the chosen `code`s to the ingest
    endpoints. `default: true` marks the types ingested when none are specified.
    """
    from app.core.filing_types import registry_payload, DEFAULT_FILING_TYPES
    return {"filing_types": registry_payload(), "defaults": DEFAULT_FILING_TYPES}


_ingestion_pipeline = None

def get_ingestion_pipeline():
    """Lazy-init the ingestion pipeline (cached after first call)."""
    global _ingestion_pipeline
    if _ingestion_pipeline is None:
        from app.ingestion.pipeline import IngestionPipeline
        _ingestion_pipeline = IngestionPipeline.create()
    return _ingestion_pipeline


@router.post("/documents/ingest")
async def ingest_document(
    response: Response,
    file: UploadFile = File(...),
    ticker: str = Form(default=""),
    company_name: str = Form(default=""),
    auth: dict = Depends(require_auth)
):
    """
    Upload and ingest a document (PDF, DOCX, TXT, HTML).

    Metered against `document_uploads_per_month` — over the ceiling this returns 402
    naming the plan and the row, not a silent success. PL-6.

    Multipart form fields:
      - file: the document file
      - ticker: optional stock ticker (e.g. AAPL)
      - company_name: optional company name override

    Returns:
      {
        "document_id": str,
        "chunk_count": int,
        "ticker": str,
        "filing_type": str,
        "sections_found": int,
        "entities_found": dict,
        "indexing": dict
      }
    """
    # Rate limit check
    headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
    for k, v in headers.items():
        response.headers[k] = v

    # Plan quota. Counted BEFORE the file is parsed and indexed, so an over-quota
    # upload is refused without doing the expensive work first. PL-6.
    from app.billing.enforce import enforce
    for k, v in (await enforce("document_uploads_per_month",
                               auth.get("tier", "free"), auth["user_id"])).items():
        response.headers[k] = v

    # Validate content type
    content_type = file.content_type or "text/plain"
    base_type = content_type.split(";")[0].strip()
    if base_type not in ALLOWED_CONTENT_TYPES:
        # Allow text/* and application/pdf broadly
        if not (base_type.startswith("text/") or base_type == "application/pdf"):
            raise HTTPException(
                status_code=415,
                detail=f"Unsupported file type: {content_type}. "
                       f"Supported: PDF, DOCX, TXT, HTML",
            )

    # Stream-read with a hard cap: reading the whole body first would let an
    # oversized upload exhaust memory before the size check ever runs.
    buf = bytearray()
    while chunk := await file.read(1024 * 1024):
        buf.extend(chunk)
        if len(buf) > MAX_UPLOAD_SIZE:
            raise HTTPException(
                status_code=413,
                detail=f"File too large (> {len(buf) / 1024 / 1024:.1f} MB). Max: 50 MB",
            )
    content = bytes(buf)
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    # Reset stream position after reading
    await file.seek(0)

    logger.info(
        "document_ingest_request",
        filename=file.filename,
        content_type=content_type,
        size_bytes=len(content),
        ticker=ticker,
    )

    pipeline = get_ingestion_pipeline()
    result = await pipeline.ingest_bytes(
        content=content,
        content_type=base_type,
        filename=file.filename or "upload.bin",
        ticker=ticker,
        company_name=company_name,
    )

    if "error" in result:
        raise HTTPException(status_code=422, detail=result["error"])

    return result


@router.post("/transcripts/ingest")
async def ingest_earnings_transcript(
    response: Response,
    ticker: str = Query(..., description="Stock ticker, e.g. AAPL"),
    company_name: str = Query(default="", description="Full company name (optional)"),
    quarter: str = Query(default="", description="Quarter string e.g. 'Q3 2024'"),
    auth: dict = Depends(require_auth),
):
    """
    Fetch and ingest an earnings call transcript for a company.

    Sources tried in order:
      1. Alpha Vantage EARNINGS_CALL_TRANSCRIPT (if ALPHA_VANTAGE_API_KEY is set)
      2. Motley Fool public transcripts (HTML scrape, no key required)

    Returns same schema as /v1/documents/ingest.
    """
    headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
    for k, v in headers.items():
        response.headers[k] = v

    from app.config import settings
    from app.ingestion.sources.earnings import EarningsTranscriptSource

    source = EarningsTranscriptSource(
        alpha_vantage_key=getattr(settings, "alpha_vantage_api_key", "") or "",
        quartr_api_key=getattr(settings, "quartr_api_key", "") or "",
    )

    logger.info("transcript_ingest_request", ticker=ticker, quarter=quarter)

    transcript = await source.fetch_transcript(
        ticker=ticker.upper(),
        company_name=company_name or ticker.upper(),
        quarter=quarter,
    )

    if not transcript.get("full_text"):
        raise HTTPException(
            status_code=404,
            detail=f"No transcript found for {ticker.upper()} {quarter or '(latest)'}. "
                   "Try providing a quarter like 'Q3 2024'.",
        )

    # Build a well-structured document from the transcript
    period = transcript.get("quarter") or quarter or "Recent"
    date_str = transcript.get("date", "")
    speaker_count = len(transcript.get("speakers", []))

    # Prepend metadata header so the chunker extracts it correctly
    doc_text = (
        f"[Ticker: {ticker.upper()}] [Filing: earnings_transcript] "
        f"[Period: {period}] [Date: {date_str}]\n\n"
        f"{transcript['company_name']} Earnings Call — {period}\n\n"
        f"PREPARED REMARKS:\n{transcript['sections'].get('prepared_remarks', '')}\n\n"
        f"Q&A SESSION:\n{transcript['sections'].get('qa_session', '')}"
    )

    pipeline = get_ingestion_pipeline()
    result = await pipeline.ingest_bytes(
        content=doc_text.encode("utf-8"),
        content_type="text/plain",
        filename=f"{ticker.upper()}_{period.replace(' ', '_')}_earnings_transcript.txt",
        ticker=ticker.upper(),
        company_name=transcript["company_name"],
        filing_type="earnings_transcript",
        filing_date=date_str,
    )

    if "error" in result:
        raise HTTPException(status_code=422, detail=result["error"])

    return {
        **result,
        "transcript_meta": {
            "ticker": ticker.upper(),
            "company_name": transcript["company_name"],
            "quarter": period,
            "date": date_str,
            "speaker_turns": speaker_count,
            "has_qa": bool(transcript["sections"].get("qa_session")),
            "source": transcript.get("source", "unknown"),
            "source_url": transcript.get("source_url", ""),
        },
    }


@router.get("/documents/kpis/{ticker}")
async def extract_kpis(
    ticker: str,
    max_passages: int = Query(default=20, ge=1, le=50),
    response: Response = None,
    auth: dict = Depends(require_auth),
):
    """
    Extract segment-level KPIs for a ticker from indexed SEC filings.

    Queries the Qdrant vector store for KPI-relevant passages (segment revenue,
    margins, units, subscribers, etc.) and runs LLM extraction over the top hits.

    Returns a KPITable with every value hyperlinked to its source passage.
    """
    from app.dependencies import get_search_pipeline
    from app.core.kpi_extractor import KPIExtractor

    headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
    if response:
        for k, v in headers.items():
            response.headers[k] = v

    ticker_up = ticker.upper()
    logger.info("kpi_extract_request", ticker=ticker_up)

    # Retrieve KPI-relevant passages from Qdrant
    pipeline = get_search_pipeline()

    kpi_queries = [
        f"{ticker_up} revenue by segment",
        f"{ticker_up} operating income margin segment",
        f"{ticker_up} subscribers units sold active users",
        f"{ticker_up} average selling price ARPU NRR",
        f"{ticker_up} gross profit gross margin segment results",
    ]

    all_passages: list[dict] = []
    try:
        import asyncio
        from app.core.retrieval.dense_search import DenseSearch

        dense: DenseSearch = pipeline.retrieval_orchestrator.dense_search
        results = await asyncio.gather(
            *[
                dense.search(
                    query_text=q,
                    ticker_filter=ticker_up,
                    top_k=8,
                )
                for q in kpi_queries
            ],
            return_exceptions=True,
        )
        seen_ids: set[str] = set()
        for r in results:
            if isinstance(r, list):
                for hit in r:
                    pid = hit.get("id", hit.get("chunk_id", ""))
                    if pid and pid not in seen_ids:
                        seen_ids.add(pid)
                        all_passages.append(hit)
    except Exception as e:
        logger.warning("kpi_retrieval_failed", ticker=ticker_up, error=str(e))

    if not all_passages:
        raise HTTPException(
            status_code=404,
            detail=f"No indexed passages found for {ticker_up}. Run /v1/documents/ingest-sec first.",
        )

    # Extract KPIs with best available LLM
    try:
        from app.dependencies import get_llm_router
        router_llm = get_llm_router()
        llm_client = router_llm.get_fast_client()
    except Exception:
        llm_client = None

    extractor = KPIExtractor(llm_client=llm_client)
    table = await extractor.extract(
        ticker=ticker_up,
        passages=all_passages,
        max_passages=max_passages,
    )

    return table.to_dict()


@router.post("/documents/ingest-sec")
async def ingest_sec_filings(
    response: Response,
    ticker: str = Query(..., description="Stock ticker, e.g. AAPL"),
    filing_types: str = Query(default="10-K,10-Q", description="Comma-separated filing types"),
    max_filings: int = Query(default=10, ge=1, le=100, description="Max filings per type"),
    auth: dict = Depends(require_auth),
):
    """
    Fetch and ingest SEC EDGAR filings for a ticker on demand.
    Useful for historical backfill (2011–now).

    Query params:
      - ticker: stock ticker (e.g. AAPL, TSLA, MSFT)
      - filing_types: comma-separated list (default: 10-K,10-Q)
      - max_filings: how many filings per type to ingest (max 100)

    Returns ingestion summary for each filing found.
    """
    headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
    for k, v in headers.items():
        response.headers[k] = v

    from app.ingestion.sources.sec_edgar import SECEdgarSource
    from app.db.redis import redis_client

    types = [t.strip().upper() for t in filing_types.split(",") if t.strip()]
    if not types:
        types = ["10-K", "10-Q"]

    logger.info("sec_backfill_request", ticker=ticker, types=types, max_filings=max_filings)

    source = SECEdgarSource(redis_client=redis_client)
    pipeline = get_ingestion_pipeline()

    filings = await source.fetch_company_filings(
        ticker=ticker.upper(),
        filing_types=types,
        max_filings=max_filings,
    )

    if not filings:
        return {
            "ticker": ticker.upper(),
            "filings_found": 0,
            "results": [],
            "message": "No filings found. Check ticker or try edgartools: pip install edgartools",
        }

    results = []
    for filing in filings:
        url = filing.get("url", "")
        if not url:
            results.append({"filing": filing, "status": "skipped", "reason": "no_url"})
            continue
        try:
            result = await pipeline.ingest_from_url(
                url=url,
                filing_type=filing.get("filing_type", ""),
                ticker=filing.get("ticker", ticker.upper()),
                company_name=filing.get("company_name", ""),
                filing_date=filing.get("filing_date", ""),
            )
            results.append({
                "filing_type": filing.get("filing_type"),
                "filing_date": filing.get("filing_date"),
                "accession": filing.get("accession_number"),
                "status": "ok" if "error" not in result else "error",
                "chunk_count": result.get("chunk_count", 0),
                "indexing": result.get("indexing", {}),
            })
        except Exception as e:
            results.append({
                "filing_type": filing.get("filing_type"),
                "filing_date": filing.get("filing_date"),
                "status": "error",
                "error": str(e),
            })

    ingested = sum(1 for r in results if r.get("status") == "ok")
    logger.info("sec_backfill_complete", ticker=ticker, found=len(filings), ingested=ingested)

    return {
        "ticker": ticker.upper(),
        "filings_found": len(filings),
        "ingested": ingested,
        "results": results,
    }


@router.post("/documents/ingest-sec-bulk")
async def ingest_sec_bulk(
    response: Response,
    tickers: str = Query(..., description="Comma-separated tickers, e.g. AAPL,MSFT,NVDA"),
    filing_types: str = Query(default="10-K,10-Q", description="Comma-separated filing types"),
    max_filings_per_ticker: int = Query(default=20, ge=1, le=100),
    workers: int = Query(default=8, ge=1, le=16, description="Parallel worker count"),
    auth: dict = Depends(require_auth),
):
    """
    Bulk-ingest SEC filings for multiple tickers in parallel.

    Uses 8 async workers bounded by EDGAR's 10 req/s rate limit.
    Supports resume: already-indexed filings are skipped automatically.

    Example:
        POST /v1/documents/ingest-sec-bulk?tickers=AAPL,MSFT,NVDA,TSLA&workers=8

    Returns a summary report once all filings are processed.
    """
    headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
    for k, v in headers.items():
        response.headers[k] = v

    from app.ingestion.sources.sec_edgar import SECEdgarSource
    from app.ingestion.parallel_ingest import ParallelIngestor
    from app.db.redis import redis_client

    ticker_list = [t.strip().upper() for t in tickers.split(",") if t.strip()]
    if not ticker_list:
        raise HTTPException(status_code=400, detail="At least one ticker required")

    # Validate requested filing types against the canonical registry. Unknown
    # codes are rejected so users get a clear error instead of silent no-ops.
    from app.core.filing_types import normalize_filing_types, DEFAULT_FILING_TYPES
    types, unknown = normalize_filing_types(
        [t for t in filing_types.split(",")] if filing_types else None
    )
    if unknown:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported filing types: {', '.join(unknown)}. "
                   f"See GET /v1/documents/filing-types for the supported list.",
        )

    logger.info("sec_bulk_ingest_request", tickers=len(ticker_list), types=types, workers=workers)

    source = SECEdgarSource(redis_client=redis_client)
    pipeline = get_ingestion_pipeline()
    ingestor = ParallelIngestor(pipeline=pipeline, edgar_source=source)

    report = await ingestor.ingest_tickers(
        tickers=ticker_list,
        filing_types=types,
        max_filings_per_ticker=max_filings_per_ticker,
        workers=workers,
    )

    return {
        "tickers": ticker_list,
        "total_filings": report.total_filings,
        "succeeded": report.succeeded,
        "failed": report.failed,
        "skipped": report.skipped,
        "total_chunks": report.total_chunks,
        "elapsed_s": round(report.elapsed_s, 1),
        "rate_filings_per_hour": round(report.total_filings / max(report.elapsed_s / 3600, 0.001)),
        "errors": report.errors[:20],
        "summary": report.summary(),
    }


@router.get("/documents/{document_id}")
async def get_document(
    document_id: str,
    response: Response,
    db: Any = Depends(get_db),
    auth: dict = Depends(require_auth)
):
    """
    Retrieve metadata for a specific document by ID.

    Returns document metadata including ticker, filing type, chunk count, status.
    """
    try:
        # Rate limit check
        headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
        for k, v in headers.items():
            response.headers[k] = v

        from app.db.models import Document
        from sqlalchemy import select
        result = await db.execute(
            select(Document).where(Document.id == document_id)
        )
        doc = result.scalar_one_or_none()
        if not doc:
            raise HTTPException(status_code=404, detail=f"Document {document_id} not found")

        return {
            "id": doc.id,
            "ticker": doc.ticker,
            "company_name": doc.company_name,
            "filing_type": doc.filing_type,
            "filing_date": str(doc.filing_date) if doc.filing_date else None,
            "title": doc.title,
            "source_url": doc.source_url,
            "page_count": doc.page_count,
            "chunk_count": doc.chunk_count,
            "status": doc.status,
            "created_at": doc.created_at.isoformat() if doc.created_at else None,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("get_document_failed", document_id=document_id, error=str(e))
        raise HTTPException(status_code=503, detail="Database unavailable")


@router.get("/documents")
async def list_documents(
    response: Response,
    ticker: str = Query(default=""),
    filing_type: str = Query(default=""),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Any = Depends(get_db),
    auth: dict = Depends(require_auth)
):
    """
    List ingested documents with optional filtering and pagination.

    Query params:
      - ticker: filter by stock ticker
      - filing_type: filter by type (10-K, 10-Q, 8-K, earnings)
      - limit: page size (1-100, default 20)
      - offset: pagination offset
    """
    try:
        # Rate limit check
        headers = await check_rate_limit(auth["user_id"], auth.get("tier", "free"))
        for k, v in headers.items():
            response.headers[k] = v

        # `documents` as a table does not exist on this deploy — the SQLAlchemy
        # session is a None stub (postgres.py), so the ORM path returned 503 for
        # every caller. Chunk metadata over PostgREST is the productive path, the
        # same one company.py:company_filings already uses.
        from app.db import supabase_rest

        params: dict[str, str] = {"order": "filing_date.desc.nullslast"}
        if ticker:
            params["ticker"] = f"eq.{ticker.upper()}"
        if filing_type:
            params["filing_type"] = f"eq.{filing_type.upper()}"
        # PostgREST caps every response at 1000 rows, and one 10-Q alone can be
        # ~1000 chunks — a single page would list two filings for the whole
        # corpus. Page in parallel; 20 x 1000 covers the corpus with headroom.
        _PAGE, _PAGES = 1000, 20
        pages = await asyncio.gather(*[
            supabase_rest.sb_select(
                "chunks",
                params,
                select="document_id,document_title,filing_type,filing_date,ticker",
                limit=_PAGE,
                offset=i * _PAGE,
            )
            for i in range(_PAGES)
        ])
        rows = [r for page in pages for r in page]

        by_doc: dict[str, dict] = {}
        for r in rows:
            doc_id = r.get("document_id") or ""
            if not doc_id or doc_id.startswith("xbrl:"):
                continue
            doc = by_doc.get(doc_id)
            if doc is None:
                by_doc[doc_id] = doc = {
                    "id": doc_id,
                    "ticker": r.get("ticker") or "",
                    "company_name": None,
                    "filing_type": r.get("filing_type") or "",
                    "filing_date": r.get("filing_date"),
                    "title": r.get("document_title") or "",
                    "chunk_count": 0,
                    "status": "indexed",
                    "created_at": None,
                }
            doc["chunk_count"] += 1

        # Collapse repeat ingests of one filing (same title), keeping the richest.
        by_filing: dict[str, dict] = {}
        for doc in by_doc.values():
            key = doc["title"] or doc["id"]
            best = by_filing.get(key)
            if best is None or doc["chunk_count"] > best["chunk_count"]:
                by_filing[key] = doc

        docs = sorted(
            by_filing.values(),
            key=lambda d: (d["filing_date"] or ""),
            reverse=True,
        )
        return {
            "documents": docs[offset:offset + limit],
            "total": len(docs),
            "limit": limit,
            "offset": offset,
        }
    except Exception as e:
        logger.warning("list_documents_failed", error=str(e))
        raise HTTPException(status_code=503, detail="Database unavailable")


@router.get("/documents/filing-url")
async def resolve_filing_url(
    ticker: str = Query(..., description="Stock ticker, e.g. AAPL"),
    filing_type: str = Query(default="", description="Form type, e.g. 10-K, 10-Q, 8-K, DEF 14A"),
    filing_date: str = Query(default="", description="Exact SEC filing date, YYYY-MM-DD"),
    accession: str = Query(default="", description="Accession number, if already known"),
    auth: dict = Depends(require_auth),
):
    """
    The two URLs for one filing, resolved from authoritative SEC metadata.

    This route is the frontend's half of roadmap Phase 2. `EdgarLink` has always
    called it; it has never existed, so every call 404'd and the component fell
    back to building `browse-edgar?action=getcompany&CIK=<ticker>` — a company
    listing — out of the ticker. That fallback is now gone from the client, so
    this endpoint is what keeps a link on the surfaces that hold a ticker and no
    accession: the company page's "latest 10-K", the research grid's citations.

    Resolution order:

      * `accession` given -> that exact filing, no matching required
      * `filing_date` given -> the filing of that form filed on that date
      * neither -> the issuer's LATEST filing of that form

    The last is why the client must opt in with `allowLatest`: for a citation of
    an older filing, "the latest 10-K" is a different document, and linking it
    under the citation's label would be precisely the substitution this work
    removes.

    Returns 404 when the issuer, the form or the date matches nothing. Returns
    200 with an empty `primary_document_url` when the filing exists but its
    primary document cannot be established — the caller then shows **Filing
    details** alone rather than an invented URL.
    """
    await check_rate_limit(auth["user_id"], auth.get("tier", "free"))

    from app.core.retrieval.edgar_search import EdgarSearch
    from app.core.retrieval.sec_filing_resolver import (
        SUBMISSIONS_URL,
        _rows,
        valid_accession,
    )

    edgar = EdgarSearch()
    cik = await edgar.ticker_to_cik(ticker.upper())
    if not cik:
        raise HTTPException(status_code=404, detail=f"No SEC registrant for ticker {ticker!r}")

    accn = accession.strip()
    form = (filing_type or "").strip()
    want_date = (filing_date or "").strip()

    if not accn:
        data = await edgar._get_json(SUBMISSIONS_URL.format(cik=int(cik)))
        recent = ((data or {}).get("filings") or {}).get("recent") or {}
        # `filings.recent` is newest-first, so the first match on an unfiltered
        # scan IS the latest filing of that form.
        for row in _rows(recent):
            if form and str(row.get("form") or "") != form:
                continue
            if want_date and str(row.get("filingDate") or "") != want_date:
                continue
            accn = str(row.get("accessionNumber") or "")
            form = form or str(row.get("form") or "")
            break

    if not valid_accession(accn):
        raise HTTPException(
            status_code=404,
            detail=f"No {form or 'filing'} for {ticker.upper()}"
                   + (f" filed {want_date}" if want_date else ""),
        )

    ident = await edgar.filing_resolver.resolve(cik, accn, form_type=form)
    if ident is None:
        raise HTTPException(status_code=404, detail="Filing identity could not be validated")

    payload = ident.as_dict()
    payload["ticker"] = ticker.upper()
    # `url` is what the shipped client reads. It is the primary document when one
    # was established and the filing index otherwise — never a company listing.
    payload["url"] = ident.primary_document_url or ident.filing_index_url
    return payload
