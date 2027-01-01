import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bell,
  BellRing,
  Brain,
  Check,
  Edit3,
  ExternalLink,
  FileText,
  Newspaper,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AiMemoryCategory,
  AiMemoryItem,
  AlertCatalystFilter,
  AlertKind,
  NewsAlertSentiment,
  PriceAlertCondition,
  PriceAlertItem,
  SignalAlertTrigger,
} from '../types/aiMemory';
import { Timeframe } from '../types/market';
import {
  addAiMemory,
  addEventAlert,
  addPriceAlert,
  cancelPriceAlert,
  clearAiMemories,
  deleteAiMemory,
  formatAlertSummaryLabel,
  loadAlertSoundEnabled,
  rearmPriceAlert,
  saveAlertSoundEnabled,
  updateAiMemory,
} from '../engine/aiMemoryStore';
import { formatPrice } from '../engine/indicators';
import { sanitizeHttpUrl } from '../engine/liveNewsFeed';
import {
  buildAlertNotificationPayload,
  getNotificationPermissionStatus,
  sendDeviceNotification,
} from '../engine/deviceNotifications';

interface AiMemoryAlertsDrawerProps {
  isOpen: boolean;
  initialTab?: 'memory' | 'alerts';
  memories: AiMemoryItem[];
  alerts: PriceAlertItem[];
  checkingAlerts: boolean;
  lastCheckedAt?: number | null;
  onClose: () => void;
  onCheckNow: () => void;
  onTestAlert?: (symbolHint?: string) => void;
  onOpenAnalyzer?: (symbol: string, holdDays: number) => void;
  onAskAiAlert?: (alert: PriceAlertItem) => void;
}

const CATEGORY_OPTIONS: Array<{ value: AiMemoryCategory; label: string }> = [
  { value: 'preference', label: 'Preference' },
  { value: 'rule', label: 'Trading Rule' },
  { value: 'position', label: 'Position' },
  { value: 'watchlist', label: 'Watchlist' },
  { value: 'fact', label: 'Fact' },
  { value: 'note', label: 'Note' },
];

function categoryStyle(cat: AiMemoryCategory): string {
  switch (cat) {
    case 'rule':
      return 'text-[#FCD34D] bg-[#F59E0B]/10 border-[#F59E0B]/30';
    case 'position':
      return 'text-[#089981] bg-[#089981]/10 border-[#089981]/30';
    case 'preference':
      return 'text-[#60A5FA] bg-[#2962FF]/10 border-[#2962FF]/30';
    case 'watchlist':
      return 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30';
    default:
      return 'text-[#B2B5BE] bg-[#2A2E39]/70 border-[#363A45]';
  }
}

function signalBadgeClass(signal?: string): string {
  if (!signal) return 'text-[#D1D4DC] bg-[#2A2E39] border-[#363A45]';
  if (signal.includes('STRONG BUY')) return 'text-emerald-200 bg-emerald-500/20 border-emerald-400/50';
  if (signal.includes('BUY')) return 'text-[#089981] bg-[#089981]/15 border-[#089981]/40';
  if (signal.includes('STRONG SELL')) return 'text-rose-200 bg-rose-500/20 border-rose-400/50';
  if (signal.includes('SELL')) return 'text-[#F23645] bg-[#F23645]/15 border-[#F23645]/40';
  return 'text-[#FCD34D] bg-[#F59E0B]/15 border-[#F59E0B]/40';
}

function formatTimeAgo(ts?: number | null): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const AiMemoryAlertsDrawer: React.FC<AiMemoryAlertsDrawerProps> = ({
  isOpen,
  initialTab = 'memory',
  memories,
  alerts,
  checkingAlerts,
  lastCheckedAt,
  onClose,
  onCheckNow,
  onTestAlert,
  onOpenAnalyzer,
  onAskAiAlert,
}) => {
  const [tab, setTab] = useState<'memory' | 'alerts'>(initialTab);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadAlertSoundEnabled());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermissionStatus()
  );
  const [sendingNotif, setSendingNotif] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    text: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  // Memory form
  const [memText, setMemText] = useState('');
  const [memCategory, setMemCategory] = useState<AiMemoryCategory>('preference');
  const [memSymbol, setMemSymbol] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  // Alert form
  const [alertKind, setAlertKind] = useState<AlertKind>('NEWS');
  const [alertSymbol, setAlertSymbol] = useState('');
  const [alertPrice, setAlertPrice] = useState('');
  const [alertCondition, setAlertCondition] = useState<'AUTO' | PriceAlertCondition>('AUTO');
  const [alertTimeframe, setAlertTimeframe] = useState<Timeframe>('15m');
  const [newsSentiment, setNewsSentiment] = useState<NewsAlertSentiment>('BULLISH');
  const [catalystFilter, setCatalystFilter] = useState<AlertCatalystFilter>('ALL');
  const [alertKeyword, setAlertKeyword] = useState('');
  const [includeRecentNews, setIncludeRecentNews] = useState(false);
  const [signalTrigger, setSignalTrigger] = useState<SignalAlertTrigger>('STRONG BUY');
  const [alertNote, setAlertNote] = useState('');
  const [addingAlert, setAddingAlert] = useState(false);
  const [alertFormError, setAlertFormError] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setNotifPerm(getNotificationPermissionStatus());
    }
  }, [isOpen, initialTab]);

  React.useEffect(() => {
    if (!testFeedback) return;
    const delay = testFeedback.tone === 'error' ? 6000 : 3800;
    const timer = window.setTimeout(() => setTestFeedback(null), delay);
    return () => window.clearTimeout(timer);
  }, [testFeedback]);

  const activeAlerts = useMemo(() => alerts.filter((a) => a.status === 'ACTIVE'), [alerts]);
  const triggeredAlerts = useMemo(
    () =>
      alerts
        .filter((a) => a.status === 'TRIGGERED')
        .sort((a, b) => (b.triggeredAt || b.updatedAt) - (a.triggeredAt || a.updatedAt)),
    [alerts]
  );

  if (!isOpen) return null;

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    saveAlertSoundEnabled(next);
  };

  const handleSendDeviceNotification = async (specificAlert?: PriceAlertItem) => {
    setSendingNotif(true);
    try {
      const targetAlert = specificAlert || triggeredAlerts[0] || activeAlerts[0];
      const typedSym = alertSymbol.trim().toUpperCase().replace(/^\$/, '');
      const payload = specificAlert
        ? buildAlertNotificationPayload(specificAlert)
        : targetAlert && !typedSym
        ? buildAlertNotificationPayload(targetAlert)
        : {
            title: typedSym ? `${typedSym} Alert · Maqsud Trading` : 'Maqsud Trading Alert',
            body: typedSym
              ? `Device notifications are active for ${typedSym} alerts.`
              : activeAlerts.length > 0
              ? `Device notifications are active (${activeAlerts.length} alert${activeAlerts.length === 1 ? '' : 's'} watching live).`
              : 'Device notifications are active on this device.',
            tag: `maqsud-device-notif-${typedSym || 'general'}`,
            url: '/',
          };

      const result = await sendDeviceNotification(payload, {
        requestPermissionIfNeeded: true,
      });
      setNotifPerm(result.permission);
      setTestFeedback({
        text: result.ok
          ? specificAlert
            ? `Sent ${specificAlert.symbol} alert to your device.`
            : result.message
          : result.message,
        tone: result.ok ? 'success' : 'error',
      });
    } finally {
      setSendingNotif(false);
    }
  };

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memText.trim()) return;
    addAiMemory({
      text: memText.trim(),
      category: memCategory,
      symbol: memSymbol.trim() || undefined,
      source: 'manual',
    });
    setMemText('');
    setMemSymbol('');
  };

  const handleAddAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlertFormError(null);
    const cleanSym = alertSymbol.trim().toUpperCase().replace(/^\$/, '');
    if (!cleanSym || !/^[A-Z0-9.\-]{1,10}$/.test(cleanSym)) {
      setAlertFormError('Enter a valid ticker symbol (e.g. NVDA).');
      return;
    }

    if (alertKind === 'PRICE') {
      const priceNum = Number(alertPrice.replace(/[$,]/g, ''));
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        setAlertFormError('Enter a valid target price above 0.');
        return;
      }

      setAddingAlert(true);
      try {
        let currentPrice: number | null = null;
        try {
          const res = await fetch(`/api/alerts/quote?symbol=${encodeURIComponent(cleanSym)}`);
          if (res.ok) {
            const data = await res.json();
            if (typeof data?.price === 'number' && data.price > 0) {
              currentPrice = data.price;
            }
          }
        } catch {
          // continue gracefully without initial quote
        }

        let resolvedCondition: PriceAlertCondition;
        if (alertCondition === 'AUTO') {
          if (currentPrice != null && priceNum > currentPrice) resolvedCondition = 'ABOVE';
          else if (currentPrice != null && priceNum < currentPrice) resolvedCondition = 'BELOW';
          else resolvedCondition = 'TOUCH';
        } else {
          resolvedCondition = alertCondition;
        }

        const holdDays =
          alertTimeframe === '1m' || alertTimeframe === '5m' || alertTimeframe === '15m' || alertTimeframe === '30m'
            ? 0
            : alertTimeframe === '1h'
            ? 1
            : alertTimeframe === '4h'
            ? 5
            : 14;

        addPriceAlert({
          symbol: cleanSym,
          targetPrice: priceNum,
          condition: resolvedCondition,
          timeframe: alertTimeframe,
          holdDays,
          note: alertNote.trim() || undefined,
          createdFrom: 'manual',
          lastCheckedPrice: currentPrice,
        });

        setAlertSymbol('');
        setAlertPrice('');
        setAlertNote('');
        setAlertCondition('AUTO');
      } finally {
        setAddingAlert(false);
      }
      return;
    }

    // NEWS, EARNINGS (Quarterly Reports), or SIGNAL alert
    setAddingAlert(true);
    try {
      let currentPrice: number | null = null;
      try {
        const res = await fetch(`/api/alerts/quote?symbol=${encodeURIComponent(cleanSym)}`);
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.price === 'number' && data.price > 0) {
            currentPrice = data.price;
          }
        }
      } catch {
        // continue gracefully
      }

      const tfForEvent: Timeframe = alertKind === 'SIGNAL' ? alertTimeframe : '1d';
      const holdDays =
        tfForEvent === '1m' || tfForEvent === '5m' || tfForEvent === '15m' || tfForEvent === '30m'
          ? 0
          : tfForEvent === '1h'
          ? 1
          : tfForEvent === '4h'
          ? 5
          : 14;

      addEventAlert({
        symbol: cleanSym,
        kind: alertKind,
        newsSentiment: alertKind === 'SIGNAL' ? undefined : newsSentiment,
        catalystFilter: alertKind === 'NEWS' ? catalystFilter : alertKind === 'EARNINGS' ? 'EARNINGS' : undefined,
        keyword: alertKind === 'SIGNAL' ? undefined : alertKeyword.trim() || undefined,
        includeRecentNews: alertKind === 'SIGNAL' ? undefined : includeRecentNews,
        signalTrigger: alertKind === 'SIGNAL' ? signalTrigger : undefined,
        timeframe: tfForEvent,
        holdDays,
        note: alertNote.trim() || undefined,
        createdFrom: 'manual',
        lastCheckedPrice: currentPrice,
      });

      setAlertSymbol('');
      setAlertKeyword('');
      setAlertNote('');
      setIncludeRecentNews(false);
      // Immediately check so users who ticked "Match recent" see hits right away
      setTimeout(() => onCheckNow(), 150);
    } finally {
      setAddingAlert(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]">
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="w-full max-w-md h-full bg-[#181C27] border-l border-[#2A2E39] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#2A2E39] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-md bg-[#2962FF]/20 border border-[#2962FF]/40 flex items-center justify-center shrink-0">
              {tab === 'memory' ? (
                <Brain className="w-4 h-4 text-[#60A5FA]" />
              ) : (
                <BellRing className="w-4 h-4 text-[#FCD34D]" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-[13.5px] font-semibold text-[#F0F3FA] truncate">
                AI Memory &amp; Alerts
              </h3>
              <p className="text-[10.5px] text-[#868993] truncate">
                Price, bull/bear news, quarterly reports &amp; live signals
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#868993] hover:text-[#F0F3FA] hover:bg-[#2A2E39] cursor-pointer"
            aria-label="Close drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-2 border-b border-[#2A2E39] bg-[#131722] shrink-0">
          <button
            type="button"
            onClick={() => setTab('memory')}
            className={`py-2.5 text-[12px] font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              tab === 'memory'
                ? 'border-[#2962FF] text-[#F0F3FA] bg-[#181C27]'
                : 'border-transparent text-[#868993] hover:text-[#D1D4DC]'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Memory ({memories.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`py-2.5 text-[12px] font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              tab === 'alerts'
                ? 'border-[#F59E0B] text-[#F0F3FA] bg-[#181C27]'
                : 'border-transparent text-[#868993] hover:text-[#D1D4DC]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>
              Alerts ({activeAlerts.length}
              {triggeredAlerts.length > 0 ? ` · ${triggeredAlerts.length} hit` : ''})
            </span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'memory' ? (
            <>
              <form
                onSubmit={handleAddMemory}
                className="p-3 rounded-lg bg-[#131722] border border-[#2A2E39] space-y-2.5"
              >
                <div className="text-[11px] font-semibold text-[#D1D4DC]">
                  Add a memory for Maqsud AI
                </div>
                <textarea
                  rows={2}
                  value={memText}
                  onChange={(e) => setMemText(e.target.value)}
                  placeholder='e.g. "I prefer 5-day swing trades and never risk more than 2% per trade"'
                  className="w-full px-2.5 py-2 bg-[#1E222D] border border-[#363A45] rounded-md text-[12px] text-[#F0F3FA] placeholder-[#5D606B] focus:outline-none focus:border-[#2962FF] resize-none"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={memCategory}
                    onChange={(e) => setMemCategory(e.target.value as AiMemoryCategory)}
                    className="flex-1 bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                  >
                    {CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={memSymbol}
                    onChange={(e) => setMemSymbol(e.target.value.toUpperCase())}
                    placeholder="Ticker (opt)"
                    maxLength={8}
                    className="w-24 bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#F0F3FA] placeholder-[#5D606B] uppercase outline-none focus:border-[#2962FF]"
                  />
                  <button
                    type="submit"
                    disabled={!memText.trim()}
                    className="px-3 py-1.5 bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-40 text-white rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
                <p className="text-[10.5px] text-[#868993]">
                  Tip: You can also just tell the AI in chat or voice, like &ldquo;Remember I hold 20 shares of NVDA at $118.&rdquo;
                </p>
              </form>

              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#868993]">
                  Saved Memories ({memories.length})
                </span>
                {memories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => clearAiMemories()}
                    className="text-[11px] text-[#F23645] hover:text-rose-300 cursor-pointer"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {memories.length === 0 ? (
                <div className="p-6 text-center rounded-lg border border-dashed border-[#2A2E39] text-[12px] text-[#868993]">
                  No memories yet. Tell Maqsud AI your style, rules, or positions and it will remember them across chats.
                </div>
              ) : (
                <div className="space-y-2">
                  {memories.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#131722] border border-[#2A2E39] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-medium rounded border capitalize ${categoryStyle(
                              item.category
                            )}`}
                          >
                            {item.category}
                          </span>
                          {item.symbol && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-[#2A2E39] text-[#F0F3FA]">
                              {item.symbol}
                            </span>
                          )}
                          <span className="text-[10px] text-[#5D606B] truncate">
                            {formatTimeAgo(item.updatedAt)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditingText(item.text);
                            }}
                            className="p-1 text-[#868993] hover:text-[#F0F3FA] cursor-pointer"
                            title="Edit memory"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteAiMemory(item.id)}
                            className="p-1 text-[#868993] hover:text-[#F23645] cursor-pointer"
                            title="Delete memory"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      {editingId === item.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                updateAiMemory(item.id, { text: editingText });
                                setEditingId(null);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                            className="flex-1 bg-[#1E222D] border border-[#2962FF] rounded px-2 py-1 text-[12px] text-[#F0F3FA] outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => {
                              updateAiMemory(item.id, { text: editingText });
                              setEditingId(null);
                            }}
                            className="p-1.5 rounded bg-[#089981] text-white cursor-pointer"
                            title="Save edit"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <p className="text-[12.5px] text-[#D1D4DC] leading-snug">{item.text}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Alert controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleSound}
                    className={`px-2 py-1 rounded border inline-flex items-center gap-1 cursor-pointer ${
                      soundEnabled
                        ? 'bg-[#089981]/10 border-[#089981]/40 text-[#089981]'
                        : 'bg-[#131722] border-[#2A2E39] text-[#868993]'
                    }`}
                  >
                    {soundEnabled ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                    <span>{soundEnabled ? 'Chime On' : 'Muted'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendDeviceNotification()}
                    disabled={sendingNotif}
                    className="px-2.5 py-1 rounded border bg-[#089981]/15 hover:bg-[#089981]/25 border-[#089981]/45 text-[#34D399] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer font-medium"
                    title="Send a notification straight to your device"
                  >
                    <Send className="w-3 h-3" />
                    <span>{sendingNotif ? 'Sending...' : 'Send Notification'}</span>
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  {onTestAlert && (
                    <button
                      type="button"
                      onClick={() => {
                        onTestAlert(alertSymbol.trim().toUpperCase() || undefined);
                        const parts = ['banner sent'];
                        parts.push(soundEnabled ? 'chime played' : 'chime muted');
                        parts.push(notifPerm === 'granted' ? 'device notification sent' : 'tap Send Notification to allow device alerts');
                        setTestFeedback({
                          text: `Test alert sent (${parts.join(', ')})`,
                          tone: 'info',
                        });
                      }}
                      className="px-2.5 py-1 rounded border bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border-[#2962FF]/45 text-[#93C5FD] inline-flex items-center gap-1 cursor-pointer font-medium"
                      title="Fire an in-app test alert banner and chime"
                    >
                      <BellRing className="w-3 h-3" />
                      <span>Test Alert</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onCheckNow}
                    disabled={checkingAlerts || activeAlerts.length === 0}
                    className="px-2.5 py-1 rounded border bg-[#131722] hover:bg-[#2A2E39] border-[#363A45] text-[#D1D4DC] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${checkingAlerts ? 'animate-spin' : ''}`} />
                    <span>{checkingAlerts ? 'Checking...' : 'Check Now'}</span>
                  </button>
                </div>
              </div>
              {testFeedback ? (
                <div
                  className={`text-[10.5px] -mt-2 ${
                    testFeedback.tone === 'success'
                      ? 'text-[#34D399]'
                      : testFeedback.tone === 'error'
                      ? 'text-[#F87171]'
                      : 'text-[#93C5FD]'
                  }`}
                >
                  {testFeedback.text}
                </div>
              ) : lastCheckedAt ? (
                <div className="text-[10.5px] text-[#5D606B] -mt-2">
                  Live monitor active · last checked {formatTimeAgo(lastCheckedAt)}
                  {notifPerm === 'granted' ? ' · device notifications on' : ''}
                </div>
              ) : null}

              {/* Create new alert */}
              <form
                onSubmit={(e) => void handleAddAlert(e)}
                className="p-3 rounded-lg bg-[#131722] border border-[#2A2E39] space-y-2.5"
              >
                <div className="text-[11px] font-semibold text-[#D1D4DC]">
                  New Alert
                </div>

                {/* Alert kind selector */}
                <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-[#0e111a] border border-[#2A2E39]">
                  {([
                    { id: 'PRICE', label: 'Price' },
                    { id: 'NEWS', label: 'News' },
                    { id: 'EARNINGS', label: 'Earnings' },
                    { id: 'SIGNAL', label: 'Signal' },
                  ] as Array<{ id: AlertKind; label: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setAlertKind(opt.id);
                        setAlertFormError(null);
                        if (opt.id === 'SIGNAL' && alertTimeframe === '15m') {
                          setAlertTimeframe('1d');
                        }
                      }}
                      className={`py-1.5 rounded text-[10.5px] font-semibold transition-colors cursor-pointer ${
                        alertKind === opt.id
                          ? 'bg-[#2962FF] text-white'
                          : 'text-[#868993] hover:text-[#D1D4DC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Ticker + primary field */}
                {alertKind === 'PRICE' ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={alertSymbol}
                        onChange={(e) => setAlertSymbol(e.target.value.toUpperCase())}
                        placeholder="Ticker (e.g. NVDA)"
                        maxLength={8}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[12px] text-[#F0F3FA] placeholder-[#5D606B] uppercase outline-none focus:border-[#2962FF]"
                      />
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={alertPrice}
                        onChange={(e) => setAlertPrice(e.target.value)}
                        placeholder="Target Price ($)"
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[12px] text-[#F0F3FA] placeholder-[#5D606B] outline-none focus:border-[#2962FF]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={alertCondition}
                        onChange={(e) => setAlertCondition(e.target.value as 'AUTO' | PriceAlertCondition)}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                      >
                        <option value="AUTO">Auto (above / below live)</option>
                        <option value="ABOVE">At or above (≥)</option>
                        <option value="BELOW">At or below (≤)</option>
                        <option value="TOUCH">Touches price</option>
                      </select>
                      <select
                        value={alertTimeframe}
                        onChange={(e) => setAlertTimeframe(e.target.value as Timeframe)}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                      >
                        <option value="5m">5m daytrade signal</option>
                        <option value="15m">15m daytrade signal</option>
                        <option value="1h">1h signal</option>
                        <option value="4h">4h (5d swing) signal</option>
                        <option value="1d">Daily swing signal</option>
                      </select>
                    </div>
                  </>
                ) : alertKind === 'NEWS' ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={alertSymbol}
                        onChange={(e) => setAlertSymbol(e.target.value.toUpperCase())}
                        placeholder="Ticker (e.g. AAPL)"
                        maxLength={8}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[12px] text-[#F0F3FA] placeholder-[#5D606B] uppercase outline-none focus:border-[#2962FF]"
                      />
                      <select
                        value={newsSentiment}
                        onChange={(e) => setNewsSentiment(e.target.value as NewsAlertSentiment)}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                      >
                        <option value="BULLISH">Bullish news</option>
                        <option value="BEARISH">Bearish news</option>
                        <option value="ANY">Any news</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={catalystFilter}
                        onChange={(e) => setCatalystFilter(e.target.value as AlertCatalystFilter)}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                      >
                        <option value="ALL">All catalysts</option>
                        <option value="GUIDANCE">Guidance / Outlook</option>
                        <option value="EARNINGS">Earnings</option>
                        <option value="FDA / CLINICAL">FDA / Clinical</option>
                        <option value="M&A / DEAL">M&amp;A / Deal</option>
                        <option value="ANALYST RATING">Analyst rating</option>
                        <option value="CONTRACT / PRODUCT">Contract / Product</option>
                        <option value="SEC FILING">SEC filing (8-K)</option>
                      </select>
                      <input
                        type="text"
                        value={alertKeyword}
                        onChange={(e) => setAlertKeyword(e.target.value)}
                        placeholder="Keyword (opt)"
                        maxLength={64}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[11.5px] text-[#F0F3FA] placeholder-[#5D606B] outline-none focus:border-[#2962FF]"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-[10.5px] text-[#B2B5BE] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeRecentNews}
                        onChange={(e) => setIncludeRecentNews(e.target.checked)}
                        className="accent-[#2962FF]"
                      />
                      <span>Also match news from last 72h</span>
                    </label>
                  </>
                ) : alertKind === 'EARNINGS' ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={alertSymbol}
                        onChange={(e) => setAlertSymbol(e.target.value.toUpperCase())}
                        placeholder="Ticker (e.g. MSFT)"
                        maxLength={8}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[12px] text-[#F0F3FA] placeholder-[#5D606B] uppercase outline-none focus:border-[#2962FF]"
                      />
                      <select
                        value={newsSentiment}
                        onChange={(e) => setNewsSentiment(e.target.value as NewsAlertSentiment)}
                        className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                      >
                        <option value="ANY">Any quarterly report</option>
                        <option value="BULLISH">Beat / Bullish</option>
                        <option value="BEARISH">Miss / Bearish</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={alertKeyword}
                      onChange={(e) => setAlertKeyword(e.target.value)}
                      placeholder="Optional keyword (e.g. guidance, revenue, EPS)"
                      maxLength={64}
                      className="w-full bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[11.5px] text-[#F0F3FA] placeholder-[#5D606B] outline-none focus:border-[#2962FF]"
                    />
                    <label className="flex items-center gap-2 text-[10.5px] text-[#B2B5BE] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeRecentNews}
                        onChange={(e) => setIncludeRecentNews(e.target.checked)}
                        className="accent-[#2962FF]"
                      />
                      <span>Also match reports from last 14 days</span>
                    </label>
                  </>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={alertSymbol}
                      onChange={(e) => setAlertSymbol(e.target.value.toUpperCase())}
                      placeholder="Ticker (e.g. TSLA)"
                      maxLength={8}
                      className="col-span-2 bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[12px] text-[#F0F3FA] placeholder-[#5D606B] uppercase outline-none focus:border-[#2962FF]"
                    />
                    <select
                      value={signalTrigger}
                      onChange={(e) => setSignalTrigger(e.target.value as SignalAlertTrigger)}
                      className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                    >
                      <option value="STRONG BUY">STRONG BUY</option>
                      <option value="ANY BUY">Any BUY</option>
                      <option value="ANY SELL">Any SELL</option>
                      <option value="STRONG SELL">STRONG SELL</option>
                      <option value="SIGNAL_CHANGE">Signal flips</option>
                    </select>
                    <select
                      value={alertTimeframe}
                      onChange={(e) => setAlertTimeframe(e.target.value as Timeframe)}
                      className="bg-[#1E222D] border border-[#363A45] rounded-md px-2 py-1.5 text-[11.5px] text-[#D1D4DC] outline-none"
                    >
                      <option value="5m">5m intraday</option>
                      <option value="15m">15m intraday</option>
                      <option value="1h">1h chart</option>
                      <option value="4h">4h swing</option>
                      <option value="1d">Daily swing</option>
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={alertNote}
                    onChange={(e) => setAlertNote(e.target.value)}
                    placeholder="Optional note"
                    className="flex-1 bg-[#1E222D] border border-[#363A45] rounded-md px-2.5 py-1.5 text-[11.5px] text-[#F0F3FA] placeholder-[#5D606B] outline-none focus:border-[#2962FF]"
                  />
                  <button
                    type="submit"
                    disabled={addingAlert}
                    className="px-3 py-1.5 bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-40 text-[#131722] rounded-md text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {addingAlert ? 'Adding...' : 'Set'}
                  </button>
                </div>
                {alertFormError && (
                  <p className="text-[11px] text-[#F23645]">{alertFormError}</p>
                )}
              </form>

              {/* Triggered Alerts */}
              {triggeredAlerts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#FCD34D]">
                    Triggered Alerts ({triggeredAlerts.length})
                  </div>
                  {triggeredAlerts.map((alert) => {
                    const sig = alert.triggeredSignal;
                    const ev = alert.triggeredEvent;
                    const kind = alert.kind || 'PRICE';
                    const isNews = kind === 'NEWS' || kind === 'EARNINGS';
                    const safeLink = ev?.link ? sanitizeHttpUrl(ev.link) : '';
                    return (
                      <div
                        key={alert.id}
                        className={`p-3 rounded-lg border space-y-2 ${
                          ev?.sentiment === 'BULLISH'
                            ? 'bg-emerald-950/25 border-emerald-500/45'
                            : ev?.sentiment === 'BEARISH'
                            ? 'bg-rose-950/25 border-rose-500/45'
                            : 'bg-[#1F1A10] border-[#F59E0B]/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {kind === 'EARNINGS' ? (
                              <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            ) : kind === 'NEWS' ? (
                              <Newspaper className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                            ) : kind === 'SIGNAL' ? (
                              <Activity className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                            ) : (
                              <BellRing className="w-3.5 h-3.5 text-[#FCD34D] shrink-0" />
                            )}
                            <span className="font-mono font-bold text-[13px] text-[#F0F3FA]">
                              {alert.symbol}
                            </span>
                            <span className="text-[11px] font-mono text-[#D1D4DC] truncate">
                              {isNews
                                ? ev?.catalystType || (kind === 'EARNINGS' ? 'EARNINGS' : 'NEWS')
                                : kind === 'SIGNAL'
                                ? alert.timeframe
                                : `hit ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)}`}
                            </span>
                          </div>
                          <span className="text-[10px] text-[#B2B5BE] shrink-0">
                            {formatTimeAgo(alert.triggeredAt)}
                          </span>
                        </div>

                        {isNews && ev && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {ev.sentiment && (
                                <span
                                  className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded border ${
                                    ev.sentiment === 'BULLISH'
                                      ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40'
                                      : ev.sentiment === 'BEARISH'
                                      ? 'text-rose-300 bg-rose-500/15 border-rose-500/40'
                                      : 'text-[#D1D4DC] bg-[#2A2E39] border-[#363A45]'
                                  }`}
                                >
                                  {ev.sentiment}
                                </span>
                              )}
                              <span className="text-[10px] text-[#B2B5BE] truncate">
                                {ev.publisher || ev.sourceFeed || 'Live feed'}
                              </span>
                            </div>
                            <p className="text-[12px] text-[#F0F3FA] leading-snug">{ev.title}</p>
                            {safeLink && (
                              <a
                                href={safeLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[10.5px] text-[#60A5FA] hover:text-[#93C5FD]"
                              >
                                <span>Read article</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        )}

                        {sig ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 text-[11px] font-bold rounded border ${signalBadgeClass(
                                  sig.signal
                                )}`}
                              >
                                {sig.signal}
                              </span>
                              <span className="text-[11px] font-mono text-[#D1D4DC]">
                                {sig.confidence}% conf · Score {sig.score} · Grade {sig.grade}
                              </span>
                            </div>
                            <div className="text-[10.5px] font-mono text-[#B2B5BE] flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>TF: {sig.timeframe}</span>
                              {sig.entryZone && <span>Entry: {sig.entryZone}</span>}
                              {sig.stopLoss != null && <span>SL: {formatPrice(sig.stopLoss)}</span>}
                              {sig.takeProfit != null && <span>TP: {formatPrice(sig.takeProfit)}</span>}
                            </div>
                          </div>
                        ) : !isNews ? (
                          <div className="text-[11px] text-[#B2B5BE]">
                            {kind === 'PRICE'
                              ? `Price target ${formatPrice(alert.targetPrice)} reached.`
                              : ev?.title || formatAlertSummaryLabel(alert)}
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {onOpenAnalyzer && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenAnalyzer(alert.symbol, alert.holdDays);
                                onClose();
                              }}
                              className="px-2 py-1 rounded bg-[#2962FF]/20 hover:bg-[#2962FF]/35 border border-[#2962FF]/45 text-[10.5px] font-medium text-[#93C5FD] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>Open Chart</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                          {onAskAiAlert && (
                            <button
                              type="button"
                              onClick={() => {
                                onAskAiAlert(alert);
                                onClose();
                              }}
                              className="px-2 py-1 rounded bg-[#089981]/15 hover:bg-[#089981]/30 border border-[#089981]/40 text-[10.5px] font-medium text-[#34D399] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>Ask AI</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleSendDeviceNotification(alert)}
                            disabled={sendingNotif}
                            className="px-2 py-1 rounded bg-[#1E222D] hover:bg-[#2A2E39] border border-[#363A45] text-[10.5px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="Send this alert as a notification to your device"
                          >
                            <Send className="w-3 h-3 text-[#34D399]" />
                            <span>Notify</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => rearmPriceAlert(alert.id)}
                            className="px-2 py-1 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[10.5px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer"
                            title="Re-arm this alert"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Re-arm</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => cancelPriceAlert(alert.id)}
                            className="p-1 ml-auto text-[#868993] hover:text-[#F23645] cursor-pointer"
                            title="Delete alert"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Active Alerts */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#868993]">
                  Watching Live ({activeAlerts.length})
                </div>
                {activeAlerts.length === 0 ? (
                  <div className="p-6 text-center rounded-lg border border-dashed border-[#2A2E39] text-[12px] text-[#868993]">
                    No active alerts. Add a Price, Bull/Bear News, Quarterly Report, or Signal alert above.
                  </div>
                ) : (
                  activeAlerts.map((alert) => {
                    const kind = alert.kind || 'PRICE';
                    const last = alert.lastCheckedPrice;
                    const distPct =
                      kind === 'PRICE' && last != null && last > 0
                        ? ((alert.targetPrice - last) / last) * 100
                        : null;
                    return (
                      <div
                        key={alert.id}
                        className="p-3 rounded-lg bg-[#131722] border border-[#2A2E39] flex items-start justify-between gap-2"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {kind === 'EARNINGS' ? (
                              <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                            ) : kind === 'NEWS' ? (
                              <Newspaper className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                            ) : kind === 'SIGNAL' ? (
                              <Activity className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                            ) : (
                              <Bell className="w-3 h-3 text-[#FCD34D] shrink-0" />
                            )}
                            <span className="font-mono font-bold text-[13px] text-[#F0F3FA]">
                              {alert.symbol}
                            </span>
                            <span
                              className={`text-[11px] font-mono ${
                                alert.newsSentiment === 'BULLISH'
                                  ? 'text-emerald-300'
                                  : alert.newsSentiment === 'BEARISH'
                                  ? 'text-rose-300'
                                  : 'text-[#FCD34D]'
                              }`}
                            >
                              {formatAlertSummaryLabel(alert)}
                            </span>
                          </div>
                          <div className="text-[10.5px] font-mono text-[#868993] flex flex-wrap gap-x-2">
                            {last != null && <span>Live {formatPrice(last)}</span>}
                            {distPct != null && (
                              <span className={distPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                                ({distPct >= 0 ? '+' : ''}
                                {distPct.toFixed(2)}% to target)
                              </span>
                            )}
                            {kind === 'SIGNAL' && alert.lastSignal && (
                              <span>Last: {alert.lastSignal}</span>
                            )}
                            {(kind === 'NEWS' || kind === 'EARNINGS') && alert.includeRecentNews && (
                              <span>Includes recent</span>
                            )}
                          </div>
                          {alert.note && (
                            <p className="text-[11px] text-[#B2B5BE] truncate">{alert.note}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleSendDeviceNotification(alert)}
                            disabled={sendingNotif}
                            className="p-1 text-[#868993] hover:text-[#34D399] cursor-pointer disabled:opacity-50"
                            title="Send this alert to your device"
                            aria-label={`Send ${alert.symbol} alert notification to device`}
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => cancelPriceAlert(alert.id)}
                            className="p-1 text-[#868993] hover:text-[#F23645] cursor-pointer"
                            title="Cancel alert"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
