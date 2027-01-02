import {
  AiMemoryCategory,
  AiMemoryItem,
  AlertCatalystFilter,
  AlertKind,
  NewsAlertSentiment,
  PriceAlertCondition,
  PriceAlertItem,
  PriceAlertSignalSnapshot,
  SignalAlertTrigger,
  TriggeredAlertEvent,
} from '../types/aiMemory';
import { SignalType, Timeframe } from '../types/market';

const MEMORY_STORAGE_KEY = 'maqsud_ai_memory_v1';
const ALERTS_STORAGE_KEY = 'maqsud_price_alerts_v1';
const SOUND_PREF_KEY = 'maqsud_alert_sound_v1';
const MAX_MEMORIES = 60;
const MAX_ALERTS = 50;

export const AI_MEMORY_UPDATED_EVENT = 'maqsud:ai-memory-updated';
export const PRICE_ALERTS_UPDATED_EVENT = 'maqsud:price-alerts-updated';

function emitEvent(name: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(name));
  }
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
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
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeTickerSymbol(sym?: string): string | undefined {
  if (!sym) return undefined;
  const cleaned = sym.trim().toUpperCase().replace(/^\$/, '').replace(/[^A-Z0-9.\-]/g, '');
  return cleaned.length >= 1 && cleaned.length <= 10 ? cleaned : undefined;
}

export function loadAiMemories(): AiMemoryItem[] {
  const raw = safeRead<AiMemoryItem[]>(MEMORY_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string' && m.text.trim())
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .slice(0, MAX_MEMORIES);
}

export function saveAiMemories(items: AiMemoryItem[]): void {
  safeWrite(MEMORY_STORAGE_KEY, items.slice(0, MAX_MEMORIES));
  emitEvent(AI_MEMORY_UPDATED_EVENT);
}

export function addAiMemory(input: {
  text: string;
  category?: AiMemoryCategory;
  symbol?: string;
  source?: 'chat' | 'manual' | 'auto';
}): AiMemoryItem | null {
  const text = input.text.trim().replace(/\s+/g, ' ').slice(0, 320);
  if (text.length < 3) return null;

  const existing = loadAiMemories();
  const normalizedLower = text.toLowerCase();
  const duplicate = existing.find((m) => m.text.trim().toLowerCase() === normalizedLower);
  if (duplicate) {
    const updated: AiMemoryItem = {
      ...duplicate,
      category: input.category || duplicate.category,
      symbol: normalizeTickerSymbol(input.symbol) || duplicate.symbol,
      updatedAt: Date.now(),
    };
    saveAiMemories([updated, ...existing.filter((m) => m.id !== duplicate.id)]);
    return updated;
  }

  const now = Date.now();
  const item: AiMemoryItem = {
    id: makeId('mem'),
    text,
    category: input.category || 'note',
    symbol: normalizeTickerSymbol(input.symbol),
    source: input.source || 'chat',
    createdAt: now,
    updatedAt: now,
  };
  saveAiMemories([item, ...existing]);
  return item;
}

export function updateAiMemory(
  id: string,
  patch: { text?: string; category?: AiMemoryCategory; symbol?: string }
): AiMemoryItem | null {
  const existing = loadAiMemories();
  const idx = existing.findIndex((m) => m.id === id);
  if (idx === -1) return null;
  const nextText = patch.text !== undefined ? patch.text.trim().replace(/\s+/g, ' ').slice(0, 320) : existing[idx].text;
  if (!nextText) return null;
  const updated: AiMemoryItem = {
    ...existing[idx],
    text: nextText,
    category: patch.category ?? existing[idx].category,
    symbol: patch.symbol !== undefined ? normalizeTickerSymbol(patch.symbol) : existing[idx].symbol,
    updatedAt: Date.now(),
  };
  const next = [...existing];
  next[idx] = updated;
  saveAiMemories(next);
  return updated;
}

export function deleteAiMemory(id: string): boolean {
  const existing = loadAiMemories();
  const next = existing.filter((m) => m.id !== id);
  if (next.length === existing.length) return false;
  saveAiMemories(next);
  return true;
}

export function deleteAiMemoryByMatch(matchText: string): AiMemoryItem[] {
  const needle = matchText.trim().toLowerCase();
  if (!needle) return [];
  const existing = loadAiMemories();
  const tokens = needle.split(/\s+/).filter((t) => t.length >= 2);
  const removed: AiMemoryItem[] = [];
  const kept: AiMemoryItem[] = [];
  for (const item of existing) {
    const hay = `${item.text} ${item.symbol || ''} ${item.category}`.toLowerCase();
    const matched =
      hay.includes(needle) ||
      (tokens.length > 0 && tokens.every((tok) => hay.includes(tok)));
    if (matched) removed.push(item);
    else kept.push(item);
  }
  if (removed.length > 0) {
    saveAiMemories(kept);
  }
  return removed;
}

export function clearAiMemories(): void {
  saveAiMemories([]);
}

export function loadPriceAlerts(): PriceAlertItem[] {
  const raw = safeRead<PriceAlertItem[]>(ALERTS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => {
      if (!a || typeof a.id !== 'string' || typeof a.symbol !== 'string') return false;
      const kind: AlertKind = a.kind || 'PRICE';
      if (kind === 'PRICE') {
        return Number.isFinite(a.targetPrice) && a.targetPrice > 0;
      }
      return kind === 'NEWS' || kind === 'EARNINGS' || kind === 'SIGNAL';
    })
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .slice(0, MAX_ALERTS);
}

export function savePriceAlerts(items: PriceAlertItem[]): void {
  safeWrite(ALERTS_STORAGE_KEY, items.slice(0, MAX_ALERTS));
  emitEvent(PRICE_ALERTS_UPDATED_EVENT);
}

export function addPriceAlert(input: {
  symbol: string;
  targetPrice: number;
  condition?: PriceAlertCondition;
  timeframe?: Timeframe;
  holdDays?: number;
  note?: string;
  createdFrom?: 'chat' | 'manual';
  lastCheckedPrice?: number | null;
}): PriceAlertItem | null {
  const symbol = normalizeTickerSymbol(input.symbol);
  const targetPrice = Number(input.targetPrice);
  if (!symbol || !Number.isFinite(targetPrice) || targetPrice <= 0) return null;

  const roundedTarget =
    targetPrice < 1 ? Number(targetPrice.toFixed(4)) : Number(targetPrice.toFixed(2));
  const condition: PriceAlertCondition = input.condition || 'TOUCH';
  const timeframe: Timeframe = input.timeframe || '15m';
  const holdDays =
    typeof input.holdDays === 'number' && Number.isFinite(input.holdDays)
      ? Math.max(0, Math.min(365, Math.round(input.holdDays)))
      : timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m'
      ? 0
      : timeframe === '1h'
      ? 1
      : timeframe === '4h'
      ? 5
      : 14;

  const existing = loadPriceAlerts();
  const duplicate = existing.find(
    (a) =>
      a.status === 'ACTIVE' &&
      a.symbol === symbol &&
      a.condition === condition &&
      Math.abs(a.targetPrice - roundedTarget) < Math.max(0.005, roundedTarget * 0.0005)
  );
  if (duplicate) {
    const refreshed: PriceAlertItem = {
      ...duplicate,
      timeframe,
      holdDays,
      note: input.note?.trim().slice(0, 180) || duplicate.note,
      lastCheckedPrice:
        input.lastCheckedPrice !== undefined ? input.lastCheckedPrice : duplicate.lastCheckedPrice,
      updatedAt: Date.now(),
    };
    savePriceAlerts([refreshed, ...existing.filter((a) => a.id !== duplicate.id)]);
    return refreshed;
  }

  const now = Date.now();
  const item: PriceAlertItem = {
    id: makeId('alt'),
    symbol,
    kind: 'PRICE',
    targetPrice: roundedTarget,
    condition,
    timeframe,
    holdDays,
    note: input.note?.trim().slice(0, 180) || undefined,
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    createdFrom: input.createdFrom || 'chat',
    lastCheckedPrice: input.lastCheckedPrice ?? null,
    lastCheckedAt: input.lastCheckedPrice != null ? now : null,
    triggeredAt: null,
    triggeredPrice: null,
    triggeredSignal: null,
    triggeredEvent: null,
    dismissed: false,
  };
  savePriceAlerts([item, ...existing]);
  return item;
}

export function addEventAlert(input: {
  symbol: string;
  kind: 'NEWS' | 'EARNINGS' | 'SIGNAL';
  newsSentiment?: NewsAlertSentiment;
  catalystFilter?: AlertCatalystFilter;
  keyword?: string;
  signalTrigger?: SignalAlertTrigger;
  timeframe?: Timeframe;
  holdDays?: number;
  includeRecentNews?: boolean;
  seenEventIds?: string[];
  lastSignal?: SignalType | null;
  note?: string;
  createdFrom?: 'chat' | 'manual';
  lastCheckedPrice?: number | null;
}): PriceAlertItem | null {
  const symbol = normalizeTickerSymbol(input.symbol);
  if (!symbol) return null;

  const timeframe: Timeframe = input.timeframe || (input.kind === 'SIGNAL' ? '1d' : '1d');
  const holdDays =
    typeof input.holdDays === 'number' && Number.isFinite(input.holdDays)
      ? Math.max(0, Math.min(365, Math.round(input.holdDays)))
      : timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m'
      ? 0
      : timeframe === '1h'
      ? 1
      : timeframe === '4h'
      ? 5
      : 14;

  const newsSentiment: NewsAlertSentiment = input.newsSentiment || 'ANY';
  const catalystFilter: AlertCatalystFilter =
    input.kind === 'EARNINGS' ? 'EARNINGS' : input.catalystFilter || 'ALL';
  const keyword = input.keyword?.trim().slice(0, 64) || undefined;
  const signalTrigger: SignalAlertTrigger | undefined =
    input.kind === 'SIGNAL' ? input.signalTrigger || 'STRONG BUY' : undefined;

  const existing = loadPriceAlerts();
  const dup = existing.find(
    (a) =>
      a.status === 'ACTIVE' &&
      a.symbol === symbol &&
      (a.kind || 'PRICE') === input.kind &&
      (a.newsSentiment || 'ANY') === newsSentiment &&
      (a.catalystFilter || 'ALL') === catalystFilter &&
      (a.keyword || '').toLowerCase() === (keyword || '').toLowerCase() &&
      a.signalTrigger === signalTrigger &&
      (input.kind !== 'SIGNAL' || a.timeframe === timeframe)
  );
  if (dup) {
    const refreshed: PriceAlertItem = {
      ...dup,
      includeRecentNews: Boolean(input.includeRecentNews ?? dup.includeRecentNews),
      note: input.note?.trim().slice(0, 180) || dup.note,
      updatedAt: Date.now(),
    };
    savePriceAlerts([refreshed, ...existing.filter((a) => a.id !== dup.id)]);
    return refreshed;
  }

  const now = Date.now();
  const item: PriceAlertItem = {
    id: makeId('alt'),
    symbol,
    kind: input.kind,
    targetPrice: 0,
    condition: 'TOUCH',
    timeframe,
    holdDays,
    newsSentiment: input.kind === 'SIGNAL' ? undefined : newsSentiment,
    catalystFilter: input.kind === 'SIGNAL' ? undefined : catalystFilter,
    keyword: input.kind === 'SIGNAL' ? undefined : keyword,
    signalTrigger,
    includeRecentNews: input.kind === 'SIGNAL' ? undefined : Boolean(input.includeRecentNews),
    seenEventIds: Array.isArray(input.seenEventIds) ? input.seenEventIds.slice(0, 50) : [],
    lastSignal: input.lastSignal ?? null,
    note: input.note?.trim().slice(0, 180) || undefined,
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    createdFrom: input.createdFrom || 'manual',
    lastCheckedPrice: input.lastCheckedPrice ?? null,
    lastCheckedAt: input.lastCheckedPrice != null ? now : null,
    triggeredAt: null,
    triggeredPrice: null,
    triggeredSignal: null,
    triggeredEvent: null,
    dismissed: false,
  };
  savePriceAlerts([item, ...existing]);
  return item;
}

export function cancelPriceAlert(id: string): boolean {
  const existing = loadPriceAlerts();
  const next = existing.filter((a) => a.id !== id);
  if (next.length === existing.length) return false;
  savePriceAlerts(next);
  return true;
}

export function cancelPriceAlertByMatch(symbol: string, targetPrice?: number | null): PriceAlertItem[] {
  const cleanSym = normalizeTickerSymbol(symbol);
  if (!cleanSym) return [];
  const existing = loadPriceAlerts();
  const removed: PriceAlertItem[] = [];
  const kept: PriceAlertItem[] = [];
  for (const alert of existing) {
    const sameSym = alert.symbol === cleanSym;
    const samePrice =
      targetPrice == null ||
      !Number.isFinite(targetPrice) ||
      Math.abs(alert.targetPrice - targetPrice) <= Math.max(0.05, alert.targetPrice * 0.005);
    if (sameSym && alert.status === 'ACTIVE' && samePrice) {
      removed.push(alert);
    } else {
      kept.push(alert);
    }
  }
  if (removed.length > 0) {
    savePriceAlerts(kept);
  }
  return removed;
}

export function updateAlertLastCheck(
  updates: Array<{
    id: string;
    currentPrice: number | null;
    triggered?: boolean;
    triggeredPrice?: number | null;
    triggeredAt?: number | null;
    signalSnapshot?: PriceAlertSignalSnapshot | null;
    triggeredEvent?: TriggeredAlertEvent | null;
    seenEventIds?: string[];
    lastSignal?: SignalType | null;
  }>
): PriceAlertItem[] {
  if (!updates.length) return [];
  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const existing = loadPriceAlerts();
  const newlyTriggered: PriceAlertItem[] = [];
  const now = Date.now();
  let changed = false;

  const next = existing.map((alert) => {
    const u = updateMap.get(alert.id);
    if (!u || alert.status !== 'ACTIVE') return alert;
    changed = true;
    const mergedSeen =
      Array.isArray(u.seenEventIds) && u.seenEventIds.length > 0
        ? Array.from(new Set([...(alert.seenEventIds || []), ...u.seenEventIds])).slice(-60)
        : alert.seenEventIds;
    if (u.triggered) {
      const triggeredItem: PriceAlertItem = {
        ...alert,
        status: 'TRIGGERED',
        lastCheckedPrice: u.currentPrice ?? u.triggeredPrice ?? alert.lastCheckedPrice,
        lastCheckedAt: now,
        triggeredAt: u.triggeredAt ?? now,
        triggeredPrice: u.triggeredPrice ?? u.currentPrice ?? alert.targetPrice,
        triggeredSignal: u.signalSnapshot ?? null,
        triggeredEvent: u.triggeredEvent ?? null,
        seenEventIds: mergedSeen,
        lastSignal: u.lastSignal !== undefined ? u.lastSignal : alert.lastSignal,
        dismissed: false,
        updatedAt: now,
      };
      newlyTriggered.push(triggeredItem);
      return triggeredItem;
    }
    return {
      ...alert,
      lastCheckedPrice: u.currentPrice ?? alert.lastCheckedPrice,
      lastCheckedAt: now,
      seenEventIds: mergedSeen,
      lastSignal: u.lastSignal !== undefined ? u.lastSignal : alert.lastSignal,
    };
  });

  if (changed) {
    savePriceAlerts(next);
  }
  return newlyTriggered;
}

export function rearmPriceAlert(id: string): PriceAlertItem | null {
  const existing = loadPriceAlerts();
  const idx = existing.findIndex((a) => a.id === id);
  if (idx === -1) return null;
  const cur = existing[idx];
  const prevSeen = cur.triggeredEvent?.eventId
    ? Array.from(new Set([...(cur.seenEventIds || []), cur.triggeredEvent.eventId])).slice(-60)
    : cur.seenEventIds;
  const updated: PriceAlertItem = {
    ...cur,
    status: 'ACTIVE',
    triggeredAt: null,
    triggeredPrice: null,
    triggeredSignal: null,
    triggeredEvent: null,
    seenEventIds: prevSeen,
    includeRecentNews: false,
    dismissed: false,
    updatedAt: Date.now(),
  };
  const next = [...existing];
  next[idx] = updated;
  savePriceAlerts(next);
  return updated;
}

export function dismissTriggeredAlert(id: string): void {
  const existing = loadPriceAlerts();
  const next = existing.map((a) => (a.id === id ? { ...a, dismissed: true, updatedAt: Date.now() } : a));
  savePriceAlerts(next);
}

export function clearAllAlerts(): void {
  savePriceAlerts([]);
}

export function loadAlertSoundEnabled(): boolean {
  return safeRead<boolean>(SOUND_PREF_KEY, true);
}

export function saveAlertSoundEnabled(enabled: boolean): void {
  safeWrite(SOUND_PREF_KEY, Boolean(enabled));
}

export function formatAlertConditionLabel(condition: PriceAlertCondition): string {
  switch (condition) {
    case 'ABOVE':
      return '≥';
    case 'BELOW':
      return '≤';
    case 'CROSS_UP':
      return '↗ crosses';
    case 'CROSS_DOWN':
      return '↘ crosses';
    case 'TOUCH':
    default:
      return 'hits';
  }
}

export function formatAlertSummaryLabel(alert: PriceAlertItem): string {
  const kind = alert.kind || 'PRICE';
  if (kind === 'NEWS') {
    const sent =
      alert.newsSentiment === 'BULLISH'
        ? 'Bullish News'
        : alert.newsSentiment === 'BEARISH'
        ? 'Bearish News'
        : 'Any News';
    const cat =
      alert.catalystFilter && alert.catalystFilter !== 'ALL' ? ` · ${alert.catalystFilter}` : '';
    const kw = alert.keyword ? ` · "${alert.keyword}"` : '';
    return `${sent}${cat}${kw}`;
  }
  if (kind === 'EARNINGS') {
    const sent =
      alert.newsSentiment === 'BULLISH'
        ? 'Beat / Bullish'
        : alert.newsSentiment === 'BEARISH'
        ? 'Miss / Bearish'
        : 'Any Report';
    const kw = alert.keyword ? ` · "${alert.keyword}"` : '';
    return `Quarterly Report · ${sent}${kw}`;
  }
  if (kind === 'SIGNAL') {
    const trig =
      alert.signalTrigger === 'SIGNAL_CHANGE'
        ? 'Signal Change'
        : alert.signalTrigger || 'STRONG BUY';
    return `${trig} (${alert.timeframe})`;
  }
  return `${formatAlertConditionLabel(alert.condition)} $${alert.targetPrice < 1 ? alert.targetPrice.toFixed(4) : alert.targetPrice.toFixed(2)}`;
}

export function playAlertChime(isBullish = true): void {
  if (!loadAlertSoundEnabled() || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = isBullish ? [523.25, 659.25, 783.99] : [587.33, 493.88, 392.0];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.11, ctx.currentTime + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.11);
      osc.stop(ctx.currentTime + idx * 0.11 + 0.3);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 1200);
  } catch {
    // ignore autoplay errors
  }
}
