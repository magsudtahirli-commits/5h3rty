import {
  AlertCatalystFilter,
  NewsAlertSentiment,
  SignalAlertTrigger,
} from '../types/aiMemory';
import { SignalType } from '../types/market';
import { PreMarketNewsItem } from '../types/premarketNews';

export interface NewsAlertRule {
  kind: 'NEWS' | 'EARNINGS';
  newsSentiment?: NewsAlertSentiment;
  catalystFilter?: AlertCatalystFilter;
  keyword?: string;
  includeRecentNews?: boolean;
  createdAt?: number;
  seenEventIds?: string[];
}

const EARNINGS_REPORT_RE =
  /\b(earnings|quarterly|q[1-4]\s*(?:results|revenue|eps|profit|report|earnings)|form\s*10-[qk]|10-[qk]\b|item\s*2\.02|eps\s*(?:beat|miss|of|came)|beats?\s+estimates?|miss(?:es)?\s+estimates?|tops?\s+estimates?|financial\s+results|guidance|raises?\s+forecast|cuts?\s+forecast|earnings\s+call|earnings\s+report)\b/i;

export function buildNewsEventKey(item: Pick<PreMarketNewsItem, 'id' | 'title'>): string {
  const cleanTitle = (item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
  return cleanTitle || item.id;
}

export function matchNewsAlertItem(
  items: PreMarketNewsItem[],
  rule: NewsAlertRule
): { match: PreMarketNewsItem | null; seedIds: string[]; eventKey: string | null } {
  const seen = new Set((rule.seenEventIds || []).map((s) => s.toLowerCase()));
  const wantSent = rule.newsSentiment || 'ANY';
  const wantCat = rule.kind === 'EARNINGS' ? 'EARNINGS' : rule.catalystFilter || 'ALL';
  const kwLower = (rule.keyword || '').trim().toLowerCase();
  const createdAt = typeof rule.createdAt === 'number' && Number.isFinite(rule.createdAt) ? rule.createdAt : 0;
  const allowRecent = Boolean(rule.includeRecentNews);

  const seedIds: string[] = [];
  const sorted = [...items].sort((a, b) => b.publishedMs - a.publishedMs);
  for (const item of sorted.slice(0, 40)) {
    seedIds.push(buildNewsEventKey(item));
  }

  for (const item of sorted) {
    const key = buildNewsEventKey(item);
    if (!key || seen.has(key.toLowerCase())) continue;

    // When includeRecentNews is off and we haven't seeded seen IDs yet, only fire on items published after alert creation.
    if (!allowRecent && createdAt > 0 && item.publishedMs < createdAt - 60_000) {
      continue;
    }

    const hay = `${item.title} ${item.summary || ''}`;
    if (rule.kind === 'EARNINGS') {
      const isEarnings =
        item.catalystType === 'EARNINGS' ||
        item.catalystType === 'GUIDANCE' ||
        item.sourceFeed === 'SEC EDGAR 8-K' ||
        EARNINGS_REPORT_RE.test(hay);
      if (!isEarnings) continue;
    } else if (wantCat !== 'ALL') {
      if (item.catalystType !== wantCat) continue;
    }

    if (wantSent === 'BULLISH' && item.sentiment !== 'BULLISH') continue;
    if (wantSent === 'BEARISH' && item.sentiment !== 'BEARISH') continue;

    if (kwLower && !hay.toLowerCase().includes(kwLower)) continue;

    return { match: item, seedIds, eventKey: key };
  }

  return { match: null, seedIds, eventKey: null };
}

export function matchSignalAlertTrigger(
  currentSignal: SignalType,
  trigger: SignalAlertTrigger,
  previousSignal?: SignalType | null
): boolean {
  if (trigger === 'STRONG BUY') {
    return currentSignal === 'STRONG BUY' && previousSignal !== 'STRONG BUY';
  }
  if (trigger === 'ANY BUY') {
    const isBuy = currentSignal === 'STRONG BUY' || currentSignal === 'BUY / BULLISH BIAS';
    const wasBuy = previousSignal === 'STRONG BUY' || previousSignal === 'BUY / BULLISH BIAS';
    return isBuy && !wasBuy;
  }
  if (trigger === 'STRONG SELL') {
    return currentSignal === 'STRONG SELL' && previousSignal !== 'STRONG SELL';
  }
  if (trigger === 'ANY SELL') {
    const isSell = currentSignal === 'STRONG SELL' || currentSignal === 'SELL / BEARISH BIAS';
    const wasSell = previousSignal === 'STRONG SELL' || previousSignal === 'SELL / BEARISH BIAS';
    return isSell && !wasSell;
  }
  // SIGNAL_CHANGE: fire only after we have recorded a baseline signal and it flips
  return Boolean(previousSignal) && previousSignal !== currentSignal;
}
