"""Uji penutupan dan pemulihan data dengan provider sintetis terisolasi."""
from datetime import date, datetime, timezone
from decimal import Decimal
from unittest.mock import Mock

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy import select

from app.db.models import Instrument, MarketSession, Portfolio, PriceBar, Trade, Watchlist, WatchlistItem
from app.ingestion.closing_prices import latest_session, refresh_closing_prices
from app.providers.base import Bar
from app.providers.yfinance_provider import YFinanceProvider
from app.db.base import Base


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_closed_sessions_respect_zone_weekend_and_recorded_holiday(session_factory):
    now = datetime(2026, 12, 4, 11, tzinfo=timezone.utc)
    async with session_factory() as db:
        assert await latest_session(db, "IDX", now) == date(2026, 12, 4)
        assert await latest_session(db, "US", now) == date(2026, 12, 3)
        db.add(MarketSession(exchange="IDX", session_date=date(2026, 12, 4), is_holiday=True))
        await db.flush()
        assert await latest_session(db, "IDX", now.replace(day=6)) == date(2026, 12, 3)


@pytest.mark.asyncio
async def test_recover_tracked_prices_and_retry_only_missing(monkeypatch, session_factory):
    now = datetime(2026, 12, 4, 11, tzinfo=timezone.utc)
    target = now.date()
    previous = date(2026, 12, 2)
    async with session_factory() as db:
        instruments = [Instrument(canonical_symbol=f"IDX:TEST{i}", local_symbol=f"TEST{i}",
                                  exchange="IDX", country="ID", currency="IDR", timezone="Asia/Jakarta")
                       for i in range(3)]
        portfolio, watch = Portfolio(), Watchlist(name="EOD test")
        db.add_all([portfolio, watch, *instruments])
        await db.flush()
        held, sold, watched = instruments
        for inst, side in [(held, "BUY"), (sold, "BUY"), (sold, "SELL")]:
            db.add(Trade(portfolio_id=portfolio.id, instrument_id=inst.id, trade_date=previous,
                         shares=1, price=10, side=side, currency="IDR"))
        for inst in (held, watched):
            db.add(WatchlistItem(watchlist_id=watch.id, instrument_id=inst.id))
            db.add(PriceBar(instrument_id=inst.id, session_date=previous, provider="yfinance", close=10))
        for provider in ("mock", "yfinance_intraday"):
            db.add(PriceBar(instrument_id=held.id, session_date=target, provider=provider, close=10))
        await db.flush()

        calls = []
        def fetch(symbol, start, end):
            calls.append((symbol, start, end))
            if symbol == watched.canonical_symbol:
                return []
            return [Bar(symbol, day, None, None, None, Decimal(11), None, None, "yfinance")
                    for day in (date(2026, 12, 3), target)]

        provider = YFinanceProvider()
        monkeypatch.setattr(provider, "get_ohlcv", fetch)
        registry = Mock()
        registry.get_ordered.return_value = [provider]
        monkeypatch.setattr("app.ingestion.provider_fallback.get_provider_registry", lambda: registry)
        targeted = await refresh_closing_prices(db, "IDX", now, symbol=watched.canonical_symbol)
        assert targeted.pending == [watched.canonical_symbol]
        assert [call[0] for call in calls] == [watched.canonical_symbol]
        await db.refresh(watched)
        assert watched.failed_closing_session == target
        calls.clear()
        result = await refresh_closing_prices(db, "IDX", now)
        assert result.symbols == [held.canonical_symbol, watched.canonical_symbol]
        assert result.pending == [watched.canonical_symbol]
        assert all(start == date(2026, 12, 3) and end == target for _, start, end in calls)
        dates = await db.scalars(select(PriceBar.session_date).where(
            PriceBar.instrument_id == held.id, PriceBar.provider == "yfinance"))
        assert set(dates) == {previous, date(2026, 12, 3), target}
        calls.clear()
        await refresh_closing_prices(db, "IDX", now)
        assert [call[0] for call in calls] == [watched.canonical_symbol]


def test_yfinance_includes_requested_end(monkeypatch):
    import yfinance
    ticker = Mock()
    ticker.history.return_value.empty = True
    monkeypatch.setattr(yfinance, "Ticker", lambda symbol: ticker)
    YFinanceProvider().get_ohlcv("IDX:TEST", date(2020, 1, 2), date(2020, 1, 3))
    assert ticker.history.call_args.kwargs["start"] == "2020-01-02"
    assert ticker.history.call_args.kwargs["end"] == "2020-01-04"


def test_scheduler_registers_close_and_initial_catchup(monkeypatch):
    from app.scheduling import scheduler
    monkeypatch.setattr(scheduler, "_scheduler", None)
    jobs = scheduler.create_scheduler()
    idx = jobs.get_job("closing_prices_IDX")
    us = jobs.get_job("closing_prices_US")
    assert str(idx.trigger.timezone) == "Asia/Jakarta"
    assert str(us.trigger.timezone) == "America/New_York"
    assert jobs.get_job("closing_prices_catchup").next_run_time <= datetime.now(timezone.utc)


@pytest.mark.asyncio
async def test_intraday_preference_controls_worker(session_factory, monkeypatch):
    from unittest.mock import AsyncMock
    from app.api.routes.settings import IntradayPreference, get_intraday, set_intraday
    from app.core.config import Settings, get_settings
    from app.scheduling.scheduler import _run_intraday_poll

    assert Settings.model_fields["intraday_polling_enabled"].default is False
    monkeypatch.setattr(get_settings(), "intraday_polling_enabled", False)
    monkeypatch.setattr(get_settings(), "yfinance_enabled", True)
    monkeypatch.setattr("app.db.session.AsyncSessionLocal", session_factory)
    monkeypatch.setattr("app.ingestion.intraday.is_idx_market_open", lambda now: True)
    fetch = AsyncMock(return_value={})
    monkeypatch.setattr("app.ingestion.intraday.update_latest_prices", fetch)
    await _run_intraday_poll()
    fetch.assert_not_awaited()
    for enabled in (True, False):
        async with session_factory() as db:
            await set_intraday(IntradayPreference(enabled=enabled), db)
        async with session_factory() as db:
            assert (await get_intraday(db)).enabled is enabled
        await _run_intraday_poll()
        fetch.assert_awaited_once()
