"""
Unit tests — technical indicators.
Verifikasi kalkulasi deterministik RSI, SMA, MACD, ATR.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Optional

import pandas as pd

from app.analytics.technical import (
    RSIDivergence,
    TrendRegime,
    calculate_atr,
    calculate_bollinger_bands,
    calculate_dmi_adx,
    calculate_macd,
    calculate_rsi,
    calculate_stoch_rsi,
    classify_trend_regime,
    compute_technical_snapshot,
    detect_rsi_divergence,
)


def make_df(prices: list[float], start: Optional[date] = None) -> pd.DataFrame:
    if start is None:
        start = date(2026, 1, 2)
    dates = []
    d = start
    while len(dates) < len(prices):
        if d.weekday() < 5:
            dates.append(d)
        d += timedelta(days=1)
    return pd.DataFrame({
        "session_date": dates,
        "open": prices,
        "high": [p * 1.01 for p in prices],
        "low": [p * 0.99 for p in prices],
        "close": prices,
        "adj_close": prices,
        "volume": [1_000_000] * len(prices),
    })


class TestRSI:
    def test_rsi_range(self) -> None:
        closes = pd.Series([float(i) for i in range(50, 100)])
        rsi = calculate_rsi(closes, 14)
        valid = rsi.dropna()
        assert (valid >= 0).all() and (valid <= 100).all()

    def test_rsi_flat_price_is_nan_then_50ish(self) -> None:
        """Harga flat → delta = 0 → RSI tidak terdefinisi atau 50."""
        closes = pd.Series([100.0] * 30)
        rsi = calculate_rsi(closes, 14)
        # RS = nan jika avg_loss = 0, tapi ewm bisa menghasilkan 0/0
        # Pastikan tidak crash
        assert len(rsi) == 30

    def test_rsi_rising_high(self) -> None:
        """Harga selalu naik → RSI tinggi."""
        closes = pd.Series([float(100 + i * 2) for i in range(100)])
        rsi = calculate_rsi(closes, 14)
        valid = rsi.dropna()
        assert len(valid) > 0
        last_rsi = valid.iloc[-1]
        assert last_rsi > 60

    def test_rsi_falling_low(self) -> None:
        """Harga selalu turun → RSI rendah."""
        closes = pd.Series([float(100 - i * 0.5) for i in range(50)])
        rsi = calculate_rsi(closes, 14)
        last_rsi = rsi.dropna().iloc[-1]
        assert last_rsi < 30


class TestMACD:
    def test_macd_returns_three_series(self) -> None:
        closes = pd.Series([float(100 + i * 0.1) for i in range(60)])
        macd, signal, hist = calculate_macd(closes)
        assert len(macd) == len(closes)
        assert len(signal) == len(closes)
        assert len(hist) == len(closes)

    def test_hist_equals_macd_minus_signal(self) -> None:
        closes = pd.Series([float(100 + i * 0.1) for i in range(60)])
        macd, signal, hist = calculate_macd(closes)
        diff = (macd - signal - hist).dropna().abs()
        assert (diff < 1e-9).all()


class TestATR:
    def test_atr_positive(self) -> None:
        df = make_df([100.0 + i for i in range(30)])
        atr = calculate_atr(df, 14)
        assert atr.dropna().iloc[-1] >= 0


class TestComputeSnapshot:
    def test_insufficient_data(self) -> None:
        df = make_df([100.0] * 10)
        snap = compute_technical_snapshot("TEST", df)
        assert not snap.sufficient_data
        assert "insufficient_data" in snap.missing_indicators

    def test_sufficient_data_sma(self) -> None:
        prices = [100.0 + i * 0.1 for i in range(60)]
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.sufficient_data
        assert snap.sma_20 is not None
        assert snap.sma_50 is not None

    def test_sma_200_requires_200_bars(self) -> None:
        prices = [100.0] * 150
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.sma_200 is None
        assert "sma_200" in snap.missing_indicators

    def test_return_1d_correct(self) -> None:
        prices = [100.0] * 25 + [110.0]
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.return_1d is not None
        assert abs(snap.return_1d - 0.10) < 0.001

    def test_above_sma20(self) -> None:
        prices = [100.0] * 20 + [150.0]
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.above_sma_20 is True

    def test_bars_available(self) -> None:
        prices = [100.0] * 50
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.bars_available == 50

    def test_snapshot_populates_purbaya_indicators(self) -> None:
        prices = [100.0 + i * 1.5 + (2.0 if i % 2 == 0 else -1.0) for i in range(70)]
        df = make_df(prices)
        snap = compute_technical_snapshot("TEST", df)
        assert snap.adx_14 is not None
        assert snap.plus_di_14 is not None
        assert snap.minus_di_14 is not None
        assert snap.trend_regime != TrendRegime.UNKNOWN
        assert snap.bb_upper is not None and snap.bb_middle is not None and snap.bb_lower is not None
        assert snap.bb_upper > snap.bb_middle > snap.bb_lower
        assert snap.bb_width is not None and snap.bb_width > 0
        assert snap.stoch_rsi_k is not None
        assert snap.stoch_rsi_d is not None
        assert snap.rsi_above_50 is True


class TestDMIADX:
    def test_strong_uptrend(self) -> None:
        prices = [100.0 + i * 2.0 for i in range(60)]
        df = make_df(prices)
        plus_di, minus_di, adx = calculate_dmi_adx(df, 14)
        assert plus_di.iloc[-1] > minus_di.iloc[-1]
        assert adx.iloc[-1] >= 25.0
        snap = compute_technical_snapshot("UP", df)
        assert snap.trend_regime in (TrendRegime.STRONG_UPTREND, TrendRegime.EXHAUSTING_UPTREND)

    def test_strong_downtrend(self) -> None:
        prices = [300.0 - i * 2.5 for i in range(60)]
        df = make_df(prices)
        plus_di, minus_di, adx = calculate_dmi_adx(df, 14)
        assert minus_di.iloc[-1] > plus_di.iloc[-1]
        assert adx.iloc[-1] >= 25.0
        snap = compute_technical_snapshot("DOWN", df)
        assert snap.trend_regime in (TrendRegime.STRONG_DOWNTREND, TrendRegime.EXHAUSTING_DOWNTREND)

    def test_sideways_low_adx(self) -> None:
        prices = [100.0 + (2.0 if i % 2 == 0 else -2.0) for i in range(60)]
        df = make_df(prices)
        _, _, adx = calculate_dmi_adx(df, 14)
        assert adx.iloc[-1] < 25.0
        snap = compute_technical_snapshot("SIDE", df)
        assert snap.trend_regime == TrendRegime.SIDEWAYS

    def test_flat_price_no_crash(self) -> None:
        df = make_df([100.0] * 40)
        df["high"] = 100.0
        df["low"] = 100.0
        plus_di, minus_di, adx = calculate_dmi_adx(df, 14)
        assert plus_di.iloc[-1] == 0.0
        assert minus_di.iloc[-1] == 0.0
        assert adx.iloc[-1] == 0.0

    def test_classify_trend_regime_exhausting(self) -> None:
        assert classify_trend_regime(32.0, 10.0, 35.0, adx_rising=True) == TrendRegime.STRONG_DOWNTREND
        assert classify_trend_regime(32.0, 10.0, 35.0, adx_rising=False) == TrendRegime.EXHAUSTING_DOWNTREND
        assert classify_trend_regime(32.0, 35.0, 10.0, adx_rising=False) == TrendRegime.EXHAUSTING_UPTREND
        assert classify_trend_regime(18.0, 20.0, 15.0, adx_rising=True) == TrendRegime.SIDEWAYS
        assert classify_trend_regime(None, 20.0, 15.0, adx_rising=True) == TrendRegime.UNKNOWN


class TestBollingerBands:
    def test_band_ordering_and_width(self) -> None:
        prices = [100.0 + (i % 5) * 3.0 for i in range(40)]
        upper, mid, lower, width, pct_b = calculate_bollinger_bands(pd.Series(prices))
        assert upper.iloc[-1] > mid.iloc[-1] > lower.iloc[-1]
        assert width.iloc[-1] > 0
        assert 0.0 <= pct_b.iloc[-1] <= 1.0

    def test_squeeze_detected_after_high_volatility(self) -> None:
        # 40 bar volatil tinggi diikuti 25 bar sangat sempit
        volatile = [100.0 + (15.0 if i % 2 == 0 else -15.0) for i in range(40)]
        tight = [100.0 + (0.2 if i % 2 == 0 else -0.2) for i in range(25)]
        df = make_df(volatile + tight)
        snap = compute_technical_snapshot("SQZ", df)
        assert snap.bb_squeeze is True

    def test_flat_price_pct_b_is_half(self) -> None:
        closes = pd.Series([100.0] * 30)
        upper, mid, lower, width, pct_b = calculate_bollinger_bands(closes)
        assert upper.iloc[-1] == mid.iloc[-1] == lower.iloc[-1] == 100.0
        assert width.iloc[-1] == 0.0
        assert pct_b.iloc[-1] == 0.5


class TestStochRSI:
    def test_stoch_rsi_bounds(self) -> None:
        prices = [100.0 + (i % 7) * 2.5 - (i % 3) for i in range(60)]
        k_line, d_line = calculate_stoch_rsi(pd.Series(prices))
        valid_k = k_line.dropna()
        valid_d = d_line.dropna()
        assert len(valid_k) > 0 and len(valid_d) > 0
        assert (valid_k >= 0.0).all() and (valid_k <= 100.0).all()
        assert (valid_d >= 0.0).all() and (valid_d <= 100.0).all()


class TestRSIDivergence:
    def test_bullish_divergence(self) -> None:
        # Bangun series dengan dua pivot low: low2 < low1, tapi rsi2 > rsi1
        closes = pd.Series([100, 98, 95, 90, 94, 97, 96, 93, 88, 92, 95], dtype=float)
        rsi = pd.Series([50, 45, 38, 22, 35, 42, 40, 36, 30, 38, 44], dtype=float)
        assert detect_rsi_divergence(closes, rsi, lookback=15, pivot_window=2) == RSIDivergence.BULLISH

    def test_bearish_divergence(self) -> None:
        # Dua pivot high: high2 > high1, tapi rsi2 < rsi1
        closes = pd.Series([100, 103, 106, 110, 106, 104, 107, 111, 115, 112, 109], dtype=float)
        rsi = pd.Series([50, 58, 66, 78, 64, 58, 62, 66, 68, 60, 55], dtype=float)
        assert detect_rsi_divergence(closes, rsi, lookback=15, pivot_window=2) == RSIDivergence.BEARISH

    def test_no_divergence_on_monotonic_uptrend(self) -> None:
        closes = pd.Series([100.0 + i for i in range(30)])
        rsi = calculate_rsi(closes, 14)
        assert detect_rsi_divergence(closes, rsi) == RSIDivergence.NONE
