import React, { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  Plus,
  Trash2,
  Bell,
  ShieldAlert,
  BarChart3,
  Briefcase,
  Target,
} from 'lucide-react';
import {
  CustomBacktestResult,
  PortfolioAnalysisResult,
  PortfolioPosition,
  TrackedSignalRecord,
  WatchlistAlertItem,
  WatchlistAlertNotification,
} from '../../types/intelligence';
import {
  loadPortfolioPositions,
  loadTrackedSignals,
  loadWatchlistItems,
  savePortfolioPositions,
  saveTrackedSignals,
  saveWatchlistItems,
} from '../../engine/intelligenceStore';
import {
  aggregateSignalPerformance,
  computePositionSizing,
} from '../../engine/intelligenceAnalytics';
import { EquityCurveChart } from './EquityCurveChart';

interface CommonPanelProps {
  activeSymbol: string;
  onSelectSymbol?: (sym: string) => void;
  onOpenAnalyzer?: (sym: string) => void;
  onAskAi?: (sym: string, prompt?: string) => void;
}

function signalBadge(sig: string): string {
  if (sig.includes('STRONG BUY')) return 'text-[#089981] bg-[#089981]/15 border-[#089981]/40';
  if (sig.includes('BUY')) return 'text-[#4ADE80] bg-[#089981]/10 border-[#089981]/25';
  if (sig.includes('STRONG SELL')) return 'text-[#F23645] bg-[#F23645]/15 border-[#F23645]/40';
  if (sig.includes('SELL')) return 'text-[#FB7185] bg-[#F23645]/10 border-[#F23645]/25';
  return 'text-[#B2B5BE] bg-[#2A2E39]/60 border-[#363A45]';
}

/* =========================== #3 Advanced AI Backtesting =========================== */
export const BacktestPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const today = new Date().toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 365 * 86400 * 1000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(yearAgo);
  const [endDate, setEndDate] = useState(today);
  const [timeframe, setTimeframe] = useState<'1d' | '1h' | '4h'>('1d');
  const [initialCapital, setInitialCapital] = useState(10000);
  const [result, setResult] = useState<CustomBacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    const clean = activeSymbol.trim().toUpperCase() || 'AAPL';
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/intelligence/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: clean, startDate, endDate, timeframe, initialCapital }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg?.error || `HTTP ${res.status}`);
      }
      setResult(await res.json());
    } catch (e: any) {
      setError(e?.message || 'Backtest failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void run();
  }, [activeSymbol]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-[#2962FF]" /> Advanced AI Backtesting — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Custom date range multi-strategy comparison with win rate, returns, max drawdown, profit factor, and equity curves.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={loading}
          className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Run Backtest
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
        <label className="text-[10px] text-[#868993]">
          Start Date
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          End Date
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          Timeframe
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as '1d' | '1h' | '4h')}
            className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]"
          >
            <option value="1d">Daily (1D)</option>
            <option value="4h">4-Hour (4H)</option>
            <option value="1h">1-Hour (1H)</option>
          </select>
        </label>
        <label className="text-[10px] text-[#868993]">
          Initial Capital ($)
          <input
            type="number"
            min={500}
            step={1000}
            value={initialCapital}
            onChange={(e) => setInitialCapital(Number(e.target.value))}
            className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]"
          />
        </label>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {result && (
        <>
          <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
            <div className="text-[11px] text-[#868993] mb-2">
              Maqsud AI Signal Engine Historical Test ({result.aiSignalStats.tradesCount} trades · Current:{' '}
              <span className="text-[#F0F3FA] font-mono">{result.aiSignalStats.signal}</span>)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums text-xs">
              <div><div className="text-[10px] text-[#868993]">AI Win Rate</div><div className="text-[#F0F3FA] font-bold">{result.aiSignalStats.winRate.toFixed(1)}%</div></div>
              <div><div className="text-[10px] text-[#868993]">Profit Factor</div><div className="text-[#F0F3FA] font-bold">{result.aiSignalStats.profitFactor.toFixed(2)}</div></div>
              <div><div className="text-[10px] text-[#868993]">Max Drawdown</div><div className="text-[#F23645] font-bold">{result.aiSignalStats.maxDrawdownPct.toFixed(1)}%</div></div>
              <div><div className="text-[10px] text-[#868993]">AI Return</div><div className={result.aiSignalStats.strategyReturnPct >= 0 ? 'text-[#089981] font-bold' : 'text-[#F23645] font-bold'}>{result.aiSignalStats.strategyReturnPct >= 0 ? '+' : ''}{result.aiSignalStats.strategyReturnPct.toFixed(1)}%</div></div>
              <div><div className="text-[10px] text-[#868993]">Buy &amp; Hold</div><div className="text-[#D1D4DC] font-bold">{result.aiSignalStats.buyHoldReturnPct >= 0 ? '+' : ''}{result.aiSignalStats.buyHoldReturnPct.toFixed(1)}%</div></div>
            </div>
          </div>

          <EquityCurveChart strategies={result.strategies} initialCapital={result.initialCapital} />

          <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                <tr>
                  <th className="py-2 px-3">Strategy</th>
                  <th className="py-2 px-3 text-right">Trades</th>
                  <th className="py-2 px-3 text-right">Win Rate</th>
                  <th className="py-2 px-3 text-right">Return</th>
                  <th className="py-2 px-3 text-right">Max DD</th>
                  <th className="py-2 px-3 text-right">Profit Factor</th>
                  <th className="py-2 px-3 text-right">Sharpe</th>
                  <th className="py-2 px-3 text-right">Final Equity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                {result.strategies.map((st) => (
                  <tr key={st.id} className="hover:bg-[#2A2E39]/40">
                    <td className="py-2 px-3 font-sans">
                      <div className="text-[#F0F3FA] font-medium">{st.name}</div>
                      <div className="text-[10px] text-[#868993]">{st.description}</div>
                    </td>
                    <td className="py-2 px-3 text-right text-[#D1D4DC]">{st.tradesCount}</td>
                    <td className="py-2 px-3 text-right text-[#F0F3FA]">{st.winRate.toFixed(1)}%</td>
                    <td className={`py-2 px-3 text-right font-semibold ${st.totalReturnPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                      {st.totalReturnPct >= 0 ? '+' : ''}{st.totalReturnPct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right text-[#F23645]">{st.maxDrawdownPct.toFixed(2)}%</td>
                    <td className="py-2 px-3 text-right text-[#D1D4DC]">{st.profitFactor.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right text-[#D1D4DC]">{st.sharpeRatio.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right text-[#F0F3FA]">${st.finalEquity.toLocaleString()}</td>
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

/* =========================== #4 AI Portfolio Intelligence =========================== */
export const PortfolioPanel: React.FC<CommonPanelProps> = ({ onOpenAnalyzer }) => {
  const [positions, setPositions] = useState<PortfolioPosition[]>(() => loadPortfolioPositions());
  const [symInput, setSymInput] = useState('');
  const [sharesInput, setSharesInput] = useState('10');
  const [costInput, setCostInput] = useState('100');
  const [analysis, setAnalysis] = useState<PortfolioAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const analyze = async (posList: PortfolioPosition[]) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/intelligence/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions: posList }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAnalysis(await res.json());
    } catch (e: any) {
      setError(e?.message || 'Portfolio analysis failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void analyze(positions);
  }, []);

  const addPosition = () => {
    const sym = symInput.trim().toUpperCase();
    const shares = Number(sharesInput);
    const avgCost = Number(costInput);
    if (!sym || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(avgCost) || avgCost <= 0) return;
    const next: PortfolioPosition[] = [
      ...positions,
      { id: `pos-${Date.now()}`, symbol: sym, shares, avgCost, addedAt: Date.now() },
    ];
    setPositions(next);
    savePortfolioPositions(next);
    setSymInput('');
    void analyze(next);
  };

  const removePosition = (id: string) => {
    const next = positions.filter((p) => p.id !== id);
    setPositions(next);
    savePortfolioPositions(next);
    void analyze(next);
  };

  const corrColor = (v: number) => {
    if (v >= 0.75) return 'bg-[#F23645]/35 text-[#F0F3FA]';
    if (v >= 0.45) return 'bg-[#F59E0B]/25 text-[#F0F3FA]';
    if (v <= -0.2) return 'bg-[#089981]/30 text-[#F0F3FA]';
    return 'bg-[#131722] text-[#D1D4DC]';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <Briefcase className="w-4 h-4 text-[#2962FF]" /> AI Portfolio Intelligence
          </h3>
          <p className="text-[11px] text-[#868993]">
            Live P&amp;L, diversification score, sector exposure, real return correlation matrix, risk estimate, and optimization tips.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void analyze(positions)}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh Live Prices
        </button>
      </div>

      {/* Add position */}
      <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
        <label className="text-[10px] text-[#868993]">
          Symbol
          <input
            type="text"
            value={symInput}
            onChange={(e) => setSymInput(e.target.value.toUpperCase())}
            placeholder="TSLA"
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-24"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          Shares
          <input
            type="number"
            min="0.01"
            step="1"
            value={sharesInput}
            onChange={(e) => setSharesInput(e.target.value)}
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-24"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          Avg Cost ($)
          <input
            type="number"
            min="0.01"
            step="0.5"
            value={costInput}
            onChange={(e) => setCostInput(e.target.value)}
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-28"
          />
        </label>
        <button
          type="button"
          onClick={addPosition}
          className="px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add Position
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded bg-[#F23645]/10 border border-[#F23645]/30 text-[#F23645] text-xs">{error}</div>
      )}

      {analysis && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums">
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">Total Value</div>
              <div className="text-sm font-bold text-[#F0F3FA]">${analysis.totalValue.toLocaleString()}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">Total P&amp;L</div>
              <div className={`text-sm font-bold ${analysis.totalPnlDollars >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                {analysis.totalPnlDollars >= 0 ? '+' : ''}${analysis.totalPnlDollars.toLocaleString()} ({analysis.totalPnlPct >= 0 ? '+' : ''}{analysis.totalPnlPct.toFixed(1)}%)
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">Diversification</div>
              <div className="text-sm font-bold text-[#F0F3FA]">{analysis.diversificationScore}/100</div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">HHI Index</div>
              <div className="text-sm font-bold text-[#D1D4DC]">{analysis.hhiIndex.toFixed(3)}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">Est. Ann. Vol</div>
              <div className="text-sm font-bold text-[#F59E0B]">{analysis.estimatedAnnVolPct.toFixed(1)}%</div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
              <div className="text-[10px] text-[#868993] font-sans">Est. Max DD</div>
              <div className="text-sm font-bold text-[#F23645]">{analysis.estimatedMaxDdPct.toFixed(1)}%</div>
            </div>
          </div>

          <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                <tr>
                  <th className="py-2 px-3">Symbol</th>
                  <th className="py-2 px-3 text-right">Shares</th>
                  <th className="py-2 px-3 text-right">Avg Cost</th>
                  <th className="py-2 px-3 text-right">Live</th>
                  <th className="py-2 px-3 text-right">Value</th>
                  <th className="py-2 px-3 text-right">Weight</th>
                  <th className="py-2 px-3 text-right">P&amp;L</th>
                  <th className="py-2 px-3">AI Signal</th>
                  <th className="py-2 px-3 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                {analysis.positions.map((pos) => (
                  <tr key={pos.id} className="hover:bg-[#2A2E39]/40">
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => onOpenAnalyzer?.(pos.symbol)}
                        className="font-semibold text-[#90CAF9] hover:underline cursor-pointer"
                      >
                        {pos.symbol}
                      </button>
                      <div className="text-[10px] text-[#868993] font-sans">{pos.sector}</div>
                    </td>
                    <td className="py-2 px-3 text-right text-[#D1D4DC]">{pos.shares}</td>
                    <td className="py-2 px-3 text-right text-[#868993]">${pos.avgCost.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right text-[#F0F3FA]">${pos.livePrice.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right text-[#F0F3FA]">${pos.marketValue.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right text-[#D1D4DC]">{pos.weightPct.toFixed(1)}%</td>
                    <td className={`py-2 px-3 text-right ${pos.pnlDollars >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                      {pos.pnlDollars >= 0 ? '+' : ''}${pos.pnlDollars.toFixed(0)} ({pos.pnlPct >= 0 ? '+' : ''}{pos.pnlPct.toFixed(1)}%)
                    </td>
                    <td className="py-2 px-3">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${signalBadge(pos.signal)}`}>
                        {pos.signal}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => removePosition(pos.id)}
                        className="p-1 text-[#5D606B] hover:text-[#F23645] cursor-pointer"
                        title="Remove position"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
              <div className="text-xs font-semibold text-[#F0F3FA]">Sector Exposure</div>
              {analysis.sectorExposure.map((s) => (
                <div key={s.sector} className="space-y-0.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#D1D4DC]">{s.sector} ({s.count})</span>
                    <span className="font-mono text-[#F0F3FA]">{s.weightPct.toFixed(1)}% · ${s.value.toLocaleString()}</span>
                  </div>
                  <div className="h-1.5 rounded bg-[#131722] overflow-hidden">
                    <div className="h-full bg-[#2962FF]" style={{ width: `${Math.min(100, s.weightPct)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-2">
              <div className="text-xs font-semibold text-[#F0F3FA]">AI Optimization Suggestions</div>
              <ul className="list-disc pl-4 space-y-1 text-xs text-[#D1D4DC]">
                {analysis.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          </div>

          {analysis.correlationMatrix.symbols.length >= 2 && (
            <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
              <div className="text-xs font-semibold text-[#F0F3FA] mb-2">90-Day Return Correlation Matrix</div>
              <table className="text-xs font-mono tabular-nums">
                <thead>
                  <tr>
                    <th className="p-1.5"></th>
                    {analysis.correlationMatrix.symbols.map((s) => (
                      <th key={s} className="p-1.5 text-[#868993] text-center">{s}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {analysis.correlationMatrix.symbols.map((rowSym, ri) => (
                    <tr key={rowSym}>
                      <td className="p-1.5 text-[#868993] font-semibold">{rowSym}</td>
                      {analysis.correlationMatrix.values[ri].map((val, ci) => (
                        <td
                          key={ci}
                          className={`p-1.5 text-center border border-[#1E222D] rounded min-w-[54px] ${corrColor(val)}`}
                        >
                          {val.toFixed(2)}
                        </td>
                      ))}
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

/* =========================== #7 AI Watchlist Intelligence =========================== */
export const WatchlistPanel: React.FC<CommonPanelProps> = ({ onOpenAnalyzer }) => {
  const [items, setItems] = useState<WatchlistAlertItem[]>(() => loadWatchlistItems());
  const [newSym, setNewSym] = useState('');
  const [targetAbove, setTargetAbove] = useState('');
  const [targetBelow, setTargetBelow] = useState('');
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<WatchlistAlertNotification[]>([]);
  const [loading, setLoading] = useState(false);

  const checkWatchlist = async (list: WatchlistAlertItem[]) => {
    if (list.length === 0) return;
    setLoading(true);
    try {
      const res = await fetch('/api/intelligence/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: list }),
      });
      if (!res.ok) return;
      const json = await res.json();
      setSnapshots(json.snapshots || []);
      setAlerts(json.alerts || []);
      // Persist last known signal & price so future checks trigger SIGNAL_CHANGE alerts
      const snapMap = new Map<string, any>((json.snapshots || []).map((s: any) => [s.symbol, s]));
      const updated = list.map((w) => {
        const snap = snapMap.get(w.symbol);
        return snap ? { ...w, lastSignal: snap.signal, lastPrice: snap.price, lastCheckedAt: Date.now() } : w;
      });
      setItems(updated);
      saveWatchlistItems(updated);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void checkWatchlist(items);
  }, []);

  const addItem = () => {
    const sym = newSym.trim().toUpperCase();
    if (!sym || items.some((w) => w.symbol === sym)) return;
    const next: WatchlistAlertItem[] = [
      ...items,
      {
        symbol: sym,
        addedAt: Date.now(),
        targetAbove: targetAbove ? Number(targetAbove) : null,
        targetBelow: targetBelow ? Number(targetBelow) : null,
        alertOnSignalChange: true,
        alertOnBreakout: true,
        alertOnReversal: true,
        alertOnVolume: true,
      },
    ];
    setItems(next);
    saveWatchlistItems(next);
    setNewSym('');
    setTargetAbove('');
    setTargetBelow('');
    void checkWatchlist(next);
  };

  const removeItem = (sym: string) => {
    const next = items.filter((w) => w.symbol !== sym);
    setItems(next);
    saveWatchlistItems(next);
    setSnapshots((prev) => prev.filter((s) => s.symbol !== sym));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-[#2962FF]" /> AI Watchlist Intelligence &amp; Alerts
          </h3>
          <p className="text-[11px] text-[#868993]">
            Automatic stock monitoring for signal changes, breakouts, reversals, unusual volume spikes, and price target alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void checkWatchlist(items)}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Scan Watchlist
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
        <label className="text-[10px] text-[#868993]">
          Add Ticker
          <input
            type="text"
            value={newSym}
            onChange={(e) => setNewSym(e.target.value.toUpperCase())}
            placeholder="PLTR"
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-24"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          Alert Above ($)
          <input
            type="number"
            value={targetAbove}
            onChange={(e) => setTargetAbove(e.target.value)}
            placeholder="Optional"
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-28"
          />
        </label>
        <label className="text-[10px] text-[#868993]">
          Alert Below ($)
          <input
            type="number"
            value={targetBelow}
            onChange={(e) => setTargetBelow(e.target.value)}
            placeholder="Optional"
            className="block mt-1 px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA] w-28"
          />
        </label>
        <button
          type="button"
          onClick={addItem}
          className="px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add Alert
        </button>
      </div>

      {alerts.length > 0 && (
        <div className="p-3 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 space-y-1.5">
          <div className="text-xs font-semibold text-[#FCD34D]">Triggered Alerts ({alerts.length})</div>
          {alerts.map((a) => (
            <div key={a.id} className="text-xs text-[#F0F3FA] flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-[#90CAF9]">{a.symbol}</span>
              <span className="px-1.5 py-0.5 rounded bg-[#131722] text-[10px] font-mono text-[#FCD34D]">{a.kind}</span>
              <span>{a.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
            <tr>
              <th className="py-2 px-3">Ticker</th>
              <th className="py-2 px-3 text-right">Price</th>
              <th className="py-2 px-3">Signal</th>
              <th className="py-2 px-3 text-right">Conf</th>
              <th className="py-2 px-3 text-right">RSI</th>
              <th className="py-2 px-3 text-right">RelVol</th>
              <th className="py-2 px-3">MACD</th>
              <th className="py-2 px-3 text-right">Targets (Low/High)</th>
              <th className="py-2 px-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
            {items.map((w) => {
              const snap = snapshots.find((s) => s.symbol === w.symbol);
              return (
                <tr key={w.symbol} className="hover:bg-[#2A2E39]/40">
                  <td className="py-2 px-3">
                    <button
                      type="button"
                      onClick={() => onOpenAnalyzer?.(w.symbol)}
                      className="font-semibold text-[#90CAF9] hover:underline cursor-pointer"
                    >
                      {w.symbol}
                    </button>
                  </td>
                  <td className="py-2 px-3 text-right text-[#F0F3FA]">{snap ? `$${snap.price.toFixed(2)}` : w.lastPrice ? `$${w.lastPrice.toFixed(2)}` : '—'}</td>
                  <td className="py-2 px-3">
                    {snap ? (
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${signalBadge(snap.signal)}`}>
                        {snap.signal}
                      </span>
                    ) : (
                      <span className="text-[#868993]">{w.lastSignal || 'Scanning'}</span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{snap ? `${snap.confidence}%` : '—'}</td>
                  <td className="py-2 px-3 text-right text-[#D1D4DC]">{snap ? snap.rsi : '—'}</td>
                  <td className={`py-2 px-3 text-right ${(snap?.relVol ?? 0) >= 1.65 ? 'text-[#F59E0B] font-semibold' : 'text-[#D1D4DC]'}`}>
                    {snap ? `${snap.relVol}x` : '—'}
                  </td>
                  <td className="py-2 px-3 text-[10px] text-[#B2B5BE]">{snap?.macdStatus || '—'}</td>
                  <td className="py-2 px-3 text-right text-[#868993]">
                    {w.targetBelow ? `$${w.targetBelow}` : '—'} / {w.targetAbove ? `$${w.targetAbove}` : '—'}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => removeItem(w.symbol)}
                      className="p-1 text-[#5D606B] hover:text-[#F23645] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* =========================== #8 Advanced Risk Intelligence =========================== */
export const RiskPanel: React.FC<CommonPanelProps> = ({ activeSymbol }) => {
  const [accountSize, setAccountSize] = useState(25000);
  const [riskPct, setRiskPct] = useState(1.5);
  const [entryPrice, setEntryPrice] = useState(100);
  const [stopLoss, setStopLoss] = useState(95);
  const [tp1, setTp1] = useState<number | null>(110);
  const [tp2, setTp2] = useState<number | null>(118);
  const [atrPct, setAtrPct] = useState<number | null>(2.4);
  const [maxDd, setMaxDd] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const loadLiveLevels = async () => {
    const clean = activeSymbol.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/intelligence/predict?symbol=${encodeURIComponent(clean)}`);
      if (!res.ok) return;
      const json = await res.json();
      const ev = json.evaluation;
      if (ev?.price) {
        setEntryPrice(Number(ev.price.toFixed(2)));
        setStopLoss(Number((ev.stopLoss || ev.price * 0.96).toFixed(2)));
        setTp1(ev.takeProfit ? Number(ev.takeProfit.toFixed(2)) : null);
        setTp2(ev.takeProfit2 ? Number(ev.takeProfit2.toFixed(2)) : null);
        setAtrPct(json.volatility?.atrPct ?? null);
        setMaxDd(ev.backtest?.maxDrawdown ?? null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLiveLevels();
  }, [activeSymbol]);

  const calc = useMemo(
    () =>
      computePositionSizing({
        accountSize,
        riskPct,
        entryPrice,
        stopLoss,
        takeProfit1: tp1,
        takeProfit2: tp2,
        atrPct,
      }),
    [accountSize, riskPct, entryPrice, stopLoss, tp1, tp2, atrPct]
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[#2962FF]" /> Advanced Risk &amp; Position Sizing — {activeSymbol.toUpperCase()}
          </h3>
          <p className="text-[11px] text-[#868993]">
            Risk/reward calculator, exact share sizing, stop-loss suggestions, volatility-adjusted risk, and take-profit scenarios.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLiveLevels()}
          disabled={loading}
          className="px-2.5 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Sync Live ATR Levels
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
        <label className="text-[10px] text-[#868993]">
          Account Size ($)
          <input type="number" value={accountSize} onChange={(e) => setAccountSize(Number(e.target.value))} className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]" />
        </label>
        <label className="text-[10px] text-[#868993]">
          Risk Per Trade (%)
          <input type="number" step="0.25" value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]" />
        </label>
        <label className="text-[10px] text-[#868993]">
          Entry Price ($)
          <input type="number" step="0.01" value={entryPrice} onChange={(e) => setEntryPrice(Number(e.target.value))} className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]" />
        </label>
        <label className="text-[10px] text-[#868993]">
          Stop Loss ($)
          <input type="number" step="0.01" value={stopLoss} onChange={(e) => setStopLoss(Number(e.target.value))} className="mt-1 w-full px-2 py-1 rounded bg-[#131722] border border-[#2A2E39] text-xs font-mono text-[#F0F3FA]" />
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Recommended Shares</div>
          <div className="text-lg font-bold text-[#F0F3FA]">{calc.shares.toLocaleString()}</div>
          <div className="text-[10px] text-[#90CAF9]">{calc.direction}</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Position Size</div>
          <div className="text-lg font-bold text-[#F0F3FA]">${calc.positionValue.toLocaleString()}</div>
          <div className="text-[10px] text-[#868993]">{calc.pctOfAccount}% of acct</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Max Risk ($)</div>
          <div className="text-lg font-bold text-[#F23645]">${calc.maxRiskDollars.toLocaleString()}</div>
          <div className="text-[10px] text-[#868993]">${calc.riskPerShare}/sh ({calc.riskPctPerShare}%)</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Volatility Tier</div>
          <div className="text-lg font-bold text-[#F59E0B]">{calc.volAdjustedRiskLabel}</div>
          <div className="text-[10px] text-[#868993]">ATR: {atrPct != null ? `${atrPct.toFixed(2)}%` : 'N/A'}</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Hist. Max Drawdown</div>
          <div className="text-lg font-bold text-[#F23645]">{maxDd != null ? `${maxDd.toFixed(1)}%` : 'N/A'}</div>
          <div className="text-[10px] text-[#868993]">Engine backtest</div>
        </div>
      </div>

      <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
            <tr>
              <th className="py-2 px-3">Scenario</th>
              <th className="py-2 px-3 text-right">Target Price</th>
              <th className="py-2 px-3 text-right">Reward : Risk</th>
              <th className="py-2 px-3 text-right">Projected Profit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
            {calc.scenarios.map((sc) => (
              <tr key={sc.label}>
                <td className="py-2 px-3 text-[#F0F3FA] font-sans">{sc.label}</td>
                <td className="py-2 px-3 text-right text-[#089981] font-semibold">${sc.price.toFixed(2)}</td>
                <td className="py-2 px-3 text-right text-[#F0F3FA]">{sc.rr.toFixed(2)}R</td>
                <td className="py-2 px-3 text-right text-[#089981]">+${sc.profitDollars.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* =========================== #10 Signal Performance Intelligence =========================== */
export const SignalTrackerPanel: React.FC<CommonPanelProps> = () => {
  const [records, setRecords] = useState<TrackedSignalRecord[]>(() => loadTrackedSignals());
  const [loading, setLoading] = useState(false);

  const checkOutcomes = async () => {
    const current = loadTrackedSignals();
    setRecords(current);
    if (current.length === 0) return;
    setLoading(true);
    try {
      const res = await fetch('/api/intelligence/signal-outcomes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: current }),
      });
      if (!res.ok) return;
      const json = await res.json();
      const updated = json.records || current;
      setRecords(updated);
      saveTrackedSignals(updated);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setRecords(loadTrackedSignals());
  }, []);

  const stats = useMemo(() => aggregateSignalPerformance(records), [records]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F0F3FA] flex items-center gap-1.5">
            <Target className="w-4 h-4 text-[#2962FF]" /> AI Signal Performance Intelligence
          </h3>
          <p className="text-[11px] text-[#868993]">
            Every signal generated in Analyzer or AI Chat is logged automatically. Measure real accuracy by ticker, timeframe, regime, and STRONG BUY vs BUY.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void checkOutcomes()}
          disabled={loading}
          className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Check Live Outcomes
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Tracked Signals</div>
          <div className="text-lg font-bold text-[#F0F3FA]">{stats.overall.total}</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">Overall Hit Rate</div>
          <div className="text-lg font-bold text-[#089981]">{stats.overall.hitRate.toFixed(1)}%</div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">STRONG BUY Hit Rate</div>
          <div className="text-lg font-bold text-[#F0F3FA]">
            {stats.strongBuyVsBuy.strongBuy.hitRate.toFixed(1)}% ({stats.strongBuyVsBuy.strongBuy.total})
          </div>
        </div>
        <div className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
          <div className="text-[10px] text-[#868993] font-sans">BUY Hit Rate</div>
          <div className="text-lg font-bold text-[#F0F3FA]">
            {stats.strongBuyVsBuy.buy.hitRate.toFixed(1)}% ({stats.strongBuyVsBuy.buy.total})
          </div>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="p-8 text-center text-xs text-[#868993] bg-[#1E222D] border border-[#2A2E39] rounded-lg">
          No signals logged yet. Open any stock in the <strong className="text-[#F0F3FA]">Analyzer</strong> or ask about it in <strong className="text-[#F0F3FA]">AI Chat</strong> to start tracking real accuracy automatically.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {[
              { title: 'By Timeframe', items: stats.byTimeframe },
              { title: 'By Market Regime', items: stats.byRegime },
              { title: 'Top Tracked Tickers', items: stats.byTicker.slice(0, 6) },
            ].map((grp) => (
              <div key={grp.title} className="p-3 rounded-lg bg-[#1E222D] border border-[#2A2E39] space-y-1.5">
                <div className="text-xs font-semibold text-[#F0F3FA]">{grp.title}</div>
                <div className="space-y-1 text-[11px] font-mono tabular-nums">
                  {grp.items.map((it) => (
                    <div key={it.key} className="flex justify-between gap-2">
                      <span className="text-[#D1D4DC] truncate">{it.key}</span>
                      <span className="text-[#868993] shrink-0">
                        {it.hitRate}% ({it.evaluated}/{it.total})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-lg bg-[#1E222D] border border-[#2A2E39] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#181C27] text-[#868993] text-[10px] uppercase">
                <tr>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Ticker</th>
                  <th className="py-2 px-3">TF</th>
                  <th className="py-2 px-3">Signal</th>
                  <th className="py-2 px-3 text-right">Entry</th>
                  <th className="py-2 px-3 text-right">Current</th>
                  <th className="py-2 px-3 text-right">Actual Move</th>
                  <th className="py-2 px-3">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39] font-mono tabular-nums">
                {records.slice(0, 50).map((r) => (
                  <tr key={r.id} className="hover:bg-[#2A2E39]/40">
                    <td className="py-1.5 px-3 text-[#868993]">{new Date(r.createdAt).toISOString().slice(0, 10)}</td>
                    <td className="py-1.5 px-3 font-semibold text-[#90CAF9]">{r.symbol}</td>
                    <td className="py-1.5 px-3 text-[#D1D4DC]">{r.timeframe}</td>
                    <td className="py-1.5 px-3">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${signalBadge(r.signal)}`}>{r.signal}</span>
                    </td>
                    <td className="py-1.5 px-3 text-right text-[#D1D4DC]">${r.entryPrice.toFixed(2)}</td>
                    <td className="py-1.5 px-3 text-right text-[#F0F3FA]">{r.currentPrice != null ? `$${r.currentPrice.toFixed(2)}` : '—'}</td>
                    <td className={`py-1.5 px-3 text-right ${(r.actualReturnPct ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                      {r.actualReturnPct != null ? `${r.actualReturnPct >= 0 ? '+' : ''}${r.actualReturnPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className={`py-1.5 px-3 font-semibold ${
                      r.outcome === 'HIT' ? 'text-[#089981]' : r.outcome === 'MISS' ? 'text-[#F23645]' : 'text-[#868993]'
                    }`}>
                      {r.outcome || 'PENDING'}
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
