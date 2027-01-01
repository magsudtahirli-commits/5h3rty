import { StockNewsArticle, StockNewsResponse } from '../types/stockNews';
import { fetchTickerNewsForSignal } from './preMarketNews';
import { formatRelativeAge, sanitizeHttpUrl } from './liveNewsFeed';
import { fetchStockCheckChart } from './stockCheckFetcher';

export const ALLOWED_LOOKBACK_HOURS = [24, 72, 168, 720] as const;

export function normalizeNewsLookbackHours(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 168;
  if (n <= 24) return 24;
  if (n <= 72) return 72;
  if (n <= 168) return 168;
  return 720;
}

const newsPageCache = new Map<string, { ts: number; data: StockNewsResponse }>();
const CACHE_TTL_MS = 60 * 1000;

export async function fetchStockNewsSearch(
  rawSymbol: string,
  lookbackHoursRaw = 168
): Promise<StockNewsResponse> {
  const symbol = rawSymbol.trim().toUpperCase().replace(/^\$/, '');
  const lookbackHours = normalizeNewsLookbackHours(lookbackHoursRaw);
  const cacheKey = `${symbol}:${lookbackHours}`;
  const cached = newsPageCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  const [newsResult, chartResult] = await Promise.all([
    fetchTickerNewsForSignal(symbol, lookbackHours),
    fetchStockCheckChart(symbol, '1d').catch(() => null),
  ]);

  const nowMs = Date.now();
  const articles: StockNewsArticle[] = newsResult.items.map((item) => ({
    id: item.id,
    title: item.title,
    summary: item.summary,
    publisher: item.publisher,
    sourceFeed: item.sourceFeed,
    link: sanitizeHttpUrl(item.link),
    publishedMs: item.publishedMs,
    publishedAtEt: item.publishedAtEt,
    ageLabel: formatRelativeAge(item.publishedMs, nowMs),
    session: item.session,
    catalystType: item.catalystType,
    sentiment: item.sentiment,
    catalystScore: item.catalystScore,
  }));

  // Sort strictly newest-first for a dedicated News reader experience
  articles.sort((a, b) => b.publishedMs - a.publishedMs);

  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;
  const sourceSet = new Set<string>();
  for (const a of articles) {
    if (a.sentiment === 'BULLISH') bullishCount++;
    else if (a.sentiment === 'BEARISH') bearishCount++;
    else neutralCount++;
    sourceSet.add(a.sourceFeed);
  }

  const firstItem = newsResult.items[0];
  const response: StockNewsResponse = {
    symbol,
    companyName: newsResult.companyName || firstItem?.companyName || symbol,
    sector: newsResult.sector || firstItem?.sector || null,
    industry: newsResult.industry || null,
    price: chartResult?.latestPrice ?? firstItem?.price ?? null,
    change: chartResult?.change ?? null,
    changePct: chartResult?.changePct ?? null,
    preMarketPrice: firstItem?.preMarketPrice ?? null,
    preMarketChangePct: firstItem?.preMarketChangePct ?? null,
    lookbackHours,
    fetchedAtMs: nowMs,
    bullishCount,
    bearishCount,
    neutralCount,
    sourcesUsed: Array.from(sourceSet),
    articles,
  };

  if (newsPageCache.size > 100) {
    const oldestKey = newsPageCache.keys().next().value;
    if (oldestKey) newsPageCache.delete(oldestKey);
  }
  newsPageCache.set(cacheKey, { ts: nowMs, data: response });
  return response;
}
