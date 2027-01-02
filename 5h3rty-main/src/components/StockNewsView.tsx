import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  ExternalLink,
  LineChart,
  Newspaper,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { StockCheckSearchItem } from '../types/stockCheck';
import { NewsSentiment, PreMarketCatalystType } from '../types/premarketNews';
import { StockNewsArticle, StockNewsResponse } from '../types/stockNews';

const RECENT_STORAGE_KEY = 'maqsud_news_recent_v1';
const QUICK_TICKERS = ['AAPL', 'NVDA', 'MSFT', 'TSLA', 'AMZN', 'META', 'GOOGL', 'AMD'];

const LOOKBACK_OPTIONS: Array<{ hours: number; label: string; title: string }> = [
  { hours: 24, label: '24H', title: 'Past 24 hours' },
  { hours: 72, label: '3D', title: 'Past 3 days' },
  { hours: 168, label: '7D', title: 'Past 7 days' },
  { hours: 720, label: '30D', title: 'Past 30 days' },
];

const SENTIMENT_OPTIONS: Array<{ value: 'ALL' | NewsSentiment; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'BULLISH', label: 'Bullish' },
  { value: 'BEARISH', label: 'Bearish' },
  { value: 'NEUTRAL', label: 'Neutral' },
];

const CATALYST_LABELS: Record<'ALL' | PreMarketCatalystType, string> = {
  ALL: 'All topics',
  EARNINGS: 'Earnings',
  GUIDANCE: 'Guidance',
  'ANALYST RATING': 'Analyst ratings',
  'M&A / DEAL': 'M&A & deals',
  'FDA / CLINICAL': 'FDA & clinical',
  'CONTRACT / PRODUCT': 'Contracts & products',
  'SEC FILING': 'SEC filings',
  GENERAL: 'General news',
};

interface StockNewsViewProps {
  initialSymbol?: string;
  onOpenChecking: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenAnalyzer: (symbol: string) => void;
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
    // ignore storage errors
  }
  return next;
}

function safeHref(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function formatPrice(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const decimals = Math.abs(val) < 1 && val !== 0 ? 4 : 2;
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatSignedPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function sessionDisplay(session: StockNewsArticle['session']): string {
  if (session === 'PRE_MARKET') return 'Pre-market';
  if (session === 'OVERNIGHT_BEFORE_OPEN') return 'Overnight';
  return 'Market hours';
}

function catalystDisplay(cat: PreMarketCatalystType): string {
  return CATALYST_LABELS[cat] || 'General news';
}

function sentimentTone(sentiment: NewsSentiment): { label: string; className: string } {
  if (sentiment === 'BULLISH') return { label: 'Bullish', className: 'text-[#089981]' };
  if (sentiment === 'BEARISH') return { label: 'Bearish', className: 'text-[#F23645]' };
  return { label: 'Neutral', className: 'text-[#868993]' };
}

export const StockNewsView: React.FC<StockNewsViewProps> = ({
  initialSymbol,
  onOpenChecking,
  onOpenChart,
  onOpenAnalyzer,
  onUpdateTabMeta,
}) => {
  const [query, setQuery] = useState(initialSymbol || '');
  const [activeSymbol, setActiveSymbol] = useState<string | null>(
    initialSymbol ? initialSymbol.trim().toUpperCase() : null
  );
  const [lookbackHours, setLookbackHours] = useState<number>(168);
  const [sentimentFilter, setSentimentFilter] = useState<'ALL' | NewsSentiment>('ALL');
  const [catalystFilter, setCatalystFilter] = useState<'ALL' | PreMarketCatalystType>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'impact'>('newest');
  const [keyword, setKeyword] = useState('');

  const [data, setData] = useState<StockNewsResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialSymbol));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recentTickers, setRecentTickers] = useState<string[]>(() => loadRecentTickers());
  const [suggestions, setSuggestions] = useState<StockCheckSearchItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fetchSeqRef = useRef(0);

  const loadNews = useCallback(
    async (symbol: string, hours: number, opts?: { silent?: boolean }) => {
      const clean = symbol.trim().toUpperCase().replace(/^\$/, '');
      if (!clean) return;
      const seq = ++fetchSeqRef.current;

      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const res = await fetch(
          `/api/news/search?symbol=${encodeURIComponent(clean)}&hours=${hours}`
        );
        const body = await res.json().catch(() => ({}));
        if (seq !== fetchSeqRef.current) return;
        if (!res.ok) {
          throw new Error(body?.error || `Could not load news for ${clean}.`);
        }
        const payload = body as StockNewsResponse;
        setData(payload);
        setActiveSymbol(payload.symbol);
        setQuery(payload.symbol);
        setRecentTickers(saveRecentTicker(payload.symbol));
        setError(null);
        onUpdateTabMeta(`${payload.symbol} · News`, payload.symbol);
      } catch (err: any) {
        if (seq !== fetchSeqRef.current) return;
        setError(err?.message || `Failed to load news for ${clean}.`);
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [onUpdateTabMeta]
  );

  // Initial load if tab was opened with a symbol
  useEffect(() => {
    if (initialSymbol) {
      void loadNews(initialSymbol, lookbackHours);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSymbol]);

  // Autocomplete search
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || (activeSymbol && trimmed.toUpperCase() === activeSymbol)) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/check/search?q=${encodeURIComponent(trimmed)}`);
        if (!res.ok) return;
        const json = (await res.json()) as { items?: StockCheckSearchItem[] };
        if (!cancelled) {
          setSuggestions(Array.isArray(json.items) ? json.items : []);
          setHighlightIdx(-1);
        }
      } catch {
        // ignore transient autocomplete failures
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, activeSymbol]);

  // Close dropdown on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const handleSelectSymbol = (symbol: string) => {
    const clean = symbol.trim().toUpperCase();
    setDropdownOpen(false);
    setSuggestions([]);
    setHighlightIdx(-1);
    setKeyword('');
    setSentimentFilter('ALL');
    setCatalystFilter('ALL');
    setSourceFilter('ALL');
    setActiveSymbol(clean);
    setQuery(clean);
    void loadNews(clean, lookbackHours);
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dropdownOpen && highlightIdx >= 0 && suggestions[highlightIdx]) {
      handleSelectSymbol(suggestions[highlightIdx].symbol);
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) return;
    setDropdownOpen(false);

    // If user typed a company name (spaces or longer than typical ticker), resolve top match first
    const looksLikeTicker = /^\$?[A-Za-z0-9.\-^=]{1,6}$/.test(trimmed);
    if (!looksLikeTicker) {
      try {
        const res = await fetch(`/api/check/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const json = (await res.json()) as { items?: StockCheckSearchItem[] };
          const top = json.items?.[0];
          if (top?.symbol) {
            handleSelectSymbol(top.symbol);
            return;
          }
        }
      } catch {
        // fall through to direct lookup
      }
    }
    handleSelectSymbol(trimmed);
  };

  const handleLookbackChange = (hours: number) => {
    setLookbackHours(hours);
    if (activeSymbol) {
      void loadNews(activeSymbol, hours);
    }
  };

  const filteredArticles = useMemo(() => {
    const all = data?.articles || [];
    const kw = keyword.trim().toLowerCase();
    const list = all.filter((item) => {
      if (sentimentFilter !== 'ALL' && item.sentiment !== sentimentFilter) return false;
      if (catalystFilter !== 'ALL' && item.catalystType !== catalystFilter) return false;
      if (sourceFilter !== 'ALL' && item.sourceFeed !== sourceFilter) return false;
      if (kw) {
        const hay = `${item.title} ${item.summary} ${item.publisher}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    if (sortBy === 'impact') {
      return [...list].sort(
        (a, b) => b.catalystScore - a.catalystScore || b.publishedMs - a.publishedMs
      );
    }
    return [...list].sort((a, b) => b.publishedMs - a.publishedMs);
  }, [data, sentimentFilter, catalystFilter, sourceFilter, keyword, sortBy]);

  const availableCatalysts = useMemo(() => {
    const set = new Set<PreMarketCatalystType>();
    for (const item of data?.articles || []) set.add(item.catalystType);
    return Array.from(set);
  }, [data]);

  const availableSources = useMemo(() => data?.sourcesUsed || [], [data]);

  const hasActiveFilters =
    sentimentFilter !== 'ALL' ||
    catalystFilter !== 'ALL' ||
    sourceFilter !== 'ALL' ||
    keyword.trim().length > 0;

  const resetFilters = () => {
    setSentimentFilter('ALL');
    setCatalystFilter('ALL');
    setSourceFilter('ALL');
    setKeyword('');
  };

  const leadArticle = filteredArticles[0] || null;
  const remainingArticles = leadArticle ? filteredArticles.slice(1) : [];

  const priceIsUp = (data?.changePct ?? 0) > 0;
  const priceIsDown = (data?.changePct ?? 0) < 0;

  return (
    <div className="w-full max-w-[1160px] mx-auto pb-8">
      {/* Search Bar Section */}
      <div className="mb-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-4">
          <div>
            <h1 className="text-[22px] sm:text-[26px] font-semibold tracking-tight text-[#F0F3FA]">
              Stock News
            </h1>
            <p className="text-[13.5px] text-[#868993] mt-0.5">
              Search any ticker or company for recent headlines, earnings updates, analyst moves, and SEC filings.
            </p>
          </div>
          {data && (
            <button
              type="button"
              onClick={() => activeSymbol && void loadNews(activeSymbol, lookbackHours, { silent: true })}
              disabled={refreshing || loading}
              className="self-start sm:self-auto px-3 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>

        <div ref={searchBoxRef} className="relative">
          <form onSubmit={(e) => void handleSearchSubmit(e)} className="flex items-stretch gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#868993] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onFocus={() => setDropdownOpen(true)}
                onKeyDown={(e) => {
                  if (!dropdownOpen || suggestions.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightIdx((prev) => (prev + 1) % suggestions.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
                  } else if (e.key === 'Escape') {
                    setDropdownOpen(false);
                  }
                }}
                placeholder="Search symbol or company (e.g. AAPL, NVDA, Microsoft)"
                aria-label="Search stock symbol or company for news"
                autoComplete="off"
                className="w-full h-11 pl-10 pr-9 rounded-lg bg-[#1E222D] border border-[#2A2E39] focus:border-[#2962FF] focus:outline-none text-[14px] text-[#F0F3FA] placeholder:text-[#6B7080] transition-colors"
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
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#868993] hover:text-[#F0F3FA] hover:bg-[#2A2E39] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="h-11 px-5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-[13.5px] font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Find news
            </button>
          </form>

          {dropdownOpen && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 sm:right-[112px] top-[calc(100%+6px)] z-30 rounded-lg bg-[#1E222D] border border-[#2A2E39] shadow-xl overflow-hidden">
              {suggestions.map((item, idx) => (
                <button
                  key={`${item.symbol}-${idx}`}
                  type="button"
                  onClick={() => handleSelectSymbol(item.symbol)}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer border-b border-[#2A2E39]/70 last:border-b-0 ${
                    idx === highlightIdx ? 'bg-[#2A2E39]' : 'hover:bg-[#252A36]'
                  }`}
                >
                  <div className="min-w-0 flex items-baseline gap-2.5">
                    <span className="font-mono font-semibold text-[13px] text-[#F0F3FA] shrink-0">
                      {item.symbol}
                    </span>
                    <span className="text-[13px] text-[#B2B5BE] truncate">{item.name}</span>
                  </div>
                  <span className="text-[11.5px] text-[#868993] shrink-0 whitespace-nowrap">
                    {[item.exchange, item.quoteType].filter(Boolean).join(' · ')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick pick & recent row */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px]">
          {recentTickers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#6B7080] mr-0.5">Recent</span>
              {recentTickers.map((sym) => (
                <button
                  key={`recent-${sym}`}
                  type="button"
                  onClick={() => handleSelectSymbol(sym)}
                  className={`px-2 py-1 rounded font-mono text-[12px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeSymbol === sym
                      ? 'bg-[#2962FF]/20 text-[#F0F3FA] border border-[#2962FF]/50'
                      : 'text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] border border-transparent'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[#6B7080] mr-0.5">Popular</span>
            {QUICK_TICKERS.map((sym) => (
              <button
                key={`quick-${sym}`}
                type="button"
                onClick={() => handleSelectSymbol(sym)}
                className={`px-2 py-1 rounded font-mono text-[12px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeSymbol === sym
                    ? 'bg-[#2962FF]/20 text-[#F0F3FA] border border-[#2962FF]/50'
                    : 'text-[#868993] hover:text-[#F0F3FA] hover:bg-[#1E222D] border border-transparent'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-6 pt-2 border-t border-[#2A2E39]" aria-busy="true">
          <div className="pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="h-6 w-56 rounded bg-[#1E222D] animate-pulse" />
              <div className="h-4 w-72 rounded bg-[#1E222D] animate-pulse" />
            </div>
            <div className="h-8 w-44 rounded bg-[#1E222D] animate-pulse" />
          </div>
          <div className="h-32 w-full rounded-lg bg-[#1E222D] animate-pulse" />
          <div className="space-y-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="pb-4 border-b border-[#2A2E39] space-y-2">
                <div className="h-5 w-4/5 rounded bg-[#1E222D] animate-pulse" />
                <div className="h-3.5 w-2/5 rounded bg-[#1E222D] animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="rounded-lg border border-[#F23645]/40 bg-[#F23645]/10 px-5 py-5 text-[13.5px]">
          <p className="text-[#F0F3FA] font-medium mb-1">Could not load stock news</p>
          <p className="text-[#B2B5BE] mb-3">{error}</p>
          {activeSymbol && (
            <button
              type="button"
              onClick={() => void loadNews(activeSymbol, lookbackHours)}
              className="px-3.5 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#F0F3FA] cursor-pointer"
            >
              Try again
            </button>
          )}
        </div>
      )}

      {/* Empty Initial State */}
      {!loading && !error && !data && (
        <div className="border-t border-[#2A2E39] pt-12 pb-16 text-center">
          <Newspaper className="w-8 h-8 text-[#5D606B] mx-auto mb-3" />
          <h2 className="text-[17px] font-semibold text-[#F0F3FA] mb-1.5">
            Look up news for any stock
          </h2>
          <p className="text-[13.5px] text-[#868993] max-w-md mx-auto">
            Enter a ticker or company name above to pull recent articles, earnings reports, analyst notes, and SEC 8-K filings from Yahoo Finance, Google News, and SEC EDGAR.
          </p>
        </div>
      )}

      {/* Populated News Feed */}
      {!loading && !error && data && (
        <div className="border-t border-[#2A2E39] pt-5">
          {/* Stock Summary Strip */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#2A2E39]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <h2 className="text-[20px] font-semibold text-[#F0F3FA] truncate">
                  {data.companyName}
                </h2>
                <span className="font-mono text-[14px] text-[#868993]">{data.symbol}</span>
                {data.price !== null && (
                  <span className="inline-flex items-baseline gap-1.5 font-mono tabular-nums text-[15px] text-[#F0F3FA] ml-1">
                    <span>{formatPrice(data.price)}</span>
                    {data.changePct !== null && (
                      <span
                        className={`text-[13px] ${
                          priceIsUp
                            ? 'text-[#089981]'
                            : priceIsDown
                            ? 'text-[#F23645]'
                            : 'text-[#868993]'
                        }`}
                      >
                        {formatSignedPct(data.changePct)}
                      </span>
                    )}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-[#868993] tabular-nums">
                {data.sector && (
                  <>
                    <span>{data.sector}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>
                  {data.articles.length} {data.articles.length === 1 ? 'story' : 'stories'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#089981]">{data.bullishCount} bullish</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#F23645]">{data.bearishCount} bearish</span>
                <span aria-hidden="true">·</span>
                <span>{data.neutralCount} neutral</span>
                {data.preMarketChangePct !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        data.preMarketChangePct > 0
                          ? 'text-[#089981]'
                          : data.preMarketChangePct < 0
                          ? 'text-[#F23645]'
                          : 'text-[#868993]'
                      }
                    >
                      Pre-market {formatSignedPct(data.preMarketChangePct)}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Quick cross-tab navigation */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenChecking(data.symbol)}
                className="px-3 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-[#089981]" />
                <span>Checking</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenChart(data.symbol)}
                className="px-3 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CandlestickChart className="w-3.5 h-3.5 text-[#089981]" />
                <span>Chart</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAnalyzer(data.symbol)}
                className="px-3 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LineChart className="w-3.5 h-3.5 text-[#2962FF]" />
                <span>Analyzer</span>
              </button>
            </div>
          </div>

          {/* Interactive Filter Toolbar */}
          <div className="py-4 border-b border-[#2A2E39] flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Timeframe segmented control */}
              <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
                {LOOKBACK_OPTIONS.map((opt) => (
                  <button
                    key={opt.hours}
                    type="button"
                    title={opt.title}
                    onClick={() => handleLookbackChange(opt.hours)}
                    className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      lookbackHours === opt.hours
                        ? 'bg-[#2962FF] text-white'
                        : 'text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#2A2E39]/70'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Sentiment segmented filter */}
              <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-[#1E222D] border border-[#2A2E39]">
                {SENTIMENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSentimentFilter(opt.value)}
                    className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sentimentFilter === opt.value
                        ? 'bg-[#2A2E39] text-[#F0F3FA]'
                        : 'text-[#868993] hover:text-[#F0F3FA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Topic dropdown */}
              <select
                value={catalystFilter}
                onChange={(e) =>
                  setCatalystFilter(e.target.value as 'ALL' | PreMarketCatalystType)
                }
                aria-label="Filter by topic"
                className="h-8 px-2.5 rounded-md bg-[#1E222D] border border-[#2A2E39] text-[12px] text-[#D1D4DC] focus:border-[#2962FF] focus:outline-none cursor-pointer"
              >
                <option value="ALL">All topics</option>
                {availableCatalysts.map((cat) => (
                  <option key={cat} value={cat}>
                    {catalystDisplay(cat)}
                  </option>
                ))}
              </select>

              {/* Source dropdown */}
              {availableSources.length > 1 && (
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  aria-label="Filter by source"
                  className="h-8 px-2.5 rounded-md bg-[#1E222D] border border-[#2A2E39] text-[12px] text-[#D1D4DC] focus:border-[#2962FF] focus:outline-none cursor-pointer"
                >
                  <option value="ALL">All sources</option>
                  {availableSources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              )}

              {/* Sort dropdown */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'impact')}
                aria-label="Sort articles"
                className="h-8 px-2.5 rounded-md bg-[#1E222D] border border-[#2A2E39] text-[12px] text-[#D1D4DC] focus:border-[#2962FF] focus:outline-none cursor-pointer"
              >
                <option value="newest">Newest first</option>
                <option value="impact">Highest impact</option>
              </select>

              {/* Inline keyword filter */}
              <div className="relative flex-1 min-w-[180px] max-w-[280px] ml-auto">
                <Search className="w-3.5 h-3.5 text-[#6B7080] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="Filter headlines..."
                  aria-label="Filter headlines by keyword"
                  className="w-full h-8 pl-8 pr-7 rounded-md bg-[#1E222D] border border-[#2A2E39] focus:border-[#2962FF] focus:outline-none text-[12.5px] text-[#F0F3FA] placeholder:text-[#6B7080]"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    aria-label="Clear headline filter"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[#868993] hover:text-[#F0F3FA] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-[12px] text-[#2962FF] hover:text-[#5B8DEF] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>
          </div>

          {/* Filtered Empty State */}
          {!leadArticle && (
            <div className="py-12 text-center">
              <p className="text-[15px] font-medium text-[#F0F3FA] mb-1">
                {data.articles.length === 0
                  ? `No headlines found for ${data.symbol} in the past ${
                      lookbackHours <= 24
                        ? '24 hours'
                        : lookbackHours <= 72
                        ? '3 days'
                        : lookbackHours <= 168
                        ? '7 days'
                        : '30 days'
                    }`
                  : 'No headlines match your current filters'}
              </p>
              <p className="text-[13px] text-[#868993] mb-4">
                {data.articles.length === 0
                  ? 'Try expanding the timeframe to 7D or 30D.'
                  : 'Clear one or more filters to view all loaded stories.'}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-4 py-1.5 rounded-md bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] text-[12.5px] font-medium text-[#F0F3FA] cursor-pointer"
                >
                  Reset filters
                </button>
              ) : lookbackHours < 720 ? (
                <button
                  type="button"
                  onClick={() => handleLookbackChange(720)}
                  className="px-4 py-1.5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-[12.5px] font-medium text-white cursor-pointer"
                >
                  Search past 30 days
                </button>
              ) : null}
            </div>
          )}

          {/* Lead Story */}
          {leadArticle && (
            <article className="py-6 border-b border-[#2A2E39]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#868993] mb-2">
                <span className={sentimentTone(leadArticle.sentiment).className + ' font-medium'}>
                  {sentimentTone(leadArticle.sentiment).label}
                </span>
                <span aria-hidden="true">·</span>
                <span>{catalystDisplay(leadArticle.catalystType)}</span>
                <span aria-hidden="true">·</span>
                <span>{sessionDisplay(leadArticle.session)}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{leadArticle.ageLabel}</span>
              </div>

              {safeHref(leadArticle.link) ? (
                <a
                  href={safeHref(leadArticle.link) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group inline-flex items-start gap-2 text-[20px] sm:text-[23px] font-semibold leading-snug text-[#F0F3FA] hover:text-[#5B8DEF] transition-colors max-w-4xl"
                >
                  <span style={{ textWrap: 'balance' }}>{leadArticle.title}</span>
                  <ExternalLink className="w-4 h-4 mt-1.5 text-[#5D606B] group-hover:text-[#5B8DEF] shrink-0" />
                </a>
              ) : (
                <h3
                  className="text-[20px] sm:text-[23px] font-semibold leading-snug text-[#F0F3FA] max-w-4xl"
                  style={{ textWrap: 'balance' }}
                >
                  {leadArticle.title}
                </h3>
              )}

              {leadArticle.summary && (
                <p className="mt-2.5 text-[14.5px] leading-relaxed text-[#B2B5BE] max-w-3xl">
                  {leadArticle.summary}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#868993]">
                <span className="text-[#D1D4DC]">{leadArticle.publisher}</span>
                <span aria-hidden="true">·</span>
                <span>{leadArticle.sourceFeed}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{leadArticle.publishedAtEt}</span>
              </div>
            </article>
          )}

          {/* Remaining Articles List */}
          {remainingArticles.length > 0 && (
            <div className="divide-y divide-[#2A2E39]">
              {remainingArticles.map((article) => {
                const href = safeHref(article.link);
                const tone = sentimentTone(article.sentiment);
                return (
                  <article key={article.id} className="py-4 group">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-6">
                      <div className="min-w-0 flex-1">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-start gap-1.5 text-[15.5px] font-medium leading-snug text-[#F0F3FA] group-hover:text-[#5B8DEF] transition-colors"
                          >
                            <span>{article.title}</span>
                            <ExternalLink className="w-3.5 h-3.5 mt-1 text-[#5D606B] group-hover:text-[#5B8DEF] shrink-0" />
                          </a>
                        ) : (
                          <h3 className="text-[15.5px] font-medium leading-snug text-[#F0F3FA]">
                            {article.title}
                          </h3>
                        )}

                        {article.summary && (
                          <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#9DA1AD] max-w-3xl line-clamp-2">
                            {article.summary}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#868993]">
                          <span className="text-[#B2B5BE]">{article.publisher}</span>
                          <span aria-hidden="true">·</span>
                          <span>{article.sourceFeed}</span>
                          <span aria-hidden="true">·</span>
                          <span>{catalystDisplay(article.catalystType)}</span>
                          <span aria-hidden="true">·</span>
                          <span className={tone.className}>{tone.label}</span>
                        </div>
                      </div>

                      <div className="shrink-0 sm:text-right text-[12px] text-[#868993] tabular-nums whitespace-nowrap">
                        <div className="text-[#B2B5BE]">{article.ageLabel}</div>
                        <div className="text-[11px] font-mono text-[#6B7080] mt-0.5">
                          {sessionDisplay(article.session)}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
