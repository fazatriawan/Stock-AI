"""
Admin / Ops routes — R13.

GET /admin/ops  → laporan status sistem lengkap:
  - Provider health + circuit breaker
  - DB connectivity
  - AI budget usage
  - Backup status (last backup, age)
  - Scheduled jobs

Tidak ada autentikasi kuat di V1 (lokal only). Jangan expose ke internet tanpa auth.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Instrument, PriceBar
from app.db.session import AsyncSessionLocal, get_db
from app.domain.ops_monitor import build_ops_report

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/ops")
async def get_ops_status(request: Request) -> dict:
    """
    Status operasional sistem: provider, circuit breaker, DB, AI budget, backup, scheduler.
    """
    settings = get_settings()
    db_url = settings.database_url if hasattr(settings, "database_url") else None
    return await build_ops_report(db_url=db_url)


@router.get("/setup-status")
async def get_setup_status(db: AsyncSession = Depends(get_db)) -> dict:
    """Cek status setup awal: jumlah instrumen dan harga di DB."""
    instr_count = await db.scalar(select(func.count()).select_from(Instrument).where(Instrument.status == "ACTIVE"))
    price_count = await db.scalar(select(func.count()).select_from(PriceBar))
    settings = get_settings()
    return {
        "instruments_loaded": instr_count or 0,
        "price_bars": price_count or 0,
        "free_mode": settings.free_mode,
        "demo_mode": settings.demo_mode,
        "yfinance_enabled": getattr(settings, "yfinance_enabled", False),
        "is_ready": (instr_count or 0) > 0,
    }


@router.post("/bootstrap/idx")
async def trigger_idx_bootstrap() -> dict:
    """
    Trigger IDX full bootstrap di background (~30 menit).
    Download histori 200+ saham IDX via yfinance.
    """
    import asyncio
    from app.ingestion.idx_full_bootstrap import run_idx_full_bootstrap

    async def _run() -> None:
        async with AsyncSessionLocal() as bg_db:
            await run_idx_full_bootstrap(bg_db)

    asyncio.create_task(_run())
    return {"status": "triggered", "message": "IDX bootstrap berjalan di background. Cek /admin/setup-status untuk progress."}


@router.post("/bootstrap/us")
async def trigger_us_bootstrap() -> dict:
    """
    Trigger US stocks bootstrap di background (~20 menit).
    Download histori 90 ticker US (S&P 500 pilihan + ETF) via yfinance.
    """
    import asyncio
    from app.ingestion.us_bootstrap import run_us_bootstrap

    async def _run() -> None:
        async with AsyncSessionLocal() as bg_db:
            await run_us_bootstrap(bg_db)

    asyncio.create_task(_run())
    return {"status": "triggered", "message": "US bootstrap berjalan di background. Cek /admin/setup-status untuk progress."}


@router.post("/quota-tracker/reset")
async def reset_quota_tracker() -> dict:
    """
    Reset in-process daily call counter untuk semua provider.

    Counter reset otomatis setiap pergantian hari, tapi endpoint ini berguna
    saat testing atau setelah quota provider diperluas manual oleh operator.
    Tidak mempengaruhi freshness_status di price_bars (gunakan POST /data/reset-quota untuk itu).
    """
    from datetime import datetime, timezone
    from app.providers.quota_tracker import get_quota_tracker

    tracker = get_quota_tracker()
    tracker.reset_all()
    return {
        "status": "reset",
        "message": "In-process quota counter direset. Semua provider kembali ke 0 panggilan hari ini.",
        "reset_at": datetime.now(tz=timezone.utc).isoformat(),
    }


@router.get("/health-summary")
async def get_platform_health(db: AsyncSession = Depends(get_db)) -> dict:
    """
    Hitung skor kesehatan platform data secara real-time.
    Menggabungkan freshness, gap severity, quota exhaustion, dan job error rate.
    Tidak ada panggilan ke provider eksternal.
    """
    from app.analytics.platform_health import compute_platform_health
    from app.api.schemas import (
        PlatformHealthResponse,
        FreshnessHealthRow,
        GapsHealthRow,
        QuotaHealthRow,
        JobsHealthRow,
    )

    result = await compute_platform_health(db)
    return PlatformHealthResponse(
        overall_score=result.overall_score,
        grade=result.grade,
        freshness=FreshnessHealthRow(**result.freshness.__dict__),
        gaps=GapsHealthRow(**result.gaps.__dict__),
        quota=QuotaHealthRow(**result.quota.__dict__),
        jobs=JobsHealthRow(**result.jobs.__dict__),
        computed_at=result.computed_at,
    ).model_dump()


@router.get("/jobs")
async def get_job_history() -> dict:
    """
    Kembalikan satu record terakhir per scheduler job.
    Data in-process — reset setelah server restart.
    """
    from datetime import datetime, timezone
    from app.scheduling.job_history import get_job_history_tracker
    from app.api.schemas import JobRunRow, JobHistoryResponse

    tracker = get_job_history_tracker()
    records = tracker.all_last_runs()
    rows = [
        JobRunRow(
            job_name=r.job_name,
            started_at=r.started_at,
            finished_at=r.finished_at,
            status=r.status,
            duration_ms=r.duration_ms,
            summary=r.summary,
            error=r.error,
        )
        for r in records
    ]
    return JobHistoryResponse(
        jobs=rows,
        total_jobs_known=len(rows),
        as_of=datetime.now(tz=timezone.utc),
    ).model_dump()


@router.post("/instruments/add")
async def add_instrument(
    ticker: str,
    exchange: str = "US",
    db: AsyncSession = Depends(get_db),
) -> dict:
    """
    Tambah satu instrument ke DB via yfinance lookup.
    exchange: "US" (default) atau "IDX" (append .JK ke ticker).
    Idempotent — aman dijalankan berulang kali.
    """
    from app.domain.instruments import upsert_instrument
    from app.providers.base import InstrumentInfo
    import yfinance as yf

    yf_ticker = ticker + ".JK" if exchange == "IDX" else ticker
    try:
        tk = yf.Ticker(yf_ticker)
        info = tk.info or {}
    except Exception as e:
        return {"error": f"yfinance gagal: {e}", "ticker": ticker}

    if not info.get("shortName") and not info.get("longName"):
        return {"error": "Ticker tidak ditemukan di yfinance", "ticker": ticker, "yf_ticker": yf_ticker}

    qt = info.get("quoteType", "EQUITY")
    asset_type = "ETF" if qt in ("ETF", "MUTUALFUND") else "EQUITY"
    currency = info.get("currency", "IDR" if exchange == "IDX" else "USD")
    tz = "Asia/Jakarta" if exchange == "IDX" else "America/New_York"
    country = "ID" if exchange == "IDX" else "US"

    # Resolve bursa nyata dari yfinance (NYQ→NYSE, NMS→NASDAQ, dsb.)
    _EXMAP = {"NYQ": "NYSE", "NMS": "NASDAQ", "NGM": "NASDAQ", "JKT": "IDX", "BTS": "NYSE"}
    resolved_exchange = _EXMAP.get(info.get("exchange", ""), exchange if exchange != "US" else "NYSE")

    canonical = f"US:{ticker}" if exchange == "US" else f"{exchange}:{ticker}"
    instr_info = InstrumentInfo(
        canonical_symbol=canonical,
        local_symbol=ticker,
        exchange=resolved_exchange,
        country=country,
        currency=currency,
        timezone=tz,
        company_name=info.get("shortName") or info.get("longName"),
        asset_type=asset_type,
        sector=info.get("sector"),
        industry=info.get("industry"),
        provider="yfinance",
    )
    instrument = await upsert_instrument(db, instr_info)
    await db.commit()
    return {
        "status": "ok",
        "canonical_symbol": instrument.canonical_symbol,
        "asset_type": instrument.asset_type,
        "company_name": instrument.company_name,
        "currency": instrument.currency,
    }


@router.post("/backup/trigger")
async def trigger_backup() -> dict:
    """
    Trigger backup manual secara on-demand (async background task).
    Tidak menunggu selesai — cek /admin/ops untuk status.
    """
    import asyncio
    from app.scheduling.scheduler import _run_backup

    asyncio.create_task(_run_backup())
    return {"status": "triggered", "message": "Backup berjalan di background. Cek /admin/ops untuk status."}
