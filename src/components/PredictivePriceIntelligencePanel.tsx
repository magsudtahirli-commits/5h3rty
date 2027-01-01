import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Brain,
  Clock,
  Crosshair,
  History,
  Layers,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { PredictivePriceIntelligence, PredictiveTimeframe } from '../types/predictive';
import { PredictiveForecastChart } from './PredictiveForecastChart';
import { formatPrice } from '../engine/indicators';

interface PredictivePriceIntelligencePanelProps {
  symbol: string;
  asOfMs?: number | null;
}

const TF_OPTIONS: { tf: PredictiveTimeframe; label: string }[] = [
  { tf: '5m', label: '5m' },
  { tf: '15m', label: '15m' },
  { tf: '30m', label: '30m' },
  { tf: '1h', label: '1h' },
  { tf: '4h', label: '4h' },
  { tf: '1d', label: '1d' },
  { tf: '5d', label: '5d' },
];

export const PredictivePriceIntelligencePanel: React.FC<PredictivePriceIntelligencePanelProps> = ({
  symbol,
  asOfMs = null,
}) => {
  const [selectedTf, setSelectedTf] = useState<PredictiveTimeframe>('1d');
  const [activeTab, setActiveTab] = useState<'structure' | 'ml' | 'backtest'>('structure');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intel, setIntel] = useState<PredictivePriceIntelligence | null>(null);

  const loadIntelligence = async (sym: string, tf: PredictiveTimeframe, asOf: number | null) => {
    if (!sym) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ symbol: sym, timeframe: tf });
      if (asOf !== null && Number.isFinite(asOf)) qs.set('asOf', String(asOf));
      const res = await fetch(`/api/predictive-intelligence?${qs.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const json = await res.json();
      setIntel(json.intelligence || null);
    } catch (e: any) {
      setError(e?.message || 'Unable to load Predictive Price Intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIntelligence(symbol, selectedTf, asOfMs ?? null);
  }, [symbol, selectedTf, asOfMs]);

  const biasColor =
    intel?.bias === 'BULLISH'
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
      : intel?.bias === 'BEARISH'
      ? 'text-rose-400 border-rose-500/40 bg-rose-500/10'
      : 'text-amber-300 border-amber-500/40 bg-amber-500/10';

  return (
    <section className="p-3.5 sm:p-4 bg-[#1E222D] border border-[#2A2E39] rounded-xl flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#2A2E39]">
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Crosshair className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            <h2 className="text-xs sm:text-sm font-bold tracking-wider uppercase text-slate-100 font-mono">
              Predictive Price Intelligence
            </h2>
            {intel && (
              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold ${biasColor}`}>
                {intel.bias} · {intel.confidencePct}% CONF
              </span>
            )}
            {intel?.dataQuality.isDelayed && (
              <span className="px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[9.5px] font-mono">
                DELAYED ({intel.dataQuality.lastBarAgeMinutes}m)
              </span>
            )}
          </div>
          <p className="text-[10px] text-slate-400 font-mono">
            {intel
              ? `${intel.symbol} @ ${formatPrice(intel.currentPrice)} · Best Timeframe: ${intel.bestTimeframe.toUpperCase()} · Data Quality ${intel.dataQuality.qualityScore}/100`
              : `Multi-factor targets, causal historical pattern matching & chronological ML for ${symbol}`}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center bg-[#0c0e14] border border-[#2A2E39] rounded-lg p-0.5">
            {TF_OPTIONS.map((opt) => (
              <button
                key={opt.tf}
                type="button"
                onClick={() => setSelectedTf(opt.tf)}
                className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                  selectedTf === opt.tf
                    ? 'bg-cyan-500/20 text-cyan-300 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
                {intel?.bestTimeframe === opt.tf ? '★' : ''}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => loadIntelligence(symbol, selectedTf, asOfMs ?? null)}
            disabled={loading}
            className="px-2 py-1.5 bg-[#0c0e14] border border-[#2A2E39] rounded-lg text-[10px] font-mono text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {loading && !intel && (
        <div className="p-6 flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
          <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
          Training chronological models &amp; analyzing multi-timeframe structure for {symbol}...
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {intel && !intel.dataQuality.sufficientForPrediction && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs font-mono flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{intel.dataQuality.insufficientReason}</span>
        </div>
      )}

      {intel && intel.dataQuality.sufficientForPrediction && (
        <>
          {/* Data Quality Alerts */}
          {(intel.dataQuality.splitWarning || intel.dataQuality.extendedHoursSeparateNote) && (
            <div className="flex flex-wrap gap-2 text-[10px] font-mono">
              {intel.dataQuality.splitWarning && (
                <div className="px-2.5 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300">
                  {intel.dataQuality.splitWarning}
                </div>
              )}
              {intel.dataQuality.extendedHoursSeparateNote && (
                <div className="px-2.5 py-1 rounded bg-slate-800/80 border border-slate-700 text-slate-300">
                  {intel.dataQuality.extendedHoursSeparateNote}
                </div>
              )}
            </div>
          )}

          {/* TP1 / TP2 / TP3 + Invalidation Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {intel.targets.map((t) => (
              <div
                key={t.label}
                className={`p-3 rounded-lg border bg-[#131722] flex flex-col gap-1.5 ${
                  t.reliable ? 'border-emerald-500/30' : 'border-amber-500/30'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold text-slate-300 flex items-center gap-1">
                    <Target className="w-3 h-3 text-emerald-400" />
                    {t.label} · {t.role}
                  </span>
                  <span
                    className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded ${
                      t.reliable
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {t.reliable ? `${t.probabilityPct.toFixed(1)}%` : 'LOW REL'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="text-base font-bold text-white">{formatPrice(t.price)}</span>
                  <span className={`text-xs font-bold ${t.distancePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {t.distancePct >= 0 ? '+' : ''}
                    {t.distancePct.toFixed(2)}%
                  </span>
                </div>
                <div className="flex items-center gap-1 text-[10px] font-mono text-slate-400">
                  <Clock className="w-3 h-3 text-cyan-400" />
                  <span>{t.estimatedTimeLabel}</span>
                </div>
                {!t.reliable && t.unreliableReason && (
                  <p className="text-[9.5px] font-mono text-amber-300/90 leading-snug">{t.unreliableReason}</p>
                )}
                <ul className="text-[9.5px] font-mono text-slate-400 space-y-0.5 pt-1 border-t border-[#1f2535]">
                  {t.reasons.slice(0, 2).map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                  {t.historicalEvidence[0] && (
                    <li className="text-cyan-400/90">• {t.historicalEvidence[0]}</li>
                  )}
                </ul>
              </div>
            ))}

            {intel.invalidation && (
              <div className="p-3 rounded-lg border border-rose-500/35 bg-[#131722] flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold text-rose-300 flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3" />
                    Invalidation / Stop
                  </span>
                  <span className="text-[9px] font-mono font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-300">
                    {intel.invalidation.probabilityFirstPct.toFixed(1)}% FIRST
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <span className="text-base font-bold text-white">{formatPrice(intel.invalidation.price)}</span>
                  <span className="text-xs font-bold text-rose-400">
                    {intel.invalidation.distancePct > 0 ? '+' : ''}
                    {intel.invalidation.distancePct.toFixed(2)}%
                  </span>
                </div>
                {intel.expectedRange && (
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    Range: {formatPrice(intel.expectedRange.low)} – {formatPrice(intel.expectedRange.high)}
                  </div>
                )}
                <ul className="text-[9.5px] font-mono text-slate-400 space-y-0.5 pt-1 border-t border-[#1f2535]">
                  {intel.invalidation.reasons.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Interactive Forecast & Structure Chart */}
          <PredictiveForecastChart data={intel} height={310} />

          {/* Future Price Forecast Horizons */}
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[10.5px] font-mono uppercase tracking-wider text-slate-300 font-bold">
              Future Price Forecast Distribution (Central · Lower–Upper Range)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {intel.horizons.map((h) => (
                <div key={h.key} className="p-2 rounded-lg bg-[#131722] border border-[#242938] font-mono tabular-nums flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-[9.5px] text-slate-400">
                    <span>{h.label}</span>
                    <span className="text-cyan-400">{h.confidencePct}%</span>
                  </div>
                  <div className="text-xs font-bold text-white">{formatPrice(h.centralPrice)}</div>
                  <div className={`text-[9.5px] font-bold ${h.centralPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {h.centralPct >= 0 ? '+' : ''}
                    {h.centralPct.toFixed(2)}%
                  </div>
                  <div className="text-[8.5px] text-slate-500">
                    {formatPrice(h.lowerPrice)} – {formatPrice(h.upperPrice)}
                  </div>
                  <div className="text-[8px] text-slate-600 uppercase">
                    {h.basis === 'NATIVE_TIMEFRAME_MODEL' ? `native ${h.sourceTimeframe}` : 'vol proxy'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Multi-Timeframe Independent Prediction Matrix */}
          <div className="overflow-x-auto rounded-lg border border-[#242938]">
            <table className="w-full text-[10px] font-mono tabular-nums text-left">
              <thead className="bg-[#131722] text-slate-400 uppercase text-[9px]">
                <tr>
                  <th className="py-1.5 px-2.5">Timeframe</th>
                  <th className="py-1.5 px-2">Bias</th>
                  <th className="py-1.5 px-2 text-right">TP1 Target</th>
                  <th className="py-1.5 px-2 text-right">TP1 Prob</th>
                  <th className="py-1.5 px-2 text-right">Invalidation</th>
                  <th className="py-1.5 px-2 text-right">Forecast Range</th>
                  <th className="py-1.5 px-2 text-right">OOS Brier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b202e] bg-[#0c0e14]">
                {intel.multiTimeframe.map((m) => (
                  <tr
                    key={m.timeframe}
                    onClick={() => setSelectedTf(m.timeframe)}
                    className={`cursor-pointer hover:bg-[#151924] ${
                      selectedTf === m.timeframe ? 'bg-[#1a2030]' : ''
                    }`}
                  >
                    <td className="py-1.5 px-2.5 font-bold text-slate-200">
                      {m.label} {m.isBestTimeframe ? <span className="text-cyan-400">★ Best</span> : null}
                    </td>
                    <td
                      className={`py-1.5 px-2 font-bold ${
                        m.bias === 'BULLISH'
                          ? 'text-emerald-400'
                          : m.bias === 'BEARISH'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {m.bias} ({m.confidencePct}%)
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-200">
                      {m.tp1Price ? `${formatPrice(m.tp1Price)} (${m.tp1Pct && m.tp1Pct > 0 ? '+' : ''}${m.tp1Pct}%)` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right text-cyan-300">
                      {m.tp1ProbPct !== null ? `${m.tp1ProbPct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right text-rose-300">
                      {m.invalidationPrice ? formatPrice(m.invalidationPrice) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-400">
                      {formatPrice(m.expectedRangeLow)} – {formatPrice(m.expectedRangeHigh)}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-300">
                      {m.oosBrierScore !== null ? m.oosBrierScore.toFixed(2) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Detail Sub-Tabs */}
          <div className="flex items-center gap-1 border-b border-[#2A2E39] pb-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('structure')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono flex items-center gap-1 cursor-pointer ${
                activeTab === 'structure' ? 'bg-cyan-500/20 text-cyan-300 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3 h-3" />
              Structure, Zones &amp; Explanation
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ml')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono flex items-center gap-1 cursor-pointer ${
                activeTab === 'ml' ? 'bg-cyan-500/20 text-cyan-300 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Brain className="w-3 h-3" />
              Historical Patterns &amp; ML Models
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backtest')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono flex items-center gap-1 cursor-pointer ${
                activeTab === 'backtest' ? 'bg-cyan-500/20 text-cyan-300 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 className="w-3 h-3" />
              Backtest &amp; Calibration
            </button>
          </div>

          {activeTab === 'structure' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[10px] font-mono">
              <div className="p-3 rounded-lg bg-[#131722] border border-[#242938] flex flex-col gap-1.5">
                <div className="text-slate-200 font-bold uppercase flex items-center gap-1">
                  <Activity className="w-3 h-3 text-cyan-400" />
                  Market Structure &amp; Liquidity
                </div>
                <div className="text-slate-400">
                  Trend: <strong className="text-slate-200">{intel.marketStructure.trend}</strong> ({intel.marketStructure.trendStrength}/100)
                </div>
                <div className="text-slate-400">
                  Sequence: <strong className="text-slate-200">{intel.marketStructure.sequence.join(' → ') || 'Mixed'}</strong> · BOS: <strong className="text-cyan-300">{intel.marketStructure.bos}</strong> · CHoCH: <strong className="text-amber-300">{intel.marketStructure.choch}</strong>
                </div>
                <div className="text-slate-400">
                  PDH/PDL: {intel.liquidity.prevDayHigh ? formatPrice(intel.liquidity.prevDayHigh) : '—'} / {intel.liquidity.prevDayLow ? formatPrice(intel.liquidity.prevDayLow) : '—'}
                </div>
                <div className="text-slate-400">
                  PWH/PWL: {intel.liquidity.prevWeekHigh ? formatPrice(intel.liquidity.prevWeekHigh) : '—'} / {intel.liquidity.prevWeekLow ? formatPrice(intel.liquidity.prevWeekLow) : '—'}
                </div>
                <div className="text-slate-400">
                  POC: <strong className="text-cyan-300">{intel.volume.poc ? formatPrice(intel.volume.poc) : '—'}</strong> · Flow: <strong className="text-slate-200">{intel.volume.accumulationBias}</strong> · RelVol {intel.volume.relVol}x
                </div>
                <div className="text-slate-400">
                  RSI {intel.technicals.rsi14} · ATR {intel.technicals.atrPct}% · Supertrend {intel.technicals.supertrendBias}
                </div>
                {intel.priceAction.patterns.length > 0 && (
                  <div className="text-emerald-300 pt-1 border-t border-[#1f2535]">
                    Patterns: {intel.priceAction.patterns.join(', ')}
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-[#131722] border border-[#242938] flex flex-col gap-1.5">
                <div className="text-slate-200 font-bold uppercase">Supply / Demand &amp; Key S/R</div>
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {intel.supplyDemandZones.map((z) => (
                    <div key={z.id} className="flex items-center justify-between text-[9.5px] border-b border-[#1c2230] pb-0.5">
                      <span className={z.kind === 'DEMAND' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {z.kind} ({z.status})
                      </span>
                      <span className="text-slate-300 tabular-nums">
                        {formatPrice(z.low)}–{formatPrice(z.high)}
                      </span>
                      <span className="text-slate-500">Str {z.strength}</span>
                    </div>
                  ))}
                  {intel.supplyDemandZones.length === 0 && (
                    <div className="text-slate-500">No active unmitigated zones detected.</div>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#131722] border border-[#242938] flex flex-col gap-1.5">
                <div className="text-slate-200 font-bold uppercase flex items-center gap-1">
                  {intel.bias === 'BEARISH' ? (
                    <TrendingDown className="w-3 h-3 text-rose-400" />
                  ) : (
                    <TrendingUp className="w-3 h-3 text-emerald-400" />
                  )}
                  Prediction Explanation &amp; Risks
                </div>
                <ul className="space-y-1 text-slate-300 text-[9.5px] leading-snug">
                  {intel.explanationSummary.map((line, i) => (
                    <li key={i}>• {line}</li>
                  ))}
                </ul>
                <div className="pt-1 border-t border-[#1f2535] text-rose-300 text-[9.5px] space-y-0.5">
                  {intel.invalidationRisks.map((line, i) => (
                    <div key={i}>⚠ {line}</div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'ml' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[10px] font-mono">
              <div className="p-3 rounded-lg bg-[#131722] border border-[#242938] flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-bold uppercase flex items-center gap-1">
                    <History className="w-3 h-3 text-cyan-400" />
                    Historical Pattern Matching
                  </span>
                  <span className="text-slate-400">{intel.historicalPatterns.matchedCount} / {intel.historicalPatterns.sampleCount} setups</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-1.5 rounded bg-[#0c0e14] border border-[#1f2535]">
                    <div className="text-[8.5px] text-slate-500">TP1 REACH</div>
                    <div className="text-xs font-bold text-emerald-400">{intel.historicalPatterns.tp1ReachRatePct}%</div>
                  </div>
                  <div className="p-1.5 rounded bg-[#0c0e14] border border-[#1f2535]">
                    <div className="text-[8.5px] text-slate-500">AVG MFE / MAE</div>
                    <div className="text-[11px] font-bold text-slate-200">
                      {intel.historicalPatterns.avgMfePct}% / {intel.historicalPatterns.avgMaePct}%
                    </div>
                  </div>
                  <div className="p-1.5 rounded bg-[#0c0e14] border border-[#1f2535]">
                    <div className="text-[8.5px] text-slate-500">MED TIME</div>
                    <div className="text-[11px] font-bold text-cyan-300">
                      {intel.historicalPatterns.medianTimeToTp1Label || '—'}
                    </div>
                  </div>
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {intel.historicalPatterns.topMatches.map((m, i) => (
                    <div key={i} className="flex items-center justify-between text-[9.5px] border-b border-[#1c2230] pb-0.5">
                      <span className="text-slate-400">{new Date(m.time).toLocaleDateString()}</span>
                      <span className="text-cyan-400">{m.similarityPct.toFixed(0)}% sim</span>
                      <span className={m.forwardReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {m.forwardReturnPct >= 0 ? '+' : ''}
                        {m.forwardReturnPct.toFixed(2)}%
                      </span>
                      <span className="text-slate-500">MFE {m.mfePct.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#131722] border border-[#242938] flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-bold uppercase flex items-center gap-1">
                    <Brain className="w-3 h-3 text-cyan-400" />
                    Chronological ML Ensemble
                  </span>
                  <span className="text-slate-400">
                    {intel.ml.trainSamples}/{intel.ml.valSamples}/{intel.ml.testSamples} split
                  </span>
                </div>
                <div className="text-[9.5px] text-slate-400">
                  Distribution (Q10–Q90): <strong className="text-slate-200">{intel.ml.q10Pct}% · {intel.ml.q25Pct}% · {intel.ml.q50Pct}% · {intel.ml.q75Pct}% · {intel.ml.q90Pct}%</strong>
                </div>
                <div className="space-y-1.5">
                  {intel.ml.models.map((m) => (
                    <div key={m.name} className="p-1.5 rounded bg-[#0c0e14] border border-[#1f2535] flex flex-col gap-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-200 text-[9.5px]">{m.name}</span>
                        <span
                          className={`text-[8.5px] px-1 py-0.5 rounded font-bold ${
                            m.mode === 'LIVE_TRAINED'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {m.mode === 'LIVE_TRAINED' ? 'LIVE TRAINED' : 'EXTERNAL GPU REQ'}
                        </span>
                      </div>
                      <div className="text-[9px] text-slate-400">
                        {m.statusNote}
                        {m.brierScore !== null ? ` · OOS Brier ${m.brierScore}` : ''}
                        {m.maePct !== null ? ` · OOS MAE ${m.maePct}%` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'backtest' && (
            <div className="flex flex-col gap-2.5 text-[10px] font-mono">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-center">
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">TP1 HIT RATE</div>
                  <div className="text-sm font-bold text-emerald-400">{intel.backtest.tp1HitRatePct}%</div>
                </div>
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">TP2 / TP3 HIT</div>
                  <div className="text-xs font-bold text-cyan-300">
                    {intel.backtest.tp2HitRatePct}% / {intel.backtest.tp3HitRatePct}%
                  </div>
                </div>
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">INVAL FIRST</div>
                  <div className="text-sm font-bold text-rose-400">{intel.backtest.invalidationFirstRatePct}%</div>
                </div>
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">AMBIGUOUS</div>
                  <div className="text-sm font-bold text-amber-300">
                    {intel.backtest.ambiguousCount} ({intel.backtest.ambiguousPct}%)
                  </div>
                </div>
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">AVG ERR / BRIER</div>
                  <div className="text-xs font-bold text-slate-200">
                    {intel.backtest.avgForecastErrorPct}% / {intel.backtest.brierScore ?? '—'}
                  </div>
                </div>
                <div className="p-2 rounded bg-[#131722] border border-[#242938]">
                  <div className="text-[8.5px] text-slate-500">AVG TIME TP1</div>
                  <div className="text-xs font-bold text-slate-200">{intel.backtest.avgTimeToTp1Label || '—'}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded bg-[#131722] border border-[#242938]">
                  <div className="font-bold text-slate-200 uppercase mb-1">Accuracy by Market Condition</div>
                  {intel.backtest.byCondition.map((c) => (
                    <div key={c.condition} className="flex justify-between text-[9.5px] border-b border-[#1c2230] py-0.5">
                      <span className="text-slate-300">{c.condition} ({c.samples})</span>
                      <span className="text-emerald-400">TP1 {c.tp1HitRatePct}%</span>
                      <span className="text-slate-400">Err {c.avgForecastErrorPct}%</span>
                    </div>
                  ))}
                </div>
                <div className="p-2.5 rounded bg-[#131722] border border-[#242938]">
                  <div className="font-bold text-slate-200 uppercase mb-1">Probability Calibration</div>
                  {intel.backtest.calibrationBuckets.map((b) => (
                    <div key={b.label} className="flex justify-between text-[9.5px] border-b border-[#1c2230] py-0.5">
                      <span className="text-slate-300">{b.label} (n={b.count})</span>
                      <span className="text-cyan-300">Pred {b.predictedProbAvgPct}%</span>
                      <span className="text-emerald-400">Real {b.realizedHitRatePct}%</span>
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-[9.5px] text-slate-400">{intel.backtest.dataNote}</p>
            </div>
          )}

          {/* Transparent Infrastructure Notice */}
          <div className="pt-2 border-t border-[#242938] text-[9px] font-mono text-slate-500 space-y-0.5">
            {intel.externalInfraNotes.map((n, i) => (
              <div key={i}>• {n}</div>
            ))}
          </div>
        </>
      )}
    </section>
  );
};
