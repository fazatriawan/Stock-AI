"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, type PortfolioSummary, type Position, type DashboardSummaryResponse } from "@/lib/api";

const primary = "inline-flex items-center justify-center rounded-lg bg-sky-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-200 disabled:opacity-50";
const secondary = "rounded-lg border border-slate-600 px-3 py-2 text-sm text-sky-200 hover:border-sky-400 disabled:opacity-50";
const panel = "rounded-2xl border border-slate-700/70 bg-slate-900/60 p-5";

function sessionDate(value?: string | null) {
  if (!value) return "Belum tersedia";
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
}

function priceIssue(position: Position) {
  if (position.failed_closing_session &&
      (!position.current_price_date || position.current_price_date < position.failed_closing_session)) {
    return "Pembaruan terakhir gagal";
  }
  if (position.current_price == null || !position.current_price_date) return "Belum ada harga penutupan";
  if (position.expected_price_date && position.current_price_date < position.expected_price_date) return "Harga tertinggal";
  return null;
}

function fmt(n: number | null | undefined, currency?: string) {
  if (n == null) return "—";
  if (currency) return new Intl.NumberFormat("id-ID", { style: "currency", currency, maximumFractionDigits: currency === "IDR" ? 0 : 2 }).format(n);
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n);
}

function pct(n: number | null | undefined) {
  if (n == null) return "—";
  const sign = n >= 0 ? "+" : "";
  return `${sign}${(n * 100).toFixed(1)}%`;
}

function AssetBadge({ type }: { type: string }) {
  if (type === "ETF") return <span className="ml-1 rounded px-1 py-0.5 text-[10px] font-semibold bg-violet-900/60 text-violet-300 border border-violet-700">ETF</span>;
  return null;
}

export default function OverviewPage() {
  const [portfolio, setPortfolio] = useState<PortfolioSummary | null>(null);
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [allocBreach, setAllocBreach] = useState(0.25); // batas dari IPS, default 25%
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const [port, sum, policy] = await Promise.allSettled([
        api.portfolio.summary(),
        api.summary.get(),
        api.policy.get(),
      ]);
      if (port.status === "fulfilled") setPortfolio(port.value);
      if (sum.status === "fulfilled") setSummary(sum.value);
      if (policy.status === "fulfilled" && policy.value) {
        const maxWt = Number(policy.value.max_position_weight);
        if (!isNaN(maxWt) && maxWt > 0) setAllocBreach(maxWt);
      }
      if (port.status === "rejected") setError(port.reason instanceof Error ? port.reason.message : "Portofolio gagal dimuat.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Data gagal dimuat.");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function retry(symbol: string) {
    setBusy(symbol);
    setFeedback("");
    try {
      const result = await api.portfolio.refreshPrices(symbol);
      const pending = result.pending.includes(symbol);
      setFailed(previous => pending ? [...new Set([...previous, symbol])] : previous.filter(s => s !== symbol));
      setFeedback(pending ? `Harga penutupan ${symbol} masih menunggu data.` : `Harga ${symbol} sudah sesuai sesi terakhir.`);
      await load();
    } catch {
      setFailed(previous => [...new Set([...previous, symbol])]);
      setFeedback(`Gagal memperbarui ${symbol}. Silakan coba lagi.`);
    } finally {
      setBusy(null);
    }
  }

  const positions = portfolio?.positions ?? [];
  const attention = positions.filter(p => priceIssue(p) || failed.includes(p.canonical_symbol));
  const values = new Map<string, number>();
  for (const position of positions) {
    if (position.market_value != null) values.set(position.currency, (values.get(position.currency) ?? 0) + position.market_value);
  }
  const missing = positions.filter(p => p.market_value == null).length;
  const foreignPositions = positions.filter(p => p.currency !== "IDR");

  // "Perlu ditinjau hari ini" items
  const reviewItems: { key: string; label: string; reason: string; href: string; badge?: string }[] = [];
  for (const p of attention) {
    reviewItems.push({
      key: `price-${p.canonical_symbol}`,
      label: p.canonical_symbol,
      reason: failed.includes(p.canonical_symbol) ? "Harga gagal diperbarui" : (priceIssue(p) ?? ""),
      href: `/explorer?q=${p.canonical_symbol}`,
      badge: "harga",
    });
  }
  if (summary) {
    for (const w of summary.watchlist_near_target) {
      reviewItems.push({
        key: `wl-${w.symbol}`,
        label: w.symbol,
        reason: `Mendekati target · ${pct(w.pct_to_target)} dari ${fmt(w.price_target)}`,
        href: `/watchlist`,
        badge: "target",
      });
    }
    for (const a of summary.recent_alerts.slice(0, 2)) {
      reviewItems.push({
        key: `alert-${a.fired_at}-${a.symbol}`,
        label: a.symbol ?? "Alert",
        reason: a.message,
        href: `/alerts`,
        badge: "alert",
      });
    }
    for (const s of summary.top_swing_setups.slice(0, 2)) {
      reviewItems.push({
        key: `swing-${s.symbol}`,
        label: s.symbol,
        reason: `${s.setup_type} · ${s.strength} · R:R ${s.rr_ratio?.toFixed(1) ?? "—"}`,
        href: `/explorer?q=${s.symbol}`,
        badge: "swing",
      });
    }
  }

  // Allocation breach: posisi yang melebihi batas IPS
  for (const p of positions) {
    if (p.weight > allocBreach) {
      reviewItems.push({
        key: `alloc-${p.canonical_symbol}`,
        label: p.canonical_symbol,
        reason: `Bobot portofolio ${(p.weight * 100).toFixed(1)}% — melebihi batas IPS ${(allocBreach * 100).toFixed(0)}% per posisi`,
        href: `/portfolio`,
        badge: "alokasi",
      });
    }
  }

  const badgeColor: Record<string, string> = {
    harga: "bg-amber-900/50 text-amber-300 border-amber-700",
    target: "bg-green-900/50 text-green-300 border-green-700",
    alert: "bg-red-900/50 text-red-300 border-red-700",
    swing: "bg-blue-900/50 text-blue-300 border-blue-700",
    alokasi: "bg-orange-900/50 text-orange-300 border-orange-700",
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold text-white">Beranda</h1>

      {/* ── Perlu ditinjau hari ini ─────────────────────────────── */}
      <section className={panel}>
        <h2 className="font-semibold text-white">Perlu ditinjau hari ini</h2>
        {!portfolio && !summary && <p className="mt-2 text-sm text-slate-400">Memuat…</p>}
        {portfolio && summary && reviewItems.length === 0 && (
          <p className="mt-2 text-sm text-slate-400">Tidak ada item yang perlu perhatian segera.</p>
        )}
        {reviewItems.length > 0 && (
          <ul className="mt-3 divide-y divide-slate-800">
            {reviewItems.map(item => (
              <li key={item.key} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={item.href} className="font-medium text-sky-300 hover:underline">{item.label}</Link>
                    {item.badge && (
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badgeColor[item.badge] ?? ""}`}>
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-slate-400">{item.reason}</p>
                </div>
                {item.badge === "harga" && (
                  <button className={secondary} disabled={busy !== null}
                    onClick={() => retry(item.label)}>
                    {busy === item.label ? "…" : "Perbarui"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {feedback && <p role="status" className="mt-3 text-sm text-sky-200">{feedback}</p>}
      </section>

      {error && <section role="alert" className={panel}>
        <h2 className="font-semibold text-red-300">Ringkasan gagal dimuat</h2>
        <p className="my-3 text-sm text-slate-300">{error}</p>
        <button className={primary} onClick={load}>Coba lagi</button>
      </section>}

      {portfolio && !positions.length && !error && <section className={panel}>
        <h2 className="text-lg font-semibold">Belum ada posisi aktif</h2>
        <p className="my-3 text-slate-300">Impor transaksi untuk melihat nilai aset dan tanggal harganya.</p>
        <Link href="/portfolio/import" className={primary}>Impor transaksi</Link>
      </section>}

      {/* ── Nilai portofolio ────────────────────────────────────── */}
      {positions.length > 0 && <>
        <section className={panel}>
          <h2 className="text-sm text-slate-300">Nilai pasar portofolio</h2>
          <div className="mt-2 space-y-1">
            {/* Total IDR gabungan jika tersedia */}
            {portfolio?.total_market_value_idr != null ? (
              <div>
                <p className="text-3xl font-semibold tracking-tight text-white tabular-nums">
                  {fmt(portfolio.total_market_value_idr, "IDR")}
                </p>
                {portfolio.usd_idr_rate != null && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    Kurs: Rp {portfolio.usd_idr_rate.toLocaleString("id-ID", { maximumFractionDigits: 0 })}/USD
                    · {portfolio.usd_idr_source}
                    {portfolio.usd_idr_effective_at && ` · ${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(new Date(portfolio.usd_idr_effective_at))}`}
                  </p>
                )}
                {/* Rincian per mata uang */}
                {[...values].map(([currency, value]) => (
                  <p key={currency} className="text-sm text-slate-400 tabular-nums mt-1">
                    {fmt(value, currency)}
                    {currency === "USD" && portfolio.usd_idr_rate != null && (
                      <span className="ml-1 text-slate-500">
                        ≈ {fmt(value * portfolio.usd_idr_rate, "IDR")}
                      </span>
                    )}
                  </p>
                ))}
              </div>
            ) : (
              <div className="space-y-1">
                {[...values].map(([currency, value]) => (
                  <p key={currency} className="text-3xl font-semibold tracking-tight text-white tabular-nums">
                    {fmt(value, currency)}
                  </p>
                ))}
                {foreignPositions.length > 0 && (
                  <p className="text-xs text-slate-500">
                    {foreignPositions.length} posisi USD — konversi ke IDR sedang dimuat atau tidak tersedia.
                  </p>
                )}
              </div>
            )}
          </div>
          {missing > 0 && <p className="mt-2 text-sm text-amber-300">{missing} posisi belum memiliki valuasi.</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/portfolio" className={primary}>Lihat portofolio</Link>
            <Link href="/decisions" className={secondary}>Rekomendasi</Link>
          </div>
        </section>

        {/* ── Posisi per bursa ─────────────────────────────────── */}
        <section className={panel}>
          <h2 className="font-semibold text-white">Posisi per bursa</h2>
          {[...new Set(positions.map(p => p.exchange))].sort().map(market => {
            const rows = positions.filter(p => p.exchange === market);
            return (
              <details key={market} className="mt-3 border-t border-slate-700 pt-3">
                <summary className="cursor-pointer text-sm text-slate-200">
                  <strong>{market}</strong> · {rows.length} instrumen
                  <span className="ml-2 text-slate-400">▸ rincian</span>
                </summary>
                <ul className="mt-3 space-y-1.5 text-sm text-slate-300">
                  {rows.map(p => (
                    <li key={p.instrument_id} className="flex items-center gap-2 flex-wrap">
                      <Link href={`/explorer?q=${p.canonical_symbol}`} className="font-medium text-sky-300 hover:underline">
                        {p.canonical_symbol}
                      </Link>
                      {p.asset_type === "ETF" && <AssetBadge type="ETF" />}
                      <span className="text-slate-400">·</span>
                      <span>{fmt(p.current_price, p.currency)}</span>
                      {p.unrealized_pnl_pct != null && (
                        <span className={p.unrealized_pnl_pct >= 0 ? "text-green-400" : "text-red-400"}>
                          {pct(p.unrealized_pnl_pct)}
                        </span>
                      )}
                      {p.market_value_idr != null && p.currency !== "IDR" && (
                        <span className="text-slate-500 text-xs">≈ {fmt(p.market_value_idr, "IDR")}</span>
                      )}
                      <span className="ml-auto text-slate-500 text-xs">{sessionDate(p.current_price_date)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </section>

        {/* ── Sinyal makro ─────────────────────────────────────── */}
        {summary?.macro && (
          <section className={panel}>
            <h2 className="font-semibold text-white">Sinyal makro</h2>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 text-sm">
              <div>
                <p className="text-slate-400">Yield curve</p>
                <p className="font-medium text-white">{summary.macro.yield_curve_signal ?? "—"}</p>
              </div>
              <div>
                <p className="text-slate-400">Dampak makro</p>
                <p className={`font-medium ${(summary.macro.macro_impact_score ?? 0) >= 0 ? "text-green-400" : "text-red-400"}`}>
                  {summary.macro.macro_impact_score != null ? summary.macro.macro_impact_score.toFixed(2) : "—"}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Fed Funds Rate</p>
                <p className="font-medium text-white">
                  {summary.macro.fed_funds_rate != null ? `${summary.macro.fed_funds_rate.toFixed(2)}%` : "—"}
                </p>
              </div>
            </div>
            <Link href="/macro" className="mt-3 text-xs text-sky-400 hover:underline inline-block">Detail makro →</Link>
          </section>
        )}
      </>}
    </div>
  );
}
