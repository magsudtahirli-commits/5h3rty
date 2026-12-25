import {
  PortfolioPosition,
  TrackedSignalRecord,
  WatchlistAlertItem,
} from '../types/intelligence';
import { EvaluationResult } from '../types/market';

const PORTFOLIO_KEY = 'maqsud_ai_portfolio_v1';
const WATCHLIST_KEY = 'maqsud_ai_watchlist_v1';
const SIGNAL_LOG_KEY = 'maqsud_ai_signal_log_v1';

const DEFAULT_PORTFOLIO: PortfolioPosition[] = [
  { id: 'pos-aapl', symbol: 'AAPL', shares: 15, avgCost: 215, addedAt: Date.now() - 86400000 * 30 },
  { id: 'pos-nvda', symbol: 'NVDA', shares: 20, avgCost: 118, addedAt: Date.now() - 86400000 * 21 },
  { id: 'pos-msft', symbol: 'MSFT', shares: 8, avgCost: 410, addedAt: Date.now() - 86400000 * 14 },
];

const DEFAULT_WATCHLIST: WatchlistAlertItem[] = [
  {
    symbol: 'AAPL',
    addedAt: Date.now() - 86400000 * 10,
    alertOnSignalChange: true,
    alertOnBreakout: true,
    alertOnReversal: true,
    alertOnVolume: true,
  },
  {
    symbol: 'NVDA',
    addedAt: Date.now() - 86400000 * 10,
    alertOnSignalChange: true,
    alertOnBreakout: true,
    alertOnReversal: true,
    alertOnVolume: true,
  },
  {
    symbol: 'TSLA',
    addedAt: Date.now() - 86400000 * 10,
    alertOnSignalChange: true,
    alertOnBreakout: true,
    alertOnReversal: true,
    alertOnVolume: true,
  },
  {
    symbol: 'MSFT',
    addedAt: Date.now() - 86400000 * 10,
    alertOnSignalChange: true,
    alertOnBreakout: true,
    alertOnReversal: true,
    alertOnVolume: true,
  },
];

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPortfolioPositions(): PortfolioPosition[] {
  const data = safeRead<PortfolioPosition[]>(PORTFOLIO_KEY, DEFAULT_PORTFOLIO);
  if (!Array.isArray(data)) return DEFAULT_PORTFOLIO;
  return data.filter((p) => p && typeof p.symbol === 'string' && p.shares > 0);
}

export function savePortfolioPositions(positions: PortfolioPosition[]): void {
  safeWrite(PORTFOLIO_KEY, positions.slice(0, 40));
}

export function loadWatchlistItems(): WatchlistAlertItem[] {
  const data = safeRead<WatchlistAlertItem[]>(WATCHLIST_KEY, DEFAULT_WATCHLIST);
  if (!Array.isArray(data)) return DEFAULT_WATCHLIST;
  return data.filter((w) => w && typeof w.symbol === 'string');
}

export function saveWatchlistItems(items: WatchlistAlertItem[]): void {
  safeWrite(WATCHLIST_KEY, items.slice(0, 40));
}

export function loadTrackedSignals(): TrackedSignalRecord[] {
  const data = safeRead<TrackedSignalRecord[]>(SIGNAL_LOG_KEY, []);
  if (!Array.isArray(data)) return [];
  return data.filter((s) => s && typeof s.symbol === 'string' && s.entryPrice > 0);
}

export function saveTrackedSignals(records: TrackedSignalRecord[]): void {
  safeWrite(SIGNAL_LOG_KEY, records.slice(0, 250));
}

export function recordEvaluationSignal(ev: EvaluationResult): void {
  if (!ev || !ev.symbol || !Number.isFinite(ev.price) || ev.price <= 0) return;
  const now = Date.now();
  const dayBucket = new Date(now).toISOString().slice(0, 10);
  const existing = loadTrackedSignals();
  const dedupeKey = `${ev.symbol}|${ev.timeframe}|${ev.signal}|${dayBucket}`;
  const already = existing.find((r) => r.id === dedupeKey);
  if (already) {
    return;
  }
  const next: TrackedSignalRecord = {
    id: dedupeKey,
    symbol: ev.symbol,
    timeframe: ev.timeframe,
    tradeStyle: ev.tradeStyle,
    signal: ev.signal,
    score: ev.score,
    confidence: ev.confidence,
    grade: ev.grade,
    regime: ev.detailedRegime || ev.regime,
    entryPrice: Number(ev.price.toFixed(4)),
    targetPrice: ev.takeProfit != null && ev.takeProfit > 0 ? ev.takeProfit : null,
    stopLoss: ev.stopLoss != null && ev.stopLoss > 0 ? ev.stopLoss : null,
    createdAt: now,
    outcome: 'PENDING',
  };
  saveTrackedSignals([next, ...existing].slice(0, 250));
}
