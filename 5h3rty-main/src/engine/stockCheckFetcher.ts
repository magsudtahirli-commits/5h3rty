import {
  StockCheckChartPoint,
  StockCheckChartResult,
  StockCheckLiveTick,
  StockCheckNewsItem,
  StockCheckPerformanceItem,
  StockCheckPresetRange,
  StockCheckProfile,
  StockCheckRange,
  StockCheckResponse,
  StockCheckSearchItem,
  StockCheckStats,
} from '../types/stockCheck';
import { getYahooCrumbAndCookie, numOrNull } from './fundamentalDataFetcher';
import { fetchLiveNewsFeed, sanitizeHttpUrl } from './liveNewsFeed';
import { getCachedUniverseIfReady } from './universe';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
let hostCursor = 0;

function pickHostOrder(): string[] {
  const first = hostCursor++ % 2;
  return [YAHOO_HOSTS[first], YAHOO_HOSTS[(first + 1) % 2]];
}

const RANGE_CONFIG: Record<StockCheckPresetRange, { interval: string; includePrePost: boolean }> = {
  '1d': { interval: '2m', includePrePost: true },
  '5d': { interval: '15m', includePrePost: false },
  '1mo': { interval: '1h', includePrePost: false },
  '3mo': { interval: '1d', includePrePost: false },
  '6mo': { interval: '1d', includePrePost: false },
  ytd: { interval: '1d', includePrePost: false },
  '1y': { interval: '1d', includePrePost: false },
  '5y': { interval: '1wk', includePrePost: false },
  max: { interval: '1mo', includePrePost: false },
};

const VALID_RANGES = new Set<StockCheckPresetRange>(Object.keys(RANGE_CONFIG) as StockCheckPresetRange[]);

export function normalizeCheckRange(raw: unknown): StockCheckPresetRange {
  const s = String(raw || '1d').toLowerCase() as StockCheckPresetRange;
  return VALID_RANGES.has(s) ? s : '1d';
}

const chartCache = new Map<string, { ts: number; data: RawChartBundle }>();
const summaryCache = new Map<string, { ts: number; data: QuoteSummaryBundle }>();
const perfCache = new Map<string, { ts: number; data: StockCheckPerformanceItem[] }>();
const searchCache = new Map<string, { ts: number; data: StockCheckSearchItem[] }>();
const liveTickCache = new Map<string, { ts: number; data: StockCheckLiveTick }>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, max = 300): void {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

interface RawChartBundle {
  symbol: string;
  range: StockCheckRange;
  interval: string;
  meta: Record<string, any>;
  points: StockCheckChartPoint[];
  preMarketPrice: number | null;
  postMarketPrice: number | null;
  regularPrice: number | null;
  previousClose: number | null;
  baselinePrice: number | null;
  latestPrice: number | null;
  periodHigh: number | null;
  periodLow: number | null;
}

interface QuoteSummaryBundle {
  companyName: string | null;
  exchange: string | null;
  quoteType: string | null;
  currency: string | null;
  stats: Partial<StockCheckStats>;
  profile: StockCheckProfile;
}

function pctFromRatio(v: unknown): number | null {
  const n = numOrNull(v);
  if (n === null) return null;
  return Number((n * 100).toFixed(2));
}

function calcDiff(value: number | null, base: number | null): { change: number | null; changePct: number | null } {
  if (value === null || base === null || !Number.isFinite(value) || !Number.isFinite(base) || base <= 0) {
    return { change: null, changePct: null };
  }
  const change = value - base;
  const changePct = (change / base) * 100;
  return {
    change: Number(change.toFixed(4)),
    changePct: Number(changePct.toFixed(2)),
  };
}

function formatIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'object' && val !== null && 'fmt' in (val as any) && typeof (val as any).fmt === 'string') {
    return (val as any).fmt;
  }
  const n = numOrNull(val);
  if (n !== null && n > 100_000_000) {
    const ms = n > 1e12 ? n : n * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
    return val.slice(0, 10);
  }
  return null;
}

async function fetchYahooChartBundle(symbol: string, range: StockCheckPresetRange): Promise<RawChartBundle | null> {
  const cacheKey = `${symbol}:${range}`;
  const ttl = range === '1d' ? 12_000 : range === '5d' ? 30_000 : 3 * 60_000;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < ttl) return cached.data;

  const cfg = RANGE_CONFIG[range];
  const extParam = cfg.includePrePost ? '&includePrePost=true' : '';
  const hosts = pickHostOrder();

  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${cfg.interval}${extParam}&events=div%2Csplit`;
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(5500),
      });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) continue;

      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result || json?.chart?.error) return null;

      const meta: Record<string, any> = result.meta || {};
      const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
      const quote = result.indicators?.quote?.[0] || {};
      const opens: Array<number | null> = Array.isArray(quote.open) ? quote.open : [];
      const highs: Array<number | null> = Array.isArray(quote.high) ? quote.high : [];
      const lows: Array<number | null> = Array.isArray(quote.low) ? quote.low : [];
      const closes: Array<number | null> = Array.isArray(quote.close) ? quote.close : [];
      const volumes: Array<number | null> = Array.isArray(quote.volume) ? quote.volume : [];

      const regPeriod = meta.currentTradingPeriod?.regular;
      const prePeriod = meta.currentTradingPeriod?.pre;
      const postPeriod = meta.currentTradingPeriod?.post;
      const regStart = numOrNull(regPeriod?.start);
      const regEnd = numOrNull(regPeriod?.end);
      const preStart = numOrNull(prePeriod?.start);
      const preEnd = numOrNull(prePeriod?.end);
      const postStart = numOrNull(postPeriod?.start);
      const postEnd = numOrNull(postPeriod?.end);

      let preMarketPrice: number | null = numOrNull(meta.preMarketPrice);
      let postMarketPrice: number | null = numOrNull(meta.postMarketPrice);
      const regularPrice = numOrNull(meta.regularMarketPrice);
      const previousClose =
        numOrNull(meta.regularMarketPreviousClose) ??
        (range === '1d' ? numOrNull(meta.chartPreviousClose) : null) ??
        numOrNull(meta.previousClose);

      const points: StockCheckChartPoint[] = [];
      let periodHigh: number | null = null;
      let periodLow: number | null = null;
      let lastValidPre: number | null = null;
      let lastValidPost: number | null = null;

      for (let i = 0; i < timestamps.length; i++) {
        const t = numOrNull(timestamps[i]);
        const c = numOrNull(closes[i]);
        if (t === null || c === null || c <= 0) continue;
        const sec = Math.floor(t);
        const h = numOrNull(highs[i]);
        const l = numOrNull(lows[i]);
        const o = numOrNull(opens[i]);
        const v = numOrNull(volumes[i]);

        if (range === '1d') {
          if (preStart !== null && preEnd !== null && sec >= preStart && sec < preEnd) {
            lastValidPre = c;
          } else if (postStart !== null && postEnd !== null && sec >= postStart && sec <= postEnd) {
            lastValidPost = c;
          }
          // Keep regular session bars clean on 1d chart unless there are no regular bars yet
          const inRegular = regStart !== null && regEnd !== null && sec >= regStart && sec <= regEnd;
          if (!inRegular && points.length > 0 && regStart !== null && sec > (regEnd ?? Infinity)) {
            continue;
          }
          if (!inRegular && regStart !== null && sec < regStart) {
            continue;
          }
        }

        points.push({
          time: sec,
          price: Number(c.toFixed(4)),
          ...(o !== null ? { open: Number(o.toFixed(4)) } : {}),
          ...(h !== null ? { high: Number(h.toFixed(4)) } : {}),
          ...(l !== null ? { low: Number(l.toFixed(4)) } : {}),
          ...(v !== null ? { volume: Math.round(v) } : {}),
        });

        const hi = h !== null && h > 0 ? h : c;
        const lo = l !== null && l > 0 ? l : c;
        periodHigh = periodHigh === null ? hi : Math.max(periodHigh, hi);
        periodLow = periodLow === null ? lo : Math.min(periodLow, lo);
      }

      // If 1d regular session hasn't started yet (pre-market only), show all valid extended-hours points
      if (range === '1d' && points.length === 0) {
        for (let i = 0; i < timestamps.length; i++) {
          const t = numOrNull(timestamps[i]);
          const c = numOrNull(closes[i]);
          if (t === null || c === null || c <= 0) continue;
          const sec = Math.floor(t);
          points.push({ time: sec, price: Number(c.toFixed(4)) });
          periodHigh = periodHigh === null ? c : Math.max(periodHigh, c);
          periodLow = periodLow === null ? c : Math.min(periodLow, c);
        }
      }

      // Ensure unique ascending timestamps for lightweight-charts
      const dedupPoints: StockCheckChartPoint[] = [];
      for (const p of points) {
        if (dedupPoints.length > 0 && dedupPoints[dedupPoints.length - 1].time === p.time) {
          dedupPoints[dedupPoints.length - 1] = p;
        } else if (dedupPoints.length === 0 || p.time > dedupPoints[dedupPoints.length - 1].time) {
          dedupPoints.push(p);
        }
      }

      if (preMarketPrice === null && lastValidPre !== null) preMarketPrice = lastValidPre;
      if (postMarketPrice === null && lastValidPost !== null) postMarketPrice = lastValidPost;

      const latestPrice =
        range === '1d'
          ? regularPrice ?? (dedupPoints.length > 0 ? dedupPoints[dedupPoints.length - 1].price : null)
          : dedupPoints.length > 0
          ? dedupPoints[dedupPoints.length - 1].price
          : regularPrice;

      const baselinePrice =
        range === '1d'
          ? previousClose ?? numOrNull(meta.chartPreviousClose) ?? (dedupPoints[0]?.price ?? null)
          : dedupPoints[0]?.price ?? numOrNull(meta.chartPreviousClose) ?? previousClose;

      const bundle: RawChartBundle = {
        symbol,
        range,
        interval: cfg.interval,
        meta,
        points: dedupPoints,
        preMarketPrice,
        postMarketPrice,
        regularPrice,
        previousClose,
        baselinePrice,
        latestPrice,
        periodHigh: periodHigh !== null ? Number(periodHigh.toFixed(4)) : null,
        periodLow: periodLow !== null ? Number(periodLow.toFixed(4)) : null,
      };
      setBounded(chartCache, cacheKey, { ts: Date.now(), data: bundle });
      return bundle;
    } catch {
      // try alternate host
    }
  }

  return null;
}

function toChartResult(bundle: RawChartBundle): StockCheckChartResult {
  const diff = calcDiff(bundle.latestPrice, bundle.baselinePrice);
  return {
    symbol: bundle.symbol,
    range: bundle.range,
    interval: bundle.interval,
    baselinePrice: bundle.baselinePrice,
    latestPrice: bundle.latestPrice,
    change: diff.change,
    changePct: diff.changePct,
    periodHigh: bundle.periodHigh,
    periodLow: bundle.periodLow,
    points: bundle.points,
  };
}

async function fetchYahooQuoteSummaryBundle(symbol: string): Promise<QuoteSummaryBundle> {
  const cached = summaryCache.get(symbol);
  if (cached && Date.now() - cached.ts < 5 * 60_000) return cached.data;

  const empty: QuoteSummaryBundle = {
    companyName: null,
    exchange: null,
    quoteType: null,
    currency: null,
    stats: {},
    profile: {
      sector: null,
      industry: null,
      country: null,
      website: null,
      employees: null,
      description: null,
    },
  };

  const modules = [
    'price',
    'summaryDetail',
    'defaultKeyStatistics',
    'financialData',
    'assetProfile',
    'calendarEvents',
  ].join(',');

  const hosts = pickHostOrder();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const auth = await getYahooCrumbAndCookie(attempt > 0);
      const host = hosts[attempt % hosts.length];
      const crumbPart = auth?.crumb ? `&crumb=${encodeURIComponent(auth.crumb)}` : '';
      const url = `https://${host}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}&formatted=false${crumbPart}`;
      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      };
      if (auth?.cookie) headers.Cookie = auth.cookie;

      const res = await fetch(url, { headers, signal: AbortSignal.timeout(4800) });
      if (res.status === 401 || res.status === 403) continue;
      if (!res.ok) continue;

      const json = await res.json();
      const r = json?.quoteSummary?.result?.[0];
      if (!r) return empty;

      const price = r.price || {};
      const detail = r.summaryDetail || {};
      const keyStats = r.defaultKeyStatistics || {};
      const fin = r.financialData || {};
      const ap = r.assetProfile || {};
      const cal = r.calendarEvents || {};

      const earningsArr = Array.isArray(cal?.earnings?.earningsDate) ? cal.earnings.earningsDate : [];
      const earningsDate =
        earningsArr.length >= 2
          ? `${formatIsoDate(earningsArr[0])} – ${formatIsoDate(earningsArr[1])}`
          : earningsArr.length === 1
          ? formatIsoDate(earningsArr[0])
          : null;

      const bundle: QuoteSummaryBundle = {
        companyName: String(price.longName || price.shortName || '').trim() || null,
        exchange: String(price.exchangeName || price.exchange || '').trim() || null,
        quoteType: String(price.quoteType || '').trim() || null,
        currency: String(price.currency || '').trim() || null,
        stats: {
          previousClose: numOrNull(detail.previousClose ?? price.regularMarketPreviousClose),
          open: numOrNull(detail.open ?? price.regularMarketOpen),
          bid: numOrNull(detail.bid),
          bidSize: numOrNull(detail.bidSize),
          ask: numOrNull(detail.ask),
          askSize: numOrNull(detail.askSize),
          dayLow: numOrNull(detail.dayLow ?? price.regularMarketDayLow),
          dayHigh: numOrNull(detail.dayHigh ?? price.regularMarketDayHigh),
          week52Low: numOrNull(detail.fiftyTwoWeekLow),
          week52High: numOrNull(detail.fiftyTwoWeekHigh),
          volume: numOrNull(detail.volume ?? price.regularMarketVolume),
          avgVolume: numOrNull(detail.averageVolume ?? detail.averageDailyVolume3Month),
          marketCap: numOrNull(detail.marketCap ?? price.marketCap),
          enterpriseValue: numOrNull(keyStats.enterpriseValue),
          beta: numOrNull(keyStats.beta ?? detail.beta),
          trailingPe: numOrNull(detail.trailingPE),
          forwardPe: numOrNull(detail.forwardPE ?? keyStats.forwardPE),
          trailingEps: numOrNull(keyStats.trailingEps),
          forwardEps: numOrNull(keyStats.forwardEps),
          earningsDate,
          dividendRate: numOrNull(detail.dividendRate),
          dividendYieldPct: pctFromRatio(detail.dividendYield),
          exDividendDate: formatIsoDate(detail.exDividendDate),
          targetMeanPrice: numOrNull(fin.targetMeanPrice),
          analystCount: numOrNull(fin.numberOfAnalystOpinions),
          sharesOutstanding: numOrNull(keyStats.sharesOutstanding),
          profitMarginPct: pctFromRatio(keyStats.profitMargins ?? fin.profitMargins),
          revenueGrowthPct: pctFromRatio(fin.revenueGrowth),
          priceToBook: numOrNull(keyStats.priceToBook),
          priceToSales: numOrNull(detail.priceToSalesTrailing12Months),
          shortPctOfFloat: pctFromRatio(keyStats.shortPercentOfFloat),
        },
        profile: {
          sector: typeof ap.sector === 'string' && ap.sector.trim() ? ap.sector.trim() : null,
          industry: typeof ap.industry === 'string' && ap.industry.trim() ? ap.industry.trim() : null,
          country: typeof ap.country === 'string' && ap.country.trim() ? ap.country.trim() : null,
          website: typeof ap.website === 'string' ? sanitizeHttpUrl(ap.website) || null : null,
          employees: numOrNull(ap.fullTimeEmployees),
          description:
            typeof ap.longBusinessSummary === 'string' && ap.longBusinessSummary.trim()
              ? ap.longBusinessSummary.trim()
              : null,
        },
      };

      setBounded(summaryCache, symbol, { ts: Date.now(), data: bundle });
      return bundle;
    } catch {
      // retry once with refreshed crumb
    }
  }

  return empty;
}

function findPriceAtOrBefore(
  daily: Array<{ time: number; close: number }>,
  targetSec: number
): number | null {
  if (daily.length === 0) return null;
  let best: number | null = null;
  for (let i = daily.length - 1; i >= 0; i--) {
    if (daily[i].time <= targetSec) {
      best = daily[i].close;
      break;
    }
  }
  return best;
}

async function fetchPerformanceReturns(
  symbol: string,
  livePrice: number | null,
  prevClose: number | null
): Promise<StockCheckPerformanceItem[]> {
  const cached = perfCache.get(symbol);
  let daily: Array<{ time: number; close: number }> = [];
  let maxMonthly: Array<{ time: number; close: number }> = [];

  if (!cached || Date.now() - cached.ts >= 5 * 60_000) {
    const hosts = pickHostOrder();
    const fetchSeries = async (range: string, interval: string) => {
      for (const host of hosts) {
        try {
          const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
          const res = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
            signal: AbortSignal.timeout(4800),
          });
          if (!res.ok) continue;
          const json = await res.json();
          const result = json?.chart?.result?.[0];
          const ts: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
          const closes: Array<number | null> = Array.isArray(result?.indicators?.quote?.[0]?.close)
            ? result.indicators.quote[0].close
            : [];
          const out: Array<{ time: number; close: number }> = [];
          for (let i = 0; i < Math.min(ts.length, closes.length); i++) {
            const t = numOrNull(ts[i]);
            const c = numOrNull(closes[i]);
            if (t !== null && c !== null && c > 0) out.push({ time: Math.floor(t), close: c });
          }
          if (out.length > 0) return out;
        } catch {
          // try alternate host
        }
      }
      return [];
    };

    const [d5y, mMax] = await Promise.all([fetchSeries('5y', '1d'), fetchSeries('max', '1mo')]);
    daily = d5y;
    maxMonthly = mMax;

    const endP = livePrice ?? daily[daily.length - 1]?.close ?? maxMonthly[maxMonthly.length - 1]?.close ?? null;
    const nowSec = Math.floor(Date.now() / 1000);
    const ytdStartSec = Math.floor(Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000);

    const buildItem = (
      range: StockCheckPresetRange,
      label: string,
      startP: number | null
    ): StockCheckPerformanceItem => {
      const diff = calcDiff(endP, startP);
      return {
        range,
        label,
        startPrice: startP !== null ? Number(startP.toFixed(4)) : null,
        endPrice: endP !== null ? Number(endP.toFixed(4)) : null,
        change: diff.change,
        changePct: diff.changePct,
      };
    };

    const fiveDayStart = daily.length >= 6 ? daily[daily.length - 6].close : daily[0]?.close ?? null;
    const items: StockCheckPerformanceItem[] = [
      buildItem('1d', '1D', prevClose),
      buildItem('5d', '5D', fiveDayStart),
      buildItem('1mo', '1M', findPriceAtOrBefore(daily, nowSec - 30 * 86400)),
      buildItem('3mo', '3M', findPriceAtOrBefore(daily, nowSec - 91 * 86400)),
      buildItem('6mo', '6M', findPriceAtOrBefore(daily, nowSec - 182 * 86400)),
      buildItem('ytd', 'YTD', findPriceAtOrBefore(daily, ytdStartSec)),
      buildItem('1y', '1Y', findPriceAtOrBefore(daily, nowSec - 365 * 86400)),
      buildItem('5y', '5Y', findPriceAtOrBefore(daily, nowSec - 5 * 365 * 86400) ?? daily[0]?.close ?? null),
      buildItem('max', 'ALL', maxMonthly[0]?.close ?? daily[0]?.close ?? null),
    ];

    setBounded(perfCache, symbol, { ts: Date.now(), data: items });
    return items;
  }

  // Recompute 1D and endPrice freshly on top of cached baselines so live ticks update returns cleanly
  return cached.data.map((item) => {
    const startP = item.range === '1d' ? prevClose ?? item.startPrice : item.startPrice;
    const endP = livePrice ?? item.endPrice;
    const diff = calcDiff(endP, startP);
    return {
      ...item,
      startPrice: startP,
      endPrice: endP,
      change: diff.change,
      changePct: diff.changePct,
    };
  });
}

function resolveMarketState(meta: Record<string, any>, nowSec: number): string {
  const reg = meta.currentTradingPeriod?.regular;
  const pre = meta.currentTradingPeriod?.pre;
  const post = meta.currentTradingPeriod?.post;
  if (reg && nowSec >= Number(reg.start) && nowSec < Number(reg.end)) return 'REGULAR';
  if (pre && nowSec >= Number(pre.start) && nowSec < Number(pre.end)) return 'PRE';
  if (post && nowSec >= Number(post.start) && nowSec < Number(post.end)) return 'POST';
  if (typeof meta.marketState === 'string' && meta.marketState.trim()) {
    return meta.marketState.toUpperCase();
  }
  return 'CLOSED';
}

export async function fetchStockCheckChart(
  symbol: string,
  range: StockCheckPresetRange
): Promise<StockCheckChartResult | null> {
  const bundle = await fetchYahooChartBundle(symbol, range);
  if (!bundle) return null;
  return toChartResult(bundle);
}

const DATE_YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseCustomRangeDates(
  fromRaw: unknown,
  toRaw: unknown
): { fromDate: string; toDate: string; period1: number; period2: number } | null {
  const fromDate = String(fromRaw || '').trim();
  const toDate = String(toRaw || '').trim();
  if (!DATE_YMD_RE.test(fromDate) || !DATE_YMD_RE.test(toDate)) return null;
  const p1Ms = Date.parse(`${fromDate}T00:00:00Z`);
  const p2Ms = Date.parse(`${toDate}T23:59:59Z`);
  if (!Number.isFinite(p1Ms) || !Number.isFinite(p2Ms) || p1Ms > p2Ms) return null;
  const nowSec = Math.floor(Date.now() / 1000) + 86400;
  const period1 = Math.max(0, Math.floor(p1Ms / 1000));
  const period2 = Math.min(nowSec, Math.max(period1 + 86400, Math.floor(p2Ms / 1000)));
  return { fromDate, toDate, period1, period2 };
}

export async function fetchStockCheckCustomChart(
  symbol: string,
  fromDate: string,
  toDate: string
): Promise<StockCheckChartResult | null> {
  const parsed = parseCustomRangeDates(fromDate, toDate);
  if (!parsed) return null;

  const { period1, period2 } = parsed;
  const spanDays = Math.max(1, (period2 - period1) / 86400);
  const ageDays = Math.max(0, (Date.now() / 1000 - period1) / 86400);

  // Choose clean Yahoo intervals, avoiding intraday intervals beyond Yahoo's retention limits
  const candidateIntervals: string[] = [];
  if (spanDays <= 5 && ageDays <= 55) candidateIntervals.push('15m', '1d');
  else if (spanDays <= 45 && ageDays <= 700) candidateIntervals.push('1h', '1d');
  else if (spanDays <= 3650) candidateIntervals.push('1d');
  else candidateIntervals.push('1wk', '1mo');

  const cacheKey = `${symbol}:custom:${parsed.fromDate}:${parsed.toDate}`;
  const cached = chartCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 3 * 60_000) {
    return {
      ...toChartResult(cached.data),
      customFrom: parsed.fromDate,
      customTo: parsed.toDate,
    };
  }

  const hosts = pickHostOrder();
  for (const interval of candidateIntervals) {
    for (const host of hosts) {
      try {
        const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=${interval}&events=div%2Csplit`;
        const res = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(5500),
        });
        if (res.status === 404) return null;
        if (!res.ok) continue;
        const json = await res.json();
        const result = json?.chart?.result?.[0];
        if (!result || json?.chart?.error) continue;

        const meta: Record<string, any> = result.meta || {};
        const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
        const quote = result.indicators?.quote?.[0] || {};
        const opens: Array<number | null> = Array.isArray(quote.open) ? quote.open : [];
        const highs: Array<number | null> = Array.isArray(quote.high) ? quote.high : [];
        const lows: Array<number | null> = Array.isArray(quote.low) ? quote.low : [];
        const closes: Array<number | null> = Array.isArray(quote.close) ? quote.close : [];
        const volumes: Array<number | null> = Array.isArray(quote.volume) ? quote.volume : [];

        const rawPoints: StockCheckChartPoint[] = [];
        let periodHigh: number | null = null;
        let periodLow: number | null = null;
        for (let i = 0; i < timestamps.length; i++) {
          const t = numOrNull(timestamps[i]);
          const c = numOrNull(closes[i]);
          if (t === null || c === null || c <= 0) continue;
          const sec = Math.floor(t);
          if (sec < period1 - 43200 || sec > period2 + 43200) continue;
          const h = numOrNull(highs[i]);
          const l = numOrNull(lows[i]);
          const o = numOrNull(opens[i]);
          const v = numOrNull(volumes[i]);
          rawPoints.push({
            time: sec,
            price: Number(c.toFixed(4)),
            ...(o !== null ? { open: Number(o.toFixed(4)) } : {}),
            ...(h !== null ? { high: Number(h.toFixed(4)) } : {}),
            ...(l !== null ? { low: Number(l.toFixed(4)) } : {}),
            ...(v !== null ? { volume: Math.round(v) } : {}),
          });
          const hi = h !== null && h > 0 ? h : c;
          const lo = l !== null && l > 0 ? l : c;
          periodHigh = periodHigh === null ? hi : Math.max(periodHigh, hi);
          periodLow = periodLow === null ? lo : Math.min(periodLow, lo);
        }

        const dedup: StockCheckChartPoint[] = [];
        for (const p of rawPoints) {
          if (dedup.length > 0 && dedup[dedup.length - 1].time === p.time) {
            dedup[dedup.length - 1] = p;
          } else if (dedup.length === 0 || p.time > dedup[dedup.length - 1].time) {
            dedup.push(p);
          }
        }
        if (dedup.length === 0) continue;

        const bundle: RawChartBundle = {
          symbol,
          range: 'custom',
          interval,
          meta,
          points: dedup,
          preMarketPrice: null,
          postMarketPrice: null,
          regularPrice: numOrNull(meta.regularMarketPrice),
          previousClose: numOrNull(meta.regularMarketPreviousClose),
          baselinePrice: dedup[0].price,
          latestPrice: dedup[dedup.length - 1].price,
          periodHigh: periodHigh !== null ? Number(periodHigh.toFixed(4)) : null,
          periodLow: periodLow !== null ? Number(periodLow.toFixed(4)) : null,
        };
        setBounded(chartCache, cacheKey, { ts: Date.now(), data: bundle });
        return {
          ...toChartResult(bundle),
          customFrom: parsed.fromDate,
          customTo: parsed.toDate,
        };
      } catch {
        // try alternate host / interval
      }
    }
  }
  return null;
}

export async function fetchStockCheckFull(
  symbol: string,
  range: StockCheckPresetRange = '1d'
): Promise<StockCheckResponse | null> {
  const [liveChart, selectedChart, summary, newsFeed] = await Promise.all([
    fetchYahooChartBundle(symbol, '1d'),
    range === '1d' ? Promise.resolve(null) : fetchYahooChartBundle(symbol, range),
    fetchYahooQuoteSummaryBundle(symbol),
    fetchLiveNewsFeed({ topicQuery: `${symbol} stock`, maxItems: 8 }).catch(() => null),
  ]);

  const primaryChart = liveChart ?? selectedChart;
  if (!primaryChart) return null;

  const meta = liveChart?.meta ?? primaryChart.meta;
  const nowSec = Math.floor(Date.now() / 1000);
  const marketState = resolveMarketState(meta, nowSec);

  const regularPrice =
    liveChart?.regularPrice ?? numOrNull(meta.regularMarketPrice) ?? primaryChart.latestPrice;
  const previousClose =
    liveChart?.previousClose ?? summary.stats.previousClose ?? numOrNull(meta.chartPreviousClose);
  const preMarketPrice = liveChart?.preMarketPrice ?? null;
  const postMarketPrice = liveChart?.postMarketPrice ?? null;

  const regularDiff = calcDiff(regularPrice, previousClose);
  const preDiff = calcDiff(preMarketPrice, previousClose);
  const postDiff = calcDiff(postMarketPrice, regularPrice ?? previousClose);

  let displayPrice = regularPrice;
  let displayDiff = regularDiff;
  if (marketState === 'PRE' && preMarketPrice !== null) {
    displayPrice = preMarketPrice;
    displayDiff = preDiff;
  } else if ((marketState === 'POST' || marketState === 'CLOSED' || marketState === 'POSTPOST') && postMarketPrice !== null) {
    displayPrice = postMarketPrice;
    displayDiff = calcDiff(postMarketPrice, previousClose);
  }

  const performance = await fetchPerformanceReturns(symbol, regularPrice, previousClose);

  const stats: StockCheckStats = {
    previousClose: previousClose ?? null,
    open: summary.stats.open ?? numOrNull(meta.regularMarketOpen) ?? (liveChart?.points[0]?.open ?? null),
    bid: summary.stats.bid ?? null,
    bidSize: summary.stats.bidSize ?? null,
    ask: summary.stats.ask ?? null,
    askSize: summary.stats.askSize ?? null,
    dayLow: summary.stats.dayLow ?? numOrNull(meta.regularMarketDayLow) ?? liveChart?.periodLow ?? null,
    dayHigh: summary.stats.dayHigh ?? numOrNull(meta.regularMarketDayHigh) ?? liveChart?.periodHigh ?? null,
    week52Low: summary.stats.week52Low ?? numOrNull(meta.fiftyTwoWeekLow) ?? null,
    week52High: summary.stats.week52High ?? numOrNull(meta.fiftyTwoWeekHigh) ?? null,
    volume: summary.stats.volume ?? numOrNull(meta.regularMarketVolume) ?? null,
    avgVolume: summary.stats.avgVolume ?? null,
    marketCap: summary.stats.marketCap ?? null,
    enterpriseValue: summary.stats.enterpriseValue ?? null,
    beta: summary.stats.beta ?? null,
    trailingPe: summary.stats.trailingPe ?? null,
    forwardPe: summary.stats.forwardPe ?? null,
    trailingEps: summary.stats.trailingEps ?? null,
    forwardEps: summary.stats.forwardEps ?? null,
    earningsDate: summary.stats.earningsDate ?? null,
    dividendRate: summary.stats.dividendRate ?? null,
    dividendYieldPct: summary.stats.dividendYieldPct ?? null,
    exDividendDate: summary.stats.exDividendDate ?? null,
    targetMeanPrice: summary.stats.targetMeanPrice ?? null,
    analystCount: summary.stats.analystCount ?? null,
    sharesOutstanding: summary.stats.sharesOutstanding ?? null,
    profitMarginPct: summary.stats.profitMarginPct ?? null,
    revenueGrowthPct: summary.stats.revenueGrowthPct ?? null,
    priceToBook: summary.stats.priceToBook ?? null,
    priceToSales: summary.stats.priceToSales ?? null,
    shortPctOfFloat: summary.stats.shortPctOfFloat ?? null,
  };

  const news: StockCheckNewsItem[] = (newsFeed?.headlines ?? []).map((h) => ({
    title: h.title,
    publisher: h.publisher,
    link: h.link,
    publishedMs: h.publishedMs,
    ageLabel: h.ageLabel,
  }));

  const activeChart = range === '1d' ? liveChart ?? primaryChart : selectedChart ?? primaryChart;

  return {
    symbol,
    companyName:
      summary.companyName ||
      String(meta.longName || meta.shortName || symbol).trim() ||
      symbol,
    exchange: summary.exchange || String(meta.fullExchangeName || meta.exchangeName || '').trim() || null,
    quoteType: summary.quoteType || String(meta.instrumentType || '').trim() || null,
    currency: summary.currency || String(meta.currency || 'USD').trim() || 'USD',
    marketState,
    price: displayPrice,
    change: displayDiff.change,
    changePct: displayDiff.changePct,
    regularPrice,
    regularChange: regularDiff.change,
    regularChangePct: regularDiff.changePct,
    regularTimeSec: numOrNull(meta.regularMarketTime),
    preMarketPrice,
    preMarketChange: preDiff.change,
    preMarketChangePct: preDiff.changePct,
    postMarketPrice,
    postMarketChange: postDiff.change,
    postMarketChangePct: postDiff.changePct,
    fetchedAtMs: Date.now(),
    chart: toChartResult(activeChart),
    performance,
    stats,
    profile: summary.profile,
    news,
  };
}

export async function searchStockCheckSymbols(rawQuery: string): Promise<StockCheckSearchItem[]> {
  const q = rawQuery.trim();
  if (!q) return [];
  const key = q.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < 60_000) return cached.data;

  const hosts = pickHostOrder();
  for (const host of hosts) {
    try {
      const url = `https://${host}/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&enableFuzzyQuery=false`;
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const quotes: any[] = Array.isArray(json?.quotes) ? json.quotes : [];
      const items: StockCheckSearchItem[] = quotes
        .filter((item) => item && typeof item.symbol === 'string' && item.symbol.trim())
        .slice(0, 8)
        .map((item) => ({
          symbol: String(item.symbol).trim().toUpperCase(),
          name: String(item.longname || item.shortname || item.symbol).trim(),
          exchange: item.exchDisp || item.exchange || null,
          quoteType: item.quoteType || null,
        }));
      if (items.length > 0) {
        setBounded(searchCache, key, { ts: Date.now(), data: items });
        return items;
      }
    } catch {
      // fallback below
    }
  }

  // Fallback to cached local stock universe
  const universe = getCachedUniverseIfReady();
  const upperQ = q.toUpperCase();
  const localMatches: StockCheckSearchItem[] = [];
  if (universe?.stocks) {
    for (const item of universe.stocks) {
      if (
        item.Symbol.toUpperCase().startsWith(upperQ) ||
        item.Name.toUpperCase().includes(upperQ)
      ) {
        localMatches.push({
          symbol: item.Symbol,
          name: item.Name,
          exchange: null,
          quoteType: item.IsEtf ? 'ETF' : 'EQUITY',
        });
        if (localMatches.length >= 8) break;
      }
    }
  }
  return localMatches;
}

export async function fetchStockCheckLiveTick(rawSymbol: string): Promise<StockCheckLiveTick | null> {
  const symbol = rawSymbol.trim().toUpperCase().replace(/^\$/, '');
  if (!symbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(symbol)) return null;

  const cached = liveTickCache.get(symbol);
  if (cached && Date.now() - cached.ts < 1500) {
    return cached.data;
  }

  const hosts = pickHostOrder();
  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1m&includePrePost=true&_=${Date.now()}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
        signal: AbortSignal.timeout(3500),
      });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) continue;

      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result || json?.chart?.error) return null;

      const meta: Record<string, any> = result.meta || {};
      const timestamps: number[] = Array.isArray(result.timestamp) ? result.timestamp : [];
      const quote = result.indicators?.quote?.[0] || {};
      const closes: Array<number | null> = Array.isArray(quote.close) ? quote.close : [];
      const volumes: Array<number | null> = Array.isArray(quote.volume) ? quote.volume : [];

      const regPeriod = meta.currentTradingPeriod?.regular;
      const prePeriod = meta.currentTradingPeriod?.pre;
      const postPeriod = meta.currentTradingPeriod?.post;
      const regStart = numOrNull(regPeriod?.start);
      const regEnd = numOrNull(regPeriod?.end);
      const preStart = numOrNull(prePeriod?.start);
      const preEnd = numOrNull(prePeriod?.end);
      const postStart = numOrNull(postPeriod?.start);
      const postEnd = numOrNull(postPeriod?.end);

      const previousClose =
        numOrNull(meta.regularMarketPreviousClose) ??
        numOrNull(meta.chartPreviousClose) ??
        numOrNull(meta.previousClose);
      const regularPrice = numOrNull(meta.regularMarketPrice);
      let preMarketPrice = numOrNull(meta.preMarketPrice);
      let postMarketPrice = numOrNull(meta.postMarketPrice);

      let lastRegPoint: StockCheckChartPoint | null = null;
      let lastAnyPoint: StockCheckChartPoint | null = null;

      for (let i = timestamps.length - 1; i >= 0; i--) {
        const t = numOrNull(timestamps[i]);
        const c = numOrNull(closes[i]);
        if (t === null || c === null || c <= 0) continue;
        const sec = Math.floor(t);
        const v = numOrNull(volumes[i]);
        const pt: StockCheckChartPoint = {
          time: sec,
          price: Number(c.toFixed(4)),
          ...(v !== null ? { volume: Math.round(v) } : {}),
        };
        if (!lastAnyPoint) lastAnyPoint = pt;

        if (preMarketPrice === null && preStart !== null && preEnd !== null && sec >= preStart && sec < preEnd) {
          preMarketPrice = pt.price;
        }
        if (postMarketPrice === null && postStart !== null && postEnd !== null && sec >= postStart && sec <= postEnd) {
          postMarketPrice = pt.price;
        }
        if (!lastRegPoint && regStart !== null && regEnd !== null && sec >= regStart && sec <= regEnd) {
          lastRegPoint = pt;
        }
        if (lastRegPoint && (preMarketPrice !== null || preStart === null) && (postMarketPrice !== null || postStart === null)) {
          break;
        }
      }

      const marketState = String(meta.marketState || 'CLOSED').toUpperCase();
      const regularDiff = calcDiff(regularPrice, previousClose);
      const preDiff = calcDiff(preMarketPrice, previousClose);
      const postDiff = calcDiff(postMarketPrice, regularPrice ?? previousClose);

      const effectivePrice =
        marketState === 'PRE' && preMarketPrice !== null
          ? preMarketPrice
          : (marketState === 'POST' || marketState === 'POSTPOST') && postMarketPrice !== null
          ? postMarketPrice
          : regularPrice ?? lastAnyPoint?.price ?? null;

      const tick: StockCheckLiveTick = {
        symbol,
        marketState,
        currency: String(meta.currency || 'USD').trim() || 'USD',
        price: effectivePrice,
        regularPrice,
        regularChange: regularDiff.change,
        regularChangePct: regularDiff.changePct,
        regularTimeSec: numOrNull(meta.regularMarketTime),
        preMarketPrice,
        preMarketChange: preDiff.change,
        preMarketChangePct: preDiff.changePct,
        postMarketPrice,
        postMarketChange: postDiff.change,
        postMarketChangePct: postDiff.changePct,
        previousClose,
        dayHigh: numOrNull(meta.regularMarketDayHigh),
        dayLow: numOrNull(meta.regularMarketDayLow),
        volume: numOrNull(meta.regularMarketVolume),
        tickTimeMs: Date.now(),
        chartPoint: lastRegPoint ?? lastAnyPoint,
      };

      setBounded(liveTickCache, symbol, { ts: tick.tickTimeMs, data: tick }, 150);
      return tick;
    } catch {
      // try next Yahoo host
    }
  }
  return null;
}
