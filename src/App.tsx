import React, { useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { ScreenerView } from './components/ScreenerView';
import { AnalyzerView } from './components/AnalyzerView';
import { FundamentalScreenerView } from './components/FundamentalScreenerView';
import { FundamentalAnalyzerView } from './components/FundamentalAnalyzerView';
import { AiExplainerView } from './components/AiExplainerView';
import { SpecsModal } from './components/SpecsModal';
import { TimeTravelBanner } from './components/TimeTravelPanel';
import { AiMemoryAlertsDrawer } from './components/AiMemoryAlertsDrawer';
import { AlertSignalBanner } from './components/AlertSignalBanner';
import {
  AiLaunchRequest,
  EvaluationResult,
  MarketType,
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
  loadPriceAlerts,
  playAlertChime,
  updateAlertLastCheck,
} from './engine/aiMemoryStore';
import { formatPrice } from './engine/indicators';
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
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            let title: string;
            let body: string;
            if (evKind === 'NEWS' || evKind === 'EARNINGS') {
              const kindTag = evKind === 'EARNINGS' ? 'Earnings' : 'News';
              const sentTag = hit.triggeredEvent?.sentiment ? `${hit.triggeredEvent.sentiment} ` : '';
              title = `${hit.symbol} ${sentTag}${kindTag} Alert`;
              body = hit.triggeredEvent?.title || 'New headline matched your alert.';
            } else if (evKind === 'SIGNAL') {
              title = `${hit.symbol} Signal Alert`;
              body =
                hit.triggeredEvent?.title ||
                (hit.triggeredSignal
                  ? `${hit.triggeredSignal.signal} (${hit.triggeredSignal.confidence}% conf)`
                  : 'Signal condition triggered.');
            } else {
              const sigLabel = hit.triggeredSignal
                ? `${hit.triggeredSignal.signal} (${hit.triggeredSignal.confidence}% conf)`
                : 'Price target reached';
              title = `${hit.symbol} Alert · ${formatPrice(hit.triggeredPrice ?? hit.targetPrice)}`;
              body = `${sigLabel} — target ${formatPrice(hit.targetPrice)} hit.`;
            }
            new Notification(title, { body });
          } catch {
            // ignore notification errors
          }
        }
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
    if (kind === 'screener') {
      const screenerNum = tabs.filter((t) => t.kind === 'screener').length + 1;
      const newTab: WorkspaceTab = {
        id: `screener-${num}`,
        kind: 'screener',
        title: `Screener ${screenerNum}`,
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
            {tab.kind === 'screener' ? (
              <ScreenerView
                defaultTitle={tab.title.split(' · ')[0].split(' (')[0]}
                onAnalyzeTicker={handleAnalyzeTickerInNewTab}
                onAskAiTicker={(sym, days) => handleOpenAiExplainer(sym, days)}
                onUpdateTabTitle={(title) => updateTabTitle(tab.id, title)}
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
        onOpenAnalyzer={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
        onAskAiAlert={(alert) => {
          const evKind = alert.kind || 'PRICE';
          const sig = alert.triggeredSignal;
          const ev = alert.triggeredEvent;
          const prompt =
            evKind === 'NEWS' || evKind === 'EARNINGS'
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
        alerts={triggeredAlertsBanner}
        onDismiss={(id) => dismissTriggeredAlert(id)}
        onOpenChart={(sym, days) => handleAnalyzeTickerInNewTab(sym, 'stocks', days)}
        onAskAi={(alert) => {
          const evKind = alert.kind || 'PRICE';
          const sig = alert.triggeredSignal;
          const ev = alert.triggeredEvent;
          const prompt =
            evKind === 'NEWS' || evKind === 'EARNINGS'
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
