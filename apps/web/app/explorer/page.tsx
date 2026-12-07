"use client";

import { useEffect, useRef, useState } from "react";
import { Search, DatabaseZap, RefreshCw, Download, TrendingUp, TrendingDown } from "lucide-react";
import { api, type StockOverview, type Recommendation, type InstrumentFreshness, type StockRefreshResult, type Instrument, type PriceBar } from "@/lib/api";
import { StockOverviewCard } from "@/components/stock/StockOverviewCard";
import { RecommendationCard } from "@/components/stock/RecommendationCard";
import { TechnicalCard } from "@/components/stock/TechnicalCard";
import { FundamentalCard } from "@/components/stock/FundamentalCard";
import { PriceChart } from "@/components/stock/PriceChart";

const QUICK_PICKS = [
  { sym: "BBCA", label: "BBCA" },
  { sym: "BBRI", label: "BBRI" },
  { sym: "BMRI", label: "BMRI" },
  { sym: "TLKM", label: "TLKM" },
  { sym: "AAPL", label: "AAPL" },
  { sym: "MSFT", label: "MSFT" },
  { sym: "NVDA", label: "NVDA" },
  { sym: "VOO", label: "VOO ETF" },
  { sym: "VT", label: "VT ETF" },
];

function fmtPrice(n: number | null | undefined, currency?: string | null) {
  if (n == null) return "—";
  const locale = currency === "IDR" ? "id-ID" : "en-US";
  const opts: Intl.NumberFormatOptions = currency
    ? { style: "currency", currency, maximumFractionDigits: currency === "IDR" ? 0 : 2 }
    : { maximumFractionDigits: 4 };
  return new Intl.NumberFormat(locale, opts).format(n);
}

function fmtDate(d: string | null | undefined) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(d));
}

function AssetHeader({ overview, priceRange, onRangeChange, chartType, onChartTypeChange }: {
  overview: StockOverview;
  priceRange: string;
  onRangeChange: (r: "1m" | "3m" | "6m" | "1y" | "2y" | "5y") => void;
  chartType: "area" | "candlestick";
  onChartTypeChange: (t: "area" | "candlestick") => void;
}) {
  const instr = overview.instrument;
  const price = overview.last_price;
  const change1d = overview.technical?.return_1d;
  const currency = instr.currency ?? (instr.exchange === "IDX" || instr.exchange === "BEI" ? "IDR" : "USD");
  const isUp = change1d != null ? change1d >= 0 : null;
  const changeAbs = price != null && change1d != null ? price - price / (1 + change1d) : null;

  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/60 px-4 py-3 space-y-3">
      {/* Row 1: identity + price */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xl font-bold text-white tracking-tight">
              {instr.canonical_symbol.split(":")[1] ?? instr.canonical_symbol}
            </span>
            <span className="text-xs px-1.5 py-0.5 rounded border border-blue-700/50 bg-blue-900/30 text-blue-300 font-mono">
              {instr.exchange}
            </span>
            {instr.asset_type === "ETF" && (
              <span className="text-xs px-1.5 py-0.5 rounded border border-violet-700 bg-violet-900/50 text-violet-300 font-semibold">ETF</span>
            )}
            <span className="text-xs text-slate-400">{currency}</span>
          </div>
          {instr.company_name && (
            <p className="text-sm text-slate-300 mt-0.5 truncate max-w-xs">{instr.company_name}</p>
          )}
        </div>

        <div className="text-right shrink-0">
          <p className="text-2xl font-bold tabular-nums text-white">
            {fmtPrice(price, currency)}
          </p>
          {change1d != null && (
            <p className={`flex items-center justify-end gap-1 text-sm font-medium tabular-nums ${isUp ? "text-emerald-400" : "text-red-400"}`}>
              {isUp ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
              {isUp ? "+" : ""}{(change1d * 100).toFixed(2)}%
              {changeAbs != null && (
                <span className="text-xs opacity-75">
                  ({isUp ? "+" : ""}{fmtPrice(changeAbs, currency)})
                </span>
              )}
            </p>
          )}
          {overview.price_stale && (
            <p className="text-xs text-amber-400 mt-0.5">Harga mungkin tidak terkini</p>
          )}
        </div>
      </div>

      {/* Row 2: provider info + controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-800/60 pt-2">
        <p className="text-xs text-slate-400">
          {overview.price_stale
            ? <span className="text-amber-400">Data penutupan tertinggal</span>
            : overview.last_price_date
              ? <>Penutupan <span className="text-slate-300">{fmtDate(overview.last_price_date)}</span></>
              : "Tanggal tidak diketahui"}
          {overview.price_provider && (
            <span className="ml-2 text-slate-500">· {overview.price_provider}</span>
          )}
        </p>

        {/* Period + chart type inline */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-md overflow-hidden border border-gray-700 text-[10px]">
            {(["1m", "3m", "6m", "1y", "2y", "5y"] as const).map((r) => (
              <button
                key={r}
                onClick={() => onRangeChange(r)}
                className={`px-2.5 py-1 transition-colors ${
                  priceRange === r
                    ? "bg-blue-600 text-white font-medium"
                    : "bg-transparent text-slate-300 hover:text-white"
                }`}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="flex rounded-md overflow-hidden border border-gray-700 text-[10px]">
            {(["area", "candlestick"] as const).map((t) => (
              <button
                key={t}
                onClick={() => onChartTypeChange(t)}
                className={`px-2.5 py-1 transition-colors ${
                  chartType === t
                    ? "bg-gray-700 text-white"
                    : "bg-transparent text-slate-300 hover:text-white"
                }`}
              >
                {t === "area" ? "Area" : "Candle"}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function FreshnessChip({ freshness }: { freshness: InstrumentFreshness }) {
  const q = freshness.data_quality_pct;
  const isGood = q >= 95;
  const isMid = q >= 70 && q < 95;
  const color = isGood
    ? "text-emerald-400 border-emerald-800/40 bg-emerald-950/20"
    : isMid
    ? "text-amber-400 border-amber-800/40 bg-amber-950/20"
    : "text-red-400 border-red-800/40 bg-red-950/20";
  if (q >= 100) return null;
  return (
    <div className={`inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg border ${color}`}>
      <DatabaseZap size={11} />
      <span>Kualitas data: {q}%</span>
      {freshness.last_fresh_date && (
        <span className="opacity-70">· FRESH terakhir {freshness.last_fresh_date}</span>
      )}
    </div>
  );
}

export default function ExplorerPage() {
  const [query, setQuery] = useState("");
  const [overview, setOverview] = useState<StockOverview | null>(null);
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  const [freshness, setFreshness] = useState<InstrumentFreshness | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshResult, setRefreshResult] = useState<StockRefreshResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [priceBars, setPriceBars] = useState<PriceBar[]>([]);
  const [priceRange, setPriceRange] = useState<"1m" | "3m" | "6m" | "1y" | "2y" | "5y">("1y");
  const [chartType, setChartType] = useState<"area" | "candlestick">("area");
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const [suggestions, setSuggestions] = useState<Instrument[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await api.instruments.search(query.trim(), 8);
        setSuggestions(r.results);
        setShowSuggestions(r.results.length > 0);
        setActiveSuggestion(-1);
      } catch {
        setSuggestions([]);
        setShowSuggestions(false);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query]);

  async function handleRefresh() {
    if (!overview) return;
    setRefreshing(true);
    setRefreshResult(null);
    try {
      const r = await api.stocks.refreshData(overview.instrument.canonical_symbol);
      setRefreshResult(r);
      const ov = await api.stocks.overview(overview.instrument.canonical_symbol);
      setOverview(ov);
      api.data.freshness(ov.instrument.id).then(setFreshness).catch(() => {});
    } catch {
      // non-blocking
    } finally {
      setRefreshing(false);
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setShowSuggestions(false);
    await searchTicker(query.trim());
  }

  async function searchTicker(ticker: string) {
    if (!ticker) return;
    setLoading(true);
    setError(null);
    setOverview(null);
    setRecommendation(null);
    setFreshness(null);
    setRefreshResult(null);
    setPriceBars([]);
    setChartError(null);
    setShowSuggestions(false);

    try {
      const [ov, rec] = await Promise.all([
        api.stocks.overview(ticker),
        api.stocks.analysis(ticker),
      ]);
      setOverview(ov);
      setRecommendation(rec);
      api.data.freshness(ov.instrument.id).then(setFreshness).catch(() => {});
      setChartLoading(true);
      api.stocks.prices(ticker, priceRange)
        .then((r) => { setPriceBars(r.bars); setChartError(null); })
        .catch((err) => setChartError(err instanceof Error ? err.message : "Gagal memuat grafik"))
        .finally(() => setChartLoading(false));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!overview) return;
    setChartLoading(true);
    setChartError(null);
    api.stocks.prices(overview.instrument.canonical_symbol, priceRange)
      .then((r) => { setPriceBars(r.bars); })
      .catch((err) => setChartError(err instanceof Error ? err.message : "Gagal memuat grafik"))
      .finally(() => setChartLoading(false));
  }, [priceRange, overview?.instrument.canonical_symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleSuggestionClick(instr: Instrument) {
    setQuery(instr.canonical_symbol);
    setShowSuggestions(false);
    setSuggestions([]);
    searchTicker(instr.canonical_symbol);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!showSuggestions || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveSuggestion((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveSuggestion((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && activeSuggestion >= 0) {
      e.preventDefault();
      handleSuggestionClick(suggestions[activeSuggestion]);
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
    }
  }

  const currency = overview?.instrument.currency ??
    (overview?.instrument.exchange === "IDX" || overview?.instrument.exchange === "BEI" ? "IDR" : "USD");

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-5xl">
      {/* Search */}
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1 max-w-lg" ref={wrapperRef}>
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 z-10" size={14} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
            placeholder="Cari ticker: BBCA, IDX:BMRI, AAPL, VOO..."
            autoComplete="off"
            className="w-full pl-9 pr-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-600"
          />
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-gray-800 border border-gray-700 rounded-lg shadow-xl z-50 overflow-hidden">
              {suggestions.map((instr, idx) => (
                <button
                  key={instr.id}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); handleSuggestionClick(instr); }}
                  onMouseEnter={() => setActiveSuggestion(idx)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 text-left transition-colors ${
                    idx === activeSuggestion ? "bg-gray-700/70" : "hover:bg-gray-700/40"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-mono text-gray-100 shrink-0">{instr.canonical_symbol}</span>
                    {instr.asset_type === "ETF" && (
                      <span className="rounded border border-violet-700 bg-violet-900/50 px-1 py-0.5 text-[9px] font-semibold text-violet-300 shrink-0">ETF</span>
                    )}
                    {instr.company_name && (
                      <span className="text-xs text-slate-400 truncate">{instr.company_name}</span>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-400 shrink-0 ml-2">{instr.exchange}</span>
                </button>
              ))}
              {searching && (
                <div className="px-3 py-2 text-[11px] text-slate-400">Mencari…</div>
              )}
            </div>
          )}
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-lg transition-colors disabled:opacity-50"
        >
          {loading ? "Memuat..." : "Cari"}
        </button>
      </form>

      {/* Quick picks */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PICKS.map(({ sym, label }) => (
          <button
            key={sym}
            onClick={() => { setQuery(sym); searchTicker(sym); }}
            className={`px-2.5 py-1 text-xs rounded transition-colors border ${
              overview?.instrument.canonical_symbol.includes(sym)
                ? "border-blue-600 bg-blue-900/40 text-blue-200"
                : "border-gray-700 bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-gray-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-lg border border-red-800/40 bg-red-950/20 px-4 py-3">
          <p className="text-sm text-red-400">{error}</p>
          <p className="text-xs text-slate-400 mt-1">
            Pastikan backend berjalan dan ticker ada di database.
          </p>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <div className="space-y-3">
          <div className="h-20 bg-gray-800/60 rounded-xl animate-pulse" />
          <div className="h-80 bg-gray-800/60 rounded-xl animate-pulse" />
        </div>
      )}

      {/* Main content */}
      {overview && !loading && (
        <div className="space-y-4">
          {/* Asset header with period + chart type controls */}
          <AssetHeader
            overview={overview}
            priceRange={priceRange}
            onRangeChange={setPriceRange}
            chartType={chartType}
            onChartTypeChange={setChartType}
          />

          {/* Chart panel */}
          <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                {chartLoading
                  ? "Memuat grafik…"
                  : priceBars.length > 0
                    ? `${priceBars.length} bar · ${priceBars[0]?.session_date.slice(0, 10)} – ${priceBars[priceBars.length - 1]?.session_date.slice(0, 10)} · ${priceBars[0]?.provider ?? "—"}`
                    : ""}
              </span>
              <div className="flex items-center gap-2">
                {freshness && <FreshnessChip freshness={freshness} />}
                <button
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg border border-gray-700/60 bg-gray-800/50 text-gray-400 hover:text-gray-200 hover:border-gray-600 disabled:opacity-40 transition-colors"
                >
                  <RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
                  {refreshing ? "Menyegarkan…" : "Refresh"}
                </button>
                <a
                  href={api.stocks.exportCsvUrl(overview.instrument.canonical_symbol)}
                  download
                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg border border-gray-700/60 bg-gray-800/50 text-gray-400 hover:text-gray-200 hover:border-gray-600 transition-colors"
                >
                  <Download size={11} />
                  CSV
                </a>
              </div>
            </div>

            {refreshResult && (
              <div className={`text-[11px] px-3 py-1.5 rounded-lg border ${
                refreshResult.status === "ok"
                  ? "bg-emerald-900/15 border-emerald-800/40 text-emerald-400"
                  : "bg-amber-900/15 border-amber-800/40 text-amber-400"
              }`}>
                {refreshResult.status === "ok" ? (
                  <span>
                    +{refreshResult.bars_added} bar via <strong>{refreshResult.provider_used}</strong>
                    {refreshResult.fallback_used && " (fallback)"}
                  </span>
                ) : (
                  <span>{refreshResult.message ?? "Tidak ada data baru."}</span>
                )}
              </div>
            )}

            {chartError && (
              <div className="rounded-lg border border-red-800/40 bg-red-950/20 px-3 py-2 text-xs text-red-400">
                Grafik tidak tersedia: {chartError}
              </div>
            )}

            {!chartError && (
              <PriceChart
                bars={priceBars}
                symbol={overview.instrument.canonical_symbol}
                exchange={overview.instrument.exchange}
                currency={currency}
                chartType={chartType}
              />
            )}
          </div>

          {/* ETF info banner */}
          {overview.instrument.asset_type === "ETF" && (
            <div className="rounded-xl border border-violet-800/40 bg-violet-950/20 px-4 py-3 text-sm space-y-1">
              <p className="text-slate-400 text-xs">
                ETF tidak memiliki metrik fundamental (ROE, P/E, dll).
                Gunakan grafik harga dan performa sebagai acuan utama.
                {overview.instrument.sector && <> Sektor/tema: <strong className="text-slate-300">{overview.instrument.sector}</strong>.</>}
              </p>
            </div>
          )}

          {/* Detail cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <StockOverviewCard overview={overview} />
            {recommendation && <RecommendationCard recommendation={recommendation} />}
            {overview.technical && (
              <TechnicalCard
                technical={overview.technical}
                symbol={overview.instrument.canonical_symbol}
                exchange={overview.instrument.exchange}
              />
            )}
            {overview.fundamental && overview.instrument.asset_type !== "ETF" && (
              <FundamentalCard fundamental={overview.fundamental} />
            )}
          </div>
        </div>
      )}

      {/* Empty state */}
      {!overview && !loading && !error && (
        <div className="text-center py-24 text-slate-400 space-y-2">
          <Search size={36} className="mx-auto opacity-20" />
          <p className="text-sm">Cari ticker untuk melihat grafik dan analisis</p>
          <p className="text-xs text-slate-500">IDX: BBCA, BMRI, TLKM · US: AAPL, MSFT · ETF: VOO, VT, EIDO</p>
        </div>
      )}
    </div>
  );
}
