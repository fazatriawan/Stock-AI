"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type MouseEventParams,
} from "lightweight-charts";
import { ExternalLink } from "lucide-react";
import type { PriceBar } from "@/lib/api";
import { getGoogleFinanceUrl } from "@/lib/utils";
import {
  type LinePoint,
  computeBollingerBands,
  computeDmiAdx,
  computeRsi,
  computeSMA,
  computeStochRsi,
} from "@/lib/indicators";

interface Props {
  bars: PriceBar[];
  symbol: string;
  exchange?: string | null;
  currency?: string | null;
  chartType?: "area" | "candlestick";
}

const priceFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });

function formatValue(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? priceFormat.format(value) : "—";
}

function formatVolume(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toLocaleString("id-ID");
}

function prepareHud(bars: PriceBar[]) {
  const bb = computeBollingerBands(bars, 20, 2);
  const dmi = computeDmiAdx(bars, 14);
  const stoch = computeStochRsi(bars, 14, 14, 3, 3);
  const series = {
    sma20: computeSMA(bars, 20), sma50: computeSMA(bars, 50),
    bb, dmi, stoch, rsi: computeRsi(bars, 14),
  };
  const lines: Record<string, LinePoint[]> = {
    "SMA 20": series.sma20, "SMA 50": series.sma50,
    "BB atas": bb.upper, "BB tengah": bb.middle, "BB bawah": bb.lower,
    ADX: dmi.adx, "+DI": dmi.plusDi, "−DI": dmi.minusDi, RSI: series.rsi,
    "Stoch RSI %K": stoch.k, "Stoch RSI %D": stoch.d,
  };
  const rows = new Map(bars.map(bar => [
    bar.session_date.slice(0, 10), { bar, values: new Map<string, number>() },
  ]));
  for (const [label, points] of Object.entries(lines)) {
    for (const point of points) rows.get(point.time)?.values.set(label, point.value);
  }
  return { series, rows, labels: Object.keys(lines) };
}

export function PriceChart({ bars, symbol, exchange, currency, chartType = "area" }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);

  const hud = useMemo(() => prepareHud(bars), [bars]);
  const [cursor, setCursor] = useState<{ date: string; symbol: string; data: typeof hud } | null>(null);
  const hovered = cursor?.symbol === symbol && cursor.data === hud ? hud.rows.get(cursor.date) : undefined;
  const row = hovered ?? hud.rows.get(bars.at(-1)?.session_date.slice(0, 10) ?? "");

  const [showMA, setShowMA] = useState(true);
  const [showBB, setShowBB] = useState(false);
  const [showDmi, setShowDmi] = useState(false);
  const [showRsi, setShowRsi] = useState(false);
  const [showStochRsi, setShowStochRsi] = useState(false);
  const [showVolume, setShowVolume] = useState(true);

  const isPurbayaPreset = showMA && showBB && showDmi && showRsi;

  function applyPurbayaPreset() {
    if (isPurbayaPreset) {
      setShowMA(true);
      setShowBB(false);
      setShowDmi(false);
      setShowRsi(false);
      setShowStochRsi(false);
    } else {
      setShowMA(true);
      setShowBB(true);
      setShowDmi(true);
      setShowRsi(true);
      setShowStochRsi(false);
    }
  }

  const activeSubPanes = Number(showDmi) + Number(showRsi) + Number(showStochRsi);
  const chartHeight = 320 + activeSubPanes * 125;

  useEffect(() => {
    if (!containerRef.current || bars.length === 0) return;

    const chart = createChart(containerRef.current, {
      height: chartHeight,
      layout: {
        background: { color: "transparent" },
        textColor: "#9ca3af",
        fontFamily: "ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#1f2937" },
        horzLines: { color: "#1f2937" },
      },
      crosshair: {
        vertLine: { color: "#4b5563", width: 1 },
        horzLine: { color: "#4b5563", width: 1 },
      },
      rightPriceScale: {
        borderColor: "#1f2937",
      },
      timeScale: {
        borderColor: "#1f2937",
        timeVisible: false,
      },
      handleScroll: true,
      handleScale: true,
    });

    chartRef.current = chart;

    // Pane 0: Harga utama
    if (chartType === "candlestick") {
      const series = chart.addSeries(CandlestickSeries, {
        upColor: "#10b981",
        downColor: "#ef4444",
        borderUpColor: "#10b981",
        borderDownColor: "#ef4444",
        wickUpColor: "#10b981",
        wickDownColor: "#ef4444",
      });
      const data = bars
        .filter((b) => b.open != null && b.high != null && b.low != null)
        .map((b) => ({
          time: b.session_date.slice(0, 10) as `${number}-${number}-${number}`,
          open: b.open!,
          high: b.high!,
          low: b.low!,
          close: b.close,
        }));
      series.setData(data);
    } else {
      const series = chart.addSeries(AreaSeries, {
        lineColor: "#3b82f6",
        topColor: "rgba(59,130,246,0.25)",
        bottomColor: "rgba(59,130,246,0.02)",
        lineWidth: 2,
        priceLineVisible: true,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
        crosshairMarkerRadius: 4,
      });
      const data = bars.map((b) => ({
        time: b.session_date.slice(0, 10) as `${number}-${number}-${number}`,
        value: b.adj_close ?? b.close,
      }));
      series.setData(data);
    }

    // Volume histogram (overlaid on main pane, separate price scale)
    if (showVolume) {
      const hasVolume = bars.some(b => b.volume != null && b.volume > 0);
      if (hasVolume) {
        const volSeries = chart.addSeries(HistogramSeries, {
          color: "rgba(100,116,139,0.35)",
          priceFormat: { type: "volume" },
          priceScaleId: "volume",
        });
        chart.priceScale("volume").applyOptions({
          scaleMargins: { top: 0.75, bottom: 0 },
          visible: false,
        });
        const volData = bars
          .filter(b => b.volume != null)
          .map(b => ({
            time: b.session_date.slice(0, 10) as `${number}-${number}-${number}`,
            value: b.volume!,
            color: b.close >= (b.open ?? b.close) ? "rgba(16,185,129,0.25)" : "rgba(239,68,68,0.25)",
          }));
        volSeries.setData(volData);
      }
    }

    // Overlay SMA 20 & SMA 50
    if (showMA) {
      const sma20 = hud.series.sma20;
      if (sma20.length > 0) {
        const s20 = chart.addSeries(LineSeries, {
          color: "#f59e0b",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s20.setData(sma20);
      }
      const sma50 = hud.series.sma50;
      if (sma50.length > 0) {
        const s50 = chart.addSeries(LineSeries, {
          color: "#38bdf8",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s50.setData(sma50);
      }
    }

    // Overlay Bollinger Bands (20, 2)
    if (showBB) {
      const bb = hud.series.bb;
      if (bb.upper.length > 0) {
        const u = chart.addSeries(LineSeries, {
          color: "rgba(168, 85, 247, 0.75)",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        u.setData(bb.upper);

        const m = chart.addSeries(LineSeries, {
          color: "rgba(168, 85, 247, 0.45)",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        m.setData(bb.middle);

        const l = chart.addSeries(LineSeries, {
          color: "rgba(168, 85, 247, 0.75)",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        l.setData(bb.lower);
      }
    }

    let nextPane = 1;

    // Sub-pane DMI / ADX
    if (showDmi) {
      const dmi = hud.series.dmi;
      if (dmi.plusDi.length > 0) {
        const paneIdx = nextPane++;
        const pLine = chart.addSeries(
          LineSeries,
          { color: "#10b981", lineWidth: 1, priceLineVisible: false, lastValueVisible: true },
          paneIdx
        );
        pLine.setData(dmi.plusDi);

        const mLine = chart.addSeries(
          LineSeries,
          { color: "#ef4444", lineWidth: 1, priceLineVisible: false, lastValueVisible: true },
          paneIdx
        );
        mLine.setData(dmi.minusDi);

        if (dmi.adx.length > 0) {
          const adxLine = chart.addSeries(
            LineSeries,
            { color: "#f59e0b", lineWidth: 2, priceLineVisible: false, lastValueVisible: true },
            paneIdx
          );
          adxLine.setData(dmi.adx);
          adxLine.createPriceLine({
            price: 25,
            color: "#6b7280",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: "ADX 25",
          });
        }
      }
    }

    // Sub-pane RSI 14
    if (showRsi) {
      const rsi = hud.series.rsi;
      if (rsi.length > 0) {
        const paneIdx = nextPane++;
        const rsiLine = chart.addSeries(
          LineSeries,
          { color: "#a855f7", lineWidth: 2, priceLineVisible: false, lastValueVisible: true },
          paneIdx
        );
        rsiLine.setData(rsi);
        rsiLine.createPriceLine({
          price: 70,
          color: "rgba(239, 68, 68, 0.6)",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: "70",
        });
        rsiLine.createPriceLine({
          price: 50,
          color: "rgba(156, 163, 175, 0.5)",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: "50",
        });
        rsiLine.createPriceLine({
          price: 30,
          color: "rgba(16, 185, 129, 0.6)",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: "30",
        });
      }
    }

    // Sub-pane Stochastic RSI
    if (showStochRsi) {
      const stoch = hud.series.stoch;
      if (stoch.k.length > 0) {
        const paneIdx = nextPane++;
        const kLine = chart.addSeries(
          LineSeries,
          { color: "#06b6d4", lineWidth: 2, priceLineVisible: false, lastValueVisible: true },
          paneIdx
        );
        kLine.setData(stoch.k);
        kLine.createPriceLine({
          price: 80,
          color: "rgba(239, 68, 68, 0.5)",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: "80",
        });
        kLine.createPriceLine({
          price: 20,
          color: "rgba(16, 185, 129, 0.5)",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: "20",
        });

        if (stoch.d.length > 0) {
          const dLine = chart.addSeries(
            LineSeries,
            { color: "#f97316", lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          dLine.setData(stoch.d);
        }
      }
    }

    chart.timeScale().fitContent();

    function handleCrosshair({ point, time }: MouseEventParams) {
      let date: string | undefined;
      if (point && time != null) {
        if (typeof time === "string") date = time.slice(0, 10);
        else if (typeof time === "number") date = new Date(time * 1000).toISOString().slice(0, 10);
        else date = [time.year, String(time.month).padStart(2, "0"), String(time.day).padStart(2, "0")].join("-");
      }
      if (!date || !hud.rows.has(date)) {
        setCursor(null);
        return;
      }
      const session = date;
      setCursor(prev => prev?.date === session && prev.data === hud && prev.symbol === symbol
        ? prev : { date: session, symbol, data: hud });
    }
    chart.subscribeCrosshairMove(handleCrosshair);

    function handleResize() {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    }
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.unsubscribeCrosshairMove(handleCrosshair);
      setCursor(null);
      chart.remove();
      chartRef.current = null;
    };
  }, [bars, hud, chartType, symbol, showMA, showBB, showDmi, showRsi, showStochRsi, showVolume, chartHeight]);

  if (bars.length === 0) {
    return (
      <div className="h-[260px] flex items-center justify-center text-xs text-slate-300 border border-gray-800 rounded-lg">
        Tidak ada data harga tersimpan — klik Refresh Data untuk mengambil dari provider.
      </div>
    );
  }

  const toggleClass = (active: boolean) =>
    `px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
      active
        ? "bg-blue-600/25 border-blue-500/60 text-blue-200"
        : "bg-gray-900/60 border-gray-800 text-gray-400 hover:text-gray-200"
    }`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={applyPurbayaPreset}
            className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
              isPurbayaPreset
                ? "bg-emerald-600/25 border-emerald-500/60 text-emerald-200"
                : "bg-gray-900/60 border-emerald-800/60 text-emerald-300 hover:bg-emerald-950/50"
            }`}
            title="Aktifkan 4 indikator inti Purbaya: MA + Bollinger + DMI/ADX + RSI"
          >
            Racikan Purbaya
          </button>
          <button type="button" onClick={() => setShowMA((v) => !v)} className={toggleClass(showMA)}>
            MA 20/50
          </button>
          <button type="button" onClick={() => setShowBB((v) => !v)} className={toggleClass(showBB)}>
            Bollinger
          </button>
          <button type="button" onClick={() => setShowDmi((v) => !v)} className={toggleClass(showDmi)}>
            DMI/ADX
          </button>
          <button type="button" onClick={() => setShowRsi((v) => !v)} className={toggleClass(showRsi)}>
            RSI 14
          </button>
          <button type="button" onClick={() => setShowStochRsi((v) => !v)} className={toggleClass(showStochRsi)}>
            Stoch RSI
          </button>
          <button type="button" onClick={() => setShowVolume((v) => !v)} className={toggleClass(showVolume)}>
            Volume
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <a
            href={getGoogleFinanceUrl(symbol, exchange)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-gray-800 bg-gray-900/60 text-blue-300 hover:text-blue-200 hover:border-blue-700/60 transition-colors"
            title={`Buka ${symbol} di Google Finance (tab baru)`}
          >
            Google Finance
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="https://purbayasadewa.id/idx/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-gray-800 bg-gray-900/60 text-slate-300 hover:text-white hover:border-gray-700 transition-colors"
            title="Buka chart IDX di PurbayaSadewa.id (tab baru)"
          >
            PurbayaSadewa.id
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {row && (
        <section aria-label="Data sesi grafik" className="space-y-2 rounded-lg border border-slate-700/60 bg-slate-900/60 px-3 py-2 text-xs tabular-nums">
          <header className="flex flex-wrap items-baseline gap-x-3 text-slate-300">
            <strong className="text-white">{symbol}</strong>
            <span>{hovered ? "Sesi kursor" : "Sesi terakhir"} · <time>{row.bar.session_date.slice(0, 10)}</time></span>
            <span>{row.bar.provider}</span>
          </header>
          <dl className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries({ O: row.bar.open, H: row.bar.high, L: row.bar.low, C: row.bar.close,
              ...(chartType === "area" && row.bar.adj_close != null && row.bar.adj_close !== row.bar.close
                ? { "C adj": row.bar.adj_close } : {}),
            }).map(([label, value]) => (
              <div key={label} className="flex gap-1">
                <dt className="text-slate-400">{label}</dt>
                <dd>{formatValue(value)}{value != null && currency ? <span className="text-slate-500 ml-0.5">{currency}</span> : null}</dd>
              </div>
            ))}
            <div className="flex gap-1">
              <dt className="text-slate-400">Vol</dt>
              <dd>{formatVolume(row.bar.volume)}</dd>
            </div>
          </dl>
          <dl className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-700/60 pt-2">
            {hud.labels.map(label => (
              <div key={label} className="flex gap-1"><dt className="text-slate-400">{label}</dt><dd>{formatValue(row.values.get(label))}</dd></div>
            ))}
          </dl>
        </section>
      )}

      <div
        ref={containerRef}
        style={{ height: `${chartHeight}px` }}
        className="w-full rounded-lg overflow-hidden border border-gray-800/60"
      />
    </div>
  );
}
