/**
 * Deterministic client-side indicator series untuk overlay & sub-pane chart.
 * Rumus diselaraskan dengan services/api/app/analytics/technical.py (Wilder smoothing).
 */
import type { PriceBar } from "@/lib/api";

export type ChartTime = `${number}-${number}-${number}`;

export interface LinePoint {
  time: ChartTime;
  value: number;
}

function toTime(dateStr: string): ChartTime {
  return dateStr.slice(0, 10) as ChartTime;
}

function getClose(b: PriceBar): number {
  return b.adj_close ?? b.close;
}

export function computeSMA(bars: PriceBar[], period: number): LinePoint[] {
  const out: LinePoint[] = [];
  if (bars.length < period) return out;
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += getClose(bars[i]);
    if (i >= period) sum -= getClose(bars[i - period]);
    if (i >= period - 1) {
      out.push({ time: toTime(bars[i].session_date), value: sum / period });
    }
  }
  return out;
}

export function computeBollingerBands(
  bars: PriceBar[],
  period = 20,
  numStd = 2
): { upper: LinePoint[]; middle: LinePoint[]; lower: LinePoint[] } {
  const upper: LinePoint[] = [];
  const middle: LinePoint[] = [];
  const lower: LinePoint[] = [];
  if (bars.length < period) return { upper, middle, lower };

  const closes = bars.map(getClose);
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sqSum += d * d;
    }
    const std = Math.sqrt(sqSum / period);
    const time = toTime(bars[i].session_date);
    middle.push({ time, value: mean });
    upper.push({ time, value: mean + numStd * std });
    lower.push({ time, value: mean - numStd * std });
  }
  return { upper, middle, lower };
}

export function computeDmiAdx(
  bars: PriceBar[],
  period = 14
): { plusDi: LinePoint[]; minusDi: LinePoint[]; adx: LinePoint[] } {
  const plusDi: LinePoint[] = [];
  const minusDi: LinePoint[] = [];
  const adx: LinePoint[] = [];
  if (bars.length < period + 2) return { plusDi, minusDi, adx };

  const alpha = 1 / period;
  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  let smoothAdx = 0;
  let dxCount = 0;

  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const high = cur.high ?? cur.close;
    const low = cur.low ?? cur.close;
    const prevHigh = prev.high ?? prev.close;
    const prevLow = prev.low ?? prev.close;
    const prevClose = prev.close;

    const upMove = high - prevHigh;
    const downMove = prevLow - low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));

    if (i === 1) {
      smoothTr = tr;
      smoothPlusDm = plusDm;
      smoothMinusDm = minusDm;
    } else {
      smoothTr = (1 - alpha) * smoothTr + alpha * tr;
      smoothPlusDm = (1 - alpha) * smoothPlusDm + alpha * plusDm;
      smoothMinusDm = (1 - alpha) * smoothMinusDm + alpha * minusDm;
    }

    if (i >= period) {
      const pDi = smoothTr > 0 ? (100 * smoothPlusDm) / smoothTr : 0;
      const mDi = smoothTr > 0 ? (100 * smoothMinusDm) / smoothTr : 0;
      const time = toTime(cur.session_date);
      plusDi.push({ time, value: pDi });
      minusDi.push({ time, value: mDi });

      const diSum = pDi + mDi;
      const dx = diSum > 0 ? (100 * Math.abs(pDi - mDi)) / diSum : 0;
      dxCount += 1;
      if (dxCount === 1) {
        smoothAdx = dx;
      } else {
        smoothAdx = (1 - alpha) * smoothAdx + alpha * dx;
      }
      if (dxCount >= period) {
        adx.push({ time, value: smoothAdx });
      }
    }
  }

  return { plusDi, minusDi, adx };
}

export function computeRsi(bars: PriceBar[], period = 14): LinePoint[] {
  const out: LinePoint[] = [];
  if (bars.length < period + 1) return out;

  const closes = bars.map(getClose);
  const alpha = 1 / period;
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    if (i === 1) {
      avgGain = gain;
      avgLoss = loss;
    } else {
      avgGain = (1 - alpha) * avgGain + alpha * gain;
      avgLoss = (1 - alpha) * avgLoss + alpha * loss;
    }

    if (i >= period) {
      let val: number;
      if (avgLoss === 0 && avgGain === 0) {
        val = 50;
      } else if (avgLoss === 0) {
        val = 100;
      } else if (avgGain === 0) {
        val = 0;
      } else {
        const rs = avgGain / avgLoss;
        val = 100 - 100 / (1 + rs);
      }
      out.push({ time: toTime(bars[i].session_date), value: val });
    }
  }
  return out;
}

export function computeStochRsi(
  bars: PriceBar[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: LinePoint[]; d: LinePoint[] } {
  const rsiPts = computeRsi(bars, rsiPeriod);
  const kOut: LinePoint[] = [];
  const dOut: LinePoint[] = [];
  if (rsiPts.length < stochPeriod + kSmooth) return { k: kOut, d: dOut };

  const raw: { time: ChartTime; value: number }[] = [];
  for (let i = stochPeriod - 1; i < rsiPts.length; i++) {
    let minV = Infinity;
    let maxV = -Infinity;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      if (rsiPts[j].value < minV) minV = rsiPts[j].value;
      if (rsiPts[j].value > maxV) maxV = rsiPts[j].value;
    }
    const denom = maxV - minV;
    const v = denom > 0 ? ((rsiPts[i].value - minV) / denom) * 100 : 50;
    raw.push({ time: rsiPts[i].time, value: v });
  }

  for (let i = kSmooth - 1; i < raw.length; i++) {
    let sum = 0;
    for (let j = i - kSmooth + 1; j <= i; j++) sum += raw[j].value;
    kOut.push({ time: raw[i].time, value: sum / kSmooth });
  }

  for (let i = dSmooth - 1; i < kOut.length; i++) {
    let sum = 0;
    for (let j = i - dSmooth + 1; j <= i; j++) sum += kOut[j].value;
    dOut.push({ time: kOut[i].time, value: sum / dSmooth });
  }

  return { k: kOut, d: dOut };
}
