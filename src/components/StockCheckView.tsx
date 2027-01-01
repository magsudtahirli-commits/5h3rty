import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  LineStyle,
  UTCTimestamp,
} from 'lightweight-charts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CandlestickChart,
  ExternalLink,
  LineChart,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  StockCheckChartResult,
  StockCheckLiveTick,
  StockCheckPresetRange,
  StockCheckRange,
  StockCheckResponse,
  StockCheckSearchItem,
} from '../types/stockCheck';

const RECENT_STORAGE_KEY = 'maqsud_checking_recent_v1';
const DEFAULT_QUICK_TICKERS = ['AAPL', 'NVDA', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'SPY', 'QQQ'];

const RANGES: Array<{ id: StockCheckPresetRange; label: string; title: string }> = [
  { id: '1d', label: '1D', title: '1 Day' },
  { id: '5d', label: '5D', title: '5 Days' },
  { id: '1mo', label: '1M', title: '1 Month' },
  { id: '3mo', label: '3M', title: '3 Months' },
  { id: '6mo', label: '6M', title: '6 Months' },
  { id: 'ytd', label: 'YTD', title: 'Year to Date' },
  { id: '1y', label: '1Y', title: '1 Year' },
  { id: '5y', label: '5Y', title: '5 Years' },
  { id: 'max', label: 'ALL', title: 'All Time' },
];

function getDefaultCustomDates(): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

interface StockCheckViewProps {
  initialSymbol?: string;
  onOpenChart: (symbol: string) => void;
  onOpenAnalyzer: (symbol: string) => void;
  onOpenFundamentals: (symbol: string) => void;
  onAskAi: (symbol: string) => void;
  onUpdateTabMeta: (title: string, symbol?: string) => void;
}

function loadRecentTickers(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((s) => String(s || '').trim().toUpperCase())
      .filter((s) => /^[A-Z0-9.\-^=]{1,16}$/.test(s))
      .slice(0, 8);
  } catch {
    return [];
  }
}

function saveRecentTicker(symbol: string): string[] {
  const clean = symbol.trim().toUpperCase();
  const next = [clean, ...loadRecentTickers().filter((s) => s !== clean)].slice(0, 8);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

function fmtMoney(val: number | null | undefined, currency = 'USD'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const decimals = Math.abs(val) < 1 && val !== 0 ? 4 : 2;
  const prefix = currency === 'USD' ? '$' : '';
  const suffix = currency && currency !== 'USD' ? ` ${currency}` : '';
  return `${prefix}${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}${suffix}`;
}

function fmtSignedMoney(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  const decimals = abs < 1 && abs !== 0 ? 4 : 2;
  return `${sign}${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function fmtSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function fmtCompact(val: number | null | undefined, isCurrency = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  const prefix = isCurrency ? '$' : '';
  if (abs >= 1e12) return `${sign}${prefix}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${prefix}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${prefix}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${prefix}${(abs / 1e3).toFixed(2)}K`;
  return `${sign}${prefix}${abs.toLocaleString('en-US')}`;
}

function fmtVolume(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('en-US');
}

function fmtRatio(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(decimals);
}

function fmtTimestampLabel(epochSec: number, range: StockCheckRange): string {
  const d = new Date(epochSec * 1000);
  if (range === '1d') {
    return d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/New_York',
    }) + ' ET';
  }
  if (range === '5d' || range === '1mo') {
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/New_York',
    });
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function marketStateLabel(state: string): string {
  const s = state.toUpperCase();
  if (s === 'REGULAR') return 'Market open';
  if (s === 'PRE') return 'Pre-market';
  if (s === 'POST' || s === 'POSTPOST') return 'After hours';
  return 'At close';
}

function RangeBar({
  label,
  low,
  high,
  current,
  currency,
}: {
  label: string;
  low: number | null;
  high: number | null;
  current: number | null;
  currency: string;
}) {
  const pct =
    low !== null && high !== null && current !== null && high > low
      ? Math.max(0, Math.min(100, ((current - low) / (high - low)) * 100))
      : null;

  return (
    <div className="py-2.5 border-b border-[#2A2E39]/80">
      <div className="flex items-center justify-between text-[12px] mb-1.5">
        <span className="text-[#868993]">{label}</span>
        <span className="font-mono tabular-nums text-[#F0F3FA]">
          {low !== null && high !== null ? `${fmtMoney(low, currency)} – ${fmtMoney(high, currency)}` : '—'}
        </span>
      </div>
      {pct !== null && (
        <div className="relative h-1.5 w-full rounded-full bg-[#2A2E39]">
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#2962FF] border-2 border-[#131722]"
            style={{ left: `${pct}%` }}
            title={`Current: ${fmtMoney(current, currency)}`}
          />
        </div>
      )}
    </div>
  );
}

function StatRow({ label, value, sub }: { label: string; value: string; sub?: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 border-b border-[#2A2E39]/70 text-[12.5px]">
      <span className="text-[#868993] shrink-0">{label}</span>
      <span className="font-mono tabular-nums text-[#F0F3FA] text-right truncate">
        {value}
        {sub ? <span className="ml-1.5 text-[11px] text-[#868993]">{sub}</span> : null}
      </span>
    </div>
  );
}

export const StockCheckView: React.FC<StockCheckViewProps> = ({
  initialSymbol,
  onOpenChart,
  onOpenAnalyzer,
  onOpenFundamentals,
  onAskAi,
  onUpdateTabMeta,
}) => {
  const [query, setQuery] = useState(initialSymbol || '');
  const [activeSymbol, setActiveSymbol] = useState<string | null>(
    initialSymbol ? initialSymbol.trim().toUpperCase() : null
  );
  const [selectedRange, setSelectedRange] = useState<StockCheckRange>('1d');
  const [customOpen, setCustomOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState(() => getDefaultCustomDates().from);
  const [customTo, setCustomTo] = useState(() => getDefaultCustomDates().to);
  const [customError, setCustomError] = useState<string | null>(null);
  const [appliedCustomLabel, setAppliedCustomLabel] = useState<string | null>(null);
  const [data, setData] = useState<StockCheckResponse | null>(null);
  const [chartOverride, setChartOverride] = useState<StockCheckChartResult | null>(null);
  const [loading, setLoading] = useState(Boolean(initialSymbol));
  const [chartLoading, setChartLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentTickers, setRecentTickers] = useState<string[]>(() => loadRecentTickers());
  const [suggestions, setSuggestions] = useState<StockCheckSearchItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [hoverPoint, setHoverPoint] = useState<{ time: number; price: number } | null>(null);
  const [showFullBio, setShowFullBio] = useState(false);

  // Real-time SSE live price feed & movements state
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [liveStatus, setLiveStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'paused'>('connecting');
  const [priceFlash, setPriceFlash] = useState<'up' | 'down' | null>(null);
  const [lastTickDelta, setLastTickDelta] = useState<{ change: number; changePct: number } | null>(null);
  const [lastTickTimeMs, setLastTickTimeMs] = useState<number | null>(null);
  const [sessionOpenPrice, setSessionOpenPrice] = useState<number | null>(null);
  const [liveMoves, setLiveMoves] = useState<
    Array<{
      id: number;
      timeMs: number;
      price: number;
      delta: number;
      deltaPct: number;
      volumeDelta: number | null;
      isInitial: boolean;
    }>
  >([]);

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const lastChartTimeRef = useRef<number>(0);
  const requestSeqRef = useRef(0);
  const chartSeqRef = useRef(0);
  const selectedRangeRef = useRef<StockCheckRange>(selectedRange);
  const prevLivePriceRef = useRef<number | null>(null);
  const prevLiveVolRef = useRef<number | null>(null);
  const liveMoveIdRef = useRef(1);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    selectedRangeRef.current = selectedRange;
  }, [selectedRange]);

  const activeChart =
    chartOverride && chartOverride.symbol === activeSymbol && chartOverride.range === selectedRange
      ? chartOverride
      : selectedRange !== 'custom' && data?.chart && data.chart.symbol === activeSymbol
      ? data.chart
      : null;

  const isPositiveRange = useMemo(() => {
    const chg = activeChart?.change ?? data?.change ?? 0;
    return chg >= 0;
  }, [activeChart, data]);

  // Close autocomplete on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced live Yahoo Finance symbol search
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || (activeSymbol && trimmed.toUpperCase() === activeSymbol)) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/check/search?q=${encodeURIComponent(trimmed)}`);
        if (!res.ok) return;
        const json = await res.json();
        setSuggestions(Array.isArray(json?.items) ? json.items : []);
        setHighlightIdx(-1);
      } catch {
        // ignore autocomplete errors
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, activeSymbol]);

  const fetchFullStock = useCallback(
    async (symbol: string, range: StockCheckRange, opts?: { silent?: boolean }) => {
      const clean = symbol.trim().toUpperCase().replace(/^\$/, '');
      if (!clean) return;
      const seq = ++requestSeqRef.current;

      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const apiRange = range === 'custom' ? '1d' : range;
        const res = await fetch(
          `/api/check/quote?symbol=${encodeURIComponent(clean)}&range=${encodeURIComponent(apiRange)}`
        );
        const json = await res.json().catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (!res.ok || !json) {
          if (!opts?.silent) {
            setError(json?.error || `Could not find quote data for "${clean}".`);
            setData(null);
          }
          return;
        }

        const payload = json as StockCheckResponse;
        setData(payload);
        if (range !== 'custom') {
          setChartOverride(payload.chart);
        }
        setError(null);
        setActiveSymbol(payload.symbol);
        setQuery(payload.symbol);
        setRecentTickers(saveRecentTicker(payload.symbol));
        setShowFullBio(false);
        setHoverPoint(null);
        onUpdateTabMeta(`Check · ${payload.symbol}`, payload.symbol);
      } catch {
        if (seq !== requestSeqRef.current) return;
        if (!opts?.silent) {
          setError('Network error while checking quote. Please try again.');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [onUpdateTabMeta]
  );

  // Initial load if opened with a symbol
  useEffect(() => {
    if (initialSymbol) {
      void fetchFullStock(initialSymbol, '1d');
    } else {
      inputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gentle background refresh every 60s for fundamentals/news (prices stream live via SSE)
  useEffect(() => {
    if (!activeSymbol) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchFullStock(activeSymbol, selectedRange, { silent: true });
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [activeSymbol, selectedRange, fetchFullStock]);

  // Reset live movement history when switching symbols
  useEffect(() => {
    prevLivePriceRef.current = null;
    prevLiveVolRef.current = null;
    setSessionOpenPrice(null);
    setLastTickDelta(null);
    setLastTickTimeMs(null);
    setPriceFlash(null);
    setLiveMoves([]);
  }, [activeSymbol]);

  // Cleanup flash timer on unmount
  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  // Real-time Server-Sent Events live price stream
  useEffect(() => {
    if (!activeSymbol) return;
    if (!liveEnabled) {
      setLiveStatus('paused');
      return;
    }

    setLiveStatus('connecting');
    const es = new EventSource(`/api/check/stream?symbol=${encodeURIComponent(activeSymbol)}`);

    const handleTick = (evt: MessageEvent) => {
      let tick: StockCheckLiveTick;
      try {
        tick = JSON.parse(evt.data) as StockCheckLiveTick;
      } catch {
        return;
      }
      if (!tick || tick.symbol !== activeSymbol) return;

      setLiveStatus('live');
      setLastTickTimeMs(tick.tickTimeMs || Date.now());

      const nextLivePrice = tick.price ?? tick.regularPrice;
      if (nextLivePrice !== null && Number.isFinite(nextLivePrice) && nextLivePrice > 0) {
        const prevPrice = prevLivePriceRef.current;
        const prevVol = prevLiveVolRef.current;

        if (prevPrice === null) {
          prevLivePriceRef.current = nextLivePrice;
          prevLiveVolRef.current = tick.volume;
          setSessionOpenPrice(nextLivePrice);
          setLiveMoves([
            {
              id: liveMoveIdRef.current++,
              timeMs: tick.tickTimeMs || Date.now(),
              price: nextLivePrice,
              delta: 0,
              deltaPct: 0,
              volumeDelta: null,
              isInitial: true,
            },
          ]);
        } else if (Math.abs(nextLivePrice - prevPrice) >= 0.0001) {
          const delta = nextLivePrice - prevPrice;
          const deltaPct = (delta / prevPrice) * 100;
          const volDelta =
            tick.volume !== null && prevVol !== null && tick.volume >= prevVol
              ? tick.volume - prevVol
              : null;

          prevLivePriceRef.current = nextLivePrice;
          prevLiveVolRef.current = tick.volume ?? prevVol;

          setLastTickDelta({ change: delta, changePct: deltaPct });
          setPriceFlash(delta > 0 ? 'up' : 'down');
          if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
          flashTimerRef.current = window.setTimeout(() => setPriceFlash(null), 700);

          setLiveMoves((prev) =>
            [
              {
                id: liveMoveIdRef.current++,
                timeMs: tick.tickTimeMs || Date.now(),
                price: nextLivePrice,
                delta,
                deltaPct,
                volumeDelta: volDelta,
                isInitial: false,
              },
              ...prev,
            ].slice(0, 25)
          );
        } else if (tick.volume !== null && prevVol !== null && tick.volume > prevVol) {
          prevLiveVolRef.current = tick.volume;
        }
      }

      // Live update quote header & key intraday stats
      setData((prev) => {
        if (!prev || prev.symbol !== tick.symbol) return prev;
        return {
          ...prev,
          marketState: tick.marketState || prev.marketState,
          price: tick.price ?? prev.price,
          regularPrice: tick.regularPrice ?? prev.regularPrice,
          regularChange: tick.regularChange ?? prev.regularChange,
          regularChangePct: tick.regularChangePct ?? prev.regularChangePct,
          regularTimeSec: tick.regularTimeSec ?? prev.regularTimeSec,
          preMarketPrice: tick.preMarketPrice ?? prev.preMarketPrice,
          preMarketChange: tick.preMarketChange ?? prev.preMarketChange,
          preMarketChangePct: tick.preMarketChangePct ?? prev.preMarketChangePct,
          postMarketPrice: tick.postMarketPrice ?? prev.postMarketPrice,
          postMarketChange: tick.postMarketChange ?? prev.postMarketChange,
          postMarketChangePct: tick.postMarketChangePct ?? prev.postMarketChangePct,
          fetchedAtMs: tick.tickTimeMs || Date.now(),
          stats: {
            ...prev.stats,
            dayHigh:
              tick.dayHigh !== null
                ? prev.stats.dayHigh !== null
                  ? Math.max(prev.stats.dayHigh, tick.dayHigh)
                  : tick.dayHigh
                : prev.stats.dayHigh,
            dayLow:
              tick.dayLow !== null
                ? prev.stats.dayLow !== null
                  ? Math.min(prev.stats.dayLow, tick.dayLow)
                  : tick.dayLow
                : prev.stats.dayLow,
            volume: tick.volume ?? prev.stats.volume,
          },
        };
      });

      // Live update locked 1D chart rightmost point
      if (
        selectedRangeRef.current === '1d' &&
        tick.chartPoint &&
        areaSeriesRef.current &&
        tick.chartPoint.time >= lastChartTimeRef.current
      ) {
        try {
          areaSeriesRef.current.update({
            time: tick.chartPoint.time as UTCTimestamp,
            value: tick.chartPoint.price,
          });
          lastChartTimeRef.current = tick.chartPoint.time;
        } catch {
          // ignore out-of-order bar updates
        }
      }
    };

    es.addEventListener('tick', handleTick as EventListener);
    es.onerror = () => {
      setLiveStatus('reconnecting');
    };

    return () => {
      es.removeEventListener('tick', handleTick as EventListener);
      es.close();
    };
  }, [activeSymbol, liveEnabled]);

  const handleRangeChange = useCallback(
    async (range: StockCheckPresetRange) => {
      setSelectedRange(range);
      setCustomError(null);
      setHoverPoint(null);
      if (!activeSymbol) return;
      const seq = ++chartSeqRef.current;
      setChartLoading(true);
      try {
        const res = await fetch(
          `/api/check/chart?symbol=${encodeURIComponent(activeSymbol)}&range=${encodeURIComponent(range)}`
        );
        if (!res.ok) return;
        const chartJson = (await res.json()) as StockCheckChartResult;
        if (seq === chartSeqRef.current) {
          setChartOverride(chartJson);
        }
      } catch {
        // leave current chart visible
      } finally {
        if (seq === chartSeqRef.current) setChartLoading(false);
      }
    },
    [activeSymbol]
  );

  const applyCustomRange = useCallback(
    async (symbolOverride?: string, fromVal?: string, toVal?: string) => {
      const sym = (symbolOverride ?? activeSymbol ?? '').trim().toUpperCase();
      const from = (fromVal ?? customFrom).trim();
      const to = (toVal ?? customTo).trim();
      if (!sym) return;
      if (!from || !to) {
        setCustomError('Pick both a start date and an end date.');
        return;
      }
      if (from > to) {
        setCustomError('Start date must be on or before end date.');
        return;
      }
      setCustomError(null);
      setHoverPoint(null);
      const seq = ++chartSeqRef.current;
      setChartLoading(true);
      try {
        const res = await fetch(
          `/api/check/chart?symbol=${encodeURIComponent(sym)}&range=custom&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
        );
        const json = await res.json().catch(() => null);
        if (seq !== chartSeqRef.current) return;
        if (!res.ok || !json) {
          setCustomError(json?.error || `No chart data found between ${from} and ${to}.`);
          return;
        }
        const chartJson = json as StockCheckChartResult;
        setSelectedRange('custom');
        setAppliedCustomLabel(`${from} to ${to}`);
        setChartOverride(chartJson);
      } catch {
        if (seq === chartSeqRef.current) {
          setCustomError('Failed to load custom date range.');
        }
      } finally {
        if (seq === chartSeqRef.current) setChartLoading(false);
      }
    },
    [activeSymbol, customFrom, customTo]
  );

  const submitSymbol = useCallback(
    (raw: string) => {
      const clean = raw.trim().toUpperCase().replace(/^\$/, '');
      if (!clean) return;
      setDropdownOpen(false);
      setSuggestions([]);
      void fetchFullStock(clean, selectedRange);
      if (selectedRange === 'custom') {
        void applyCustomRange(clean, customFrom, customTo);
      }
    },
    [fetchFullStock, selectedRange, applyCustomRange, customFrom, customTo]
  );

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setDropdownOpen(true);
      setHighlightIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp' && suggestions.length > 0) {
      e.preventDefault();
      setDropdownOpen(true);
      setHighlightIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (dropdownOpen && highlightIdx >= 0 && suggestions[highlightIdx]) {
        submitSymbol(suggestions[highlightIdx].symbol);
      } else {
        submitSymbol(query);
      }
    }
  };

  // Render interactive Yahoo Finance-style Area chart via lightweight-charts
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el || !activeChart || activeChart.points.length === 0) return;

    const lineColor = (activeChart.change ?? 0) >= 0 ? '#089981' : '#F23645';
    const topFill =
      (activeChart.change ?? 0) >= 0 ? 'rgba(8, 153, 129, 0.24)' : 'rgba(242, 54, 69, 0.24)';
    const bottomFill =
      (activeChart.change ?? 0) >= 0 ? 'rgba(8, 153, 129, 0.01)' : 'rgba(242, 54, 69, 0.01)';

    const chart = createChart(el, {
      width: el.clientWidth,
      height: 310,
      layout: {
        background: { type: ColorType.Solid, color: '#131722' },
        textColor: '#868993',
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: 'rgba(42, 46, 57, 0.55)', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#5D606B', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2E39' },
        horzLine: { color: '#5D606B', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2E39' },
      },
      rightPriceScale: {
        borderColor: '#2A2E39',
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      timeScale: {
        borderColor: '#2A2E39',
        timeVisible:
          activeChart.interval.endsWith('m') || activeChart.interval.endsWith('h'),
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      handleScroll: false,
      handleScale: false,
      kineticScroll: { mouse: false, touch: false },
    });

    const series = chart.addSeries(AreaSeries, {
      lineColor,
      topColor: topFill,
      bottomColor: bottomFill,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    });

    const chartPoints = activeChart.points.map((p) => ({
      time: p.time as UTCTimestamp,
      value: p.price,
    }));
    series.setData(chartPoints);
    lastChartTimeRef.current =
      activeChart.points.length > 0
        ? activeChart.points[activeChart.points.length - 1].time
        : 0;

    if (activeChart.baselinePrice !== null && Number.isFinite(activeChart.baselinePrice)) {
      series.createPriceLine({
        price: activeChart.baselinePrice,
        color: '#5D606B',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: activeChart.range === '1d' ? 'Prev close' : 'Start',
      });
    }

    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoverPoint(null);
        return;
      }
      const pt = param.seriesData.get(series) as { value?: number } | undefined;
      if (pt && typeof pt.value === 'number' && typeof param.time === 'number') {
        setHoverPoint({ time: param.time, price: pt.value });
      } else {
        setHoverPoint(null);
      }
    });

    chartApiRef.current = chart;
    areaSeriesRef.current = series;

    const resizeObserver = new ResizeObserver(() => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth });
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartApiRef.current = null;
      areaSeriesRef.current = null;
    };
  }, [activeChart]);

  const hoverDelta = useMemo(() => {
    if (!hoverPoint || !activeChart?.baselinePrice || activeChart.baselinePrice <= 0) return null;
    const change = hoverPoint.price - activeChart.baselinePrice;
    const changePct = (change / activeChart.baselinePrice) * 100;
    return { change, changePct };
  }, [hoverPoint, activeChart]);

  const targetUpsidePct = useMemo(() => {
    const tgt = data?.stats.targetMeanPrice;
    const px = data?.regularPrice ?? data?.price;
    if (tgt == null || px == null || px <= 0) return null;
    return ((tgt - px) / px) * 100;
  }, [data]);

  const liveStats = useMemo(() => {
    const movedTicks = liveMoves.filter((m) => !m.isInitial);
    const upCount = movedTicks.filter((m) => m.delta > 0).length;
    const downCount = movedTicks.filter((m) => m.delta < 0).length;
    const currentPrice = prevLivePriceRef.current ?? data?.price ?? data?.regularPrice ?? null;
    const sinceOpenDelta =
      sessionOpenPrice !== null && currentPrice !== null && sessionOpenPrice > 0
        ? currentPrice - sessionOpenPrice
        : null;
    const sinceOpenPct =
      sinceOpenDelta !== null && sessionOpenPrice !== null && sessionOpenPrice > 0
        ? (sinceOpenDelta / sessionOpenPrice) * 100
        : null;
    return {
      movedCount: movedTicks.length,
      upCount,
      downCount,
      sinceOpenDelta,
      sinceOpenPct,
    };
  }, [liveMoves, sessionOpenPrice, data?.price, data?.regularPrice]);

  const quickList = recentTickers.length > 0 ? recentTickers : DEFAULT_QUICK_TICKERS;

  return (
    <div className="w-full flex flex-col gap-4">
      {/* Top Yahoo Finance-style Lookup Bar */}
      <section className="w-full bg-[#181C27] border border-[#2A2E39] rounded-lg p-3 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div ref={searchBoxRef} className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#868993] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setDropdownOpen(true);
              }}
              onFocus={() => {
                if (suggestions.length > 0) setDropdownOpen(true);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Check any stock ticker or company name (e.g. AAPL, NVDA, Tesla, SPY, BTC-USD)"
              aria-label="Search stock symbol or company name"
              className="w-full h-10 pl-9 pr-9 rounded-md bg-[#131722] border border-[#363A45] text-[13.5px] text-[#F0F3FA] placeholder:text-[#5D606B] focus:border-[#2962FF] transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSuggestions([]);
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="p-1 rounded text-[#868993] hover:text-[#F0F3FA] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {dropdownOpen && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-50 bg-[#1E222D] border border-[#363A45] rounded-md shadow-xl overflow-hidden">
                {suggestions.map((item, idx) => (
                  <button
                    key={`${item.symbol}-${idx}`}
                    type="button"
                    onClick={() => submitSymbol(item.symbol)}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-3 text-left text-[12.5px] transition-colors cursor-pointer ${
                      idx === highlightIdx
                        ? 'bg-[#2962FF]/20 text-white'
                        : 'hover:bg-[#2A2E39] text-[#D1D4DC]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span className="font-mono font-semibold text-[#F0F3FA] shrink-0">
                        {item.symbol}
                      </span>
                      <span className="text-[#B2B5BE] truncate">{item.name}</span>
                    </div>
                    <span className="text-[11px] text-[#868993] shrink-0">
                      {[item.exchange, item.quoteType].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => submitSymbol(query)}
              disabled={!query.trim()}
              className="h-10 px-5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-45 text-white text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Check Stock
            </button>
            {activeSymbol && (
              <button
                type="button"
                onClick={() => void fetchFullStock(activeSymbol, selectedRange, { silent: true })}
                disabled={refreshing}
                aria-label="Refresh quote"
                title="Refresh quote"
                className="h-10 w-10 rounded-md border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] text-[#D1D4DC] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Recent / Popular Quick Lookup Strip */}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px]">
          <span className="text-[#868993] shrink-0">
            {recentTickers.length > 0 ? 'Recent:' : 'Popular:'}
          </span>
          {quickList.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => submitSymbol(sym)}
              className={`px-2 py-0.5 rounded font-mono text-[12px] transition-colors cursor-pointer ${
                activeSymbol === sym
                  ? 'bg-[#2962FF]/20 text-[#93C5FD]'
                  : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
              }`}
            >
              {sym}
            </button>
          ))}
        </div>
      </section>

      {/* Error State */}
      {error && !loading && (
        <div className="bg-[#F23645]/10 border border-[#F23645]/40 rounded-lg p-4 text-[13px] text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Initial Empty State */}
      {!activeSymbol && !loading && !error && (
        <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg px-6 py-12 text-center">
          <h1 className="text-[22px] font-semibold text-[#F0F3FA] tracking-tight">
            Quick Stock Check
          </h1>
          <p className="mt-2 text-[14px] text-[#868993] max-w-lg mx-auto">
            Type any ticker or company name above to see its live price, how much it moved today and over every timeframe, key stats, and recent headlines.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {DEFAULT_QUICK_TICKERS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => submitSymbol(sym)}
                className="px-3.5 py-2 rounded-md border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] font-mono text-[12.5px] font-medium text-[#F0F3FA] transition-colors cursor-pointer"
              >
                {sym}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 animate-pulse">
          <div className="lg:col-span-8 bg-[#181C27] border border-[#2A2E39] rounded-lg p-5 space-y-4">
            <div className="h-6 w-56 bg-[#2A2E39] rounded" />
            <div className="h-10 w-72 bg-[#2A2E39] rounded" />
            <div className="h-[310px] w-full bg-[#131722] border border-[#2A2E39] rounded" />
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-14 bg-[#131722] rounded" />
              ))}
            </div>
          </div>
          <div className="lg:col-span-4 bg-[#181C27] border border-[#2A2E39] rounded-lg p-5 space-y-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="h-5 w-full bg-[#2A2E39]/70 rounded" />
            ))}
          </div>
        </div>
      )}

      {/* Populated Yahoo Finance-Style Result View */}
      {!loading && data && (
        <div className="flex flex-col gap-4">
          {/* Quote Header */}
          <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4 sm:p-5">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#868993]">
                  {data.exchange && <span>{data.exchange}</span>}
                  {data.exchange && <span aria-hidden="true">·</span>}
                  <span>{data.currency}</span>
                  <span aria-hidden="true">·</span>
                  <span>{marketStateLabel(data.marketState)}</span>
                  {data.quoteType && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{data.quoteType}</span>
                    </>
                  )}
                </div>

                <h1 className="mt-1 text-[22px] sm:text-[26px] font-bold text-[#F0F3FA] tracking-tight leading-tight">
                  {data.companyName}{' '}
                  <span className="font-mono text-[18px] sm:text-[20px] font-semibold text-[#868993]">
                    ({data.symbol})
                  </span>
                </h1>

                {/* Primary Regular / Live Price Line */}
                <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span
                    className={`text-[32px] sm:text-[38px] font-bold font-mono tabular-nums leading-none rounded px-1 -mx-1 transition-colors duration-300 ${
                      priceFlash === 'up'
                        ? 'bg-[#089981]/25 text-[#34D399]'
                        : priceFlash === 'down'
                        ? 'bg-[#F23645]/25 text-[#FCA5A5]'
                        : 'text-[#F0F3FA]'
                    }`}
                  >
                    {fmtMoney(data.regularPrice ?? data.price, data.currency)}
                  </span>
                  {data.regularChange !== null && (
                    <span
                      className={`inline-flex items-center gap-1 font-mono tabular-nums text-[17px] sm:text-[19px] font-semibold ${
                        data.regularChange >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {data.regularChange >= 0 ? (
                        <ArrowUpRight className="w-4 h-4 shrink-0" />
                      ) : (
                        <ArrowDownRight className="w-4 h-4 shrink-0" />
                      )}
                      {fmtSignedMoney(data.regularChange)} ({fmtSignedPct(data.regularChangePct)})
                    </span>
                  )}
                  {lastTickDelta && (
                    <span
                      className={`font-mono tabular-nums text-[12.5px] font-medium ${
                        lastTickDelta.change >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                      title="Latest live tick movement"
                    >
                      Tick {fmtSignedMoney(lastTickDelta.change)}
                    </span>
                  )}
                  <span className="text-[12px] text-[#868993] inline-flex items-center gap-1.5">
                    <span>
                      {liveStatus === 'live'
                        ? 'Live feed'
                        : liveStatus === 'paused'
                        ? 'Feed paused'
                        : liveStatus === 'reconnecting'
                        ? 'Reconnecting'
                        : 'Connecting'}
                    </span>
                    {lastTickTimeMs && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(lastTickTimeMs).toLocaleTimeString('en-US', {
                            hour12: false,
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            timeZone: 'America/New_York',
                          })}{' '}
                          ET
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setLiveEnabled((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[#B2B5BE] hover:text-[#F0F3FA] cursor-pointer"
                      title={liveEnabled ? 'Pause live price feed' : 'Resume live price feed'}
                    >
                      {liveEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      <span>{liveEnabled ? 'Pause' : 'Resume'}</span>
                    </button>
                  </span>
                </div>

                {/* Pre-Market / After-Hours Line */}
                {data.marketState === 'PRE' && data.preMarketPrice !== null && (
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 text-[13.5px]">
                    <span className="font-mono tabular-nums font-semibold text-[#F0F3FA]">
                      {fmtMoney(data.preMarketPrice, data.currency)}
                    </span>
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        (data.preMarketChange ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {fmtSignedMoney(data.preMarketChange)} ({fmtSignedPct(data.preMarketChangePct)})
                    </span>
                    <span className="text-[12px] text-[#868993]">Pre-market</span>
                  </div>
                )}

                {(data.marketState === 'POST' || data.marketState === 'POSTPOST' || data.marketState === 'CLOSED') &&
                  data.postMarketPrice !== null && (
                    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 text-[13.5px]">
                      <span className="font-mono tabular-nums font-semibold text-[#F0F3FA]">
                        {fmtMoney(data.postMarketPrice, data.currency)}
                      </span>
                      <span
                        className={`font-mono tabular-nums font-medium ${
                          (data.postMarketChange ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {fmtSignedMoney(data.postMarketChange)} ({fmtSignedPct(data.postMarketChangePct)})
                      </span>
                      <span className="text-[12px] text-[#868993]">After hours</span>
                    </div>
                  )}
              </div>

              {/* Action Buttons linking to rest of app */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenChart(data.symbol)}
                  className="px-3 py-1.5 rounded-md border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] text-[12.5px] font-medium text-[#F0F3FA] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CandlestickChart className="w-3.5 h-3.5 text-[#089981]" />
                  Open Chart
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAnalyzer(data.symbol)}
                  className="px-3 py-1.5 rounded-md border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] text-[12.5px] font-medium text-[#F0F3FA] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LineChart className="w-3.5 h-3.5 text-[#2962FF]" />
                  Analyze
                </button>
                <button
                  type="button"
                  onClick={() => onOpenFundamentals(data.symbol)}
                  className="px-3 py-1.5 rounded-md border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] text-[12.5px] font-medium text-[#F0F3FA] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#868993]" />
                  Fundamentals
                </button>
                <button
                  type="button"
                  onClick={() => onAskAi(data.symbol)}
                  className="px-3 py-1.5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-[12.5px] font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Ask AI
                </button>
              </div>
            </div>
          </section>

          {/* Main 2-Column Yahoo Finance Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left Column: Chart + How Much It Moved + News */}
            <div className="lg:col-span-8 flex flex-col gap-4 min-w-0">
              {/* Interactive Range Chart */}
              <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2A2E39]">
                  <div className="flex items-center gap-0.5 overflow-x-auto scroll-strip-x">
                    {RANGES.map((r) => {
                      const active = selectedRange === r.id;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          title={r.title}
                          onClick={() => void handleRangeChange(r.id)}
                          className={`px-2.5 py-1 rounded text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? isPositiveRange
                                ? 'bg-[#089981]/20 text-[#26A69A]'
                                : 'bg-[#F23645]/20 text-[#F87171]'
                              : 'text-[#868993] hover:text-[#F0F3FA] hover:bg-[#2A2E39]'
                          }`}
                        >
                          {r.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      title="Pick a custom date range"
                      aria-expanded={customOpen}
                      onClick={() => {
                        setCustomOpen((prev) => !prev);
                        setCustomError(null);
                      }}
                      className={`px-2.5 py-1 rounded text-[12px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedRange === 'custom'
                          ? isPositiveRange
                            ? 'bg-[#089981]/20 text-[#26A69A]'
                            : 'bg-[#F23645]/20 text-[#F87171]'
                          : customOpen
                          ? 'bg-[#2A2E39] text-[#F0F3FA]'
                          : 'text-[#868993] hover:text-[#F0F3FA] hover:bg-[#2A2E39]'
                      }`}
                    >
                      <Calendar className="w-3 h-3 shrink-0" />
                      <span>Custom</span>
                    </button>
                  </div>

                  {/* Period / Hover Readout */}
                  <div className="flex flex-wrap items-baseline gap-x-2 text-[12.5px] font-mono tabular-nums">
                    {hoverPoint && hoverDelta ? (
                      <>
                        <span className="text-[#F0F3FA] font-semibold">
                          {fmtMoney(hoverPoint.price, data.currency)}
                        </span>
                        <span className={hoverDelta.change >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                          {fmtSignedMoney(hoverDelta.change)} ({fmtSignedPct(hoverDelta.changePct)})
                        </span>
                        <span className="text-[11px] font-sans text-[#868993]">
                          {fmtTimestampLabel(hoverPoint.time, selectedRange)}
                        </span>
                      </>
                    ) : activeChart?.change !== null && activeChart?.change !== undefined ? (
                      <>
                        <span className="text-[11.5px] font-sans text-[#868993]">
                          {selectedRange === 'custom' && appliedCustomLabel
                            ? `${appliedCustomLabel} move:`
                            : `${RANGES.find((r) => r.id === selectedRange)?.title} move:`}
                        </span>
                        <span
                          className={`font-semibold ${
                            activeChart.change >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {fmtSignedMoney(activeChart.change)} ({fmtSignedPct(activeChart.changePct)})
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Inline Custom Date Range Bar */}
                {customOpen && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void applyCustomRange();
                    }}
                    className="mt-3 pb-3 border-b border-[#2A2E39] flex flex-wrap items-center gap-2 text-[12px]"
                  >
                    <label className="inline-flex items-center gap-1.5 text-[#868993]">
                      <span>From</span>
                      <input
                        type="date"
                        value={customFrom}
                        max={customTo || new Date().toISOString().slice(0, 10)}
                        onChange={(e) => {
                          setCustomFrom(e.target.value);
                          setCustomError(null);
                        }}
                        className="h-8 px-2 rounded bg-[#131722] border border-[#363A45] text-[#F0F3FA] font-mono text-[12px] [color-scheme:dark]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[#868993]">
                      <span>To</span>
                      <input
                        type="date"
                        value={customTo}
                        min={customFrom || undefined}
                        max={new Date().toISOString().slice(0, 10)}
                        onChange={(e) => {
                          setCustomTo(e.target.value);
                          setCustomError(null);
                        }}
                        className="h-8 px-2 rounded bg-[#131722] border border-[#363A45] text-[#F0F3FA] font-mono text-[12px] [color-scheme:dark]"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={chartLoading}
                      className="h-8 px-3.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-50 text-white font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Apply range
                    </button>
                    {selectedRange === 'custom' && (
                      <button
                        type="button"
                        onClick={() => void handleRangeChange('1d')}
                        className="h-8 px-2.5 rounded border border-[#363A45] text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#2A2E39] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                    {customError && (
                      <span className="text-[#F87171] text-[12px]">{customError}</span>
                    )}
                  </form>
                )}

                <div className="relative mt-3 w-full">
                  <div
                    ref={chartContainerRef}
                    className={`w-full h-[310px] rounded overflow-hidden ${
                      chartLoading ? 'opacity-60 transition-opacity' : ''
                    }`}
                  />
                  {(!activeChart || activeChart.points.length === 0) && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#131722] rounded text-[13px] text-[#868993]">
                      No chart points available for this range.
                    </div>
                  )}
                </div>

                {/* Period Summary Strip */}
                {activeChart && (
                  <div className="mt-3 pt-3 border-t border-[#2A2E39] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                    <div>
                      <div className="text-[#868993]">
                        {selectedRange === '1d' ? 'Previous close' : 'Start price'}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                        {fmtMoney(activeChart.baselinePrice, data.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#868993]">
                        {selectedRange === 'custom' ? 'End price' : 'Latest price'}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                        {fmtMoney(activeChart.latestPrice, data.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#868993]">Period high</div>
                      <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                        {fmtMoney(activeChart.periodHigh, data.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#868993]">Period low</div>
                      <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                        {fmtMoney(activeChart.periodLow, data.currency)}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* How Much It Moved — Multi-Timeframe Returns */}
              {data.performance.length > 0 && (
                <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                  <div className="flex items-baseline justify-between gap-2 mb-3">
                    <h2 className="text-[14.5px] font-semibold text-[#F0F3FA]">
                      How much {data.symbol} moved
                    </h2>
                    <span className="text-[11.5px] text-[#868993]">
                      Click any timeframe to view its chart
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
                    {data.performance.map((p) => {
                      const pos = (p.changePct ?? 0) >= 0;
                      const isSel = selectedRange === p.range;
                      const hasVal = p.changePct !== null;
                      return (
                        <button
                          key={p.range}
                          type="button"
                          onClick={() => void handleRangeChange(p.range)}
                          className={`p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                            isSel
                              ? 'border-[#2962FF] bg-[#2962FF]/10'
                              : 'border-[#2A2E39] bg-[#131722] hover:bg-[#1E222D]'
                          }`}
                        >
                          <div className="text-[11px] font-medium text-[#868993]">{p.label}</div>
                          <div
                            className={`mt-1 font-mono tabular-nums text-[13px] font-semibold ${
                              !hasVal
                                ? 'text-[#5D606B]'
                                : pos
                                ? 'text-[#089981]'
                                : 'text-[#F23645]'
                            }`}
                          >
                            {fmtSignedPct(p.changePct)}
                          </div>
                          <div className="mt-0.5 font-mono tabular-nums text-[10.5px] text-[#868993] truncate">
                            {hasVal ? fmtSignedMoney(p.change) : '—'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Live Price Feed & Movements */}
              <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2A2E39]">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <h2 className="text-[14.5px] font-semibold text-[#F0F3FA]">
                      Live price movements
                    </h2>
                    <span className="text-[12px] text-[#868993] tabular-nums">
                      {liveStatus === 'live'
                        ? 'Streaming'
                        : liveStatus === 'paused'
                        ? 'Paused'
                        : liveStatus === 'reconnecting'
                        ? 'Reconnecting'
                        : 'Connecting'}
                      {liveStats.movedCount > 0 ? ` · ${liveStats.movedCount} moves` : ''}
                      {liveStats.movedCount > 0 ? ` · ${liveStats.upCount} up / ${liveStats.downCount} down` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLiveEnabled((prev) => !prev)}
                    className="px-2.5 py-1 rounded border border-[#363A45] bg-[#131722] hover:bg-[#2A2E39] text-[12px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {liveEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{liveEnabled ? 'Pause feed' : 'Resume feed'}</span>
                  </button>
                </div>

                {/* Live Watch Summary Strip */}
                <div className="py-3 border-b border-[#2A2E39]/80 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                  <div>
                    <div className="text-[#868993]">Opening watch price</div>
                    <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                      {fmtMoney(sessionOpenPrice, data.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#868993]">Move since opened</div>
                    <div
                      className={`mt-0.5 font-mono tabular-nums font-medium ${
                        liveStats.sinceOpenDelta === null || liveStats.sinceOpenDelta === 0
                          ? 'text-[#F0F3FA]'
                          : liveStats.sinceOpenDelta > 0
                          ? 'text-[#089981]'
                          : 'text-[#F23645]'
                      }`}
                    >
                      {liveStats.sinceOpenDelta !== null
                        ? `${fmtSignedMoney(liveStats.sinceOpenDelta)} (${fmtSignedPct(liveStats.sinceOpenPct)})`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#868993]">Last tick move</div>
                    <div
                      className={`mt-0.5 font-mono tabular-nums font-medium ${
                        !lastTickDelta
                          ? 'text-[#868993]'
                          : lastTickDelta.change > 0
                          ? 'text-[#089981]'
                          : 'text-[#F23645]'
                      }`}
                    >
                      {lastTickDelta
                        ? `${fmtSignedMoney(lastTickDelta.change)} (${fmtSignedPct(lastTickDelta.changePct)})`
                        : 'Waiting for move'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#868993]">Last update</div>
                    <div className="mt-0.5 font-mono tabular-nums text-[#F0F3FA] font-medium">
                      {lastTickTimeMs
                        ? `${new Date(lastTickTimeMs).toLocaleTimeString('en-US', {
                            hour12: false,
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            timeZone: 'America/New_York',
                          })} ET`
                        : '—'}
                    </div>
                  </div>
                </div>

                {/* Live Tape Table */}
                {liveMoves.length === 0 ? (
                  <div className="py-5 text-center text-[12.5px] text-[#868993]">
                    Waiting for live feed tick for {data.symbol}...
                  </div>
                ) : (
                  <div className="max-h-[260px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <thead>
                        <tr className="text-[#868993] border-b border-[#2A2E39]/70 text-[11.5px]">
                          <th className="py-2 pr-3 font-medium">Time (ET)</th>
                          <th className="py-2 px-3 font-medium text-right">Price</th>
                          <th className="py-2 px-3 font-medium text-right">Move ($)</th>
                          <th className="py-2 px-3 font-medium text-right">Move (%)</th>
                          <th className="py-2 pl-3 font-medium text-right hidden sm:table-cell">Vol Δ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2A2E39]/50 font-mono tabular-nums">
                        {liveMoves.map((m, idx) => {
                          const isUp = m.delta > 0;
                          const isDown = m.delta < 0;
                          const rowFlash =
                            idx === 0 && !m.isInitial && priceFlash === 'up'
                              ? 'bg-[#089981]/15'
                              : idx === 0 && !m.isInitial && priceFlash === 'down'
                              ? 'bg-[#F23645]/15'
                              : '';
                          return (
                            <tr key={m.id} className={`transition-colors duration-300 ${rowFlash}`}>
                              <td className="py-1.5 pr-3 text-[#B2B5BE]">
                                {new Date(m.timeMs).toLocaleTimeString('en-US', {
                                  hour12: false,
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                  timeZone: 'America/New_York',
                                })}
                              </td>
                              <td className="py-1.5 px-3 text-right text-[#F0F3FA] font-medium">
                                {fmtMoney(m.price, data.currency)}
                              </td>
                              <td
                                className={`py-1.5 px-3 text-right ${
                                  m.isInitial
                                    ? 'text-[#868993]'
                                    : isUp
                                    ? 'text-[#089981]'
                                    : isDown
                                    ? 'text-[#F23645]'
                                    : 'text-[#868993]'
                                }`}
                              >
                                {m.isInitial ? 'Base' : fmtSignedMoney(m.delta)}
                              </td>
                              <td
                                className={`py-1.5 px-3 text-right ${
                                  m.isInitial
                                    ? 'text-[#868993]'
                                    : isUp
                                    ? 'text-[#089981]'
                                    : isDown
                                    ? 'text-[#F23645]'
                                    : 'text-[#868993]'
                                }`}
                              >
                                {m.isInitial ? '—' : fmtSignedPct(m.deltaPct)}
                              </td>
                              <td className="py-1.5 pl-3 text-right text-[#868993] hidden sm:table-cell">
                                {m.volumeDelta !== null && m.volumeDelta > 0
                                  ? `+${fmtVolume(m.volumeDelta)}`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {liveStats.movedCount === 0 && data.marketState === 'CLOSED' && (
                      <p className="pt-2.5 text-[11.5px] text-[#868993]">
                        Market is currently closed — new tick movements will stream here automatically when trading resumes.
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* Latest News Headlines */}
              {data.news.length > 0 && (
                <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                  <h2 className="text-[14.5px] font-semibold text-[#F0F3FA] mb-2">
                    Recent news for {data.symbol}
                  </h2>
                  <div className="divide-y divide-[#2A2E39]/70">
                    {data.news.map((item, idx) => (
                      <a
                        key={`${item.link}-${idx}`}
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-2.5 flex items-start justify-between gap-3 group hover:bg-[#1E222D]/40 -mx-2 px-2 rounded transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[#D1D4DC] group-hover:text-white leading-snug">
                            {item.title}
                          </div>
                          <div className="mt-1 text-[11.5px] text-[#868993]">
                            {item.publisher}
                            {item.ageLabel ? ` · ${item.ageLabel}` : ''}
                          </div>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-[#5D606B] group-hover:text-[#B2B5BE] shrink-0 mt-0.5" />
                      </a>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Right Column: Yahoo Finance Summary Stats + Company Profile */}
            <div className="lg:col-span-4 flex flex-col gap-4 min-w-0">
              <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                <h2 className="text-[14.5px] font-semibold text-[#F0F3FA] pb-2 border-b border-[#2A2E39]">
                  Key statistics
                </h2>

                <RangeBar
                  label="Day's range"
                  low={data.stats.dayLow}
                  high={data.stats.dayHigh}
                  current={data.regularPrice ?? data.price}
                  currency={data.currency}
                />
                <RangeBar
                  label="52-week range"
                  low={data.stats.week52Low}
                  high={data.stats.week52High}
                  current={data.regularPrice ?? data.price}
                  currency={data.currency}
                />

                <div className="mt-1">
                  <StatRow label="Previous close" value={fmtMoney(data.stats.previousClose, data.currency)} />
                  <StatRow label="Open" value={fmtMoney(data.stats.open, data.currency)} />
                  <StatRow
                    label="Bid"
                    value={
                      data.stats.bid !== null
                        ? `${fmtMoney(data.stats.bid, data.currency)}${data.stats.bidSize ? ` × ${data.stats.bidSize}` : ''}`
                        : '—'
                    }
                  />
                  <StatRow
                    label="Ask"
                    value={
                      data.stats.ask !== null
                        ? `${fmtMoney(data.stats.ask, data.currency)}${data.stats.askSize ? ` × ${data.stats.askSize}` : ''}`
                        : '—'
                    }
                  />
                  <StatRow label="Volume" value={fmtVolume(data.stats.volume)} />
                  <StatRow label="Avg. volume" value={fmtVolume(data.stats.avgVolume)} />
                  <StatRow label="Market cap" value={fmtCompact(data.stats.marketCap, true)} />
                  <StatRow label="Beta (5Y monthly)" value={fmtRatio(data.stats.beta)} />
                  <StatRow label="PE ratio (TTM)" value={fmtRatio(data.stats.trailingPe)} />
                  <StatRow label="Forward P/E" value={fmtRatio(data.stats.forwardPe)} />
                  <StatRow label="EPS (TTM)" value={fmtMoney(data.stats.trailingEps, data.currency)} />
                  <StatRow label="Earnings date" value={data.stats.earningsDate || '—'} />
                  <StatRow
                    label="Dividend & yield"
                    value={
                      data.stats.dividendRate !== null || data.stats.dividendYieldPct !== null
                        ? `${data.stats.dividendRate !== null ? fmtMoney(data.stats.dividendRate, data.currency) : '—'} (${data.stats.dividendYieldPct !== null ? `${data.stats.dividendYieldPct.toFixed(2)}%` : '—'})`
                        : '—'
                    }
                  />
                  <StatRow label="Ex-dividend date" value={data.stats.exDividendDate || '—'} />
                  <StatRow
                    label="1y target est."
                    value={fmtMoney(data.stats.targetMeanPrice, data.currency)}
                    sub={targetUpsidePct !== null ? `(${fmtSignedPct(targetUpsidePct)})` : null}
                  />
                  <StatRow label="Price / Sales" value={fmtRatio(data.stats.priceToSales)} />
                  <StatRow label="Price / Book" value={fmtRatio(data.stats.priceToBook)} />
                  <StatRow
                    label="Profit margin"
                    value={data.stats.profitMarginPct !== null ? `${data.stats.profitMarginPct.toFixed(2)}%` : '—'}
                  />
                  <StatRow
                    label="Revenue growth (YoY)"
                    value={data.stats.revenueGrowthPct !== null ? fmtSignedPct(data.stats.revenueGrowthPct) : '—'}
                  />
                  <StatRow
                    label="Short % of float"
                    value={data.stats.shortPctOfFloat !== null ? `${data.stats.shortPctOfFloat.toFixed(2)}%` : '—'}
                  />
                  <StatRow label="Shares outstanding" value={fmtCompact(data.stats.sharesOutstanding)} />
                </div>
              </section>

              {(data.profile.sector || data.profile.industry || data.profile.description) && (
                <section className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-4">
                  <h2 className="text-[14.5px] font-semibold text-[#F0F3FA] mb-2">
                    About {data.companyName}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#868993] mb-2.5">
                    {data.profile.sector && <span>{data.profile.sector}</span>}
                    {data.profile.sector && data.profile.industry && <span aria-hidden="true">·</span>}
                    {data.profile.industry && <span>{data.profile.industry}</span>}
                    {data.profile.employees && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {data.profile.employees.toLocaleString('en-US')} employees
                        </span>
                      </>
                    )}
                  </div>
                  {data.profile.description && (
                    <>
                      <p
                        className={`text-[12.5px] text-[#B2B5BE] leading-relaxed ${
                          showFullBio ? '' : 'line-clamp-5'
                        }`}
                      >
                        {data.profile.description}
                      </p>
                      {data.profile.description.length > 260 && (
                        <button
                          type="button"
                          onClick={() => setShowFullBio((prev) => !prev)}
                          className="mt-2 text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                        >
                          {showFullBio ? 'Show less' : 'Read more'}
                        </button>
                      )}
                    </>
                  )}
                  {data.profile.website && (
                    <a
                      href={data.profile.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-[#60A5FA] hover:text-[#93C5FD]"
                    >
                      <span>{data.profile.website.replace(/^https?:\/\//, '')}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
