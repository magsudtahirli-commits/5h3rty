import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CandlestickChart,
  Search,
  LineChart,
  Info,
  X,
  History,
  Clock,
  Building2,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Bell,
  BellRing,
  SlidersHorizontal,
  Activity,
  Newspaper,
} from 'lucide-react';
import { WorkspaceTab, WorkspaceTabKind } from '../types/market';
import { getAsOfMs } from '../engine/timeTravel';
import TimeTravelPanel, { useTimeTravel } from './TimeTravelPanel';

function formatLiveEtClock(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hh = map.hour === '24' ? '00' : map.hour || '00';
    return `${hh}:${map.minute || '00'}:${map.second || '00'} ET`;
  } catch {
    return date.toTimeString().slice(0, 8);
  }
}

function normalizeTimeSec(t: string): string {
  const s = (t || '09:30:00').trim();
  return /^\d{1,2}:\d{2}$/.test(s) ? `${s}:00` : s;
}

interface HorizontalScrollStripProps {
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  scrollContainerRole?: string;
  scrollContainerAriaLabel?: string;
  scrollArrowAriaPrefix: string;
  syncDependency?: string | number;
  autoCenterSelector?: string;
}

const HorizontalScrollStrip: React.FC<HorizontalScrollStripProps> = ({
  children,
  className = '',
  innerClassName = 'flex flex-nowrap items-center gap-1 w-max',
  scrollContainerRole,
  scrollContainerAriaLabel,
  scrollArrowAriaPrefix,
  syncDependency,
  autoCenterSelector,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    updateScrollEdges();
    const handleScroll = () => updateScrollEdges();
    el.addEventListener('scroll', handleScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateScrollEdges());
      resizeObserver.observe(el);
      if (el.firstElementChild) resizeObserver.observe(el.firstElementChild);
    }
    window.addEventListener('resize', updateScrollEdges);

    const handleWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      el.removeEventListener('scroll', handleScroll);
      el.removeEventListener('wheel', handleWheel);
      window.removeEventListener('resize', updateScrollEdges);
      resizeObserver?.disconnect();
    };
  }, [updateScrollEdges]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      if (autoCenterSelector) {
        const activeEl = el.querySelector(autoCenterSelector) as HTMLElement | null;
        if (activeEl) {
          activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
        }
      }
      updateScrollEdges();
    });
    return () => cancelAnimationFrame(frame);
  }, [syncDependency, autoCenterSelector, updateScrollEdges]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(160, Math.round(el.clientWidth * 0.55));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className={`flex items-center gap-1 min-w-0 ${className}`}>
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollByStep(-1)}
          aria-label={`Scroll ${scrollArrowAriaPrefix} left`}
          className="p-1 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] rounded text-[#B2B5BE] hover:text-[#F0F3FA] transition-colors shrink-0 cursor-pointer"
          title="Scroll left"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      )}
      <div
        ref={scrollRef}
        role={scrollContainerRole}
        aria-label={scrollContainerAriaLabel}
        className="scroll-strip-x flex-1 min-w-0 overflow-x-auto"
      >
        <div className={innerClassName}>{children}</div>
      </div>
      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollByStep(1)}
          aria-label={`Scroll ${scrollArrowAriaPrefix} right`}
          className="p-1 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#2A2E39] rounded text-[#B2B5BE] hover:text-[#F0F3FA] transition-colors shrink-0 cursor-pointer"
          title="Scroll right"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};

interface HeaderProps {
  tabs: WorkspaceTab[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onAddTab: (kind: WorkspaceTabKind) => void;
  onOpenSpecs: () => void;
  activeAlertsCount?: number;
  triggeredAlertsCount?: number;
  onOpenMemoryAlerts?: (tab: 'memory' | 'alerts') => void;
}

export const Header: React.FC<HeaderProps> = ({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onAddTab,
  onOpenSpecs,
  activeAlertsCount = 0,
  triggeredAlertsCount = 0,
  onOpenMemoryAlerts,
}) => {
  const [timePanelOpen, setTimePanelOpen] = useState(false);
  const [liveClock, setLiveClock] = useState<string>(() => formatLiveEtClock(new Date()));
  const timeTravel = useTimeTravel();
  const asOfMs = getAsOfMs(timeTravel);
  const isBacktestActive = asOfMs !== null;

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClock(formatLiveEtClock(new Date()));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className="w-full bg-[#131722] border-b border-[#2A2E39] relative sm:sticky sm:top-0 z-40">
      {/* Row 1: TradingView-style Primary Toolbar */}
      <div className="w-full px-3 sm:px-4 h-12 flex items-center justify-between gap-4 min-w-0">
        {/* Brand Zone */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-md bg-[#2962FF] flex items-center justify-center shrink-0">
            <CandlestickChart className="w-4 h-4 text-white stroke-[2.2]" />
          </div>
          <span className="text-[15px] font-bold tracking-tight text-[#F0F3FA] whitespace-nowrap shrink-0">
            Maqsud Trading
          </span>
        </div>

        {/* Center / Workspace Launch Navigation */}
        <HorizontalScrollStrip
          className="hidden md:flex flex-1 min-w-0 justify-center"
          innerClassName="flex flex-nowrap items-center gap-1 w-max mx-auto"
          scrollArrowAriaPrefix="tools"
          syncDependency={tabs.length}
        >
          <button
            type="button"
            onClick={() => onAddTab('checking')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 text-[#089981] shrink-0" />
            <span>Checking</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('news')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Newspaper className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
            <span>News</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('screener')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-[#089981] shrink-0" />
            <span>Screener</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('regular_screener')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>All Screener</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('charts')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CandlestickChart className="w-3.5 h-3.5 text-[#089981] shrink-0" />
            <span>Charts</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('analyzer')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LineChart className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
            <span>Analyzer</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('fundamental_screener')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-[#868993] shrink-0" />
            <span>Fund. Screener</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('fundamental_analyzer')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-[#868993] shrink-0" />
            <span>Fundamentals</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTab('ai')}
            className="px-3 py-1.5 rounded-md text-[13px] font-medium text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
            <span>AI Chat</span>
          </button>
        </HorizontalScrollStrip>

        {/* Right Controls: Clock, Backtest, Rules, Account */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            data-testid="live-clock-seconds"
            className="hidden lg:inline-flex items-center gap-1.5 px-2 text-[12px] font-mono text-[#868993] tabular-nums whitespace-nowrap shrink-0"
            title="Live US Eastern Time"
          >
            <Clock className="w-3.5 h-3.5 text-[#5D606B] shrink-0" />
            <span>{liveClock}</span>
          </span>

          <button
            type="button"
            data-testid="backtest-time-button"
            aria-expanded={timePanelOpen}
            onClick={() => setTimePanelOpen((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums border ${
              isBacktestActive
                ? 'bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#FCD34D]'
                : timePanelOpen
                ? 'bg-[#1E222D] border-[#2962FF] text-[#F0F3FA]'
                : 'bg-transparent border-transparent hover:bg-[#1E222D] text-[#B2B5BE] hover:text-[#F0F3FA]'
            }`}
            title="Pin market data to any historical date and time"
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {isBacktestActive ? `${timeTravel.date} ${normalizeTimeSec(timeTravel.time)}` : 'Replay'}
            </span>
          </button>

          {onOpenMemoryAlerts && (
            <button
              type="button"
              onClick={() => onOpenMemoryAlerts(triggeredAlertsCount > 0 ? 'alerts' : 'alerts')}
              className={`px-2 py-1.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                triggeredAlertsCount > 0
                  ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FCD34D]'
                  : activeAlertsCount > 0
                  ? 'bg-[#1E222D] border-[#363A45] text-[#D1D4DC] hover:text-white'
                  : 'bg-transparent border-transparent hover:bg-[#1E222D] text-[#868993] hover:text-[#F0F3FA]'
              }`}
              title="AI Memory & Live Price Alerts"
              aria-label="Open AI Memory and Price Alerts"
            >
              {triggeredAlertsCount > 0 ? (
                <BellRing className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Bell className="w-3.5 h-3.5 shrink-0" />
              )}
              {(triggeredAlertsCount > 0 || activeAlertsCount > 0) && (
                <span className="font-mono text-[11px] tabular-nums">
                  {triggeredAlertsCount > 0 ? `${triggeredAlertsCount}!` : activeAlertsCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSpecs}
            aria-label="Engine Rules"
            className="p-1.5 rounded-md text-[#868993] hover:text-[#F0F3FA] hover:bg-[#1E222D] transition-colors shrink-0 cursor-pointer"
            title="Indicator Rules & Scoring"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Mobile Launch Strip */}
      <div className="md:hidden w-full px-3 pb-1.5 border-t border-[#1E222D] pt-1.5">
        <HorizontalScrollStrip
          innerClassName="flex flex-nowrap items-center gap-1.5 w-max"
          scrollArrowAriaPrefix="mobile tools"
          syncDependency={tabs.length}
        >
          <button
            type="button"
            onClick={() => onAddTab('checking')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Activity className="w-3 h-3 text-[#089981]" />
            Checking
          </button>
          <button
            type="button"
            onClick={() => onAddTab('news')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Newspaper className="w-3 h-3 text-[#2962FF]" />
            News
          </button>
          <button
            type="button"
            onClick={() => onAddTab('screener')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-3 h-3 text-[#089981]" />
            Screener
          </button>
          <button
            type="button"
            onClick={() => onAddTab('regular_screener')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3 text-cyan-400" />
            All Screener
          </button>
          <button
            type="button"
            onClick={() => onAddTab('charts')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CandlestickChart className="w-3 h-3 text-[#089981]" />
            Charts
          </button>
          <button
            type="button"
            onClick={() => onAddTab('analyzer')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LineChart className="w-3 h-3 text-[#2962FF]" />
            Analyzer
          </button>
          <button
            type="button"
            onClick={() => onAddTab('fundamental_screener')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3 h-3 text-[#868993]" />
            Fund. Screener
          </button>
          <button
            type="button"
            onClick={() => onAddTab('fundamental_analyzer')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3 h-3 text-[#868993]" />
            Fundamentals
          </button>
          <button
            type="button"
            onClick={() => onAddTab('ai')}
            className="px-2.5 py-1 rounded bg-[#1E222D] text-[11.5px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3 h-3 text-[#2962FF]" />
            AI Chat
          </button>
        </HorizontalScrollStrip>
      </div>

      {timePanelOpen && (
        <div className="w-full px-3 sm:px-4 pb-2.5 bg-[#131722] border-t border-[#2A2E39]">
          <TimeTravelPanel onClose={() => setTimePanelOpen(false)} />
        </div>
      )}

      {/* Row 2: TradingView-style Flat Workspace Tab Strip */}
      <div className="w-full bg-[#181C27] border-t border-[#2A2E39]">
        <div className="w-full px-3 sm:px-4 min-w-0">
          <HorizontalScrollStrip
            scrollContainerRole="tablist"
            scrollContainerAriaLabel="Open workspace tabs"
            scrollArrowAriaPrefix="workspace tabs"
            innerClassName="flex flex-nowrap items-stretch gap-0.5 w-max"
            syncDependency={`${activeTabId}:${tabs.length}`}
            autoCenterSelector='[aria-selected="true"]'
          >
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const Icon =
                tab.kind === 'checking'
                  ? Activity
                  : tab.kind === 'news'
                  ? Newspaper
                  : tab.kind === 'screener'
                  ? Search
                  : tab.kind === 'regular_screener'
                  ? SlidersHorizontal
                  : tab.kind === 'charts'
                  ? CandlestickChart
                  : tab.kind === 'fundamental_screener' || tab.kind === 'fundamental_analyzer'
                  ? Building2
                  : tab.kind === 'ai'
                  ? Sparkles
                  : LineChart;
              return (
                <div
                  key={tab.id}
                  className={`inline-flex items-center border-b-2 transition-colors shrink-0 h-9 ${
                    isActive
                      ? 'bg-[#131722] border-b-[#2962FF] text-[#F0F3FA]'
                      : 'bg-transparent border-b-transparent text-[#868993] hover:text-[#D1D4DC] hover:bg-[#1E222D]/70'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onSelectTab(tab.id)}
                    className="inline-flex items-center gap-1.5 pl-3 pr-1.5 h-full text-[12px] font-medium whitespace-nowrap cursor-pointer"
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive
                          ? tab.kind === 'checking' ||
                            tab.kind === 'screener' ||
                            tab.kind === 'fundamental_screener' ||
                            tab.kind === 'regular_screener' ||
                            tab.kind === 'charts'
                            ? 'text-[#089981]'
                            : 'text-[#2962FF]'
                          : 'text-[#5D606B]'
                      }`}
                    />
                    <span>{tab.title}</span>
                  </button>
                  {tabs.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onCloseTab(tab.id)}
                      aria-label={`Close tab ${tab.title}`}
                      className="p-0.5 mr-1.5 rounded text-[#5D606B] hover:text-[#F23645] hover:bg-[#2A2E39] transition-colors cursor-pointer"
                      title={`Close ${tab.title}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </HorizontalScrollStrip>
        </div>
      </div>
    </header>
  );
};
