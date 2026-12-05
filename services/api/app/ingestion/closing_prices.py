"""Pembaruan harga penutupan untuk posisi terbuka dan daftar pantau."""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone

from pydantic import BaseModel, Field
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import DataNotFoundError
from app.core.logging import get_logger
from app.db.models import Instrument, MarketSession, PriceBar, Trade, WatchlistItem
from app.domain.calendar import MarketCalendar
from app.ingestion.provider_fallback import ingest_with_fallback

log = get_logger(__name__)
_refresh_lock = asyncio.Lock()
MARKETS = {"IDX": ("IDX", "BEI"), "US": ("US", "NYSE", "NASDAQ")}


class ClosingPriceResult(BaseModel):
    triggered: int = 0
    symbols: list[str] = Field(default_factory=list)
    pending: list[str] = Field(default_factory=list)
    message: str = ""


def closing_bar_filter():
    """Bar penutupan nyata dengan harga yang dapat digunakan."""
    return (
        PriceBar.provider.not_in(("mock", "yfinance_intraday")),
        PriceBar.close > 0,
        PriceBar.freshness_status.in_(("FRESH", "STALE")),
    )


async def latest_session(db: AsyncSession, exchange: str, now: datetime) -> date:
    exchange = {"BEI": "IDX", "US": "NYSE"}.get(exchange, exchange)
    calendar = MarketCalendar(exchange)
    day = now.astimezone(calendar.tz).date()
    aliases = MARKETS["IDX"] if exchange == "IDX" else (exchange, "US")
    while True:
        session = (await db.scalars(select(MarketSession).where(
            MarketSession.exchange.in_(aliases), MarketSession.session_date == day,
        ).order_by((MarketSession.exchange == exchange).desc()))).first()
        if session is None:
            if calendar.is_trading_day(day) and calendar.is_eod_data_ready(day, now):
                return day
        elif not session.is_holiday:
            close = session.close_at
            if close is None and calendar.is_eod_data_ready(day, now):
                return day
            if close is not None:
                close = close if close.tzinfo else close.replace(tzinfo=timezone.utc)
                if now >= close + timedelta(hours=calendar.config["eod_ready_offset_hours"]):
                    return day
        day -= timedelta(days=1)


async def refresh_closing_prices(
    db: AsyncSession, market: str | None = None, now: datetime | None = None,
    *, symbol: str | None = None,
) -> ClosingPriceResult:
    now = now or datetime.now(timezone.utc)
    result = ClosingPriceResult()
    held = select(Trade.instrument_id).group_by(Trade.portfolio_id, Trade.instrument_id).having(
        func.sum(case((Trade.side == "BUY", Trade.shares), else_=-Trade.shares)) > 0
    )
    tracked = held.union(select(WatchlistItem.instrument_id))
    exchanges = MARKETS[market] if market else (*MARKETS["IDX"], *MARKETS["US"])
    async with _refresh_lock:
        # Beberapa worker API dapat menjalankan jadwal yang sama pada PostgreSQL.
        if db.get_bind().dialect.name == "postgresql":
            await db.execute(select(func.pg_advisory_xact_lock(73499102)))
        stmt = select(Instrument).where(Instrument.id.in_(tracked), Instrument.exchange.in_(exchanges))
        if symbol is not None:
            stmt = stmt.where(Instrument.canonical_symbol == symbol)
        instruments = (await db.scalars(stmt.order_by(
            Instrument.id.in_(held).desc(), Instrument.canonical_symbol
        ))).all()
        if symbol is not None and not instruments:
            raise DataNotFoundError("Saham tidak ditemukan dalam posisi aktif atau daftar pantau.")
        targets: dict[str, date] = {}
        for instrument in instruments:
            symbol = instrument.canonical_symbol
            exchange = instrument.exchange
            if exchange in MARKETS["IDX"]:
                exchange = "IDX"
            elif exchange == "US":
                exchange = "NYSE"
            if exchange not in targets:
                targets[exchange] = await latest_session(db, exchange, now)
            end = targets[exchange]
            latest = select(func.max(PriceBar.session_date)).where(
                PriceBar.instrument_id == instrument.id, PriceBar.session_date <= end,
                *closing_bar_filter(),
            )
            last = await db.scalar(latest)
            if last == end:
                instrument.failed_closing_session = None
                continue
            result.symbols.append(symbol)
            start = last + timedelta(days=1) if last else end - timedelta(days=365)
            try:
                async with db.begin_nested():
                    await ingest_with_fallback(
                        db, instrument, "IDX" if exchange == "IDX" else "US",
                        start, end, force=True, free_only=True,
                    )
                    if await db.scalar(latest) != end:
                        result.pending.append(symbol)
            except Exception as exc:
                log.warning("closing_price.failed", symbol=symbol, error=str(exc))
                result.pending.append(symbol)
            instrument.failed_closing_session = end if symbol in result.pending else None
        await db.commit()
    result.triggered = len(result.symbols)
    if result.triggered:
        result.message = f"Harga penutupan diperbarui untuk {result.triggered - len(result.pending)} saham."
        if result.pending:
            result.message += " Masih menunggu data: " + ", ".join(result.pending) + "."
    elif instruments:
        result.message = "Harga penutupan semua saham pantauan sudah sesuai sesi terakhir."
    else:
        result.message = "Belum ada posisi atau saham dalam daftar pantau."
    return result
