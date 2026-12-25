import React, { useEffect, useState } from 'react';
import { RefreshCw, ExternalLink, TrendingUp, TrendingDown, AlertTriangle } from 'lucide-react';
import {
  EconomicIntelligenceResult,
  OpportunityRankingItem,
  SectorIntelligenceResult,
} from '../../types/intelligence';
import { formatPrice } from '../../engine/indicators';

interface CommonProps {
  activeSymbol: string;
  onSelectSymbol?: (sym: string) => void;
  onOpenAnalyzer?: (sym: string) => void;
  onAskAi?: (sym: string, prompt?: string) => void;
}

export const MarketNewsPanel: React.FC<CommonProps> = ({ activeSymbol, onOpenAnalyzer }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'ALL' | 'BREAKING' | 'PREMARKET' | 'EARNINGS' | 'ECONOMIC'>('ALL');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = activeSymbol ? `?symbol=${encodeURIComponent(activeSymbol)}` : '';
      const res = await fetch(`/api/intelligence/market-news${qs}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
    } catch (e: any) {
      setError(e?.message || 'Failed to load market news intelligence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [activeSymbol]);

  const pulse = data?.marketPulse;
  const breaking = data?.breakingAlerts || [];
  const pmItems = data?.preMarketItems || [];
  const earnings = data?.earningsNews || [];
  const econ = data?.economicHeadlines || [];
  const general = data?.generalHeadlines || [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(['ALL', 'BREAKING', 'PREMARKET', 'EARNINGS', 'ECONOMIC'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                filter === tab
                  ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F0F3FA]'
                  : 'bg-[#1E222D] border-[#2A2E39] text-[#868993] hover:text-[#D1D4DC]'
              }`}
            >
              {tab === 'ALL' ? 'All Feeds' : tab === 'BREAKING' ? 'Breaking Alerts' : tab === 'PREMARKET' ? 'Pre-Market' : tab === 'EARNINGS' ? 'Earnings' : 'Economic'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh Live Feeds
        </button>
      </div>

      {error && <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>}

      {pulse?.indices?.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
          {pulse.indices.slice(0, 6).map((idx: any) => (
            <div key={idx.symbol} className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-mono">{idx.label || idx.symbol}</div>
              <div className="text-sm font-mono font-semibold text-[#F0F3FA] tabular-nums">
                {Number(idx.price).toFixed(2)}
              </div>
              <div className={`text-[11px] font-mono tabular-nums ${(idx.changePct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                {(idx.changePct ?? 0) >= 0 ? '+' : ''}
                {Number(idx.changePct ?? 0).toFixed(2)}%
              </div>
            </div>
          ))}
        </div>
      )}

      {(filter === 'ALL' || filter === 'BREAKING') && breaking.length > 0 && (
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
          <div className="text-xs font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B]" />
            Breaking Alerts &amp; Impact Predictions ({breaking.length})
          </div>
          <div className="divide-y divide-[#2A2E39]">
            {breaking.map((it: any, i: number) => (
              <div key={i} className="py-2 flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    {it.symbol && (
                      <button
                        type="button"
                        onClick={() => onOpenAnalyzer?.(it.symbol)}
                        className="px-1.5 py-0.5 rounded bg-[#2962FF]/20 text-[#90CAF9] font-mono text-[10px] font-semibold cursor-pointer"
                      >
                        {it.symbol}
                      </button>
                    )}
                    <span className={`text-[10px] font-mono font-semibold ${it.sentiment === 'BULLISH' ? 'text-[#089981]' : it.sentiment === 'BEARISH' ? 'text-[#F23645]' : 'text-[#868993]'}`}>
                      {it.sentiment} · {it.catalystScore}/100
                    </span>
                    <span className="text-[10px] text-[#868993]">{it.catalystType}</span>
                  </div>
                  <span className="text-[10px] text-[#868993] font-mono">{it.publishedAt}</span>
                </div>
                <a href={it.link} target="_blank" rel="noopener noreferrer" className="text-[12.5px] text-[#F0F3FA] hover:text-[#90CAF9] inline-flex items-center gap-1">
                  <span>{it.title}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                </a>
                <div className="text-[11px] text-[#B2B5BE]">{it.impactPrediction}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(filter === 'ALL' || filter === 'PREMARKET' || filter === 'EARNINGS') && (
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
          <div className="text-xs font-semibold text-[#F0F3FA]">
            {filter === 'EARNINGS' ? 'Earnings Announcements & Guidance' : 'Pre-Market & Recent Catalyst Stream'}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] font-mono">
              <thead className="text-[#868993] border-b border-[#2A2E39]">
                <tr>
                  <th className="py-1.5 pr-2">Ticker</th>
                  <th className="py-1.5 pr-2">Type</th>
                  <th className="py-1.5 pr-2">Bias</th>
                  <th className="py-1.5 pr-2">Move</th>
                  <th className="py-1.5 pr-2">Headline</th>
                  <th className="py-1.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]">
                {(filter === 'EARNINGS' ? earnings : pmItems).slice(0, 14).map((it: any, i: number) => (
                  <tr key={i} className="hover:bg-[#131722]/60">
                    <td className="py-1.5 pr-2 font-semibold text-[#90CAF9] cursor-pointer" onClick={() => it.symbol && onOpenAnalyzer?.(it.symbol)}>
                      {it.symbol || '—'}
                    </td>
                    <td className="py-1.5 pr-2 text-[#B2B5BE]">{it.catalystType}</td>
                    <td className={`py-1.5 pr-2 ${it.sentiment === 'BULLISH' ? 'text-[#089981]' : it.sentiment === 'BEARISH' ? 'text-[#F23645]' : 'text-[#868993]'}`}>
                      {it.sentiment}
                    </td>
                    <td className={`py-1.5 pr-2 tabular-nums ${(it.movePct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                      {it.movePct != null ? `${it.movePct >= 0 ? '+' : ''}${it.movePct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-1.5 pr-2 font-sans text-[#D1D4DC] max-w-md truncate">
                      <a href={it.link} target="_blank" rel="noopener noreferrer" className="hover:text-[#90CAF9]">
                        {it.title}
                      </a>
                    </td>
                    <td className="py-1.5 text-[#868993] whitespace-nowrap">{it.publishedAtEt || it.sessionLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(filter === 'ALL' || filter === 'ECONOMIC') && econ.length > 0 && (
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
          <div className="text-xs font-semibold text-[#F0F3FA]">Economic &amp; Fed News Flow</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {econ.slice(0, 8).map((h: any, i: number) => (
              <a
                key={i}
                href={h.url}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 rounded bg-[#131722] border border-[#2A2E39] hover:border-[#2962FF]/50 text-xs text-[#D1D4DC] block"
              >
                <div className="font-medium leading-snug">{h.title}</div>
                <div className="text-[10px] text-[#868993] mt-1 font-mono">{h.source} · {h.relativeAge}</div>
              </a>
            ))}
          </div>
        </div>
      )}

      {filter === 'ALL' && general.length > 0 && (
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
          <div className="text-xs font-semibold text-[#F0F3FA]">Real-Time Market Headlines</div>
          <div className="divide-y divide-[#2A2E39]">
            {general.slice(0, 10).map((h: any, i: number) => (
              <a key={i} href={h.url} target="_blank" rel="noopener noreferrer" className="py-1.5 flex items-center justify-between gap-2 text-xs text-[#D1D4DC] hover:text-[#90CAF9]">
                <span className="truncate">{h.title}</span>
                <span className="text-[10px] text-[#868993] font-mono whitespace-nowrap">{h.source} · {h.relativeAge}</span>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const SectorPanel: React.FC<CommonProps> = ({ onOpenAnalyzer }) => {
  const [data, setData] = useState<SectorIntelligenceResult | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/intelligence/sectors');
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-[#B2B5BE]">
          {data?.rotationSummary || 'Loading 11 SPDR Sector ETFs vs S&P 500 (SPY)...'}
        </div>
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

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] font-mono text-[#868993] uppercase">SPY Benchmark</div>
              <div className="text-xs font-mono text-[#F0F3FA] mt-1">
                1D: <span className={data.spyChg1dPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>{data.spyChg1dPct >= 0 ? '+' : ''}{data.spyChg1dPct}%</span> ·{' '}
                1M: <span className={data.spyChg1mPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>{data.spyChg1mPct >= 0 ? '+' : ''}{data.spyChg1mPct}%</span> ·{' '}
                3M: <span className={data.spyChg3mPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>{data.spyChg3mPct >= 0 ? '+' : ''}{data.spyChg3mPct}%</span>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#089981]/30">
              <div className="text-[10px] font-mono text-[#089981] uppercase inline-flex items-center gap-1">
                <TrendingUp className="w-3 h-3" /> Strongest Sectors
              </div>
              <div className="text-xs text-[#F0F3FA] mt-1">{data.strongestSectors.join(' · ')}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#F23645]/30">
              <div className="text-[10px] font-mono text-[#F23645] uppercase inline-flex items-center gap-1">
                <TrendingDown className="w-3 h-3" /> Weakest Sectors
              </div>
              <div className="text-xs text-[#F0F3FA] mt-1">{data.weakestSectors.join(' · ')}</div>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-left text-[11px] font-mono">
              <thead className="text-[#868993] border-b border-[#2A2E39]">
                <tr>
                  <th className="py-1.5 pr-3">Sector (ETF)</th>
                  <th className="py-1.5 pr-3">Price</th>
                  <th className="py-1.5 pr-3">1D</th>
                  <th className="py-1.5 pr-3">5D</th>
                  <th className="py-1.5 pr-3">1M</th>
                  <th className="py-1.5 pr-3">3M</th>
                  <th className="py-1.5 pr-3">RS vs SPY (1M)</th>
                  <th className="py-1.5 pr-3">Rotation</th>
                  <th className="py-1.5">Top Opportunities</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]">
                {data.sectors.map((s) => (
                  <tr key={s.symbol} className="hover:bg-[#131722]/60">
                    <td className="py-2 pr-3 font-sans text-[#F0F3FA]">
                      {s.sector} <span className="font-mono text-[#868993]">({s.symbol})</span>
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-[#D1D4DC]">{formatPrice(s.price)}</td>
                    <td className={`py-2 pr-3 tabular-nums ${s.chg1dPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{s.chg1dPct >= 0 ? '+' : ''}{s.chg1dPct}%</td>
                    <td className={`py-2 pr-3 tabular-nums ${s.chg5dPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{s.chg5dPct >= 0 ? '+' : ''}{s.chg5dPct}%</td>
                    <td className={`py-2 pr-3 tabular-nums ${s.chg1mPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{s.chg1mPct >= 0 ? '+' : ''}{s.chg1mPct}%</td>
                    <td className={`py-2 pr-3 tabular-nums ${s.chg3mPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{s.chg3mPct >= 0 ? '+' : ''}{s.chg3mPct}%</td>
                    <td className={`py-2 pr-3 tabular-nums ${s.relStrength1mVsSpy >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>{s.relStrength1mVsSpy >= 0 ? '+' : ''}{s.relStrength1mVsSpy}%</td>
                    <td className={`py-2 pr-3 font-semibold ${s.trend === 'LEADING' ? 'text-[#089981]' : s.trend === 'IMPROVING' ? 'text-[#90CAF9]' : s.trend === 'WEAKENING' ? 'text-[#F59E0B]' : 'text-[#F23645]'}`}>
                      {s.trend}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {s.topOpportunities.map((o) => (
                          <button
                            key={o.symbol}
                            type="button"
                            onClick={() => onOpenAnalyzer?.(o.symbol)}
                            className="px-1.5 py-0.5 rounded bg-[#131722] border border-[#2A2E39] text-[#90CAF9] hover:border-[#2962FF] cursor-pointer"
                          >
                            {o.symbol}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export const EconomicPanel: React.FC = () => {
  const [data, setData] = useState<EconomicIntelligenceResult | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/intelligence/economic');
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-[#B2B5BE]">
          {data?.rateRegime || 'Loading live Treasury yields, inflation indicators, and Fed news...'}
        </div>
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

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] font-mono text-[#868993] uppercase">Yield Curve (10Y - 3M)</div>
              <div className={`text-lg font-mono font-bold tabular-nums ${data.curveStatus === 'INVERTED' ? 'text-[#F23645]' : data.curveStatus === 'NORMAL' ? 'text-[#089981]' : 'text-[#F59E0B]'}`}>
                {data.yieldCurveSpread10y3m != null ? `${data.yieldCurveSpread10y3m >= 0 ? '+' : ''}${data.yieldCurveSpread10y3m.toFixed(2)}%` : 'N/A'} · {data.curveStatus}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] font-mono text-[#868993] uppercase">Inflation Pulse</div>
              <div className="text-xs text-[#F0F3FA] mt-1">{data.inflationBias}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] font-mono text-[#868993] uppercase">Rate Regime</div>
              <div className="text-xs text-[#F0F3FA] mt-1">{data.rateRegime}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {data.macroQuotes.map((q) => (
              <div key={q.symbol} className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
                <div className="text-[10px] text-[#868993] font-mono">{q.label}</div>
                <div className="text-sm font-mono font-semibold text-[#F0F3FA] tabular-nums">{q.price.toFixed(2)}</div>
                <div className={`text-[11px] font-mono tabular-nums ${q.changePct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                  {q.changePct >= 0 ? '+' : ''}{q.changePct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-[#5D606B] mt-0.5">{q.interpretation}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-xs font-semibold text-[#F0F3FA] mb-2">Key Economic Calendar</div>
              <div className="divide-y divide-[#2A2E39] text-xs">
                {data.economicCalendar.map((ev, i) => (
                  <div key={i} className="py-1.5 flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[#F0F3FA] font-medium">{ev.event}</div>
                      <div className="text-[10.5px] text-[#868993]">{ev.watchMetric} · {ev.sectorEffect}</div>
                    </div>
                    <div className="text-right font-mono text-[10px] shrink-0">
                      <div className={ev.impact === 'HIGH' ? 'text-[#F59E0B] font-semibold' : 'text-[#868993]'}>{ev.impact}</div>
                      <div className="text-[#5D606B]">{ev.frequency}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-xs font-semibold text-[#F0F3FA] mb-2">Sector Sensitivity Matrix</div>
              <table className="w-full text-left text-[11px] font-mono">
                <thead className="text-[#868993] border-b border-[#2A2E39]">
                  <tr>
                    <th className="py-1 pr-2">Sector</th>
                    <th className="py-1 pr-2">Rates</th>
                    <th className="py-1 pr-2">Inflation</th>
                    <th className="py-1">Impact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2E39]">
                  {data.sectorImpactMatrix.map((s) => (
                    <tr key={s.sector}>
                      <td className="py-1.5 pr-2 font-sans text-[#F0F3FA]">{s.sector}</td>
                      <td className={`py-1.5 pr-2 ${s.rateSensitivity === 'BENEFITS' ? 'text-[#089981]' : s.rateSensitivity === 'SENSITIVE' ? 'text-[#F23645]' : 'text-[#F59E0B]'}`}>{s.rateSensitivity}</td>
                      <td className={`py-1.5 pr-2 ${s.inflationSensitivity === 'BENEFITS' ? 'text-[#089981]' : s.inflationSensitivity === 'SENSITIVE' ? 'text-[#F23645]' : 'text-[#F59E0B]'}`}>{s.inflationSensitivity}</td>
                      <td className="py-1 font-sans text-[#B2B5BE]">{s.outlook}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
            <div className="text-xs font-semibold text-[#F0F3FA]">Fed, Inflation, Employment &amp; GDP News</div>
            <div className="divide-y divide-[#2A2E39]">
              {data.fedAndMacroHeadlines.map((h, i) => (
                <a key={i} href={h.link} target="_blank" rel="noopener noreferrer" className="py-1.5 flex items-center justify-between gap-2 text-xs text-[#D1D4DC] hover:text-[#90CAF9]">
                  <span className="min-w-0 truncate">
                    <span className="font-mono text-[10px] text-[#90CAF9] mr-2">[{h.category}]</span>
                    {h.title}
                  </span>
                  <span className={`font-mono text-[10px] whitespace-nowrap ${h.sentiment === 'BULLISH' ? 'text-[#089981]' : h.sentiment === 'BEARISH' ? 'text-[#F23645]' : 'text-[#868993]'}`}>
                    {h.sentiment} · {h.publishedAt}
                  </span>
                </a>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const OpportunitiesPanel: React.FC<CommonProps> = ({ onOpenAnalyzer, onAskAi }) => {
  const [items, setItems] = useState<OpportunityRankingItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<'OVERALL' | 'UNDERVALUED' | 'GROWTH' | 'MOMENTUM' | 'BREAKOUT' | 'IMPROVING'>('OVERALL');

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/intelligence/opportunities');
      if (res.ok) {
        const json = await res.json();
        setItems(json.items || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = items.filter((it) => it.categories.includes(category));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {([
            ['OVERALL', 'Top Ranked'],
            ['UNDERVALUED', 'Undervalued'],
            ['GROWTH', 'Strong Growth'],
            ['MOMENTUM', 'Momentum'],
            ['BREAKOUT', 'Breakouts'],
            ['IMPROVING', 'Improving Fund.'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCategory(id)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                category === id
                  ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F0F3FA]'
                  : 'bg-[#1E222D] border-[#2A2E39] text-[#868993] hover:text-[#D1D4DC]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Re-Rank Live
        </button>
      </div>

      <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
        {loading && items.length === 0 ? (
          <div className="text-xs text-[#868993] py-6 text-center">Scoring live US market leaders across technicals &amp; fundamentals...</div>
        ) : (
          <table className="w-full text-left text-[11px] font-mono">
            <thead className="text-[#868993] border-b border-[#2A2E39]">
              <tr>
                <th className="py-1.5 pr-2">#</th>
                <th className="py-1.5 pr-2">Ticker</th>
                <th className="py-1.5 pr-2">Price</th>
                <th className="py-1.5 pr-2">Score</th>
                <th className="py-1.5 pr-2">Signal</th>
                <th className="py-1.5 pr-2">Fund</th>
                <th className="py-1.5 pr-2">P/E</th>
                <th className="py-1.5 pr-2">Rev Gr</th>
                <th className="py-1.5 pr-3">Why It Ranked</th>
                <th className="py-1.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2A2E39]">
              {filtered.map((it, idx) => (
                <tr key={it.symbol} className="hover:bg-[#131722]/60">
                  <td className="py-2 pr-2 text-[#868993]">{idx + 1}</td>
                  <td className="py-2 pr-2">
                    <div className="font-semibold text-[#F0F3FA]">{it.symbol}</div>
                    <div className="font-sans text-[10px] text-[#868993]">{it.sector}</div>
                  </td>
                  <td className="py-2 pr-2 tabular-nums text-[#D1D4DC]">{formatPrice(it.price)}</td>
                  <td className="py-2 pr-2 tabular-nums font-bold text-[#90CAF9]">{it.compositeScore.toFixed(1)}</td>
                  <td className={`py-2 pr-2 ${it.signal.includes('BUY') ? 'text-[#089981]' : it.signal.includes('SELL') ? 'text-[#F23645]' : 'text-[#F59E0B]'}`}>
                    {it.signal} ({it.confidence}%)
                  </td>
                  <td className="py-2 pr-2 tabular-nums text-[#D1D4DC]">{it.fundamentalScore != null ? `${it.fundamentalScore}/100` : '—'}</td>
                  <td className="py-2 pr-2 tabular-nums text-[#D1D4DC]">{it.peRatio != null ? it.peRatio.toFixed(1) : '—'}</td>
                  <td className={`py-2 pr-2 tabular-nums ${(it.revenueGrowthPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                    {it.revenueGrowthPct != null ? `${it.revenueGrowthPct >= 0 ? '+' : ''}${it.revenueGrowthPct}%` : '—'}
                  </td>
                  <td className="py-2 pr-3 font-sans text-[#B2B5BE] max-w-xs">{it.explanation}</td>
                  <td className="py-2 whitespace-nowrap space-x-1">
                    <button type="button" onClick={() => onOpenAnalyzer?.(it.symbol)} className="px-1.5 py-0.5 rounded bg-[#131722] border border-[#2A2E39] text-[#D1D4DC] hover:border-[#2962FF] cursor-pointer">
                      Chart
                    </button>
                    <button type="button" onClick={() => onAskAi?.(it.symbol, `Explain why ${it.symbol} ranks #${idx + 1} right now and give me the key levels.`)} className="px-1.5 py-0.5 rounded bg-[#2962FF]/20 border border-[#2962FF]/40 text-[#90CAF9] cursor-pointer">
                      Ask AI
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
