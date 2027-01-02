import React, { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  Download,
  TrendingUp,
  TrendingDown,
  FileText,
  Scale,
  Building2,
  Activity,
  ExternalLink,
} from 'lucide-react';
import {
  AutomatedReportPayload,
  ComparisonRow,
  DcfModelInputs,
  ResearchReportType,
  ShortOptionsActivity,
} from '../../types/intelligence';
import { FundamentalAnalysisResult } from '../../types/fundamental';
import { EvaluationResult } from '../../types/market';
import { computeDcfIntrinsicValue } from '../../engine/intelligenceAnalytics';
import { exportResearchReportPdf } from '../../engine/reportPdf';

interface CommonPanelProps {
  activeSymbol: string;
  onSelectSymbol?: (sym: string) => void;
  onOpenAnalyzer?: (sym: string) => void;
  onAskAi?: (sym: string, prompt?: string) => void;
}

interface ResearchBundle {
  symbol: string;
  fundamentals: FundamentalAnalysisResult | null;
  technical: EvaluationResult | null;
  recentNews: any[];
  shortOptions: ShortOptionsActivity;
  earningsScenarios: {
    impliedMovePct: number;
    bullPrice: number;
    basePrice: number;
    bearPrice: number;
  };
}

function fmtCompact(num: number | null | undefined): string {
  if (num == null || !Number.isFinite(num)) return 'N/A';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

function fmtNum(num: number | null | undefined, digits = 2, suffix = ''): string {
  if (num == null || !Number.isFinite(num)) return 'N/A';
  return `${num.toFixed(digits)}${suffix}`;
}

function signalTone(sig: string): string {
  if (sig.includes('STRONG BUY')) return 'text-[#089981] bg-[#089981]/15 border-[#089981]/40';
  if (sig.includes('BUY')) return 'text-[#4ADE80] bg-[#089981]/10 border-[#089981]/25';
  if (sig.includes('STRONG SELL')) return 'text-[#F23645] bg-[#F23645]/15 border-[#F23645]/40';
  if (sig.includes('SELL')) return 'text-[#FB7185] bg-[#F23645]/10 border-[#F23645]/25';
  return 'text-[#B2B5BE] bg-[#2A2E39]/60 border-[#363A45]';
}

function useResearchBundle(symbol: string) {
  const [data, setData] = useState<ResearchBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/intelligence/research?symbol=${encodeURIComponent(clean)}`);
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg?.error || `HTTP ${res.status}`);
      }
      setData(await res.json());
    } catch (e: any) {
      setError(e?.message || 'Failed to load company research.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [symbol]);

  return { data, loading, error, reload: load };
}

/* =========================== #2 AI Market Prediction =========================== */
export const PredictionPanel: React.FC<CommonPanelProps> = ({
  activeSymbol,
  onOpenAnalyzer,
  onAskAi,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const clean = activeSymbol.trim().toUpperCase() || 'SPY';
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/intelligence/predict?symbol=${encodeURIComponent(clean)}`);
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg?.error || `HTTP ${res.status}`);
      }
      setData(await res.json());
    } catch (e: any) {
      setError(e?.message || 'Failed to load prediction.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [activeSymbol]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA]">
            AI Market Prediction — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Short-term &amp; long-term direction, continuation vs reversal probabilities, volatility forecast, and bull/base/bear scenarios.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenAnalyzer && (
            <button
              type="button"
              onClick={() => onOpenAnalyzer(activeSymbol)}
              className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] cursor-pointer"
            >
              Open Chart
            </button>
          )}
          {onAskAi && (
            <button
              type="button"
              onClick={() =>
                onAskAi(
                  activeSymbol,
                  `Walk me through the bullish, base, and bearish scenarios and reversal risk on ${activeSymbol}.`
                )
              }
              className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-[11px] font-medium text-white cursor-pointer"
            >
              Ask AI
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="p-6 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          Computing multi-timeframe forecasts and volatility bands for {activeSymbol}...
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-[#868993]">
                Short-Term ({data.shortTerm?.horizon})
              </div>
              <div className={`inline-block px-2 py-0.5 rounded border text-xs font-mono font-semibold ${signalTone(data.shortTerm?.direction || '')}`}>
                {data.shortTerm?.direction}
              </div>
              <div className="text-[11px] text-[#D1D4DC] font-mono tabular-nums">
                Range: ${fmtNum(data.shortTerm?.projectedRangeLow)} – ${fmtNum(data.shortTerm?.projectedRangeHigh)}
              </div>
              <div className="text-[10.5px] text-[#868993]">
                Confidence: {data.shortTerm?.confidence}% · {data.shortTerm?.macdState}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-[#868993]">
                Long-Term ({data.longTerm?.horizon})
              </div>
              <div className="text-sm font-mono font-semibold text-[#F0F3FA]">
                {data.longTerm?.direction}
              </div>
              <div className="text-[11px] text-[#D1D4DC] font-mono tabular-nums">
                Range: ${fmtNum(data.longTerm?.projectedRangeLow)} – ${fmtNum(data.longTerm?.projectedRangeHigh)}
              </div>
              <div className="text-[10.5px] text-[#868993]">
                Regime: {data.longTerm?.regime} · {data.longTerm?.confidence}% conf
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
              <div className="text-[10px] uppercase tracking-wider text-[#868993]">
                Trend Continuation vs Reversal
              </div>
              <div className="space-y-1.5">
                <div>
                  <div className="flex justify-between text-[11px] font-mono mb-0.5">
                    <span className="text-[#089981]">Continuation</span>
                    <span className="text-[#F0F3FA]">{data.trendContinuationProb}%</span>
                  </div>
                  <div className="h-1.5 rounded bg-[#131722] overflow-hidden">
                    <div
                      className="h-full bg-[#089981]"
                      style={{ width: `${Math.min(100, data.trendContinuationProb || 0)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] font-mono mb-0.5">
                    <span className="text-[#F59E0B]">Reversal Risk</span>
                    <span className="text-[#F0F3FA]">{data.reversalProb}%</span>
                  </div>
                  <div className="h-1.5 rounded bg-[#131722] overflow-hidden">
                    <div
                      className="h-full bg-[#F59E0B]"
                      style={{ width: `${Math.min(100, data.reversalProb || 0)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-[#868993]">
                Volatility Forecast
              </div>
              <div className="text-lg font-mono font-bold text-[#F0F3FA] tabular-nums">
                {fmtNum(data.volatility?.annualizedPct, 1, '%')} <span className="text-[10px] font-normal text-[#868993]">ann.</span>
              </div>
              <div className="text-[11px] text-[#D1D4DC] font-mono tabular-nums">
                Daily: ±{fmtNum(data.volatility?.dailyPct, 2, '%')} · ATR: ${fmtNum(data.volatility?.atr)} ({fmtNum(data.volatility?.atrPct, 2, '%')})
              </div>
              <div className="text-[10.5px] font-mono text-[#90CAF9]">
                Volatility Tier: {data.volatility?.rating}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-lg bg-[#089981]/10 border border-[#089981]/30 space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-[#089981]">
                <span className="inline-flex items-center gap-1"><TrendingUp className="w-3.5 h-3.5" /> Bullish Scenario</span>
                <span className="font-mono">{data.scenarios?.bullish?.probabilityPct}% prob</span>
              </div>
              <div className="text-lg font-mono font-bold text-[#F0F3FA] tabular-nums">
                ${fmtNum(data.scenarios?.bullish?.target)}{' '}
                <span className="text-xs text-[#089981]">
                  (+{fmtNum(data.scenarios?.bullish?.upsidePct, 1, '%')})
                </span>
              </div>
              <p className="text-[11px] text-[#D1D4DC]">{data.scenarios?.bullish?.catalyst}</p>
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-[#B2B5BE]">
                <span className="inline-flex items-center gap-1"><Activity className="w-3.5 h-3.5" /> Base Case</span>
                <span className="font-mono">{data.scenarios?.base?.probabilityPct}% prob</span>
              </div>
              <div className="text-lg font-mono font-bold text-[#F0F3FA] tabular-nums">
                ${fmtNum(data.scenarios?.base?.target)}{' '}
                <span className="text-xs text-[#868993]">
                  ({(data.scenarios?.base?.movePct ?? 0) >= 0 ? '+' : ''}
                  {fmtNum(data.scenarios?.base?.movePct, 1, '%')})
                </span>
              </div>
              <p className="text-[11px] text-[#868993]">{data.scenarios?.base?.catalyst}</p>
            </div>

            <div className="p-3 rounded-lg bg-[#F23645]/10 border border-[#F23645]/30 space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-[#F23645]">
                <span className="inline-flex items-center gap-1"><TrendingDown className="w-3.5 h-3.5" /> Bearish Scenario</span>
                <span className="font-mono">{data.scenarios?.bearish?.probabilityPct}% prob</span>
              </div>
              <div className="text-lg font-mono font-bold text-[#F0F3FA] tabular-nums">
                ${fmtNum(data.scenarios?.bearish?.target)}{' '}
                <span className="text-xs text-[#F23645]">
                  ({fmtNum(data.scenarios?.bearish?.downsidePct, 1, '%')})
                </span>
              </div>
              <p className="text-[11px] text-[#D1D4DC]">{data.scenarios?.bearish?.catalyst}</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

/* =========================== #5 AI Earnings Intelligence =========================== */
export const EarningsPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const { data, loading, error, reload } = useResearchBundle(activeSymbol);
  const f = data?.fundamentals;
  const r = f?.raw;
  const scen = data?.earningsScenarios;
  const qHist = (f?.quarterlyHistory || []).slice(-8).reverse();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA]">
            AI Earnings Intelligence — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            EPS surprise track record, revenue growth trends, quarterly earnings history, and implied post-earnings move scenarios.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {loading && !data && (
        <div className="p-6 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          Loading earnings history and estimates for {activeSymbol}...
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] uppercase">Avg EPS Surprise</div>
              <div className={`text-lg font-mono font-bold tabular-nums ${(r?.earningsSurpriseAvgPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                {r?.earningsSurpriseAvgPct != null ? `${r.earningsSurpriseAvgPct >= 0 ? '+' : ''}${r.earningsSurpriseAvgPct.toFixed(1)}%` : 'N/A'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] uppercase">Beat Rate</div>
              <div className="text-lg font-mono font-bold text-[#F0F3FA] tabular-nums">
                {r?.earningsBeatCount != null && r?.earningsTotalQuarters != null
                  ? `${r.earningsBeatCount} / ${r.earningsTotalQuarters} Qtrs`
                  : 'N/A'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] uppercase">Revenue Growth YoY</div>
              <div className={`text-lg font-mono font-bold tabular-nums ${(r?.revenueGrowthYoYPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                {fmtNum(r?.revenueGrowthYoYPct, 1, '%')}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] uppercase">EPS Growth YoY</div>
              <div className={`text-lg font-mono font-bold tabular-nums ${(r?.epsGrowthYoYPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                {fmtNum(r?.epsGrowthYoYPct, 1, '%')}
              </div>
            </div>
          </div>

          {scen && (
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
              <div className="text-xs font-semibold text-[#F0F3FA]">
                Post-Earnings Volatility Scenarios (Realized Vol Implied Move: ±{scen.impliedMovePct}%)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded bg-[#089981]/10 border border-[#089981]/30">
                  <div className="text-[10px] text-[#089981]">Beat &amp; Raise</div>
                  <div className="text-base font-bold text-[#F0F3FA]">${scen.bullPrice.toFixed(2)}</div>
                </div>
                <div className="p-2.5 rounded bg-[#131722] border border-[#2A2E39]">
                  <div className="text-[10px] text-[#868993]">In-Line Reaction</div>
                  <div className="text-base font-bold text-[#F0F3FA]">${scen.basePrice.toFixed(2)}</div>
                </div>
                <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30">
                  <div className="text-[10px] text-[#F23645]">Miss / Soft Guide</div>
                  <div className="text-base font-bold text-[#F0F3FA]">${scen.bearPrice.toFixed(2)}</div>
                </div>
              </div>
            </div>
          )}

          {f?.thesis?.earningsSustainability && (
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] text-xs text-[#D1D4DC]">
              <span className="font-semibold text-[#F0F3FA]">Earnings Sustainability: </span>
              {f.thesis.earningsSustainability}
            </div>
          )}

          {qHist.length > 0 && (
            <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Period</th>
                    <th className="py-2 px-3 text-right">Revenue</th>
                    <th className="py-2 px-3 text-right">Net Income</th>
                    <th className="py-2 px-3 text-right">EPS</th>
                    <th className="py-2 px-3 text-right">Gross Margin</th>
                    <th className="py-2 px-3 text-right">Net Margin</th>
                    <th className="py-2 px-3 text-right">Free Cash Flow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                  {qHist.map((q) => (
                    <tr key={q.period} className="hover:bg-[#2A2E39]/40">
                      <td className="py-2 px-3 text-[#F0F3FA]">{q.period}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(q.revenue)}</td>
                      <td className={`py-2 px-3 text-right ${(q.netIncome ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{fmtCompact(q.netIncome)}</td>
                      <td className="py-2 px-3 text-right text-[#F0F3FA]">{q.eps != null ? `$${q.eps.toFixed(2)}` : 'N/A'}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(q.grossMarginPct, 1, '%')}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(q.netMarginPct, 1, '%')}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(q.freeCashFlow)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.recentNews?.length > 0 && (
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
              <div className="text-xs font-semibold text-[#F0F3FA]">Recent Earnings &amp; Catalyst Headlines</div>
              <div className="divide-y divide-[#2A2E39]">
                {data.recentNews.slice(0, 6).map((n, idx) => (
                  <div key={idx} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#D1D4DC] truncate">{n.title}</span>
                    {n.link && (
                      <a href={n.link} target="_blank" rel="noreferrer" className="text-[#90CAF9] hover:text-white shrink-0">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

/* =========================== #6 Institutional Stock Research & DCF =========================== */
export const ResearchDcfPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const { data, loading, error, reload } = useResearchBundle(activeSymbol);
  const f = data?.fundamentals;
  const r = f?.raw;
  const latestRev = r?.annualHistory?.[r.annualHistory.length - 1]?.revenue ?? null;

  const [dcfInputs, setDcfInputs] = useState<DcfModelInputs>({
    revenueGrowthPct: 12,
    fcfMarginPct: 18,
    discountRatePct: 9.5,
    terminalGrowthPct: 2.5,
    projectionYears: 5,
  });

  useEffect(() => {
    if (!r) return;
    setDcfInputs({
      revenueGrowthPct:
        r.revenueGrowthYoYPct != null
          ? Math.max(-5, Math.min(35, Number(r.revenueGrowthYoYPct.toFixed(1))))
          : 10,
      fcfMarginPct:
        r.fcfMarginPct != null ? Math.max(4, Math.min(50, Number(r.fcfMarginPct.toFixed(1)))) : 15,
      discountRatePct: 9.5,
      terminalGrowthPct: 2.5,
      projectionYears: 5,
    });
  }, [r?.symbol]);

  const dcf = useMemo(() => {
    if (!r || !data) return null;
    const price = data.technical?.price ?? f?.price ?? r.price ?? 0;
    return computeDcfIntrinsicValue({
      currentPrice: price,
      freeCashFlow: r.freeCashFlowTTM,
      revenue: latestRev,
      sharesOutstanding: r.sharesOutstanding,
      totalCash: r.totalCash,
      totalDebt: r.totalDebt,
      inputs: dcfInputs,
    });
  }, [r, data, f, latestRev, dcfInputs]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA]">
            Institutional Research &amp; Interactive DCF — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Valuation multiples, interactive 2-stage DCF intrinsic value estimator, peer comps, and multi-year financial statements.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {loading && !data && (
        <div className="p-6 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          Fetching institutional financials &amp; comps for {activeSymbol}...
        </div>
      )}

      {f && r && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {[
              { label: 'Fundamental Score', value: `${f.overallScore}/100 (${f.classification})` },
              { label: 'Market Cap', value: fmtCompact(f.marketCap) },
              { label: 'P/E (TTM)', value: fmtNum(r.peRatio, 1, 'x') },
              { label: 'Forward P/E', value: fmtNum(r.forwardPe, 1, 'x') },
              { label: 'EV / EBITDA', value: fmtNum(r.evToEbitda, 1, 'x') },
              { label: 'Analyst Target', value: r.analystTargetPrice ? `$${r.analystTargetPrice.toFixed(2)}` : 'N/A' },
            ].map((m) => (
              <div key={m.label} className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
                <div className="text-[10px] text-[#868993]">{m.label}</div>
                <div className="text-xs font-mono font-semibold text-[#F0F3FA] mt-0.5 tabular-nums">{m.value}</div>
              </div>
            ))}
          </div>

          {/* Interactive 2-Stage DCF */}
          <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#F0F3FA]">
                Interactive 2-Stage DCF Valuation Model
              </div>
              {dcf && dcf.intrinsicValuePerShare > 0 && (
                <div className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                  dcf.verdict === 'UNDERVALUED'
                    ? 'text-[#089981] bg-[#089981]/15 border-[#089981]/40'
                    : dcf.verdict === 'OVERVALUED'
                    ? 'text-[#F23645] bg-[#F23645]/15 border-[#F23645]/40'
                    : 'text-[#F59E0B] bg-[#F59E0B]/15 border-[#F59E0B]/40'
                }`}>
                  {dcf.verdict} · {dcf.upsidePct >= 0 ? '+' : ''}{dcf.upsidePct}% vs Market
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                { label: 'Growth %', key: 'revenueGrowthPct', step: 0.5 },
                { label: 'FCF Margin %', key: 'fcfMarginPct', step: 0.5 },
                { label: 'WACC %', key: 'discountRatePct', step: 0.25 },
                { label: 'Terminal g %', key: 'terminalGrowthPct', step: 0.25 },
                { label: 'Years', key: 'projectionYears', step: 1 },
              ].map((inp) => (
                <label key={inp.key} className="block text-[10px] text-[#868993]">
                  {inp.label}
                  <input
                    type="number"
                    step={inp.step}
                    value={(dcfInputs as any)[inp.key]}
                    onChange={(e) =>
                      setDcfInputs((prev) => ({ ...prev, [inp.key]: Number(e.target.value) }))
                    }
                    className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]"
                  />
                </label>
              ))}
            </div>

            {dcf && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono tabular-nums">
                <div className="p-2.5 rounded bg-[#131722] border border-[#2A2E39]">
                  <div className="text-[10px] text-[#868993]">Intrinsic Value / Share</div>
                  <div className="text-base font-bold text-[#F0F3FA]">
                    {dcf.intrinsicValuePerShare > 0 ? `$${dcf.intrinsicValuePerShare.toFixed(2)}` : 'Insufficient FCF'}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[#131722] border border-[#2A2E39]">
                  <div className="text-[10px] text-[#868993]">Current Price</div>
                  <div className="text-base font-bold text-[#D1D4DC]">${dcf.currentPrice.toFixed(2)}</div>
                </div>
                <div className="p-2.5 rounded bg-[#131722] border border-[#2A2E39]">
                  <div className="text-[10px] text-[#868993]">PV of Cash Flows</div>
                  <div className="text-sm font-semibold text-[#D1D4DC]">{fmtCompact(dcf.pvOfCashFlows)}</div>
                </div>
                <div className="p-2.5 rounded bg-[#131722] border border-[#2A2E39]">
                  <div className="text-[10px] text-[#868993]">Equity Value</div>
                  <div className="text-sm font-semibold text-[#D1D4DC]">{fmtCompact(dcf.equityValue)}</div>
                </div>
              </div>
            )}
          </div>

          {/* Thesis */}
          <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5 text-xs">
            <div className="font-semibold text-[#F0F3FA]">Institutional Thesis: {f.thesis.headline}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-[#D1D4DC]">
              <div>
                <div className="text-[#089981] font-semibold mb-1">Key Strengths</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {f.thesis.biggestStrengths.slice(0, 4).map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
              <div>
                <div className="text-[#F23645] font-semibold mb-1">Key Risks</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {f.thesis.keyRisks.slice(0, 4).map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            </div>
          </div>

          {/* Peer Comparisons */}
          {f.competitors.length > 0 && (
            <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
              <div className="px-3 py-2 text-xs font-semibold text-[#F0F3FA] border-b border-[#2A2E39]">
                Comparable Company Analysis
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Ticker</th>
                    <th className="py-2 px-3">Company</th>
                    <th className="py-2 px-3 text-right">Mkt Cap</th>
                    <th className="py-2 px-3 text-right">Score</th>
                    <th className="py-2 px-3 text-right">P/E</th>
                    <th className="py-2 px-3 text-right">Fwd P/E</th>
                    <th className="py-2 px-3 text-right">Rev Gr</th>
                    <th className="py-2 px-3 text-right">Op Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                  {f.competitors.map((c) => (
                    <tr key={c.symbol} className="hover:bg-[#2A2E39]/40">
                      <td className="py-2 px-3 font-semibold text-[#90CAF9]">{c.symbol}</td>
                      <td className="py-2 px-3 text-[#D1D4DC] font-sans truncate max-w-[180px]">{c.companyName}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(c.marketCap)}</td>
                      <td className="py-2 px-3 text-right text-[#F0F3FA]">{c.overallScore ?? 'N/A'}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(c.peRatio, 1)}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(c.forwardPe, 1)}</td>
                      <td className={`py-2 px-3 text-right ${(c.revenueGrowthYoYPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                        {fmtNum(c.revenueGrowthYoYPct, 1, '%')}
                      </td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(c.operatingMarginPct, 1, '%')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Annual Financial Statements */}
          {f.annualHistory.length > 0 && (
            <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
              <div className="px-3 py-2 text-xs font-semibold text-[#F0F3FA] border-b border-[#2A2E39]">
                Annual Financial Statements Summary
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Period</th>
                    <th className="py-2 px-3 text-right">Revenue</th>
                    <th className="py-2 px-3 text-right">Net Income</th>
                    <th className="py-2 px-3 text-right">EPS</th>
                    <th className="py-2 px-3 text-right">Op Margin</th>
                    <th className="py-2 px-3 text-right">Free Cash Flow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                  {f.annualHistory.slice(-5).reverse().map((a) => (
                    <tr key={a.period} className="hover:bg-[#2A2E39]/40">
                      <td className="py-2 px-3 text-[#F0F3FA]">{a.period}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(a.revenue)}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(a.netIncome)}</td>
                      <td className="py-2 px-3 text-right text-[#F0F3FA]">{a.eps != null ? `$${a.eps.toFixed(2)}` : 'N/A'}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(a.operatingMarginPct, 1, '%')}</td>
                      <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtCompact(a.freeCashFlow)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
};

/* =========================== #9 AI Stock Comparison =========================== */
export const ComparisonPanel: React.FC<CommonPanelProps> = ({ onOpenAnalyzer }) => {
  const [input, setInput] = useState('NVDA, AAPL, MSFT, AMD');
  const [rows, setRows] = useState<ComparisonRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCompare = async () => {
    const symbols = input
      .split(/[,\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 5);
    if (symbols.length < 2) {
      setError('Enter 2 to 5 ticker symbols separated by commas.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/intelligence/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg?.error || `HTTP ${res.status}`);
      }
      const json = await res.json();
      setRows(json.rows || []);
    } catch (e: any) {
      setError(e?.message || 'Comparison failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runCompare();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-[#2962FF]" /> AI Stock Comparison &amp; Ranking
          </h3>
          <p className="text-[11px] text-[#868993]">
            Compare up to 5 stocks across technicals, fundamentals, valuation, growth, and overall AI composite rank.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="NVDA, AAPL, MSFT"
            className="px-2.5 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-56"
          />
          <button
            type="button"
            onClick={() => void runCompare()}
            disabled={loading}
            className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Comparing...' : 'Compare'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {rows.length > 0 && (
        <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
              <tr>
                <th className="py-2 px-3">Rank</th>
                <th className="py-2 px-3">Ticker</th>
                <th className="py-2 px-3 text-right">Price</th>
                <th className="py-2 px-3">Signal</th>
                <th className="py-2 px-3 text-right">Overall</th>
                <th className="py-2 px-3 text-right">Tech</th>
                <th className="py-2 px-3 text-right">Fund.</th>
                <th className="py-2 px-3 text-right">Val Score</th>
                <th className="py-2 px-3 text-right">Growth Score</th>
                <th className="py-2 px-3 text-right">P/E</th>
                <th className="py-2 px-3 text-right">Rev Gr</th>
                <th className="py-2 px-3 text-right">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
              {rows.map((row) => (
                <tr key={row.symbol} className="hover:bg-[#2A2E39]/40">
                  <td className="py-2 px-3 font-bold text-[#F59E0B]">#{row.rank}</td>
                  <td className="py-2 px-3">
                    <button
                      type="button"
                      onClick={() => onOpenAnalyzer?.(row.symbol)}
                      className="font-semibold text-[#90CAF9] hover:underline cursor-pointer"
                    >
                      {row.symbol}
                    </button>
                    <div className="text-[10px] text-[#868993] font-sans truncate max-w-[140px]">{row.sector}</div>
                  </td>
                  <td className="py-2 px-3 text-right text-[#F0F3FA]">${row.price.toFixed(2)}</td>
                  <td className="py-2 px-3">
                    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${signalTone(row.signal)}`}>
                      {row.signal}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right font-bold text-[#F0F3FA]">{row.overallScore.toFixed(1)}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{row.technicalScore.toFixed(0)}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{row.fundamentalScore != null ? row.fundamentalScore.toFixed(0) : 'N/A'}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{row.valuationScore != null ? row.valuationScore.toFixed(0) : 'N/A'}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{row.growthScore != null ? row.growthScore.toFixed(0) : 'N/A'}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(row.peRatio, 1)}</td>
                  <td className={`py-2 px-3 text-right ${(row.revenueGrowthPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                    {fmtNum(row.revenueGrowthPct, 1, '%')}
                  </td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{fmtNum(row.netMarginPct, 1, '%')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* =========================== #12 Institutional Activity, Short & Options =========================== */
export const InstitutionalPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const { data, loading, error, reload } = useResearchBundle(activeSymbol);
  const f = data?.fundamentals;
  const r = f?.raw;
  const so = data?.shortOptions;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-[#2962FF]" /> Institutional Activity, Short Interest &amp; Options — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Insider buying/selling, institutional ownership, short float &amp; squeeze risk, and live options chain activity when available.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {loading && !data && (
        <div className="p-6 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          Fetching ownership, short interest, and live options data for {activeSymbol}...
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {[
              { label: 'Insider Ownership', value: fmtNum(r?.insiderOwnershipPct, 2, '%') },
              { label: 'Institutional Own.', value: fmtNum(r?.institutionalOwnershipPct, 2, '%') },
              { label: '6M Insider Buys', value: r?.insiderBuyTxCount6M != null ? String(r.insiderBuyTxCount6M) : 'N/A' },
              { label: '6M Insider Sells', value: r?.insiderSellTxCount6M != null ? String(r.insiderSellTxCount6M) : 'N/A' },
              { label: 'Short % of Float', value: fmtNum(so?.shortFloatPct, 2, '%') },
              { label: 'Days to Cover', value: fmtNum(so?.shortRatioDays, 2, 'd') },
            ].map((m) => (
              <div key={m.label} className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
                <div className="text-[10px] text-[#868993]">{m.label}</div>
                <div className="text-sm font-mono font-semibold text-[#F0F3FA] mt-0.5 tabular-nums">{m.value}</div>
              </div>
            ))}
          </div>

          {so && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#F0F3FA]">
                  <span>Short Squeeze Risk Assessment</span>
                  <span className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                    so.squeezeRiskLabel === 'EXTREME' || so.squeezeRiskLabel === 'HIGH'
                      ? 'bg-[#F23645]/20 text-[#F23645]'
                      : so.squeezeRiskLabel === 'MODERATE'
                      ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                      : 'bg-[#089981]/20 text-[#089981]'
                  }`}>
                    {so.squeezeRiskLabel} · {so.squeezeRiskScore}/100
                  </span>
                </div>
                <div className="h-2 rounded bg-[#131722] overflow-hidden">
                  <div
                    className={`h-full ${
                      so.squeezeRiskScore >= 55 ? 'bg-[#F23645]' : so.squeezeRiskScore >= 35 ? 'bg-[#F59E0B]' : 'bg-[#089981]'
                    }`}
                    style={{ width: `${so.squeezeRiskScore}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#D1D4DC]">
                  <div>Shares Short: {so.sharesShort != null ? so.sharesShort.toLocaleString() : 'N/A'}</div>
                  <div>Prior Month: {so.sharesShortPrior != null ? so.sharesShortPrior.toLocaleString() : 'N/A'}</div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
                <div className="text-xs font-semibold text-[#F0F3FA]">Live Options Activity</div>
                <p className="text-[11px] text-[#868993]">{so.optionsNote}</p>
                {so.optionsAvailable && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-[#868993]">Call Vol</div>
                      <div className="text-[#089981] font-semibold">{so.callVolume.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#868993]">Put Vol</div>
                      <div className="text-[#F23645] font-semibold">{so.putVolume.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#868993]">Put/Call Ratio</div>
                      <div className="text-[#F0F3FA] font-semibold">{fmtNum(so.putCallRatio, 2)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#868993]">Total OI</div>
                      <div className="text-[#D1D4DC] font-semibold">{(so.callOI + so.putOI).toLocaleString()}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {so?.unusualContracts && so.unusualContracts.length > 0 && (
            <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
              <div className="px-3 py-2 text-xs font-semibold text-[#F0F3FA] border-b border-[#2A2E39]">
                Unusual Options Contracts (Vol / OI &ge; 1.5x)
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Contract</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3 text-right">Strike</th>
                    <th className="py-2 px-3">Exp</th>
                    <th className="py-2 px-3 text-right">Volume</th>
                    <th className="py-2 px-3 text-right">Open Int</th>
                    <th className="py-2 px-3 text-right">Vol/OI</th>
                    <th className="py-2 px-3 text-right">IV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                  {so.unusualContracts.map((c) => (
                    <tr key={c.contractSymbol} className="hover:bg-[#2A2E39]/40">
                      <td className="py-1.5 px-3 text-[#D1D4DC]">{c.contractSymbol}</td>
                      <td className={`py-1.5 px-3 font-semibold ${c.type === 'CALL' ? 'text-[#089981]' : 'text-[#F23645]'}`}>{c.type}</td>
                      <td className="py-1.5 px-3 text-right text-[#F0F3FA]">${c.strike.toFixed(2)}</td>
                      <td className="py-1.5 px-3 text-[#868993]">{c.expiration}</td>
                      <td className="py-1.5 px-3 text-right text-[#F0F3FA]">{c.volume.toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right text-[#D1D4DC]">{c.openInterest.toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right text-[#F59E0B]">{c.volOiRatio.toFixed(2)}x</td>
                      <td className="py-1.5 px-3 text-right text-[#D1D4DC]">{fmtNum(c.impliedVolPct, 1, '%')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {f?.sourceNotes && f.sourceNotes.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39] text-[11px] text-[#868993]">
              <span className="font-semibold text-[#D1D4DC]">13F / SEC Filings &amp; Data Sources: </span>
              {f.sourceNotes.join(' · ')}
            </div>
          )}
        </>
      )}
    </div>
  );
};

/* =========================== #14 AI Automated Research Reports (PDF Export) =========================== */
const REPORT_TYPES: Array<{ id: ResearchReportType; label: string }> = [
  { id: 'COMPREHENSIVE', label: 'Comprehensive' },
  { id: 'TECHNICAL', label: 'Technical' },
  { id: 'FUNDAMENTAL', label: 'Fundamental' },
  { id: 'VALUATION', label: 'Valuation' },
  { id: 'EARNINGS', label: 'Earnings' },
  { id: 'RISK', label: 'Risk' },
];

export const ReportsPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const [reportType, setReportType] = useState<ResearchReportType>('COMPREHENSIVE');
  const [report, setReport] = useState<AutomatedReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    const clean = activeSymbol.trim().toUpperCase() || 'AAPL';
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/intelligence/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: clean, reportType }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg?.error || `HTTP ${res.status}`);
      }
      const json = await res.json();
      setReport(json.report || null);
    } catch (e: any) {
      setError(e?.message || 'Report generation failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-[#2962FF]" /> AI Automated Research Reports — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Generate institutional-style reports from live app data and export cleanly as a downloadable PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {report && (
            <button
              type="button"
              onClick={() => exportResearchReportPdf(report)}
              className="px-3 py-1 rounded bg-[#089981] hover:bg-[#07806c] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
          )}
          <button
            type="button"
            onClick={() => void generate()}
            disabled={loading}
            className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Generating...' : 'Generate Report'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {REPORT_TYPES.map((rt) => (
          <button
            key={rt.id}
            type="button"
            onClick={() => setReportType(rt.id)}
            className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
              reportType === rt.id
                ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F0F3FA]'
                : 'bg-[#1E222D] border-[#2A2E39] text-[#868993] hover:text-[#D1D4DC]'
            }`}
          >
            {rt.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {!report && !loading && (
        <div className="p-8 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          Choose a report type above and click <strong className="text-[#F0F3FA]">Generate Report</strong> to compile live data for {activeSymbol.toUpperCase()}.
        </div>
      )}

      {report && (
        <div className="p-4 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#2A2E39] pb-3">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#2962FF]">
                {report.reportType} RESEARCH REPORT · {report.generatedAt}
              </div>
              <div className="text-lg font-bold text-[#F0F3FA]">
                {report.symbol} — {report.companyName}
              </div>
            </div>
            <div className="text-right">
              <div className={`inline-block px-2.5 py-1 rounded border text-xs font-mono font-bold ${signalTone(report.signal)}`}>
                {report.ratingLabel}
              </div>
              <div className="text-[11px] font-mono text-[#868993] mt-1">
                ${report.price.toFixed(2)} · {report.signal} ({report.confidence}% · Grade {report.grade})
              </div>
            </div>
          </div>

          <div className="text-xs text-[#D1D4DC] leading-relaxed">{report.executiveSummary}</div>

          <div className="space-y-3">
            {report.sections.map((sec, idx) => (
              <div key={idx} className="p-3 rounded bg-[#131722] border border-[#2A2E39] space-y-2">
                <div className="text-xs font-semibold text-[#F0F3FA]">{sec.title}</div>
                {sec.metrics && sec.metrics.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {sec.metrics.map((m) => (
                      <div key={m.label} className="p-2 rounded bg-[#1E222D] border border-[#2A2E39]">
                        <div className="text-[10px] text-[#868993]">{m.label}</div>
                        <div className="text-xs font-mono font-semibold text-[#F0F3FA]">{m.value}</div>
                      </div>
                    ))}
                  </div>
                )}
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-[#D1D4DC]">
                  {sec.bullets.map((b, bi) => (
                    <li key={bi}>{b}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="text-[10px] italic text-[#868993] border-t border-[#2A2E39] pt-2">
            {report.disclaimer}
          </div>
        </div>
      )}
    </div>
  );
};
