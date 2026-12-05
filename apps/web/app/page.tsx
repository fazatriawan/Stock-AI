"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, type PortfolioSummary, type Position } from "@/lib/api";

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

export default function OverviewPage() {
  const [portfolio, setPortfolio] = useState<PortfolioSummary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      setPortfolio(await api.portfolio.summary());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ringkasan portofolio gagal dimuat.");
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
      setFeedback(pending ? `Harga penutupan ${symbol} masih menunggu data.` : `Harga penutupan ${symbol} sudah sesuai sesi terakhir.`);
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
  const markets = [...new Set(positions.map(p => p.exchange))].sort();
  const values = new Map<string, number>();
  for (const position of positions) {
    if (position.market_value != null) values.set(position.currency, (values.get(position.currency) ?? 0) + position.market_value);
  }
  const missing = positions.filter(p => p.market_value == null).length;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold text-white">Beranda</h1>
      {error && <section role="alert" className={panel}>
        <h2 className="font-semibold text-red-300">Ringkasan gagal dimuat</h2>
        <p className="my-3 text-sm text-slate-300">{error}</p>
        <button className={primary} onClick={load}>Coba lagi</button>
      </section>}
      {!portfolio && !error && <p role="status">Memuat portofolio…</p>}
      {portfolio && !positions.length && !error && <section className={panel}>
        <h2 className="text-lg font-semibold">Belum ada posisi aktif</h2>
        <p className="my-3 text-slate-300">Impor transaksi untuk melihat nilai saham dan tanggal harganya.</p>
        <Link href="/portfolio/import" className={primary}>Impor transaksi</Link>
      </section>}
      {positions.length > 0 && <>
        <section className={panel}>
          <h2 className="text-sm text-slate-300">Nilai pasar saham dalam portofolio</h2>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-white tabular-nums">
            {[...values].map(([currency, value]) => new Intl.NumberFormat("id-ID", { style: "currency", currency,
              maximumFractionDigits: currency === "IDR" ? 0 : 2 }).format(value)).join(" + ") || "Belum tersedia"}
          </p>
          {missing > 0 && <p className="mt-2 text-sm text-amber-300">{missing} posisi belum memiliki valuasi.</p>}
          {values.size > 1 && <p className="mt-2 text-sm text-slate-300">Nilai ditampilkan per mata uang asal.</p>}
          {!attention.length && !error && <Link href="/portfolio" className={primary + " mt-4"}>Lihat portofolio</Link>}
        </section>
        <section className={panel}>
          <h2 className="font-semibold text-white">Harga penutupan per bursa</h2>
          {markets.map(market => {
            const rows = positions.filter(p => p.exchange === market);
            const dates = rows.flatMap(p => p.current_price_date ? [p.current_price_date] : []).sort();
            const first = dates[0], last = dates.at(-1);
            return <details key={market} className="mt-3 border-t border-slate-700 pt-3">
              <summary className="cursor-pointer text-sm text-slate-200">
                <strong>{market}</strong> · {sessionDate(first)}{first !== last && ` – ${sessionDate(last)}`}
                <span className="ml-2 text-slate-400">Rincian sumber</span>
              </summary>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">{rows.map(p =>
                <li key={p.instrument_id}>{p.canonical_symbol} · {sessionDate(p.current_price_date)} · {p.price_provider ?? "Sumber belum tersedia"}{p.price_source_id && ` · ${p.price_source_id}`}</li>
              )}</ul>
            </details>;
          })}
        </section>
        <section className={panel}>
          <h2 className="font-semibold text-white">Saham yang perlu perhatian</h2>
          {!attention.length && <p className="mt-2 text-sm text-slate-300">Tidak ada harga yang ditandai tertinggal.</p>}
          <ul className="divide-y divide-slate-700">{attention.map((p, index) =>
            <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={p.instrument_id}>
              <div><strong>{p.canonical_symbol}</strong>
                <p className="text-sm text-amber-300">{failed.includes(p.canonical_symbol) ? "Pembaruan terakhir gagal" : priceIssue(p)}</p>
                <p className="text-xs text-slate-300">Harga tersimpan · {sessionDate(p.current_price_date)}<br/>Sesi yang ditunggu · {sessionDate(p.expected_price_date)}</p>
              </div>
              <button className={!index && !error ? primary : secondary} disabled={busy !== null}
                aria-label={`Coba ulang ${p.canonical_symbol}`} onClick={() => retry(p.canonical_symbol)}>
                {busy === p.canonical_symbol ? "Memperbarui…" : "Coba ulang"}
              </button>
            </li>
          )}</ul>
        </section>
        <p role="status" className="text-sm text-sky-200">{feedback}</p>
      </>}
    </div>
  );
}
