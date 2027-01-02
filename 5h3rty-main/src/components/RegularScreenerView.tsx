import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CustomIndicatorFilter,
  DEFAULT_REGULAR_SCREENER_FILTERS,
  DirectionFilterMode,
  MaFilterMode,
  RegularScreenerFilters,
  RegularScreenerRow,
  RegularScreenerSortBy,
  RegularSignalFilter,
} from '../types/regularScreener';
import { FundamentalQualityFilter, MarketCapFilter } from '../types/fundamental';
import { Timeframe } from '../types/market';
import { sortRegularScreenerRows } from '../engine/regularScreener';
import {
  evaluateAllCustomFilters,
  formatCustomFormula,
  formatCustomValue,
  REGULAR_SCREENER_METRICS,
  sanitizeCustomFilters,
} from '../engine/customFilterEngine';
import { CustomFormulaFilterPanel } from './CustomFormulaFilterPanel';
import {
  ALL_SCREENER_COLUMNS,
  COLUMN_VIEW_TABS,
  ColumnViewKey,
  getColumnsForView,
} from './allScreenerColumns';
import {
  Building2,
  CandlestickChart,
  Download,
  Filter,
  LineChart,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
} from 'lucide-react';

interface RegularScreenerViewProps {
  onOpenPureChart: (symbol: string, timeframe?: Timeframe) => void;
  onOpenTechnicalAnalyzer: (symbol: string, holdDays?: number) => void;
  onOpenFundamentalAnalyzer: (symbol: string) => void;
  onUpdateTabTitle?: (title: string) => void;
}

type FilterTabKey =
  | 'descriptive'
  | 'valuation'
  | 'growth'
  | 'health'
  | 'ownership'
  | 'technicals'
  | 'mas'
  | 'custom';

const CUSTOM_FILTERS_STORAGE_KEY = 'maqsud_all_screener_custom_filters_v1';

function loadCustomFilters(): CustomIndicatorFilter[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_FILTERS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeCustomFilters(JSON.parse(raw));
  } catch {
    return [];
  }
}

const SECTORS = [
  'ALL',
  'Technology',
  'Software',
  'Semiconductors',
  'Healthcare',
  'Financial',
  'Consumer',
  'Industrials',
  'Energy',
  'Utilities',
  'Real Estate',
  'Materials',
  'Communication',
];

function numInputVal(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '' : String(v);
}

function parseNumInput(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

const nSet = (v: number | null | undefined): number => (v !== null && v !== undefined ? 1 : 0);

function countActiveFilters(f: RegularScreenerFilters): Record<FilterTabKey, number> {
  const descriptive =
    (f.sector !== 'ALL' ? 1 : 0) +
    (f.industry !== 'ALL' ? 1 : 0) +
    (f.country !== 'ALL' ? 1 : 0) +
    (f.marketCap !== 'all' ? 1 : 0) +
    nSet(f.minPrice) + nSet(f.maxPrice) +
    nSet(f.minAvgVolume) + nSet(f.minRelVol) + nSet(f.minDollarVolume) +
    nSet(f.minChange1dPct) + nSet(f.maxChange1dPct) +
    nSet(f.minChange5dPct) + nSet(f.maxChange5dPct) +
    nSet(f.minChange21dPct) + nSet(f.minChange63dPct) + nSet(f.minChange252dPct);

  const valuation =
    (f.qualityFilter !== 'all' ? 1 : 0) +
    nSet(f.minFundScore) + nSet(f.maxFundScore) +
    nSet(f.minPe) + nSet(f.maxPe) + nSet(f.maxForwardPe) + nSet(f.maxPeg) +
    nSet(f.maxPs) + nSet(f.maxPb) + nSet(f.maxEvToEbitda) + nSet(f.maxEvToFcf) +
    nSet(f.minFcfYieldPct) + nSet(f.minEarningsYieldPct) + nSet(f.minDividendYieldPct) +
    nSet(f.minAnalystUpsidePct);

  const growth =
    nSet(f.minRevenueGrowthPct) + nSet(f.minRevenueCagr5YPct) +
    nSet(f.minEpsGrowthPct) + nSet(f.minEpsCagr5YPct) +
    nSet(f.minForwardEpsGrowthPct) + nSet(f.minFcfGrowthYoYPct) + nSet(f.minEarningsSurprisePct) +
    nSet(f.minGrossMarginPct) + nSet(f.minOperatingMarginPct) + nSet(f.minProfitMarginPct) +
    nSet(f.minEbitdaMarginPct) + nSet(f.minFcfMarginPct) +
    nSet(f.minRoePct) + nSet(f.minRoaPct) + nSet(f.minRoicPct);

  const health =
    nSet(f.maxDebtToEquity) + nSet(f.maxDebtToEbitda) +
    nSet(f.minCurrentRatio) + nSet(f.minQuickRatio) + nSet(f.minInterestCoverage) +
    (f.positiveFcfOnly ? 1 : 0) + (f.netCashPositiveOnly ? 1 : 0);

  const ownership =
    nSet(f.minInsiderOwnPct) + nSet(f.minInstOwnPct) +
    nSet(f.maxShareDilutionPct) + (f.netInsiderBuyingOnly ? 1 : 0);

  const technicals =
    (f.signalFilter !== 'all' ? 1 : 0) +
    nSet(f.minRsi) + nSet(f.maxRsi) + nSet(f.minRsi7) + nSet(f.maxRsi7) +
    nSet(f.minStochK) + nSet(f.maxStochK) + nSet(f.minStochRsiK) + nSet(f.maxStochRsiK) +
    nSet(f.minCci) + nSet(f.maxCci) + nSet(f.minWilliamsR) + nSet(f.maxWilliamsR) +
    nSet(f.minMfi) + nSet(f.maxMfi) + nSet(f.minUo) + nSet(f.maxUo) +
    nSet(f.minCmo) + nSet(f.maxCmo) + nSet(f.minRoc10) + nSet(f.maxRoc10) +
    nSet(f.minAdx) + nSet(f.maxAdx) + nSet(f.minAroonOsc) + nSet(f.maxAroonOsc) +
    nSet(f.minCmf) + nSet(f.maxCmf) + nSet(f.minAtrPct) + nSet(f.maxAtrPct) +
    nSet(f.minHistVol) + nSet(f.maxHistVol) + nSet(f.maxBbWidthPct) +
    nSet(f.maxDist52wHighPct) + nSet(f.maxDist52wLowPct) +
    nSet(f.minVolatilityRating) + nSet(f.maxVolatilityRating);

  const mas =
    (f.ema20Filter !== 'any' ? 1 : 0) +
    (f.ema50Filter !== 'any' ? 1 : 0) +
    (f.ema200Filter !== 'any' ? 1 : 0) +
    (f.sma50Filter !== 'any' ? 1 : 0) +
    (f.sma200Filter !== 'any' ? 1 : 0) +
    (f.vwapFilter !== 'any' ? 1 : 0) +
    (f.ichimokuCloudFilter !== 'any' ? 1 : 0) +
    (f.goldenCrossOnly ? 1 : 0) +
    (f.deathCrossOnly ? 1 : 0) +
    (f.macdFilter !== 'any' ? 1 : 0) +
    (f.supertrendFilter !== 'any' ? 1 : 0) +
    (f.bbSqueezeOnly ? 1 : 0);

  const custom = (f.customFilters ?? []).filter((cf) => cf.enabled).length;

  return { descriptive, valuation, growth, health, ownership, technicals, mas, custom };
}

const PRESETS: Array<{ label: string; apply: Partial<RegularScreenerFilters> }> = [
  {
    label: 'Value + Oversold',
    apply: { maxPe: 22, positiveFcfOnly: true, maxRsi: 40, sortBy: 'rsi_asc' },
  },
  {
    label: 'Growth Breakouts',
    apply: {
      minRevenueGrowthPct: 15,
      ema50Filter: 'above',
      ema200Filter: 'above',
      macdFilter: 'bullish',
      maxDist52wHighPct: 8,
      sortBy: 'rev_growth_desc',
    },
  },
  {
    label: 'Quality Dividend',
    apply: {
      minDividendYieldPct: 2,
      maxDebtToEbitda: 4,
      positiveFcfOnly: true,
      minFundScore: 55,
      sortBy: 'dividend_desc',
    },
  },
  {
    label: 'Bullish Momentum',
    apply: {
      ema20Filter: 'above',
      ema50Filter: 'above',
      supertrendFilter: 'bullish',
      minAdx: 20,
      minRelVol: 1.0,
      sortBy: 'change_1d_desc',
    },
  },
  {
    label: 'Deep Value',
    apply: { maxPe: 15, maxPb: 3, minCurrentRatio: 1.0, positiveFcfOnly: true, sortBy: 'pe_asc' },
  },
  {
    label: 'Squeeze Watch',
    apply: { bbSqueezeOnly: true, sortBy: 'rel_vol_desc' },
  },
  {
    label: 'Insider + FCF',
    apply: { netInsiderBuyingOnly: true, positiveFcfOnly: true, sortBy: 'fcf_yield_desc' },
  },
  {
    label: 'Strong Accumulation',
    apply: { minCmf: 0.1, minMfi: 50, ichimokuCloudFilter: 'above', sortBy: 'cmf_desc' },
  },
];

const inputCls =
  'w-full bg-[#131722] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2 py-1 text-[11.5px] text-[#F0F3FA] outline-none tabular-nums';
const labelCls = 'block text-[10px] font-medium text-[#868993] mb-0.5 whitespace-nowrap';

export const RegularScreenerView: React.FC<RegularScreenerViewProps> = ({
  onOpenPureChart,
  onOpenTechnicalAnalyzer,
  onOpenFundamentalAnalyzer,
  onUpdateTabTitle,
}) => {
  const [filters, setFilters] = useState<RegularScreenerFilters>(() => ({
    ...DEFAULT_REGULAR_SCREENER_FILTERS,
    customFilters: loadCustomFilters(),
  }));
  const [customTickersText, setCustomTickersText] = useState('');
  const [activeFilterTab, setActiveFilterTab] = useState<FilterTabKey>('descriptive');
  const [columnView, setColumnView] = useState<ColumnViewKey>('overview');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [tableSearch, setTableSearch] = useState('');

  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [progress, setProgress] = useState({ analyzed: 0, total: 0, matches: 0 });
  const [rows, setRows] = useState<RegularScreenerRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [universeLabel, setUniverseLabel] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_FILTERS_STORAGE_KEY, JSON.stringify(filters.customFilters ?? []));
    } catch {
      // ignore storage errors
    }
  }, [filters.customFilters]);

  const activeCounts = useMemo(() => countActiveFilters(filters), [filters]);
  const totalActiveFilters =
    activeCounts.descriptive +
    activeCounts.valuation +
    activeCounts.growth +
    activeCounts.health +
    activeCounts.ownership +
    activeCounts.technicals +
    activeCounts.mas +
    activeCounts.custom;

  const activeCustomCols = useMemo(
    () => (filters.customFilters ?? []).filter((cf) => cf.enabled),
    [filters.customFilters]
  );

  const visibleColumns = useMemo(() => getColumnsForView(columnView), [columnView]);

  const updateFilter = <K extends keyof RegularScreenerFilters>(key: K, value: RegularScreenerFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const numField = (label: string, key: keyof RegularScreenerFilters, placeholder = 'Any', step = '1') => (
    <div>
      <label className={labelCls}>{label}</label>
      <input
        type="number"
        step={step}
        value={numInputVal(filters[key] as number | null)}
        onChange={(e) => updateFilter(key, parseNumInput(e.target.value) as RegularScreenerFilters[typeof key])}
        placeholder={placeholder}
        className={inputCls}
      />
    </div>
  );

  const maSelect = (label: string, key: 'ema20Filter' | 'ema50Filter' | 'ema200Filter' | 'sma50Filter' | 'sma200Filter' | 'vwapFilter' | 'ichimokuCloudFilter') => (
    <div>
      <label className={labelCls}>{label}</label>
      <select
        value={filters[key]}
        onChange={(e) => updateFilter(key, e.target.value as MaFilterMode)}
        className={inputCls}
      >
        <option value="any">Any</option>
        <option value="above">Above</option>
        <option value="below">Below</option>
      </select>
    </div>
  );

  const handleCustomFiltersChange = (next: CustomIndicatorFilter[]) => {
    setFilters((prev) => {
      let nextSort = prev.sortBy;
      if (nextSort.startsWith('custom:')) {
        const refId = nextSort.split(':')[1];
        const stillEnabled = next.some((cf) => cf.id === refId && cf.enabled);
        if (!stillEnabled) nextSort = 'market_cap_desc';
      }
      return { ...prev, customFilters: next, sortBy: nextSort };
    });
  };

  const toggleCustomSort = (id: string) => {
    const descKey = `custom:${id}:desc` as RegularScreenerSortBy;
    const ascKey = `custom:${id}:asc` as RegularScreenerSortBy;
    setFilters((prev) => ({
      ...prev,
      sortBy: prev.sortBy === descKey ? ascKey : descKey,
    }));
  };

  const applyPreset = (patch: Partial<RegularScreenerFilters>) => {
    setFilters({
      ...DEFAULT_REGULAR_SCREENER_FILTERS,
      universeScope: filters.universeScope,
      timeframe: filters.timeframe,
      customFilters: filters.customFilters ?? [],
      ...patch,
    });
  };

  const resetFilters = () => {
    setFilters({
      ...DEFAULT_REGULAR_SCREENER_FILTERS,
      universeScope: filters.universeScope,
      timeframe: filters.timeframe,
      customFilters: [],
    });
    setCustomTickersText('');
  };

  const stopScan = () => {
    abortRef.current?.abort();
    setScanning(false);
    setScanStatus('Scan stopped');
  };

  const runScan = async (offsetOverride?: number) => {
    if (scanning) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const isResume = typeof offsetOverride === 'number' && offsetOverride > 0;
    if (!isResume) {
      setRows([]);
      setHasMore(false);
      setNextOffset(0);
    }

    setScanning(true);
    setScanStatus(isResume ? 'Scanning next batch...' : 'Starting full indicator scan...');
    onUpdateTabTitle?.(`All Screener (${filters.timeframe})`);

    const customTickers = customTickersText.trim()
      ? customTickersText
          .split(/[\s,;]+/)
          .map((t) => t.trim().toUpperCase())
          .filter(Boolean)
      : undefined;

    try {
      const res = await fetch('/api/regular-screener/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...filters,
          customTickers,
          startOffset: offsetOverride ?? 0,
          chunkMs: filters.universeScope === 'whole_market' ? 35000 : undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        setScanStatus(`Scan failed: ${text || res.statusText}`);
        setScanning(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const rowMap = new Map<string, RegularScreenerRow>();
      if (isResume) {
        for (const r of rows) rowMap.set(r.ticker, r);
      }

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('<')) continue;
          try {
            const evt = JSON.parse(trimmed);
            if (evt.type === 'init') {
              setUniverseLabel(String(evt.universeSource || ''));
              setProgress({ analyzed: evt.analyzed || 0, total: evt.total || 0, matches: rowMap.size });
            } else if (evt.type === 'progress') {
              if (Array.isArray(evt.newRows) && evt.newRows.length > 0) {
                for (const nr of evt.newRows as RegularScreenerRow[]) {
                  rowMap.set(nr.ticker, nr);
                }
                setRows(sortRegularScreenerRows(Array.from(rowMap.values()), filters.sortBy));
              }
              setProgress({
                analyzed: evt.analyzed || 0,
                total: evt.total || 0,
                matches: rowMap.size,
              });
              setScanStatus(`Scanned ${evt.analyzed || 0} / ${evt.total || '?'} · ${rowMap.size} matches`);
            } else if (evt.type === 'done') {
              setRows(sortRegularScreenerRows(Array.from(rowMap.values()), filters.sortBy));
              setProgress({
                analyzed: evt.analyzed || 0,
                total: evt.total || 0,
                matches: rowMap.size,
              });
              setHasMore(Boolean(evt.hasMore));
              setNextOffset(Number(evt.nextOffset || evt.analyzed || 0));
              setScanStatus(
                evt.aborted
                  ? `Stopped at ${evt.analyzed} / ${evt.total} · ${rowMap.size} matches`
                  : evt.hasMore
                  ? `Paused at ${evt.analyzed} / ${evt.total} · ${rowMap.size} matches (click Continue)`
                  : `Done — ${evt.analyzed} scanned, ${rowMap.size} matches`
              );
            } else if (evt.type === 'error') {
              setScanStatus(`Error: ${evt.error || 'Unknown error'}`);
            }
          } catch {
            // ignore malformed NDJSON chunk
          }
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setScanStatus('Scan stopped');
      } else {
        setScanStatus(`Error: ${err?.message || 'Network error'}`);
      }
    } finally {
      setScanning(false);
    }
  };

  const displayedRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const customList = filters.customFilters ?? [];
    const hasCustom = customList.length > 0;
    const out: RegularScreenerRow[] = [];
    for (const r of rows) {
      if (
        q &&
        !r.ticker.toLowerCase().includes(q) &&
        !r.company.toLowerCase().includes(q) &&
        !r.sector.toLowerCase().includes(q) &&
        !r.industry.toLowerCase().includes(q)
      ) {
        continue;
      }
      if (hasCustom) {
        const ev = evaluateAllCustomFilters(r, customList);
        if (!ev.passed) continue;
        out.push({ ...r, customValues: ev.values });
      } else {
        out.push(r);
      }
    }
    return sortRegularScreenerRows(out, filters.sortBy);
  }, [rows, tableSearch, filters.sortBy, filters.customFilters]);

  const exportCsv = () => {
    if (displayedRows.length === 0) return;
    const headers = [
      'Ticker', 'Company', 'Price', 'Change1D%',
      ...ALL_SCREENER_COLUMNS.map((c) => c.label),
      ...activeCustomCols.map((cf) => cf.name),
    ];
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      headers.join(','),
      ...displayedRows.map((r) =>
        [
          r.ticker, r.company, r.price, r.change1dPct,
          ...ALL_SCREENER_COLUMNS.map((c) => c.csvValue(r)),
          ...activeCustomCols.map((cf) => r.customValues?.[cf.id] ?? ''),
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `all-screener-${filters.timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const progressPct = progress.total > 0 ? Math.min(100, Math.round((progress.analyzed / progress.total) * 100)) : 0;

  return (
    <div className="w-full flex flex-col gap-3">
      {/* Top Control Header */}
      <div className="bg-[#181C27] border border-[#2A2E39] rounded-lg p-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-md bg-[#2962FF]/20 border border-[#2962FF]/40 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4 text-[#2962FF]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] font-bold text-[#F0F3FA] leading-tight">
                All Screener — {REGULAR_SCREENER_METRICS.length}+ Live Indicators
              </h2>
              <p className="text-[11px] text-[#868993] truncate">
                Full suite of Moving Averages, Ichimoku, Oscillators, Volatility, Volume Flow, Performance, Valuation, Growth, Balance Sheet, Ownership &amp; Custom Formulas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filters.universeScope}
              onChange={(e) => updateFilter('universeScope', e.target.value as RegularScreenerFilters['universeScope'])}
              className="bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 text-[12px] text-[#F0F3FA] outline-none"
              title="Universe to scan"
            >
              <option value="benchmark">Curated Liquid (76)</option>
              <option value="tech_giants">Tech &amp; Mega Caps</option>
              <option value="sp500">S&amp;P 500 Core</option>
              <option value="whole_market">Whole US Market (15,000+)</option>
            </select>

            <select
              value={filters.timeframe}
              onChange={(e) => updateFilter('timeframe', e.target.value as Timeframe)}
              className="bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 text-[12px] text-[#F0F3FA] outline-none"
              title="Technical timeframe"
            >
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="4h">4h</option>
              <option value="1d">1D</option>
            </select>

            <button
              type="button"
              onClick={() => setFiltersOpen((p) => !p)}
              className="px-2.5 py-1.5 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12px] text-[#D1D4DC] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5 text-[#2962FF]" />
              <span>Filters{totalActiveFilters > 0 ? ` (${totalActiveFilters})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={resetFilters}
              className="px-2 py-1.5 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12px] text-[#868993] hover:text-[#F0F3FA] inline-flex items-center gap-1 cursor-pointer"
              title="Reset all filters"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            {scanning ? (
              <button
                type="button"
                onClick={stopScan}
                className="px-3 py-1.5 rounded bg-[#F23645] hover:bg-[#d92d3b] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void runScan(0)}
                  className="px-3.5 py-1.5 rounded bg-[#089981] hover:bg-[#07826d] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Run Screen</span>
                </button>
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => void runScan(nextOffset)}
                    className="px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1e53e5] text-white text-[12px] font-semibold cursor-pointer"
                  >
                    Continue
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Presets + Custom Tickers */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#2A2E39]/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-[#5D606B] mr-1">Presets:</span>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p.apply)}
                className="px-2 py-1 rounded bg-[#131722] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11px] text-[#B2B5BE] hover:text-[#F0F3FA] cursor-pointer transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={customTickersText}
            onChange={(e) => setCustomTickersText(e.target.value)}
            placeholder="Custom tickers (e.g. AAPL, NVDA, CRWV)"
            className="w-full sm:w-64 bg-[#131722] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2.5 py-1 text-[11.5px] text-[#F0F3FA] outline-none placeholder-[#5D606B]"
          />
        </div>

        {/* Multi-Tab Filter Panel */}
        {filtersOpen && (
          <div className="bg-[#131722] border border-[#2A2E39] rounded-md overflow-hidden">
            <div className="flex flex-wrap border-b border-[#2A2E39] bg-[#181C27]">
              {(
                [
                  ['descriptive', 'Price & Perf'],
                  ['valuation', 'Valuation & Analyst'],
                  ['growth', 'Growth & Margins'],
                  ['health', 'Health & Cash Flow'],
                  ['ownership', 'Ownership'],
                  ['technicals', 'Oscillators & Vol'],
                  ['mas', 'MAs & Trend'],
                  ['custom', 'Custom Formula'],
                ] as Array<[FilterTabKey, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveFilterTab(key)}
                  className={`px-3 py-2 text-[11.5px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeFilterTab === key
                      ? 'border-[#2962FF] text-[#F0F3FA] bg-[#131722]'
                      : 'border-transparent text-[#868993] hover:text-[#D1D4DC]'
                  }`}
                >
                  {label}
                  {activeCounts[key] > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-[#2962FF]/25 text-[#93C5FD] text-[10px] font-mono">
                      {activeCounts[key]}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {activeFilterTab === 'custom' ? (
              <div className="p-3">
                <CustomFormulaFilterPanel
                  filters={filters.customFilters ?? []}
                  onChange={handleCustomFiltersChange}
                />
              </div>
            ) : (
              <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
                {activeFilterTab === 'descriptive' && (
                  <>
                    <div>
                      <label className={labelCls}>Sector</label>
                      <select value={filters.sector} onChange={(e) => updateFilter('sector', e.target.value)} className={inputCls}>
                        {SECTORS.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Market Cap</label>
                      <select value={filters.marketCap} onChange={(e) => updateFilter('marketCap', e.target.value as MarketCapFilter)} className={inputCls}>
                        <option value="all">Any</option>
                        <option value="mega">Mega ($200B+)</option>
                        <option value="large">Large ($10B–$200B)</option>
                        <option value="mid">Mid ($2B–$10B)</option>
                        <option value="small">Small ($300M–$2B)</option>
                        <option value="micro">Micro (&lt;$300M)</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Country</label>
                      <input type="text" value={filters.country === 'ALL' ? '' : filters.country} onChange={(e) => updateFilter('country', e.target.value.trim() || 'ALL')} placeholder="Any (e.g. USA)" className={inputCls} />
                    </div>
                    {numField('Min Price ($)', 'minPrice', 'Any', '0.5')}
                    {numField('Max Price ($)', 'maxPrice', 'Any', '0.5')}
                    {numField('Min Avg Vol', 'minAvgVolume', '500000', '100000')}
                    {numField('Min Rel Vol (x)', 'minRelVol', '1.2', '0.1')}
                    {numField('Min $ Volume', 'minDollarVolume', '10000000', '1000000')}
                    {numField('Min 1D Chg %', 'minChange1dPct', 'Any', '0.5')}
                    {numField('Max 1D Chg %', 'maxChange1dPct', 'Any', '0.5')}
                    {numField('Min 5D Chg %', 'minChange5dPct', 'Any', '0.5')}
                    {numField('Max 5D Chg %', 'maxChange5dPct', 'Any', '0.5')}
                    {numField('Min 1M Chg %', 'minChange21dPct', 'Any', '1')}
                    {numField('Min 3M Chg %', 'minChange63dPct', 'Any', '1')}
                    {numField('Min 1Y Chg %', 'minChange252dPct', 'Any', '1')}
                  </>
                )}

                {activeFilterTab === 'valuation' && (
                  <>
                    <div>
                      <label className={labelCls}>Fund. Quality</label>
                      <select value={filters.qualityFilter} onChange={(e) => updateFilter('qualityFilter', e.target.value as FundamentalQualityFilter)} className={inputCls}>
                        <option value="all">All Stocks</option>
                        <option value="good">Good Quality</option>
                        <option value="bad">Weak / Avoid</option>
                      </select>
                    </div>
                    {numField('Min Fund Score', 'minFundScore', '0–100')}
                    {numField('Max Fund Score', 'maxFundScore', '0–100')}
                    {numField('Min P/E', 'minPe')}
                    {numField('Max P/E', 'maxPe', 'e.g. 25')}
                    {numField('Max Fwd P/E', 'maxForwardPe', 'e.g. 20')}
                    {numField('Max PEG', 'maxPeg', 'e.g. 1.5', '0.1')}
                    {numField('Max P/S', 'maxPs', 'e.g. 6', '0.5')}
                    {numField('Max P/B', 'maxPb', 'e.g. 4', '0.5')}
                    {numField('Max EV/EBITDA', 'maxEvToEbitda', 'e.g. 15', '0.5')}
                    {numField('Max EV/FCF', 'maxEvToFcf', 'e.g. 25', '0.5')}
                    {numField('Min FCF Yield %', 'minFcfYieldPct', 'e.g. 3', '0.5')}
                    {numField('Min Earn Yield %', 'minEarningsYieldPct', 'e.g. 4', '0.5')}
                    {numField('Min Div Yield %', 'minDividendYieldPct', 'e.g. 2', '0.25')}
                    {numField('Min Analyst Upside %', 'minAnalystUpsidePct', 'e.g. 10', '1')}
                  </>
                )}

                {activeFilterTab === 'growth' && (
                  <>
                    {numField('Min Rev YoY %', 'minRevenueGrowthPct', 'e.g. 10')}
                    {numField('Min Rev 5Y CAGR %', 'minRevenueCagr5YPct', 'e.g. 10')}
                    {numField('Min EPS YoY %', 'minEpsGrowthPct', 'e.g. 10')}
                    {numField('Min EPS 5Y CAGR %', 'minEpsCagr5YPct', 'e.g. 10')}
                    {numField('Min Fwd EPS Gr %', 'minForwardEpsGrowthPct', 'e.g. 10')}
                    {numField('Min FCF Gr YoY %', 'minFcfGrowthYoYPct', 'e.g. 5')}
                    {numField('Min Avg Surprise %', 'minEarningsSurprisePct', 'e.g. 2', '0.5')}
                    {numField('Min Gross Margin %', 'minGrossMarginPct', 'e.g. 40')}
                    {numField('Min Op Margin %', 'minOperatingMarginPct', 'e.g. 15')}
                    {numField('Min Net Margin %', 'minProfitMarginPct', 'e.g. 10')}
                    {numField('Min EBITDA Margin %', 'minEbitdaMarginPct', 'e.g. 20')}
                    {numField('Min FCF Margin %', 'minFcfMarginPct', 'e.g. 10')}
                    {numField('Min ROE %', 'minRoePct', 'e.g. 15')}
                    {numField('Min ROA %', 'minRoaPct', 'e.g. 8')}
                    {numField('Min ROIC %', 'minRoicPct', 'e.g. 12')}
                  </>
                )}

                {activeFilterTab === 'health' && (
                  <>
                    {numField('Max Debt / Equity', 'maxDebtToEquity', 'e.g. 1.0', '0.1')}
                    {numField('Max Debt / EBITDA', 'maxDebtToEbitda', 'e.g. 3.0', '0.25')}
                    {numField('Min Current Ratio', 'minCurrentRatio', 'e.g. 1.2', '0.1')}
                    {numField('Min Quick Ratio', 'minQuickRatio', 'e.g. 1.0', '0.1')}
                    {numField('Min Interest Cov', 'minInterestCoverage', 'e.g. 5', '0.5')}
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-4">
                      <input type="checkbox" checked={filters.positiveFcfOnly} onChange={(e) => updateFilter('positiveFcfOnly', e.target.checked)} className="accent-[#089981]" />
                      <span>Positive FCF Only</span>
                    </label>
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-4">
                      <input type="checkbox" checked={filters.netCashPositiveOnly} onChange={(e) => updateFilter('netCashPositiveOnly', e.target.checked)} className="accent-[#089981]" />
                      <span>Net Cash Positive</span>
                    </label>
                  </>
                )}

                {activeFilterTab === 'ownership' && (
                  <>
                    {numField('Min Insider Own %', 'minInsiderOwnPct', 'e.g. 5', '0.5')}
                    {numField('Min Inst Own %', 'minInstOwnPct', 'e.g. 50', '1')}
                    {numField('Max Dilution YoY %', 'maxShareDilutionPct', 'e.g. 2', '0.5')}
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-4">
                      <input type="checkbox" checked={filters.netInsiderBuyingOnly} onChange={(e) => updateFilter('netInsiderBuyingOnly', e.target.checked)} className="accent-[#089981]" />
                      <span>Net Insider Buying (6M)</span>
                    </label>
                  </>
                )}

                {activeFilterTab === 'technicals' && (
                  <>
                    <div>
                      <label className={labelCls}>Signal Posture</label>
                      <select value={filters.signalFilter} onChange={(e) => updateFilter('signalFilter', e.target.value as RegularSignalFilter)} className={inputCls}>
                        <option value="all">All</option>
                        <option value="any_buy">Any Buy</option>
                        <option value="strong_buy">Strong Buy</option>
                        <option value="any_sell">Any Sell</option>
                        <option value="strong_sell">Strong Sell</option>
                        <option value="neutral">Neutral</option>
                      </select>
                    </div>
                    {numField('Min RSI (14)', 'minRsi', '0–100')}
                    {numField('Max RSI (14)', 'maxRsi', '0–100')}
                    {numField('Min RSI (7)', 'minRsi7', '0–100')}
                    {numField('Max RSI (7)', 'maxRsi7', '0–100')}
                    {numField('Min Stoch %K', 'minStochK', '0–100')}
                    {numField('Max Stoch %K', 'maxStochK', '0–100')}
                    {numField('Min Stoch RSI %K', 'minStochRsiK', '0–100')}
                    {numField('Max Stoch RSI %K', 'maxStochRsiK', '0–100')}
                    {numField('Min CCI (20)', 'minCci', 'e.g. -100')}
                    {numField('Max CCI (20)', 'maxCci', 'e.g. 100')}
                    {numField('Min Will %R', 'minWilliamsR', '-100 to 0')}
                    {numField('Max Will %R', 'maxWilliamsR', '-100 to 0')}
                    {numField('Min MFI (14)', 'minMfi', '0–100')}
                    {numField('Max MFI (14)', 'maxMfi', '0–100')}
                    {numField('Min UO', 'minUo', '0–100')}
                    {numField('Max UO', 'maxUo', '0–100')}
                    {numField('Min CMO (14)', 'minCmo', '-100 to 100')}
                    {numField('Max CMO (14)', 'maxCmo', '-100 to 100')}
                    {numField('Min ROC (10)%', 'minRoc10', 'Any', '0.5')}
                    {numField('Max ROC (10)%', 'maxRoc10', 'Any', '0.5')}
                    {numField('Min ADX (14)', 'minAdx', 'e.g. 20')}
                    {numField('Max ADX (14)', 'maxAdx', 'Any')}
                    {numField('Min Aroon Osc', 'minAroonOsc', '-100 to 100')}
                    {numField('Max Aroon Osc', 'maxAroonOsc', '-100 to 100')}
                    {numField('Min CMF (20)', 'minCmf', 'e.g. 0.05', '0.05')}
                    {numField('Max CMF (20)', 'maxCmf', 'Any', '0.05')}
                    {numField('Min ATR %', 'minAtrPct', 'e.g. 1.5', '0.25')}
                    {numField('Max ATR %', 'maxAtrPct', 'e.g. 6', '0.25')}
                    {numField('Min HV 20 (%)', 'minHistVol', 'Any', '1')}
                    {numField('Max HV 20 (%)', 'maxHistVol', 'Any', '1')}
                    {numField('Max BB Width %', 'maxBbWidthPct', 'e.g. 8', '0.5')}
                    {numField('Within % 52W High', 'maxDist52wHighPct', 'e.g. 5')}
                    {numField('Within % 52W Low', 'maxDist52wLowPct', 'e.g. 10')}
                    {numField('Min Vol Rating', 'minVolatilityRating', '1–10')}
                    {numField('Max Vol Rating', 'maxVolatilityRating', '1–10')}
                  </>
                )}

                {activeFilterTab === 'mas' && (
                  <>
                    {maSelect('Price vs EMA 20', 'ema20Filter')}
                    {maSelect('Price vs EMA 50', 'ema50Filter')}
                    {maSelect('Price vs EMA 200', 'ema200Filter')}
                    {maSelect('Price vs SMA 50', 'sma50Filter')}
                    {maSelect('Price vs SMA 200', 'sma200Filter')}
                    {maSelect('Price vs VWAP', 'vwapFilter')}
                    {maSelect('Ichimoku Cloud', 'ichimokuCloudFilter')}
                    <div>
                      <label className={labelCls}>MACD Histogram</label>
                      <select value={filters.macdFilter} onChange={(e) => updateFilter('macdFilter', e.target.value as DirectionFilterMode)} className={inputCls}>
                        <option value="any">Any</option>
                        <option value="bullish">Bullish</option>
                        <option value="bearish">Bearish</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Supertrend</label>
                      <select value={filters.supertrendFilter} onChange={(e) => updateFilter('supertrendFilter', e.target.value as DirectionFilterMode)} className={inputCls}>
                        <option value="any">Any</option>
                        <option value="bullish">Bullish</option>
                        <option value="bearish">Bearish</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-2">
                      <input type="checkbox" checked={filters.goldenCrossOnly} onChange={(e) => updateFilter('goldenCrossOnly', e.target.checked)} className="accent-[#089981]" />
                      <span>Golden Cross (50 &gt; 200)</span>
                    </label>
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-2">
                      <input type="checkbox" checked={filters.deathCrossOnly} onChange={(e) => updateFilter('deathCrossOnly', e.target.checked)} className="accent-[#F23645]" />
                      <span>Death Cross (50 &lt; 200)</span>
                    </label>
                    <label className="flex items-center gap-2 text-[11.5px] text-[#D1D4DC] cursor-pointer pt-2">
                      <input type="checkbox" checked={filters.bbSqueezeOnly} onChange={(e) => updateFilter('bbSqueezeOnly', e.target.checked)} className="accent-[#2962FF]" />
                      <span>BB Squeeze Only</span>
                    </label>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Progress Bar */}
        {(scanning || scanStatus) && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#B2B5BE]">
              <span>
                {scanStatus}
                {universeLabel ? ` · ${universeLabel}` : ''}
              </span>
              <span className="tabular-nums">
                {progress.analyzed}/{progress.total || '?'} ({progressPct}%)
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#131722] rounded overflow-hidden">
              <div
                className="h-full bg-[#2962FF] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Results Toolbar */}
      <div className="bg-[#181C27] border border-[#2A2E39] rounded-lg overflow-hidden">
        <div className="px-3 py-2 border-b border-[#2A2E39] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {COLUMN_VIEW_TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setColumnView(key)}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  columnView === key
                    ? 'bg-[#2962FF] text-white'
                    : 'text-[#868993] hover:text-[#F0F3FA] hover:bg-[#1E222D]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5D606B] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Filter results..."
                className="bg-[#131722] border border-[#2A2E39] rounded pl-7 pr-2 py-1 text-[11.5px] text-[#F0F3FA] outline-none w-36 sm:w-44"
              />
            </div>
            <select
              value={filters.sortBy}
              onChange={(e) => updateFilter('sortBy', e.target.value as RegularScreenerSortBy)}
              className="bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-[11.5px] text-[#D1D4DC] outline-none"
              title="Sort results"
            >
              <option value="market_cap_desc">Sort: Market Cap</option>
              <option value="volume_desc">Sort: Volume</option>
              <option value="dollar_vol_desc">Sort: Dollar Volume</option>
              <option value="rel_vol_desc">Sort: RelVol</option>
              <option value="change_1d_desc">Sort: 1D Top Gainers</option>
              <option value="change_1d_asc">Sort: 1D Top Losers</option>
              <option value="change_5d_desc">Sort: 5D Return</option>
              <option value="change_21d_desc">Sort: 1M Return</option>
              <option value="change_63d_desc">Sort: 3M Return</option>
              <option value="change_252d_desc">Sort: 1Y Return</option>
              <option value="rsi_asc">Sort: RSI Low→High</option>
              <option value="rsi_desc">Sort: RSI High→Low</option>
              <option value="stoch_k_asc">Sort: Stoch %K Low</option>
              <option value="cci_asc">Sort: CCI Low</option>
              <option value="mfi_asc">Sort: MFI Low</option>
              <option value="adx_desc">Sort: ADX Strongest</option>
              <option value="cmf_desc">Sort: CMF Strongest</option>
              <option value="atr_pct_desc">Sort: ATR % High</option>
              <option value="hist_vol_desc">Sort: Hist Vol High</option>
              <option value="pe_asc">Sort: Lowest P/E</option>
              <option value="forward_pe_asc">Sort: Lowest Fwd P/E</option>
              <option value="peg_asc">Sort: Lowest PEG</option>
              <option value="ps_asc">Sort: Lowest P/S</option>
              <option value="pb_asc">Sort: Lowest P/B</option>
              <option value="ev_ebitda_asc">Sort: Lowest EV/EBITDA</option>
              <option value="fcf_yield_desc">Sort: Highest FCF Yield</option>
              <option value="analyst_upside_desc">Sort: Analyst Upside</option>
              <option value="dividend_desc">Sort: Highest Div %</option>
              <option value="rev_growth_desc">Sort: Rev Growth</option>
              <option value="eps_growth_desc">Sort: EPS Growth</option>
              <option value="roic_desc">Sort: ROIC</option>
              <option value="roe_desc">Sort: ROE</option>
              <option value="profit_margin_desc">Sort: Net Margin</option>
              <option value="insider_own_desc">Sort: Insider Own %</option>
              <option value="inst_own_desc">Sort: Inst Own %</option>
              <option value="fund_score_desc">Sort: Fund. Score</option>
              <option value="tech_score_desc">Sort: Tech Score</option>
              <option value="dist_52w_high_asc">Sort: Near 52W High</option>
              {activeCustomCols.map((cf) => (
                <React.Fragment key={cf.id}>
                  <option value={`custom:${cf.id}:desc`}>Sort: {cf.name} (High→Low)</option>
                  <option value={`custom:${cf.id}:asc`}>Sort: {cf.name} (Low→High)</option>
                </React.Fragment>
              ))}
            </select>
            <button
              type="button"
              onClick={exportCsv}
              disabled={displayedRows.length === 0}
              className="px-2 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] disabled:opacity-40 border border-[#2A2E39] text-[11.5px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer"
              title="Export ALL indicators to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto max-h-[620px]">
          <table className="w-full text-left border-collapse text-[11.5px] font-mono">
            <thead className="bg-[#131722] text-[#868993] sticky top-0 z-10 border-b border-[#2A2E39]">
              <tr>
                <th className="py-2 px-3 whitespace-nowrap sticky left-0 bg-[#131722] z-20">Ticker</th>
                <th className="py-2 px-2 text-right whitespace-nowrap">Price</th>
                <th className="py-2 px-2 text-right whitespace-nowrap">1D %</th>
                {visibleColumns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-2 px-2 whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
                {activeCustomCols.map((cf) => {
                  const isDesc = filters.sortBy === `custom:${cf.id}:desc`;
                  const isAsc = filters.sortBy === `custom:${cf.id}:asc`;
                  return (
                    <th
                      key={cf.id}
                      onClick={() => toggleCustomSort(cf.id)}
                      title={`${cf.name} = ${formatCustomFormula(cf, filters.customFilters ?? [])} (click to sort)`}
                      className="py-2 px-2 text-right whitespace-nowrap text-[#93C5FD] hover:text-white cursor-pointer select-none"
                    >
                      {cf.name}
                      {isDesc ? ' ↓' : isAsc ? ' ↑' : ''}
                    </th>
                  );
                })}
                <th className="py-2 px-2 text-right whitespace-nowrap">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2A2E39]/60">
              {displayedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={4 + visibleColumns.length + activeCustomCols.length}
                    className="py-12 px-4 text-center text-[#868993] font-sans text-[13px]"
                  >
                    {scanning
                      ? 'Scanning live market indicators and fundamentals...'
                      : 'Configure any built-in or custom formula indicators above, then click Run Screen.'}
                  </td>
                </tr>
              ) : (
                displayedRows.map((r) => (
                  <tr key={r.ticker} className="hover:bg-[#1E222D]/80 transition-colors">
                    <td className="py-2 px-3 whitespace-nowrap sticky left-0 bg-[#181C27]">
                      <button
                        type="button"
                        onClick={() => onOpenPureChart(r.ticker, r.timeframe)}
                        className="text-left group cursor-pointer"
                      >
                        <div className="font-bold text-[#F0F3FA] group-hover:text-[#2962FF]">{r.ticker}</div>
                        <div className="text-[10px] text-[#868993] font-sans max-w-[140px] truncate">{r.company}</div>
                      </button>
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums text-[#F0F3FA]">
                      ${r.price.toFixed(r.price >= 10 ? 2 : 4)}
                    </td>
                    <td
                      className={`py-2 px-2 text-right tabular-nums font-semibold ${
                        r.change1dPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {fmtPct(r.change1dPct, 2)}
                    </td>
                    {visibleColumns.map((col) => (
                      <td
                        key={col.key}
                        className={`py-2 px-2 whitespace-nowrap tabular-nums ${
                          col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                        } ${col.className ? col.className(r) : 'text-[#D1D4DC]'}`}
                      >
                        {col.render(r)}
                      </td>
                    ))}
                    {activeCustomCols.map((cf) => (
                      <td
                        key={cf.id}
                        title={`${cf.name} = ${formatCustomFormula(cf, filters.customFilters ?? [])}`}
                        className="py-2 px-2 text-right tabular-nums text-[#93C5FD] font-semibold whitespace-nowrap"
                      >
                        {formatCustomValue(r.customValues?.[cf.id])}
                      </td>
                    ))}
                    <td className="py-2 px-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenPureChart(r.ticker, r.timeframe)}
                          title="Open pure TradingView Chart"
                          className="p-1 rounded bg-[#131722] hover:bg-[#2962FF]/25 border border-[#2A2E39] text-[#B2B5BE] hover:text-white cursor-pointer"
                        >
                          <CandlestickChart className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenTechnicalAnalyzer(r.ticker, 14)}
                          title="Open AI Signal Analyzer"
                          className="p-1 rounded bg-[#131722] hover:bg-[#089981]/25 border border-[#2A2E39] text-[#B2B5BE] hover:text-[#089981] cursor-pointer"
                        >
                          <LineChart className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenFundamentalAnalyzer(r.ticker)}
                          title="Open Fundamentals"
                          className="p-1 rounded bg-[#131722] hover:bg-[#2A2E39] border border-[#2A2E39] text-[#B2B5BE] hover:text-white cursor-pointer"
                        >
                          <Building2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
