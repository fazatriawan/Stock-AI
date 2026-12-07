"""
ETF Info Fetcher — ambil metadata ETF dari yfinance .info.
Tidak menyimpan ke DB; selalu fresh dari provider.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

import structlog

log = structlog.get_logger(__name__)

# Bidang yang diperlukan dari yfinance info
_INFO_FIELDS = [
    "quoteType", "shortName", "longName", "category", "fundFamily",
    "annualReportExpenseRatio", "expenseRatio",
    "totalAssets", "currency", "exchange", "market",
    "longBusinessSummary", "fundInceptionDate",
    "ytdReturn", "threeYearAverageReturn", "fiveYearAverageReturn",
    "morningStarRiskRating", "morningStarOverallRating",
]

# Pemetaan exchange code yfinance → nama yang lebih mudah dibaca
_EXCHANGE_MAP = {
    "NYQ": "NYSE",
    "NMS": "NASDAQ",
    "JKT": "IDX",
    "PCX": "NYSE Arca",
    "NGM": "NASDAQ",
    "ASE": "NYSE MKT",
}


def _normalize_expense_ratio(raw: Optional[float]) -> Optional[float]:
    """Pastikan expense ratio dalam bentuk desimal (0.0003 bukan 0.03)."""
    if raw is None:
        return None
    # yfinance kadang mengembalikan nilai sudah dalam desimal, kadang dalam persen
    if raw > 0.5:
        return raw / 100.0
    return raw


def fetch_etf_info(ticker_symbol: str) -> dict:
    """
    Ambil metadata ETF dari yfinance.

    Args:
        ticker_symbol: Ticker asli (tanpa prefix exchange), mis. "VT", "XIIT.JK"

    Returns dict dengan field: name, index_tracked, expense_ratio, exchange,
    currency, fund_family, total_assets_usd, region, summary, source, effective_at
    """
    try:
        import yfinance as yf
        tk = yf.Ticker(ticker_symbol)
        info = tk.info or {}
    except Exception as exc:
        log.warning("etf_info.fetch_error", ticker=ticker_symbol, error=str(exc))
        return _empty_result(ticker_symbol)

    quote_type = info.get("quoteType", "")
    if quote_type not in ("ETF", "MUTUALFUND"):
        log.warning("etf_info.not_etf", ticker=ticker_symbol, quote_type=quote_type)

    raw_exchange = info.get("exchange", "")
    exchange = _EXCHANGE_MAP.get(raw_exchange, raw_exchange)

    expense_raw = info.get("annualReportExpenseRatio") or info.get("expenseRatio")
    expense_ratio = _normalize_expense_ratio(expense_raw)

    # Ambil kategori/indeks
    category = info.get("category") or ""
    summary = info.get("longBusinessSummary") or ""

    # Coba ekstrak indeks dari nama atau summary
    index_tracked = _extract_index(info.get("shortName") or info.get("longName") or "", category, summary)

    total_assets = info.get("totalAssets")

    return {
        "ticker": ticker_symbol,
        "name": info.get("shortName") or info.get("longName"),
        "index_tracked": index_tracked,
        "strategy": category or None,
        "expense_ratio": expense_ratio,
        "expense_ratio_pct": f"{expense_ratio*100:.2f}%" if expense_ratio is not None else None,
        "fund_family": info.get("fundFamily"),
        "exchange": exchange,
        "currency": info.get("currency"),
        "total_assets_usd": total_assets,
        "ytd_return": info.get("ytdReturn"),
        "three_year_return": info.get("threeYearAverageReturn"),
        "five_year_return": info.get("fiveYearAverageReturn"),
        "inception_date": info.get("fundInceptionDate"),
        "summary": summary[:300] if summary else None,
        "source": "yfinance",
        "effective_at": datetime.now(tz=timezone.utc).isoformat(),
        "data_available": bool(info.get("shortName") or info.get("longName")),
    }


def _empty_result(ticker: str) -> dict:
    return {
        "ticker": ticker,
        "name": None,
        "index_tracked": None,
        "strategy": None,
        "expense_ratio": None,
        "expense_ratio_pct": None,
        "fund_family": None,
        "exchange": None,
        "currency": None,
        "total_assets_usd": None,
        "ytd_return": None,
        "three_year_return": None,
        "five_year_return": None,
        "inception_date": None,
        "summary": None,
        "source": "yfinance",
        "effective_at": datetime.now(tz=timezone.utc).isoformat(),
        "data_available": False,
    }


def _extract_index(name: str, category: str, summary: str) -> Optional[str]:
    """Coba ekstrak nama indeks dari nama ETF atau summary."""
    name_lower = name.lower()
    # Pola umum: "tracks the X index"
    keywords = [
        ("ftse global all cap", "FTSE Global All Cap"),
        ("ftse all-world", "FTSE All-World"),
        ("s&p 500", "S&P 500"),
        ("s&p500", "S&P 500"),
        ("nasdaq-100", "NASDAQ-100"),
        ("nasdaq 100", "NASDAQ-100"),
        ("russell 2000", "Russell 2000"),
        ("msci indonesia", "MSCI Indonesia"),
        ("msci world", "MSCI World"),
        ("msci emerging", "MSCI Emerging Markets"),
        ("idx30", "IDX30"),
        ("idx composite", "IDX Composite"),
        ("ftse developed", "FTSE Developed Markets"),
        ("total stock market", "Total Stock Market"),
        ("total world", "Total World Stock"),
    ]
    text = (name_lower + " " + category.lower() + " " + summary[:200].lower())
    for pattern, label in keywords:
        if pattern in text:
            return label
    return None
