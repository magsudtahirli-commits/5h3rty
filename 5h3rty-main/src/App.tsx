import React, { useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { ScreenerView } from './components/ScreenerView';
import { RegularScreenerView } from './components/RegularScreenerView';
import { AnalyzerView } from './components/AnalyzerView';
import { TradingViewChartView } from './components/TradingViewChartView';
import { StockCheckView } from './components/StockCheckView';
import { StockNewsView } from './components/StockNewsView';
import { FundamentalScreenerView } from './components/FundamentalScreenerView';
import { FundamentalAnalyzerView } from './components/FundamentalAnalyzerView';
import { AiExplainerView } from './components/AiExplainerView';
import { SpecsModal } from './components/SpecsModal';
import { TimeTravelBanner } from './components/TimeTravelPanel';
import {
  AiLaunchRequest,
  EvaluationResult,
  MarketType,
  Timeframe,
  WorkspaceTab,
  WorkspaceTabKind,
} from './types/market';
import { resolveHoldingDuration } from './engine/precisionFilter';

export default function App() {
  const nextIdRef = useRef(4);
  const launchNonceRef = useRef(1);
  const [tabs, setTabs] = useState<WorkspaceTab[]>([
    { id: 'screener-1', kind: 'screener', title: 'Screener 1' },
    { id: 'analyzer-2', kind: 'analyzer', title: 'AAPL · 14d Hold', symbol: 'AAPL', market: 'stocks', holdDays: 14 },
    { id: 'ai-3', kind: 'ai', title: 'AI Chat' },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('screener-1');
  const [isSpecsOpen, setIsSpecsOpen] = useState(false);
  const [availableEvaluations, setAvailableEvaluations] = useState<EvaluationResult[]>([]);
  const [aiLaunchRequest, setAiLaunchRequest] = useState<AiLaunchRequest | null>(null);

  useEffect(() => {
    const currentUrl = window.location.origin + window.location.pathname;
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      canonical.setAttribute('href', currentUrl);
    }
    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) {
      ogUrl.setAttribute('content', currentUrl);
    }
    const ogImage = document.querySelector('meta[property="og:image"]');
    if (ogImage) {
      ogImage.setAttribute('content', `${window.location.origin}/favicon.ico`);
    }
  }, [activeTabId]);

  const registerEvaluation = (ev: EvaluationResult) => {
    setAvailableEvaluations((prev) =>
      [ev, ...prev.filter((item) => item.symbol !== ev.symbol)].slice(0, 12)
    );
  };

  const handleAddTab = (kind: WorkspaceTabKind) => {
    const num = nextIdRef.current++;
    if (kind === 'screener') {
      const screenerNum = tabs.filter((t) => t.kind === 'screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `screener-${num}`,
        kind: 'screener',
        title: `Screener ${screenerNum}`,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'all_screener') {
      const aNum = tabs.filter((t) => t.kind === 'all_screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `all-screener-${num}`,
        kind: 'all_screener',
        title: aNum > 1 ? `All Screener ${aNum}` : 'All Screener',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'chart') {
      const newTab: WorkspaceTab = {
        id: `chart-${num}`,
        kind: 'chart',
        title: 'Chart · AAPL',
        symbol: 'AAPL',
        timeframe: '1d',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'checking') {
      const cNum = tabs.filter((t) => t.kind === 'checking').length + 1;
      const newTab: WorkspaceTab = {
        id: `checking-${num}`,
        kind: 'checking',
        title: cNum > 1 ? `Checking ${cNum}` : 'Checking',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'news') {
      const nNum = tabs.filter((t) => t.kind === 'news').length + 1;
      const newTab: WorkspaceTab = {
        id: `news-${num}`,
        kind: 'news',
        title: nNum > 1 ? `News ${nNum}` : 'News',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'fundamental_screener') {
      const fNum = tabs.filter((t) => t.kind === 'fundamental_screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `fund-screener-${num}`,
        kind: 'fundamental_screener',
        title: fNum > 1 ? `Fund. Screener ${fNum}` : 'Fund. Screener',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'fundamental_analyzer') {
      const newTab: WorkspaceTab = {
        id: `fund-analyzer-${num}`,
        kind: 'fundamental_analyzer',
        title: 'AAPL · Fund',
        symbol: 'AAPL',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'ai') {
      const aiNum = tabs.filter((t) => t.kind === 'ai').length + 1;
      const newTab: WorkspaceTab = {
        id: `ai-${num}`,
        kind: 'ai',
        title: aiNum > 1 ? `AI Chat ${aiNum}` : 'AI Chat',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else {
      const newTab: WorkspaceTab = {
        id: `analyzer-${num}`,
        kind: 'analyzer',
        title: 'AAPL · 14d Hold',
        symbol: 'AAPL',
        market: 'stocks',
        holdDays: 14,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    }
  };

  const handleCloseTab = (tabId: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (tabId === activeTabId && next.length > 0) {
        const fallbackIdx = Math.min(idx, next.length - 1);
        setActiveTabId(next[fallbackIdx].id);
      }
      return next;
    });
  };

  const handleAnalyzeTickerInNewTab = (
    symbol: string,
    market: MarketType,
    holdDays: number = 14
  ) => {
    const horizon = resolveHoldingDuration(holdDays);
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find(
      (t) =>
        t.kind === 'analyzer' &&
        t.symbol === cleanSym &&
        t.market === market &&
        t.holdDays === horizon.holdDays
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }

    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `analyzer-${num}`,
      kind: 'analyzer',
      title: `${cleanSym} · ${horizon.shortLabel}`,
      symbol: cleanSym,
      market,
      holdDays: horizon.holdDays,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleOpenAiExplainer = (
    symbol: string,
    holdDays: number = 14,
    evaluation?: EvaluationResult,
    initialPrompt?: string
  ) => {
    const cleanSym = symbol.trim().toUpperCase();
    const horizon = resolveHoldingDuration(holdDays);
    if (evaluation) {
      registerEvaluation(evaluation);
    }
    const existingAiTab = tabs.find((t) => t.kind === 'ai');
    if (existingAiTab) {
      setActiveTabId(existingAiTab.id);
    } else {
      const num = nextIdRef.current++;
      const newTab: WorkspaceTab = {
        id: `ai-${num}`,
        kind: 'ai',
        title: `AI · ${cleanSym}`,
        symbol: cleanSym,
        holdDays: horizon.holdDays,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    }
    setAiLaunchRequest({
      nonce: launchNonceRef.current++,
      symbol: cleanSym,
      holdDays: horizon.holdDays,
      evaluation,
      initialPrompt,
    });
  };

  const handleOpenFundamentalAnalyzerInNewTab = (symbol: string) => {
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find(
      (t) => t.kind === 'fundamental_analyzer' && t.symbol === cleanSym
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `fund-analyzer-${num}`,
      kind: 'fundamental_analyzer',
      title: `${cleanSym} · Fund`,
      symbol: cleanSym,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleOpenChartInNewTab = (symbol: string, timeframe: Timeframe = '1d') => {
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find(
      (t) => t.kind === 'chart' && t.symbol === cleanSym && (t.timeframe || '1d') === timeframe
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `chart-${num}`,
      kind: 'chart',
      title: `Chart · ${cleanSym}`,
      symbol: cleanSym,
      timeframe,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleOpenCheckingInNewTab = (symbol: string) => {
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find(
      (t) => t.kind === 'checking' && t.symbol === cleanSym
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `checking-${num}`,
      kind: 'checking',
      title: `Check · ${cleanSym}`,
      symbol: cleanSym,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const updateTabTitle = (tabId: string, title: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, title } : t)));
  };

  const updateAnalyzerMeta = (
    tabId: string,
    title: string,
    symbol: string,
    market: MarketType,
    holdDays: number
  ) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, title, symbol, market, holdDays } : t))
    );
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#131722] text-[#D1D4DC] flex flex-col font-sans selection:bg-[#2962FF]/35 selection:text-white">
      {/* Global Backtest Time Travel Status Banner */}
      <TimeTravelBanner />

      {/* TradingView-style Header & Workspace Tabs */}
      <Header
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onAddTab={handleAddTab}
        onOpenSpecs={() => setIsSpecsOpen(true)}
      />

      {/* Full-width TradingView-style Workspace */}
      <main className="flex-1 w-full max-w-[1600px] min-w-0 mx-auto px-3 sm:px-4 py-3 sm:py-4">
        {tabs.map((tab) => (
          <div key={tab.id} className={tab.id === activeTabId ? 'block animate-tab-enter' : 'hidden'}>
            {tab.kind === 'screener' ? (
              <ScreenerView
                defaultTitle={tab.title.split(' · ')[0].split(' (')[0]}
                onAnalyzeTicker={handleAnalyzeTickerInNewTab}
                onAskAiTicker={(sym, days) => handleOpenAiExplainer(sym, days)}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
              />
            ) : tab.kind === 'all_screener' ? (
              <RegularScreenerView
                onOpenPureChart={(sym, tf) => handleOpenChartInNewTab(sym, tf)}
                onOpenTechnicalAnalyzer={(sym, days) =>
                  handleAnalyzeTickerInNewTab(sym, 'stocks', days ?? 14)
                }
                onOpenFundamentalAnalyzer={handleOpenFundamentalAnalyzerInNewTab}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
              />
            ) : tab.kind === 'chart' ? (
              <TradingViewChartView
                initialSymbol={tab.symbol || 'AAPL'}
                initialTimeframe={tab.timeframe || '1d'}
                onUpdateTabMeta={(title, sym, tf) =>
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === tab.id ? { ...t, title, symbol: sym, timeframe: tf } : t
                    )
                  )
                }
              />
            ) : tab.kind === 'checking' ? (
              <StockCheckView
                initialSymbol={tab.symbol}
                onOpenChart={(sym) => handleOpenChartInNewTab(sym)}
                onOpenAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onOpenFundamentals={handleOpenFundamentalAnalyzerInNewTab}
                onAskAi={(sym) => handleOpenAiExplainer(sym, 14)}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === tab.id ? { ...t, title, ...(sym ? { symbol: sym } : {}) } : t
                    )
                  )
                }
              />
            ) : tab.kind === 'news' ? (
              <StockNewsView
                initialSymbol={tab.symbol}
                onOpenChecking={(sym) => handleOpenCheckingInNewTab(sym)}
                onOpenChart={(sym) => handleOpenChartInNewTab(sym)}
                onOpenAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === tab.id ? { ...t, title, ...(sym ? { symbol: sym } : {}) } : t
                    )
                  )
                }
              />
            ) : tab.kind === 'fundamental_screener' ? (
              <FundamentalScreenerView
                onOpenFundamentalAnalyzer={handleOpenFundamentalAnalyzerInNewTab}
                onOpenTechnicalAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
              />
            ) : tab.kind === 'fundamental_analyzer' ? (
              <FundamentalAnalyzerView
                initialSymbol={tab.symbol || 'AAPL'}
                onOpenTechnicalAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, title, symbol: sym } : t))
                  )
                }
              />
            ) : tab.kind === 'ai' ? (
              <AiExplainerView
                initialSymbol={tab.symbol}
                initialHoldDays={tab.holdDays}
                availableEvaluations={availableEvaluations}
                launchRequest={aiLaunchRequest}
                onOpenAnalyzer={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
                onEvaluationLoaded={(ev) => registerEvaluation(ev)}
                onUpdateTabMeta={(title, sym, days) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tabIdOrSelf(t.id, tab.id) ? { ...t, title, symbol: sym, holdDays: days } : t))
                  )
                }
              />
            ) : (
              <AnalyzerView
                initialSymbol={tab.symbol || 'AAPL'}
                initialMarket={tab.market || 'stocks'}
                initialHoldDays={tab.holdDays ?? 14}
                onEvaluationReady={registerEvaluation}
                onAskAi={(ev, days) => handleOpenAiExplainer(ev.symbol, days, ev)}
                onUpdateTabMeta={(title, sym, mkt, days) =>
                  updateAnalyzerMeta(tab.id, title, sym, mkt, days)
                }
              />
            )}
          </div>
        ))}
      </main>

      {/* Quiet Footer */}
      <footer className="w-full border-t border-[#2A2E39] py-2.5 px-3 sm:px-4 text-[11px] text-[#868993] bg-[#131722]">
        <div className="w-full max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-1">
          <span>Maqsud Trading · US Stocks Screener, Charting &amp; AI Research</span>
          <span className="text-[#5D606B]">
            Technical Signals · Fundamentals · Voice AI Chat
          </span>
        </div>
      </footer>

      {/* Modals */}
      <SpecsModal isOpen={isSpecsOpen} onClose={() => setIsSpecsOpen(false)} />
    </div>
  );
}

function tabIdOrSelf(id: string, target: string): string {
  return id === target ? target : '';
}
