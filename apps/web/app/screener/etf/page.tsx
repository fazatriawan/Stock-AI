"use client";

import { useState } from "react";
import { api, type EtfCompareItem } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { RefreshCw, Search, AlertTriangle } from "lucide-react";

const PRESETS = [
  { label: "Pasar Global", symbols: "US:VT,US:VOO,US:VTI" },
  { label: "Indonesia + Global", symbols: "US:EIDO,US:VT,US:EEM" },
  { label: "Saham AS", symbols: "US:VOO,US:QQQ,US:IWM" },
];

function fmt(n: number | null | undefined, pct = false) {
  if (n == null) return "Data belum tersedia";
  if (pct) return `${(n * 100).toFixed(2)}%`;
  return n.toLocaleString("id-ID");
}

function fmtAssets(n: number | null) {
  if (n == null) return "Data belum tersedia";
  if (n >= 1e12) return `$${(n / 1e12).toFixed(1)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return `$${n.toLocaleString()}`;
}

function ReturnBadge({ val, label }: { val: number | null; label: string }) {
  if (val == null) return <span className="text-slate-500 text-xs">{label}: —</span>;
  const color = val >= 0 ? "text-emerald-400" : "text-red-400";
  return (
    <span className="text-xs">
      <span className="text-slate-500">{label}: </span>
      <span className={color}>{val >= 0 ? "+" : ""}{(val * 100).toFixed(1)}%</span>
    </span>
  );
}

function EtfCard({ item, rank }: { item: EtfCompareItem; rank: number }) {
  const isUnavail = !item.data_available;
  return (
    <Card className={`${isUnavail ? "opacity-60" : ""}`}>
      <CardContent className="py-4 px-5 space-y-3">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">#{rank}</span>
              <span className="font-semibold text-sky-300">{item.canonical_symbol}</span>
              <span className="text-xs px-1.5 py-0.5 rounded bg-violet-900/30 text-violet-400 border border-violet-700/40">ETF</span>
              {!item.in_db && (
                <span className="text-xs px-1.5 py-0.5 rounded bg-amber-900/30 text-amber-400">Belum di DB</span>
              )}
            </div>
            <p className="text-sm text-gray-200 mt-0.5">{item.company_name || "—"}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-xs text-slate-400">{item.exchange} · {item.currency}</p>
            {item.fund_family !== "Data belum tersedia" && (
              <p className="text-xs text-slate-500">{item.fund_family}</p>
            )}
          </div>
        </div>

        {/* Key metrics grid */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
          <div>
            <span className="text-slate-500">Indeks / Strategi</span>
            <p className="text-gray-200 mt-0.5">
              {item.index_tracked !== "Data belum tersedia" ? item.index_tracked : (
                item.strategy !== "Data belum tersedia" ? item.strategy : "Data belum tersedia"
              )}
            </p>
          </div>
          <div>
            <span className="text-slate-500">Biaya tahunan (TER)</span>
            <p className={`mt-0.5 ${item.expense_ratio != null ? "text-amber-300" : "text-slate-500"}`}>
              {item.expense_ratio_display}
            </p>
          </div>
          <div>
            <span className="text-slate-500">Total AUM</span>
            <p className="text-gray-200 mt-0.5">{fmtAssets(item.total_assets_usd)}</p>
          </div>
          <div>
            <span className="text-slate-500">Tanggal inception</span>
            <p className="text-gray-200 mt-0.5">
              {item.inception_date != null ? new Date(Number(item.inception_date) * 1000).toLocaleDateString("id-ID", { year: "numeric", month: "short" }) : "Data belum tersedia"}
            </p>
          </div>
        </div>

        {/* Return row */}
        <div className="flex gap-3 pt-1 border-t border-gray-800/50">
          <ReturnBadge val={item.ytd_return} label="YTD" />
          <ReturnBadge val={item.three_year_return} label="3 tahun" />
          <ReturnBadge val={item.five_year_return} label="5 tahun" />
        </div>

        {/* Summary */}
        {item.summary !== "Data belum tersedia" && (
          <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">{item.summary}</p>
        )}

        {/* Source */}
        <p className="text-[10px] text-slate-600">
          Sumber: {item.source}
          {item.effective_at && ` · ${new Date(item.effective_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}`}
        </p>
      </CardContent>
    </Card>
  );
}

export default function EtfComparePage() {
  const [input, setInput] = useState("US:VT,US:VOO,US:EIDO");
  const [items, setItems] = useState<EtfCompareItem[] | null>(null);
  const [note, setNote] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.screener.etfCompare(input.split(",").map(s => s.trim()).filter(Boolean));
      setItems(res.items);
      setNote(res.note);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="p-6 max-w-4xl space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-gray-100">Pembanding ETF</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Bandingkan 2–5 ETF: indeks, biaya tahunan, bursa, cakupan. Data dari yfinance.
        </p>
      </div>

      {/* Preset buttons */}
      <div className="flex flex-wrap gap-2">
        {PRESETS.map(p => (
          <button
            key={p.label}
            onClick={() => setInput(p.symbols)}
            className="text-xs px-2.5 py-1 rounded-md bg-gray-800 text-slate-300 hover:bg-gray-700 transition-colors"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Input row */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="US:VT,US:VOO,IDX:XIIT"
            className="w-full pl-8 pr-3 py-2 bg-gray-800/60 border border-gray-700 rounded-lg text-sm text-gray-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        <button
          onClick={search}
          disabled={loading || !input.trim()}
          className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium rounded-lg disabled:opacity-40 transition-colors flex items-center gap-2"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          Bandingkan
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-800/40 bg-red-950/20 px-4 py-3 text-sm text-red-400 flex items-center gap-2">
          <AlertTriangle size={14} />
          {error}
        </div>
      )}

      {note && (
        <p className="text-xs text-slate-500 italic">{note}</p>
      )}

      {items && items.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item, i) => (
            <EtfCard key={item.canonical_symbol} item={item} rank={i + 1} />
          ))}
        </div>
      )}

      {items && items.length === 0 && (
        <p className="text-sm text-slate-400">Tidak ada hasil. Periksa format simbol (contoh: US:VT).</p>
      )}

      <div className="text-xs text-slate-600 border-t border-gray-800 pt-3">
        <p>Format: <code className="bg-gray-800 px-1 rounded">US:VT</code> untuk ETF AS, <code className="bg-gray-800 px-1 rounded">IDX:XIIT</code> untuk IDX.</p>
        <p className="mt-0.5">Expense ratio bersifat indikatif — verifikasi ke prospektus atau situs resmi ETF sebelum berinvestasi.</p>
      </div>
    </div>
  );
}
