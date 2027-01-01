import React, { useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { ScreenerView } from './components/ScreenerView';
import { RegularScreenerView } from './components/RegularScreenerView';
import { TradingViewChartView } from './components/TradingViewChartView';
import { AnalyzerView } from './components/AnalyzerView';
import { FundamentalScreenerView } from './components/FundamentalScreenerView';
import { FundamentalAnalyzerView } from './components/FundamentalAnalyzerView';
import { AiExplainerView } from './components/AiExplainerView';
import { StockCheckView } from './components/StockCheckView';
import { StockNewsView } from './components/StockNewsView';
import { SpecsModal } from './components/SpecsModal';
import { TimeTravelBanner } from './components/TimeTravelPanel';
import { AiMemoryAlertsDrawer } from './components/AiMemoryAlertsDrawer';
import { AlertSignalBanner } from './components/AlertSignalBanner';
import {
  AiLaunchRequest,
  EvaluationResult,
  MarketType,
  Timeframe,
  WorkspaceTab,
  WorkspaceTabKind,
} from './types/market';
import { AiMemoryItem, AlertCheckResultItem, PriceAlertItem } from './types/aiMemory';
import { resolveHoldingDuration } from './engine/precisionFilter';
import { recordEvaluationSignal } from './engine/intelligenceStore';
import {
  AI_MEMORY_UPDATED_EVENT,
  PRICE_ALERTS_UPDATED_EVENT,
  dismissTriggeredAlert,
  loadAiMemories,
  loadAlertSoundEnabled,
  loadPriceAlerts,
  playAlertChime,
  updateAlertLastCheck,
} from './engine/aiMemoryStore';
import { formatPrice } from './engine/indicators';
import {
  buildAlertNotificationPayload,
  ensureNotificationServiceWorker,
  sendDeviceNotification,
} from './engine/deviceNotifications';
import { useCallback } from 'react';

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
  const [memories, setMemories] = useState<AiMemoryItem[]>(() => loadAiMemories());
  const [priceAlerts, setPriceAlerts] = useState<PriceAlertItem[]>(() => loadPriceAlerts());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'memory' | 'alerts'>('alerts');
  const [checkingAlerts, setCheckingAlerts] = useState(false);
  const [lastAlertsCheckedAt, setLastAlertsCheckedAt] = useState<number | null>(null);
  const [testAlertBanners, setTestAlertBanners] = useState<PriceAlertItem[]>([]);
  const alertCheckInFlightRef = useRef(false);

  useEffect(() => {
    const syncMemories = () => setMemories(loadAiMemories());
    const syncAlerts = () => setPriceAlerts(loadPriceAlerts());
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'maqsud_ai_memory_v1') syncMemories();
      if (e.key === 'maqsud_price_alerts_v1') syncAlerts();
    };
    const onOpenDrawer = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: 'memory' | 'alerts' }>).detail;
      setDrawerTab(detail?.tab === 'memory' ? 'memory' : 'alerts');
      setDrawerOpen(true);
    };
    window.addEventListener(AI_MEMORY_UPDATED_EVENT, syncMemories);
    window.addEventListener(PRICE_ALERTS_UPDATED_EVENT, syncAlerts);
    window.addEventListener('storage', onStorage);
    window.addEventListener('maqsud:open-memory-alerts', onOpenDrawer);
    return () => {
      window.removeEventListener(AI_MEMORY_UPDATED_EVENT, syncMemories);
      window.removeEventListener(PRICE_ALERTS_UPDATED_EVENT, syncAlerts);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('maqsud:open-memory-alerts', onOpenDrawer);
    };
  }, []);

  useEffect(() => {
    void ensureNotificationServiceWorker();
  }, []);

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

  const registerEvaluation = useCallback((ev: EvaluationResult, holdDays?: number) => {
    const resolvedHoldDays =
      typeof holdDays === 'number' && Number.isFinite(holdDays)
        ? holdDays
        : ev.holdDays;
    const stamped: EvaluationResult = {
      ...ev,
      ...(resolvedHoldDays !== undefined ? { holdDays: resolvedHoldDays } : {}),
      evaluatedAt: ev.evaluatedAt ?? Date.now(),
    };
    recordEvaluationSignal(stamped);
    setAvailableEvaluations((prev) =>
      [
        stamped,
        ...prev.filter(
          (item) =>
            !(
              item.symbol === stamped.symbol &&
              item.timeframe === stamped.timeframe &&
              item.holdDays === stamped.holdDays
            )
        ),
      ].slice(0, 16)
    );
  }, []);

  const checkActiveAlertsNow = useCallback(async () => {
    if (alertCheckInFlightRef.current) return;
    const currentAlerts = loadPriceAlerts().filter((a) => a.status === 'ACTIVE');
    if (currentAlerts.length === 0) return;
    alertCheckInFlightRef.current = true;
    setCheckingAlerts(true);
    try {
      const res = await fetch('/api/alerts/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alerts: currentAlerts.map((a) => ({
            id: a.id,
            symbol: a.symbol,
            kind: a.kind || 'PRICE',
            targetPrice: a.targetPrice,
            condition: a.condition,
            timeframe: a.timeframe,
            holdDays: a.holdDays,
            createdAt: a.createdAt,
            lastCheckedPrice: a.lastCheckedPrice ?? null,
            newsSentiment: a.newsSentiment,
            catalystFilter: a.catalystFilter,
            keyword: a.keyword,
            signalTrigger: a.signalTrigger,
            includeRecentNews: a.includeRecentNews,
            seenEventIds: a.seenEventIds,
            lastSignal: a.lastSignal ?? null,
          })),
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { results?: AlertCheckResultItem[]; checkedAt?: number };
      const results = Array.isArray(data?.results) ? data.results : [];
      if (data?.checkedAt) setLastAlertsCheckedAt(data.checkedAt);

      const newlyTriggered = updateAlertLastCheck(
        results.map((r) => ({
          id: r.id,
          currentPrice: r.currentPrice,
          triggered: r.triggered,
          triggeredPrice: r.triggeredPrice,
          triggeredAt: r.triggeredAt,
          signalSnapshot: r.signalSnapshot,
          triggeredEvent: r.triggeredEvent,
          seenEventIds: r.seenEventIds,
          lastSignal: r.lastSignal,
        }))
      );

      for (const hit of newlyTriggered) {
        const matchingResult = results.find((r) => r.id === hit.id);
        if (matchingResult?.evaluation) {
          registerEvaluation(matchingResult.evaluation, hit.holdDays);
        }
        const evKind = hit.kind || 'PRICE';
        const sigText = hit.triggeredSignal?.signal || '';
        const isBull =
          hit.triggeredEvent?.sentiment === 'BEARISH'
            ? false
            : hit.triggeredEvent?.sentiment === 'BULLISH'
            ? true
            : !sigText.includes('SELL');
        playAlertChime(isBull);
        void sendDeviceNotification(buildAlertNotificationPayload(hit), {
          requestPermissionIfNeeded: false,
        });
        window.dispatchEvent(new CustomEvent('maqsud:alert-signal-fired', { detail: hit }));
      }
    } catch {
      // ignore transient network failures while polling
    } finally {
      alertCheckInFlightRef.current = false;
      setCheckingAlerts(false);
    }
  }, [registerEvaluation]);

  const activeAlertsCount = priceAlerts.filter((a) => a.status === 'ACTIVE').length;
  const triggeredAlertsBanner = priceAlerts.filter(
    (a) => a.status === 'TRIGGERED' && !a.dismissed
  );
  const combinedAlertsBanner = [...testAlertBanners, ...triggeredAlertsBanner];

  const handleTestAlert = useCallback(
    (symbolHint?: string) => {
      const activeTab = tabs.find((t) => t.id === activeTabId);
      const firstActiveAlert = priceAlerts.find((a) => a.status === 'ACTIVE');
      const rawSymbol =
        (symbolHint || '').trim().toUpperCase().replace(/^\$/, '') ||
        activeTab?.symbol?.trim().toUpperCase() ||
        firstActiveAlert?.symbol ||
        'AAPL';
      const symbol = /^[A-Z0-9.\-]{1,10}$/.test(rawSymbol) ? rawSymbol : 'AAPL';

      const matchingAlert = priceAlerts.find((a) => a.symbol === symbol && (a.lastCheckedPrice ?? 0) > 0);
      const matchingEval = availableEvaluations.find((ev) => ev.symbol === symbol);
      const knownPrice = matchingAlert?.lastCheckedPrice ?? matchingEval?.price ?? null;
      const now = Date.now();

      const soundOn = loadAlertSoundEnabled();
      playAlertChime(true);
      let desktopSent = false;
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        desktopSent = true;
        void sendDeviceNotification(
          {
            title: knownPrice
              ? `Test Alert · ${symbol} · ${formatPrice(knownPrice)}`
              : `Test Alert · ${symbol}`,
            body: 'Your Maqsud Trading alert notification is working.',
            tag: `maqsud-test-${symbol}`,
            url: '/',
          },
          { requestPermissionIfNeeded: false }
        );
      }

      const details: string[] = ['Banner shown'];
      details.push(soundOn ? 'chime played' : 'chime muted');
      details.push(desktopSent ? 'desktop popup sent' : 'desktop popups off');

      const testAlert: PriceAlertItem = {
        id: `test-${now}`,
        symbol,
        kind: 'PRICE',
        targetPrice: knownPrice ?? 0,
        condition: 'TOUCH',
        timeframe: matchingEval?.timeframe ?? '1d',
        holdDays: matchingEval?.holdDays ?? 14,
        note: `Test alert (${details.join(' · ')}). Not saved to alert history.`,
        status: 'TRIGGERED',
        createdAt: now,
        updatedAt: now,
        triggeredAt: now,
        triggeredPrice: knownPrice,
        triggeredSignal: matchingEval
          ? {
              signal: matchingEval.signal,
              score: matchingEval.score,
              confidence: matchingEval.confidence,
              grade: matchingEval.grade,
              price: matchingEval.price,
              timeframe: matchingEval.timeframe,
              holdDays: matchingEval.holdDays ?? 14,
              tradeStyle: matchingEval.tradeStyle ?? 'swing',
              entryZone: matchingEval.entryZone
                ? `${formatPrice(matchingEval.entryZone.low)} – ${formatPrice(matchingEval.entryZone.high)}`
                : undefined,
              stopLoss: matchingEval.stopLoss ?? null,
              takeProfit: matchingEval.takeProfit ?? null,
              takeProfit2: matchingEval.takeProfit2 ?? null,
              evaluatedAt: matchingEval.evaluatedAt ?? now,
            }
          : null,
        dismissed: false,
      };

      setTestAlertBanners((prev) => [testAlert, ...prev].slice(0, 3));
    },
    [tabs, activeTabId, priceAlerts, availableEvaluations]
  );

  useEffect(() => {
    if (activeAlertsCount === 0) return;
    void checkActiveAlertsNow();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkActiveAlertsNow();
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [activeAlertsCount, checkActiveAlertsNow]);

  const handleAddTab = (kind: WorkspaceTabKind) => {
    const num = nextIdRef.current++;
    if (kind === 'checking') {
      const newTab: WorkspaceTab = {
        id: `checking-${num}`,
        kind: 'checking',
        title: 'Checking',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'news') {
      const newTab: WorkspaceTab = {
        id: `news-${num}`,
        kind: 'news',
        title: 'News',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'screener') {
      const screenerNum = tabs.filter((t) => t.kind === 'screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `screener-${num}`,
        kind: 'screener',
        title: `Screener ${screenerNum}`,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'regular_screener') {
      const rNum = tabs.filter((t) => t.kind === 'regular_screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `reg-screener-${num}`,
        kind: 'regular_screener',
        title: rNum > 1 ? `All Screener ${rNum}` : 'All Screener',
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } else if (kind === 'charts') {
      const newTab: WorkspaceTab = {
        id: `chart-${num}`,
        kind: 'charts',
        title: 'Chart · AAPL (1d)',
        symbol: 'AAPL',
        market: 'stocks',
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
      registerEvaluation(evaluation, horizon.holdDays);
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

  const handleOpenPureChartInNewTab = (symbol: string, timeframe: Timeframe = '1d') => {
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find((t) => t.kind === 'charts' && t.symbol === cleanSym);
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `chart-${num}`,
      kind: 'charts',
      title: `Chart · ${cleanSym} (${timeframe})`,
      symbol: cleanSym,
      market: 'stocks',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const handleOpenCheckingInNewTab = (symbol: string) => {
    const cleanSym = symbol.trim().toUpperCase();
    const existing = tabs.find((t) => t.kind === 'checking' && t.symbol === cleanSym);
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const num = nextIdRef.current++;
    const newTab: WorkspaceTab = {
      id: `checking-${num}`,
      kind: 'checking',
      title: `${cleanSym} · Check`,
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
        activeAlertsCount={activeAlertsCount}
        triggeredAlertsCount={triggeredAlertsBanner.length}
        onOpenMemoryAlerts={(tab) => {
          setDrawerTab(tab);
          setDrawerOpen(true);
        }}
      />

      {/* Full-width TradingView-style Workspace */}
      <main className="flex-1 w-full max-w-[1600px] min-w-0 mx-auto px-3 sm:px-4 py-3 sm:py-4">
        {tabs.map((tab) => (
          <div key={tab.id} className={tab.id === activeTabId ? 'block animate-tab-enter' : 'hidden'}>
            {tab.kind === 'checking' ? (
              <StockCheckView
                initialSymbol={tab.symbol}
                onOpenChart={(sym) => handleOpenPureChartInNewTab(sym, '1d')}
                onOpenAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onOpenFundamentals={handleOpenFundamentalAnalyzerInNewTab}
                onAskAi={(sym) => handleOpenAiExplainer(sym, 14, undefined, `Give me a quick summary of ${sym}: how much it has moved recently, key support/resistance levels, and what's driving it right now.`)}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, title, symbol: sym } : t))
                  )
                }
              />
            ) : tab.kind === 'news' ? (
              <StockNewsView
                initialSymbol={tab.symbol}
                onOpenChecking={handleOpenCheckingInNewTab}
                onOpenChart={(sym) => handleOpenPureChartInNewTab(sym, '1d')}
                onOpenAnalyzer={(sym) => handleAnalyzeTickerInNewTab(sym, 'stocks', 14)}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, title, symbol: sym } : t))
                  )
                }
              />
            ) : tab.kind === 'screener' ? (
              <ScreenerView
                defaultTitle={tab.title.split(' · ')[0].split(' (')[0]}
                onAnalyzeTicker={handleAnalyzeTickerInNewTab}
                onAskAiTicker={(sym, days) => handleOpenAiExplainer(sym, days)}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
              />
            ) : tab.kind === 'regular_screener' ? (
              <RegularScreenerView
                onOpenPureChart={handleOpenPureChartInNewTab}
                onOpenTechnicalAnalyzer={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days ?? 14)}
                onOpenFundamentalAnalyzer={handleOpenFundamentalAnalyzerInNewTab}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
              />
            ) : tab.kind === 'charts' ? (
              <TradingViewChartView
                initialSymbol={tab.symbol || 'AAPL'}
                onUpdateTabMeta={(title, sym) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, title, symbol: sym } : t))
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
                launchRequest={tab.id === activeTabId ? aiLaunchRequest : null}
                onOpenAnalyzer={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
                onOpenChart={(sym) => handleOpenPureChartInNewTab(sym, '1d')}
                onEvaluationLoaded={(ev, days) => registerEvaluation(ev, days)}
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

      {/* Modals & Drawers */}
      <SpecsModal isOpen={isSpecsOpen} onClose={() => setIsSpecsOpen(false)} />
      <AiMemoryAlertsDrawer
        isOpen={drawerOpen}
        initialTab={drawerTab}
        memories={memories}
        alerts={priceAlerts}
        checkingAlerts={checkingAlerts}
        lastCheckedAt={lastAlertsCheckedAt}
        onClose={() => setDrawerOpen(false)}
        onCheckNow={() => void checkActiveAlertsNow()}
        onTestAlert={(symbolHint) => handleTestAlert(symbolHint)}
        onOpenAnalyzer={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
        onAskAiAlert={(alert) => {
          const evKind = alert.kind || 'PRICE';
          const sig = alert.triggeredSignal;
          const ev = alert.triggeredEvent;
          const prompt = alert.id.startsWith('test-')
            ? `Give me a quick live outlook and key levels for ${alert.symbol}.`
            : evKind === 'NEWS' || evKind === 'EARNINGS'
              ? `My ${evKind === 'EARNINGS' ? 'quarterly report' : 'news'} alert on ${alert.symbol} just fired (${ev?.sentiment || 'NEWS'} · ${ev?.catalystType || 'Catalyst'}): "${ev?.title || 'New headline'}". Explain what this means for the stock, key levels, and whether it confirms the live signal${sig ? ` (${sig.signal}, ${sig.confidence}% conf)` : ''}.`
              : evKind === 'SIGNAL'
              ? `My live signal alert on ${alert.symbol} just fired: ${ev?.title || sig?.signal || 'signal triggered'}${sig ? ` (${sig.confidence}% conf, score ${sig.score}, ${sig.timeframe})` : ''}. Break down the setup, risk, and key levels.`
              : sig
              ? `My price alert on ${alert.symbol} just hit ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)} (target ${formatPrice(alert.targetPrice)}). The app generated ${sig.signal} (${sig.confidence}% conf, score ${sig.score}, ${sig.timeframe}). Break down whether I should act on this signal and the key levels.`
              : `My price alert on ${alert.symbol} just hit ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)}. Check the live signal and tell me what to watch.`;
          handleOpenAiExplainer(alert.symbol, alert.holdDays, undefined, prompt);
        }}
      />
      <AlertSignalBanner
        alerts={combinedAlertsBanner}
        onDismiss={(id) => {
          if (id.startsWith('test-')) {
            setTestAlertBanners((prev) => prev.filter((item) => item.id !== id));
          } else {
            dismissTriggeredAlert(id);
          }
        }}
        onOpenChart={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
        onAskAi={(alert) => {
          const evKind = alert.kind || 'PRICE';
          const sig = alert.triggeredSignal;
          const ev = alert.triggeredEvent;
          const prompt = alert.id.startsWith('test-')
            ? `Give me a quick live outlook and key levels for ${alert.symbol}.`
            : evKind === 'NEWS' || evKind === 'EARNINGS'
              ? `My ${evKind === 'EARNINGS' ? 'quarterly report' : 'news'} alert on ${alert.symbol} just fired (${ev?.sentiment || 'NEWS'} · ${ev?.catalystType || 'Catalyst'}): "${ev?.title || 'New headline'}". Explain what this means for the stock, key levels, and whether it confirms the live signal${sig ? ` (${sig.signal}, ${sig.confidence}% conf)` : ''}.`
              : evKind === 'SIGNAL'
              ? `My live signal alert on ${alert.symbol} just fired: ${ev?.title || sig?.signal || 'signal triggered'}${sig ? ` (${sig.confidence}% conf, score ${sig.score}, ${sig.timeframe})` : ''}. Break down the setup, risk, and key levels.`
              : sig
              ? `My price alert on ${alert.symbol} just hit ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)} (target ${formatPrice(alert.targetPrice)}). The app generated ${sig.signal} (${sig.confidence}% conf, score ${sig.score}, ${sig.timeframe}). Break down whether I should act on this signal and the key levels.`
              : `My price alert on ${alert.symbol} just hit ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)}. Check the live signal and tell me what to watch.`;
          handleOpenAiExplainer(alert.symbol, alert.holdDays, undefined, prompt);
        }}
      />
    </div>
  );
}

function tabIdOrSelf(id: string, target: string): string {
  return id === target ? target : '';
}
