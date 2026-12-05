import { ExternalLink } from "lucide-react";
import { type TechnicalSnapshot, type TrendRegime } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatPercent, getGoogleFinanceUrl } from "@/lib/utils";

interface Props {
  technical: TechnicalSnapshot;
  symbol?: string;
  exchange?: string | null;
}

const REGIME_META: Record<TrendRegime, { label: string; variant: "success" | "warning" | "danger" | "info" | "muted" }> = {
  STRONG_UPTREND: { label: "Uptrend Kuat", variant: "success" },
  EXHAUSTING_UPTREND: { label: "Uptrend Melemah", variant: "warning" },
  SIDEWAYS: { label: "Sideways (Oscillator)", variant: "info" },
  EXHAUSTING_DOWNTREND: { label: "Downtrend Melemah", variant: "warning" },
  STRONG_DOWNTREND: { label: "Downtrend Kuat", variant: "danger" },
  UNKNOWN: { label: "Regime N/A", variant: "muted" },
};

function Stat({ label, value, positive }: { label: string; value: string; positive?: boolean | null }) {
  const color = positive === true ? "text-emerald-400" : positive === false ? "text-red-400" : "text-gray-300";
  return (
    <div>
      <p className="text-xs text-slate-300">{label}</p>
      <p className={`text-sm font-medium ${color}`}>{value}</p>
    </div>
  );
}

export function TechnicalCard({ technical: t, symbol, exchange }: Props) {
  const regime = t.trend_regime && t.trend_regime in REGIME_META ? REGIME_META[t.trend_regime] : null;
  const isStrongDowntrend = t.trend_regime === "STRONG_DOWNTREND";
  const rsiPositive =
    t.rsi_14 === null
      ? null
      : isStrongDowntrend && t.rsi_14 < 50
        ? false
        : t.rsi_14 < 70 && t.rsi_14 > 30;

  const adxText =
    t.adx_14 != null
      ? `${t.adx_14.toFixed(1)}${t.adx_rising === true ? " ↑" : t.adx_rising === false ? " ↓" : ""}`
      : "N/A";
  const diText =
    t.plus_di_14 != null && t.minus_di_14 != null
      ? `${t.plus_di_14.toFixed(0)} / ${t.minus_di_14.toFixed(0)}`
      : "N/A";
  const diPositive =
    t.plus_di_14 != null && t.minus_di_14 != null ? t.plus_di_14 >= t.minus_di_14 : null;
  const stochText =
    t.stoch_rsi_k != null
      ? `${t.stoch_rsi_k.toFixed(0)}${t.stoch_rsi_d != null ? ` / ${t.stoch_rsi_d.toFixed(0)}` : ""}`
      : "N/A";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle>Technical</CardTitle>
          <div className="flex items-center gap-1.5">
            {regime && t.trend_regime !== "UNKNOWN" && (
              <Badge variant={regime.variant}>{regime.label}</Badge>
            )}
            <Badge variant={t.sufficient_data ? "success" : "warning"}>
              {t.bars_available} bar
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <Stat label="SMA 20" value={t.sma_20 !== null ? t.sma_20.toLocaleString("id-ID", { maximumFractionDigits: 2 }) : "N/A"} positive={t.above_sma_20} />
          <Stat label="SMA 50" value={t.sma_50 !== null ? t.sma_50.toLocaleString("id-ID", { maximumFractionDigits: 2 }) : "N/A"} positive={t.above_sma_50} />
          <Stat label="SMA 200" value={t.sma_200 !== null ? t.sma_200.toLocaleString("id-ID", { maximumFractionDigits: 2 }) : "N/A"} positive={t.above_sma_200} />
        </div>

        <div className="grid grid-cols-3 gap-3 pt-2 border-t border-gray-800">
          <Stat label="ADX 14" value={adxText} positive={t.adx_14 != null ? (t.adx_14 >= 25 ? diPositive : null) : null} />
          <Stat label="+DI / -DI" value={diText} positive={diPositive} />
          <Stat label="BB %B" value={t.bb_pct_b != null ? `${(t.bb_pct_b * 100).toFixed(0)}%` : "N/A"} />
        </div>

        <div className="grid grid-cols-3 gap-3 pt-2 border-t border-gray-800">
          <Stat label="RSI 14" value={t.rsi_14 !== null ? t.rsi_14.toFixed(1) : "N/A"} positive={rsiPositive} />
          <Stat label="Stoch RSI" value={stochText} />
          <Stat label="MACD" value={t.macd !== null ? t.macd.toFixed(2) : "N/A"} positive={t.macd !== null ? t.macd > 0 : null} />
        </div>

        <div className="grid grid-cols-3 gap-3 pt-2 border-t border-gray-800">
          <Stat label="Return 1D" value={t.return_1d !== null ? formatPercent(t.return_1d) : "N/A"} positive={t.return_1d !== null ? t.return_1d > 0 : null} />
          <Stat label="Return 5D" value={t.return_5d !== null ? formatPercent(t.return_5d) : "N/A"} positive={t.return_5d !== null ? t.return_5d > 0 : null} />
          <Stat label="Return 20D" value={t.return_20d !== null ? formatPercent(t.return_20d) : "N/A"} positive={t.return_20d !== null ? t.return_20d > 0 : null} />
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-gray-800">
          {t.golden_cross !== null && (
            <Badge variant={t.golden_cross ? "success" : "danger"}>
              {t.golden_cross ? "Golden Cross" : "Death Cross"}
            </Badge>
          )}
          {t.above_sma_200 !== null && (
            <Badge variant={t.above_sma_200 ? "success" : "warning"}>
              {t.above_sma_200 ? "Di atas SMA200" : "Di bawah SMA200"}
            </Badge>
          )}
          {t.bb_squeeze === true && (
            <Badge variant="warning">Bollinger Squeeze</Badge>
          )}
          {t.rsi_divergence === "BULLISH" && (
            <Badge variant="success">Bullish RSI Div</Badge>
          )}
          {t.rsi_divergence === "BEARISH" && (
            <Badge variant="danger">Bearish RSI Div</Badge>
          )}
        </div>

        {t.missing_indicators.length > 0 && (
          <p className="text-xs text-slate-300">
            Indikator belum cukup data: {t.missing_indicators.join(", ")}
          </p>
        )}

        <div className="pt-2 border-t border-gray-800 flex items-center justify-end gap-3 flex-wrap">
          {symbol && (
            <a
              href={getGoogleFinanceUrl(symbol, exchange)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 transition-colors"
            >
              Google Finance
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <a
            href="https://purbayasadewa.id/idx/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white transition-colors"
          >
            PurbayaSadewa.id
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </CardContent>
    </Card>
  );
}
