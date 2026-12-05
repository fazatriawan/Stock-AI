"""
Staleness Marking & Refresh Service — FREE-07/FREE-08.

Menandai price_bars yang sudah melewati batas freshness sebagai STALE,
dan me-refresh instrumen dengan bar STALE via provider gratis (yfinance).

Prinsip:
- Hanya bar FRESH yang di-update ke STALE. Bar UNAVAILABLE / QUOTA_EXHAUSTED tidak di-override.
- Cutoff = today() - max_staleness_days (dari investment policy, default 3).
- Idempoten — aman dijalankan berulang.
- Tidak pernah menghapus data — refresh meng-upsert bar baru/update yang kadaluarsa.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import structlog
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.investment_policy import get_or_create_default
from app.ingestion.closing_prices import closing_bar_filter
from app.ingestion.empty_ingest import classify_empty_ingest, mark_empty_bars
from app.ingestion.ohlcv import ingest_ohlcv  # noqa: F401 — dipakai oleh mark_stale_from_policy path
from app.ingestion.provider_fallback import ingest_with_fallback
from app.providers.registry import get_provider_registry  # noqa: F401 — dipakai test patch

log = structlog.get_logger(__name__)

DEFAULT_STALENESS_DAYS = 3


@dataclass
class StalenessMarkResult:
    marked_stale: int
    cutoff_date: date
    instrument_id: Optional[str]   # None = semua instrumen
    ran_at: datetime


async def mark_stale_bars(
    db: AsyncSession,
    max_staleness_days: int = DEFAULT_STALENESS_DAYS,
    instrument_id: Optional[str] = None,
) -> StalenessMarkResult:
    """
    Update freshness_status ke STALE untuk price_bars yang sudah kadaluarsa.

    Args:
        db: AsyncSession
        max_staleness_days: bar dengan session_date < today - days ini menjadi STALE
        instrument_id: batasi ke satu instrumen (None = semua)

    Returns:
        StalenessMarkResult dengan jumlah baris yang diupdate
    """
    from app.db.models import PriceBar

    cutoff = date.today() - timedelta(days=max_staleness_days)

    stmt = (
        update(PriceBar)
        .where(
            PriceBar.freshness_status == "FRESH",
            PriceBar.session_date < cutoff,
        )
        .values(freshness_status="STALE")
    )

    if instrument_id is not None:
        stmt = stmt.where(PriceBar.instrument_id == instrument_id)

    result = await db.execute(stmt)
    marked = result.rowcount

    log.info(
        "staleness.mark_complete",
        marked=marked,
        cutoff=cutoff.isoformat(),
        instrument_id=instrument_id or "all",
        max_staleness_days=max_staleness_days,
    )

    return StalenessMarkResult(
        marked_stale=marked,
        cutoff_date=cutoff,
        instrument_id=instrument_id,
        ran_at=datetime.now(tz=timezone.utc),
    )


async def mark_stale_from_policy(
    db: AsyncSession,
    instrument_id: Optional[str] = None,
) -> StalenessMarkResult:
    """
    Jalankan mark_stale_bars dengan max_staleness_days dari investment policy DB.
    Fallback ke DEFAULT_STALENESS_DAYS jika policy belum ada.
    """
    try:
        policy = await get_or_create_default(db)
        days = int(policy.max_staleness_days)
    except Exception:
        log.warning("staleness.policy_fallback", default_days=DEFAULT_STALENESS_DAYS)
        days = DEFAULT_STALENESS_DAYS

    return await mark_stale_bars(db, max_staleness_days=days, instrument_id=instrument_id)


# ---------------------------------------------------------------------------
# FREE-08: Bulk refresh stale instruments
# ---------------------------------------------------------------------------

@dataclass
class RefreshStaleResult:
    instruments_found: int
    instruments_refreshed: int
    bars_added: int
    errors: list[str] = field(default_factory=list)
    ran_at: datetime = field(default_factory=lambda: datetime.now(tz=timezone.utc))


async def refresh_stale_instruments(
    db: AsyncSession,
    days_back: int = 365,
    limit: int = 50,
) -> RefreshStaleResult:
    """
    Temukan instrumen dengan bar STALE, re-ingest via provider gratis.

    - Mencari instrument_id distinct yang punya bar STALE.
    - Untuk setiap instrumen, panggil ingest_ohlcv dengan force=True.
      Upsert menulis freshness_status=FRESH sehingga bar lama yang terupdate jadi FRESH kembali.
    - limit: maksimum instrumen yang diproses per panggilan (hindari timeout).
    - Tidak pernah menghapus data.
    """
    from app.db.models import Instrument, PriceBar

    result = RefreshStaleResult(instruments_found=0, instruments_refreshed=0, bars_added=0)

    # Hanya status sesi penutupan terbaru yang menentukan kebutuhan refresh massal.
    latest = select(
        PriceBar.instrument_id, func.max(PriceBar.session_date).label("session_date")
    ).where(*closing_bar_filter()).group_by(PriceBar.instrument_id).subquery()
    stale_rows = await db.execute(
        select(PriceBar.instrument_id)
        .join(latest, (latest.c.instrument_id == PriceBar.instrument_id)
              & (latest.c.session_date == PriceBar.session_date))
        .where(*closing_bar_filter())
        .group_by(PriceBar.instrument_id, latest.c.session_date)
        .having(func.max(PriceBar.freshness_status) == "STALE",
                func.min(PriceBar.freshness_status) == "STALE")
        .order_by(latest.c.session_date, PriceBar.instrument_id)
        .limit(limit)
    )
    instrument_ids = [r[0] for r in stale_rows.fetchall()]
    result.instruments_found = len(instrument_ids)

    if not instrument_ids:
        log.info("refresh_stale.no_stale_instruments")
        return result

    # Ambil Instrument objects
    instr_rows = await db.execute(
        select(Instrument).where(Instrument.id.in_(instrument_ids))
    )
    instruments = instr_rows.scalars().all()

    end = date.today()
    start = end - timedelta(days=days_back)

    for instr in instruments:
        market = "IDX" if instr.exchange in ("IDX", "BEI") else "US"
        try:
            fallback_result = await ingest_with_fallback(
                db, instr, market, start, end, force=True
            )
            if fallback_result is None:
                # Semua provider gagal atau kosong — klasifikasikan status terminal
                reason = classify_empty_ingest(instr.canonical_symbol, None)
                if reason != "STALE":
                    await mark_empty_bars(db, instr.id, reason)
                    log.info(
                        "refresh_stale.empty_marked",
                        symbol=instr.canonical_symbol,
                        reason=reason,
                    )
            else:
                result.instruments_refreshed += 1
                result.bars_added += fallback_result.ohlcv.inserted
                if fallback_result.fallback_used:
                    log.info(
                        "refresh_stale.fallback_used",
                        symbol=instr.canonical_symbol,
                        provider=fallback_result.provider_used,
                        tried=fallback_result.providers_tried,
                    )
                else:
                    log.info(
                        "refresh_stale.instrument_ok",
                        symbol=instr.canonical_symbol,
                        inserted=fallback_result.ohlcv.inserted,
                    )
        except Exception as exc:
            reason = classify_empty_ingest(instr.canonical_symbol, exc)
            if reason != "STALE":
                try:
                    await mark_empty_bars(db, instr.id, reason)
                except Exception:
                    pass
            msg = f"{instr.canonical_symbol}: {exc}"
            result.errors.append(msg)
            log.warning("refresh_stale.instrument_error", symbol=instr.canonical_symbol, error=str(exc))

    log.info(
        "refresh_stale.complete",
        found=result.instruments_found,
        refreshed=result.instruments_refreshed,
        bars_added=result.bars_added,
        errors=len(result.errors),
    )
    return result
