"""
Deterministic technical indicators.
Semua kalkulasi murni Python/pandas — tidak ada LLM di sini.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from enum import Enum
from typing import Optional

import numpy as np
import pandas as pd


class TrendRegime(str, Enum):
    """Regime tren berbasis DMI/ADX (prinsip: tren dulu, baru oscillator)."""
    STRONG_UPTREND = "STRONG_UPTREND"
    EXHAUSTING_UPTREND = "EXHAUSTING_UPTREND"
    STRONG_DOWNTREND = "STRONG_DOWNTREND"
    EXHAUSTING_DOWNTREND = "EXHAUSTING_DOWNTREND"
    SIDEWAYS = "SIDEWAYS"
    UNKNOWN = "UNKNOWN"


class RSIDivergence(str, Enum):
    """Deteksi divergensi harga vs RSI sebagai sinyal dini pembalikan."""
    BULLISH = "BULLISH"
    BEARISH = "BEARISH"
    NONE = "NONE"


@dataclass
class TechnicalSnapshot:
    as_of: date
    instrument_id: str
    # Moving averages
    sma_20: Optional[float] = None
    sma_50: Optional[float] = None
    sma_200: Optional[float] = None
    ema_20: Optional[float] = None
    ema_50: Optional[float] = None
    # Momentum
    rsi_14: Optional[float] = None
    rsi_above_50: Optional[bool] = None
    rsi_divergence: RSIDivergence = RSIDivergence.NONE
    stoch_rsi_k: Optional[float] = None
    stoch_rsi_d: Optional[float] = None
    macd: Optional[float] = None
    macd_signal: Optional[float] = None
    macd_hist: Optional[float] = None
    # Volatility & Bollinger Bands
    atr_14: Optional[float] = None
    realized_vol_20: Optional[float] = None
    realized_vol_60: Optional[float] = None
    bb_upper: Optional[float] = None
    bb_middle: Optional[float] = None
    bb_lower: Optional[float] = None
    bb_width: Optional[float] = None
    bb_pct_b: Optional[float] = None
    bb_squeeze: Optional[bool] = None
    # Trend & DMI/ADX
    plus_di_14: Optional[float] = None
    minus_di_14: Optional[float] = None
    adx_14: Optional[float] = None
    adx_rising: Optional[bool] = None
    trend_regime: TrendRegime = TrendRegime.UNKNOWN
    above_sma_20: Optional[bool] = None
    above_sma_50: Optional[bool] = None
    above_sma_200: Optional[bool] = None
    golden_cross: Optional[bool] = None   # SMA50 > SMA200
    death_cross: Optional[bool] = None    # SMA50 < SMA200
    # Volume
    volume_ratio_20: Optional[float] = None  # volume hari ini / avg 20 hari
    avg_volume_20: Optional[float] = None
    # Price levels
    high_52w: Optional[float] = None
    low_52w: Optional[float] = None
    pct_from_52w_high: Optional[float] = None
    pct_from_52w_low: Optional[float] = None
    percentile_52w: Optional[float] = None
    # Returns
    return_1d: Optional[float] = None
    return_5d: Optional[float] = None
    return_20d: Optional[float] = None
    return_60d: Optional[float] = None
    # Data quality
    bars_available: int = 0
    sufficient_data: bool = False
    missing_indicators: list[str] = field(default_factory=list)


def calculate_rsi(closes: pd.Series, period: int = 14) -> pd.Series:
    delta = closes.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1 / period, adjust=False, min_periods=period).mean()
    # Jika avg_loss = 0, RSI = 100 (tidak ada loss); jika avg_gain = 0, RSI = 0
    result = pd.Series(index=closes.index, dtype=float)
    no_loss = avg_loss == 0
    no_gain = avg_gain == 0
    both_zero = no_loss & no_gain
    result[both_zero] = np.nan
    result[~both_zero & no_loss] = 100.0
    result[~both_zero & no_gain] = 0.0
    normal = ~both_zero & ~no_loss & ~no_gain
    rs = avg_gain[normal] / avg_loss[normal]
    result[normal] = 100 - (100 / (1 + rs))
    return result


def calculate_macd(
    closes: pd.Series,
    fast: int = 12,
    slow: int = 26,
    signal: int = 9,
) -> tuple[pd.Series, pd.Series, pd.Series]:
    ema_fast = closes.ewm(span=fast, min_periods=fast).mean()
    ema_slow = closes.ewm(span=slow, min_periods=slow).mean()
    macd_line = ema_fast - ema_slow
    signal_line = macd_line.ewm(span=signal, min_periods=signal).mean()
    histogram = macd_line - signal_line
    return macd_line, signal_line, histogram


def calculate_atr(
    df: pd.DataFrame,
    period: int = 14,
) -> pd.Series:
    """True Range dan ATR. df harus punya kolom High, Low, Close."""
    high = df["high"]
    low = df["low"]
    close_prev = df["close"].shift(1)
    tr = pd.concat([
        high - low,
        (high - close_prev).abs(),
        (low - close_prev).abs(),
    ], axis=1).max(axis=1)
    return tr.ewm(com=period - 1, min_periods=period).mean()


def calculate_dmi_adx(
    df: pd.DataFrame,
    period: int = 14,
) -> tuple[pd.Series, pd.Series, pd.Series]:
    """
    Hitung Wilder's DMI (+DI, -DI) dan ADX.
    +DI vs -DI menentukan arah tren; ADX menentukan kekuatan tren.
    """
    high = df["high"].astype(float)
    low = df["low"].astype(float)
    close = df["close"].astype(float)
    prev_close = close.shift(1)

    up_move = high - high.shift(1)
    down_move = low.shift(1) - low

    plus_dm = pd.Series(
        np.where((up_move > down_move) & (up_move > 0), up_move, 0.0),
        index=df.index,
        dtype=float,
    )
    minus_dm = pd.Series(
        np.where((down_move > up_move) & (down_move > 0), down_move, 0.0),
        index=df.index,
        dtype=float,
    )

    tr = pd.concat([
        high - low,
        (high - prev_close).abs(),
        (low - prev_close).abs(),
    ], axis=1).max(axis=1)

    alpha = 1.0 / period
    smooth_tr = tr.ewm(alpha=alpha, adjust=False, min_periods=period).mean()
    smooth_plus_dm = plus_dm.ewm(alpha=alpha, adjust=False, min_periods=period).mean()
    smooth_minus_dm = minus_dm.ewm(alpha=alpha, adjust=False, min_periods=period).mean()

    valid_tr = smooth_tr.notna() & (smooth_tr > 0)
    plus_di = pd.Series(np.nan, index=df.index, dtype=float)
    minus_di = pd.Series(np.nan, index=df.index, dtype=float)
    plus_di[valid_tr] = 100.0 * smooth_plus_dm[valid_tr] / smooth_tr[valid_tr]
    minus_di[valid_tr] = 100.0 * smooth_minus_dm[valid_tr] / smooth_tr[valid_tr]
    zero_tr = smooth_tr.notna() & (smooth_tr == 0)
    plus_di[zero_tr] = 0.0
    minus_di[zero_tr] = 0.0

    di_sum = plus_di + minus_di
    dx = pd.Series(np.nan, index=df.index, dtype=float)
    valid_sum = di_sum.notna() & (di_sum > 0)
    dx[valid_sum] = 100.0 * (plus_di[valid_sum] - minus_di[valid_sum]).abs() / di_sum[valid_sum]
    zero_sum = di_sum.notna() & (di_sum == 0)
    dx[zero_sum] = 0.0

    adx = dx.ewm(alpha=alpha, adjust=False, min_periods=period).mean()
    return plus_di, minus_di, adx


def classify_trend_regime(
    adx: Optional[float],
    plus_di: Optional[float],
    minus_di: Optional[float],
    adx_rising: Optional[bool],
    adx_threshold: float = 25.0,
) -> TrendRegime:
    """
    Klasifikasi regime tren dari DMI/ADX:
    - ADX < threshold → SIDEWAYS (tren tidak kuat, oscillator efektif)
    - ADX >= threshold & ADX naik → STRONG_UPTREND / STRONG_DOWNTREND
    - ADX >= threshold & ADX datar/turun → EXHAUSTING_UPTREND / EXHAUSTING_DOWNTREND
    """
    if adx is None or plus_di is None or minus_di is None:
        return TrendRegime.UNKNOWN
    if adx < adx_threshold:
        return TrendRegime.SIDEWAYS

    rising = bool(adx_rising) if adx_rising is not None else True
    if plus_di >= minus_di:
        return TrendRegime.STRONG_UPTREND if rising else TrendRegime.EXHAUSTING_UPTREND
    return TrendRegime.STRONG_DOWNTREND if rising else TrendRegime.EXHAUSTING_DOWNTREND


def calculate_bollinger_bands(
    closes: pd.Series,
    period: int = 20,
    num_std: float = 2.0,
) -> tuple[pd.Series, pd.Series, pd.Series, pd.Series, pd.Series]:
    """
    Hitung Bollinger Bands: (upper, middle, lower, width, pct_b).
    width = (upper - lower) / middle; pct_b = (close - lower) / (upper - lower).
    """
    middle = closes.rolling(window=period, min_periods=period).mean()
    std = closes.rolling(window=period, min_periods=period).std(ddof=0)
    upper = middle + num_std * std
    lower = middle - num_std * std

    band_range = upper - lower
    width = pd.Series(np.nan, index=closes.index, dtype=float)
    valid_mid = middle.notna() & (middle != 0)
    width[valid_mid] = band_range[valid_mid] / middle[valid_mid]

    pct_b = pd.Series(np.nan, index=closes.index, dtype=float)
    valid_range = band_range.notna() & (band_range > 0)
    pct_b[valid_range] = (closes[valid_range] - lower[valid_range]) / band_range[valid_range]
    flat_range = band_range.notna() & (band_range == 0)
    pct_b[flat_range] = 0.5

    return upper, middle, lower, width, pct_b


def calculate_stoch_rsi(
    closes: pd.Series,
    rsi_period: int = 14,
    stoch_period: int = 14,
    k_smooth: int = 3,
    d_smooth: int = 3,
) -> tuple[pd.Series, pd.Series]:
    """
    Hitung Stochastic RSI (%K, %D) dalam skala 0-100.
    Lebih responsif daripada RSI standar saat tren mulai habis/sideways.
    """
    rsi = calculate_rsi(closes, rsi_period)
    rsi_min = rsi.rolling(window=stoch_period, min_periods=stoch_period).min()
    rsi_max = rsi.rolling(window=stoch_period, min_periods=stoch_period).max()
    denom = rsi_max - rsi_min

    raw = pd.Series(np.nan, index=closes.index, dtype=float)
    valid = rsi.notna() & rsi_min.notna() & rsi_max.notna()
    pos_denom = valid & (denom > 0)
    zero_denom = valid & (denom == 0)
    raw[pos_denom] = (rsi[pos_denom] - rsi_min[pos_denom]) / denom[pos_denom] * 100.0
    raw[zero_denom] = 50.0

    k_line = raw.rolling(window=k_smooth, min_periods=k_smooth).mean()
    d_line = k_line.rolling(window=d_smooth, min_periods=d_smooth).mean()
    return k_line, d_line


def detect_rsi_divergence(
    closes: pd.Series,
    rsi: pd.Series,
    lookback: int = 25,
    pivot_window: int = 2,
    min_rsi_diff: float = 2.0,
) -> RSIDivergence:
    """
    Deteksi divergensi harga vs RSI menggunakan pivot lokal pada jendela `lookback`:
    - BULLISH: harga membuat lower low, RSI membuat higher low.
    - BEARISH: harga membuat higher high, RSI membuat lower high.
    """
    paired = pd.DataFrame({"close": closes, "rsi": rsi}).dropna().tail(lookback)
    n = len(paired)
    if n < pivot_window * 2 + 3:
        return RSIDivergence.NONE

    c_vals = paired["close"].to_numpy(dtype=float)
    r_vals = paired["rsi"].to_numpy(dtype=float)

    low_pivots: list[int] = []
    high_pivots: list[int] = []
    for i in range(pivot_window, n - pivot_window):
        window_slice = c_vals[i - pivot_window : i + pivot_window + 1]
        if c_vals[i] <= float(window_slice.min()):
            low_pivots.append(i)
        if c_vals[i] >= float(window_slice.max()):
            high_pivots.append(i)

    # Pertimbangkan juga bar terakhir sebagai potensi ekstrem terbaru
    recent_cutoff = max(0, n - 6)

    if len(low_pivots) >= 2:
        p1, p2 = low_pivots[-2], low_pivots[-1]
        if p2 >= recent_cutoff and c_vals[p2] < c_vals[p1] and r_vals[p2] > r_vals[p1] + min_rsi_diff:
            return RSIDivergence.BULLISH

    if len(high_pivots) >= 2:
        p1, p2 = high_pivots[-2], high_pivots[-1]
        if p2 >= recent_cutoff and c_vals[p2] > c_vals[p1] and r_vals[p2] < r_vals[p1] - min_rsi_diff:
            return RSIDivergence.BEARISH

    return RSIDivergence.NONE


def compute_technical_snapshot(
    instrument_id: str,
    df: pd.DataFrame,
    as_of: date | None = None,
) -> TechnicalSnapshot:
    """
    Hitung semua technical indicators dari DataFrame OHLCV.
    df harus memiliki kolom: session_date, open, high, low, close, adj_close, volume.
    df harus diurutkan ascending berdasarkan session_date.
    """
    snap = TechnicalSnapshot(
        as_of=as_of or (df["session_date"].max() if len(df) > 0 else date.today()),
        instrument_id=instrument_id,
        bars_available=len(df),
    )

    if len(df) < 20:
        snap.missing_indicators = ["insufficient_data"]
        return snap

    snap.sufficient_data = True
    df = df.sort_values("session_date").copy()
    closes = df["close"].astype(float)
    volumes = df["volume"].astype(float)

    # Moving averages
    if len(df) >= 20:
        snap.sma_20 = float(closes.tail(20).mean())
        snap.ema_20 = float(closes.ewm(span=20, min_periods=20).mean().iloc[-1])
        snap.above_sma_20 = float(closes.iloc[-1]) > snap.sma_20
    else:
        snap.missing_indicators.append("sma_20")

    if len(df) >= 50:
        snap.sma_50 = float(closes.tail(50).mean())
        snap.ema_50 = float(closes.ewm(span=50, min_periods=50).mean().iloc[-1])
        snap.above_sma_50 = float(closes.iloc[-1]) > snap.sma_50
    else:
        snap.missing_indicators.append("sma_50")

    if len(df) >= 200:
        snap.sma_200 = float(closes.tail(200).mean())
        snap.above_sma_200 = float(closes.iloc[-1]) > snap.sma_200
        if snap.sma_50 is not None:
            snap.golden_cross = snap.sma_50 > snap.sma_200
            snap.death_cross = snap.sma_50 < snap.sma_200
    else:
        snap.missing_indicators.append("sma_200")

    # RSI + batas 50 + divergensi
    if len(df) >= 28:
        rsi_series = calculate_rsi(closes, 14)
        snap.rsi_14 = float(rsi_series.iloc[-1]) if not pd.isna(rsi_series.iloc[-1]) else None
        if snap.rsi_14 is not None:
            snap.rsi_above_50 = snap.rsi_14 > 50.0
        snap.rsi_divergence = detect_rsi_divergence(closes, rsi_series)
    else:
        snap.missing_indicators.append("rsi_14")

    # Stochastic RSI (butuh 14 RSI + 14 stoch + smoothing)
    if len(df) >= 34:
        stoch_k, stoch_d = calculate_stoch_rsi(closes)
        snap.stoch_rsi_k = float(stoch_k.iloc[-1]) if not pd.isna(stoch_k.iloc[-1]) else None
        snap.stoch_rsi_d = float(stoch_d.iloc[-1]) if not pd.isna(stoch_d.iloc[-1]) else None
    else:
        snap.missing_indicators.append("stoch_rsi")

    # Bollinger Bands + Squeeze
    if len(df) >= 20:
        bb_upper, bb_mid, bb_lower, bb_width, bb_pct_b = calculate_bollinger_bands(closes, 20, 2.0)
        snap.bb_upper = float(bb_upper.iloc[-1]) if not pd.isna(bb_upper.iloc[-1]) else None
        snap.bb_middle = float(bb_mid.iloc[-1]) if not pd.isna(bb_mid.iloc[-1]) else None
        snap.bb_lower = float(bb_lower.iloc[-1]) if not pd.isna(bb_lower.iloc[-1]) else None
        snap.bb_width = float(bb_width.iloc[-1]) if not pd.isna(bb_width.iloc[-1]) else None
        snap.bb_pct_b = float(bb_pct_b.iloc[-1]) if not pd.isna(bb_pct_b.iloc[-1]) else None
        valid_widths = bb_width.dropna().tail(60)
        if snap.bb_width is not None and len(valid_widths) >= 20:
            squeeze_cutoff = float(valid_widths.quantile(0.20))
            snap.bb_squeeze = snap.bb_width <= squeeze_cutoff
    else:
        snap.missing_indicators.append("bollinger_bands")

    # DMI / ADX + Trend Regime
    if len(df) >= 28 and "high" in df.columns and "low" in df.columns:
        plus_di, minus_di, adx_series = calculate_dmi_adx(df, 14)
        snap.plus_di_14 = float(plus_di.iloc[-1]) if not pd.isna(plus_di.iloc[-1]) else None
        snap.minus_di_14 = float(minus_di.iloc[-1]) if not pd.isna(minus_di.iloc[-1]) else None
        snap.adx_14 = float(adx_series.iloc[-1]) if not pd.isna(adx_series.iloc[-1]) else None
        valid_adx = adx_series.dropna()
        if len(valid_adx) >= 4:
            cur_adx = float(valid_adx.iloc[-1])
            prev_adx = float(valid_adx.iloc[-4])
            snap.adx_rising = (cur_adx > prev_adx + 0.1) or (cur_adx >= 50.0 and cur_adx >= prev_adx - 0.1)
        elif len(valid_adx) >= 2:
            cur_adx = float(valid_adx.iloc[-1])
            prev_adx = float(valid_adx.iloc[-2])
            snap.adx_rising = (cur_adx > prev_adx) or (cur_adx >= 50.0 and cur_adx >= prev_adx - 0.1)
        snap.trend_regime = classify_trend_regime(
            adx=snap.adx_14,
            plus_di=snap.plus_di_14,
            minus_di=snap.minus_di_14,
            adx_rising=snap.adx_rising,
        )
    else:
        snap.missing_indicators.append("dmi_adx")

    # MACD
    if len(df) >= 35:
        macd_line, signal_line, histogram = calculate_macd(closes)
        snap.macd = float(macd_line.iloc[-1]) if not pd.isna(macd_line.iloc[-1]) else None
        snap.macd_signal = float(signal_line.iloc[-1]) if not pd.isna(signal_line.iloc[-1]) else None
        snap.macd_hist = float(histogram.iloc[-1]) if not pd.isna(histogram.iloc[-1]) else None
    else:
        snap.missing_indicators.append("macd")

    # ATR
    if len(df) >= 28 and "high" in df.columns and "low" in df.columns:
        atr_series = calculate_atr(df, 14)
        snap.atr_14 = float(atr_series.iloc[-1]) if not pd.isna(atr_series.iloc[-1]) else None
    else:
        snap.missing_indicators.append("atr_14")

    # Realized volatility
    log_returns = np.log(closes / closes.shift(1)).dropna()
    if len(log_returns) >= 20:
        snap.realized_vol_20 = float(log_returns.tail(20).std() * np.sqrt(252))
    if len(log_returns) >= 60:
        snap.realized_vol_60 = float(log_returns.tail(60).std() * np.sqrt(252))

    # 52-week stats
    days_252 = df.tail(252)
    if len(days_252) >= 20:
        snap.high_52w = float(days_252["high"].max())
        snap.low_52w = float(days_252["low"].min())
        last_close = float(closes.iloc[-1])
        if snap.high_52w > 0:
            snap.pct_from_52w_high = (last_close - snap.high_52w) / snap.high_52w
        if snap.low_52w > 0:
            snap.pct_from_52w_low = (last_close - snap.low_52w) / snap.low_52w
        close_range = snap.high_52w - snap.low_52w
        if close_range > 0:
            snap.percentile_52w = (last_close - snap.low_52w) / close_range

    # Returns
    last = float(closes.iloc[-1])
    if len(closes) >= 2:
        snap.return_1d = (last / float(closes.iloc[-2]) - 1)
    if len(closes) >= 6:
        snap.return_5d = (last / float(closes.iloc[-6]) - 1)
    if len(closes) >= 21:
        snap.return_20d = (last / float(closes.iloc[-21]) - 1)
    if len(closes) >= 61:
        snap.return_60d = (last / float(closes.iloc[-61]) - 1)

    # Volume ratio
    if len(volumes) >= 20 and volumes.tail(20).mean() > 0:
        snap.avg_volume_20 = float(volumes.tail(20).mean())
        snap.volume_ratio_20 = float(volumes.iloc[-1]) / snap.avg_volume_20

    return snap
