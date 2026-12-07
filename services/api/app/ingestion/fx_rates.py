"""
Fetch kurs USD/IDR dari yfinance (ticker IDR=X).
Sumber: Yahoo Finance — data end-of-day, bukan real-time interbank.
"""
from __future__ import annotations

import time
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import structlog

log = structlog.get_logger(__name__)

_CACHE: dict[str, tuple[float, str, datetime]] = {}  # key → (rate, source, fetched_at)
_CACHE_TTL = 3600  # 1 jam


def _cache_key(d: Optional[date]) -> str:
    return d.isoformat() if d else "latest"


def get_usd_idr_rate(as_of: Optional[date] = None) -> tuple[float, str, datetime]:
    """
    Kembalikan (rate, source, effective_at).
    rate = jumlah IDR per 1 USD.
    Jika as_of=None, ambil kurs terkini.
    """
    key = _cache_key(as_of)
    cached = _CACHE.get(key)
    if cached:
        rate, source, fetched_at = cached
        age = (datetime.now(tz=timezone.utc) - fetched_at).total_seconds()
        if age < _CACHE_TTL:
            return rate, source, fetched_at

    try:
        import yfinance as yf

        if as_of is None:
            ticker = yf.Ticker("IDR=X")
            info = ticker.fast_info
            rate = float(info.last_price)
            effective_at = datetime.now(tz=timezone.utc)
        else:
            # Ambil data harian sekitar tanggal yang diminta
            start = as_of - timedelta(days=5)
            end = as_of + timedelta(days=1)
            hist = yf.download("IDR=X", start=start.isoformat(), end=end.isoformat(),
                               progress=False, auto_adjust=True)
            if hist.empty:
                raise ValueError("No historical FX data")
            # Ambil baris terdekat sebelum/pada as_of
            close_col = hist["Close"] if "Close" in hist.columns else hist.iloc[:, 0]
            rate = float(close_col.iloc[-1])
            effective_at = datetime(as_of.year, as_of.month, as_of.day, tzinfo=timezone.utc)

        source = "yfinance IDR=X"
        _CACHE[key] = (rate, source, effective_at)
        log.info("fx.usd_idr.fetched", rate=rate, as_of=as_of)
        return rate, source, effective_at

    except Exception as exc:
        log.warning("fx.usd_idr.fetch_failed", error=str(exc))
        # Fallback: nilai perkiraan stabil (BI Reference Rate sekitar 2026)
        fallback_rate = 16_000.0
        effective_at = datetime.now(tz=timezone.utc)
        return fallback_rate, "fallback_estimate", effective_at
