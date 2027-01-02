import { EvaluationResult, SignalType, Timeframe } from './market';

export type AiMemoryCategory =
  | 'preference'
  | 'rule'
  | 'position'
  | 'watchlist'
  | 'fact'
  | 'note';

export interface AiMemoryItem {
  id: string;
  text: string;
  category: AiMemoryCategory;
  symbol?: string;
  source: 'chat' | 'manual' | 'auto';
  createdAt: number;
  updatedAt: number;
}

export type AlertKind = 'PRICE' | 'NEWS' | 'EARNINGS' | 'SIGNAL';

export type PriceAlertCondition = 'ABOVE' | 'BELOW' | 'CROSS_UP' | 'CROSS_DOWN' | 'TOUCH';

export type NewsAlertSentiment = 'ANY' | 'BULLISH' | 'BEARISH';

export type SignalAlertTrigger =
  | 'STRONG BUY'
  | 'ANY BUY'
  | 'ANY SELL'
  | 'STRONG SELL'
  | 'SIGNAL_CHANGE';

export type AlertCatalystFilter =
  | 'ALL'
  | 'EARNINGS'
  | 'GUIDANCE'
  | 'FDA / CLINICAL'
  | 'M&A / DEAL'
  | 'ANALYST RATING'
  | 'CONTRACT / PRODUCT'
  | 'SEC FILING';

export type PriceAlertStatus = 'ACTIVE' | 'TRIGGERED' | 'CANCELLED';

export interface PriceAlertSignalSnapshot {
  signal: SignalType;
  score: number;
  confidence: number;
  grade: string;
  price: number;
  timeframe: Timeframe;
  holdDays: number;
  tradeStyle: 'daytrade' | 'swing';
  entryZone?: string;
  stopLoss?: number | null;
  takeProfit?: number | null;
  takeProfit2?: number | null;
  reasons?: string[];
  warnings?: string[];
  evaluatedAt: number;
}

export interface TriggeredAlertEvent {
  kind: 'NEWS' | 'EARNINGS' | 'SIGNAL';
  title: string;
  summary?: string;
  sentiment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  catalystType?: string;
  publisher?: string;
  sourceFeed?: string;
  link?: string;
  publishedAt?: number;
  eventId?: string;
}

export interface PriceAlertItem {
  id: string;
  symbol: string;
  kind?: AlertKind; // defaults to 'PRICE' for legacy items
  targetPrice: number; // > 0 for PRICE alerts, 0 for event alerts
  condition: PriceAlertCondition;
  timeframe: Timeframe;
  holdDays: number;
  // Event alert rules
  newsSentiment?: NewsAlertSentiment;
  catalystFilter?: AlertCatalystFilter;
  keyword?: string;
  signalTrigger?: SignalAlertTrigger;
  includeRecentNews?: boolean;
  seenEventIds?: string[];
  lastSignal?: SignalType | null;
  note?: string;
  status: PriceAlertStatus;
  createdAt: number;
  updatedAt: number;
  createdFrom?: 'chat' | 'manual';
  lastCheckedPrice?: number | null;
  lastCheckedAt?: number | null;
  triggeredAt?: number | null;
  triggeredPrice?: number | null;
  triggeredSignal?: PriceAlertSignalSnapshot | null;
  triggeredEvent?: TriggeredAlertEvent | null;
  dismissed?: boolean;
}

export interface AiActionBadge {
  id: string;
  kind: 'memory_saved' | 'memory_deleted' | 'alert_created' | 'alert_cancelled' | 'indicator_saved';
  label: string;
  detail?: string;
  symbol?: string;
}

export interface AlertCheckRequestItem {
  id: string;
  symbol: string;
  kind?: AlertKind;
  targetPrice: number;
  condition: PriceAlertCondition;
  timeframe: Timeframe;
  holdDays: number;
  createdAt?: number;
  lastCheckedPrice?: number | null;
  newsSentiment?: NewsAlertSentiment;
  catalystFilter?: AlertCatalystFilter;
  keyword?: string;
  signalTrigger?: SignalAlertTrigger;
  includeRecentNews?: boolean;
  seenEventIds?: string[];
  lastSignal?: SignalType | null;
}

export interface AlertCheckResultItem {
  id: string;
  symbol: string;
  kind?: AlertKind;
  currentPrice: number | null;
  changePct?: number | null;
  triggered: boolean;
  triggeredPrice?: number | null;
  triggeredAt?: number | null;
  evaluation?: EvaluationResult | null;
  signalSnapshot?: PriceAlertSignalSnapshot | null;
  triggeredEvent?: TriggeredAlertEvent | null;
  seenEventIds?: string[];
  lastSignal?: SignalType | null;
  error?: string;
}
