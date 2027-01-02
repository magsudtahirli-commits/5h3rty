import { OHLCV } from '../types/market';
import {
  DataQualityReport,
  DynamicTakeProfitTarget,
  HistoricalPatternExample,
  HistoricalPatternSummary,
  HorizonPriceForecast,
  InvalidationLevel,
  LiquidityAnalysis,
  MarketStructureSummary,
  MlDistributionOutput,
  MlModelStatusItem,
  PredictiveBacktestSummary,
  PredictiveBias,
  PredictiveCalibrationBucket,
  PredictiveConditionAccuracy,
  PredictivePriceIntelligence,
  PredictiveTimeframe,
  PriceActionSummary,
  PriceLevelCluster,
  SupplyDemandZone,
  TechnicalSnapshot,
  TimeframePredictionSummary,
  VolumeIntelligence,
} from '../types/predictive';

/* --------------------------------- Helpers -------------------------------- */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const roundPrice = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 10 ? Math.round(v * 100) / 100 : v >= 1 ? Math.round(v * 1000) / 1000 : Math.round(v * 10000) / 10000;
};
const sigmoid = (z: number) => 1 / (1 + Math.exp(-clamp(z, -16, 16)));
const logit = (p: number) => {
  const c = clamp(p, 0.01, 0.99);
  return Math.log(c / (1 - c));
};

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function quantile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function tfMinutes(tf: PredictiveTimeframe): number {
  switch (tf) {
    case '5m': return 5;
    case '15m': return 15;
    case '30m': return 30;
    case '1h': return 60;
    case '4h': return 240;
    case '1d': return 390; // trading session minutes
    case '5d': return 1950;
  }
}

function tfHorizonBars(tf: PredictiveTimeframe): number {
  switch (tf) {
    case '5m': return 18; // ~1.5h
    case '15m': return 16; // ~4h
    case '30m': return 13; // ~1 session
    case '1h': return 14; // ~2 sessions
    case '4h': return 12; // ~6 sessions
    case '1d': return 10; // ~2 trading weeks
    case '5d': return 6; // ~6 trading weeks
  }
}

function tfLabel(tf: PredictiveTimeframe): string {
  switch (tf) {
    case '5m': return '5 Min';
    case '15m': return '15 Min';
    case '30m': return '30 Min';
    case '1h': return '1 Hour';
    case '4h': return '4 Hour';
    case '1d': return '1 Trading Day';
    case '5d': return '5 Trading Days';
  }
}

export function formatBarsAsTime(bars: number | null, tf: PredictiveTimeframe): string {
  if (bars === null || !Number.isFinite(bars) || bars <= 0) return 'Uncertain';
  const totalMins = bars * tfMinutes(tf);
  if (tf === '5d') {
    const days = Math.max(1, Math.round(bars * 5));
    return days === 1 ? '~1 trading day' : `~${days} trading days`;
  }
  if (tf === '1d') {
    const d = Math.max(1, Math.round(bars));
    return d === 1 ? '~1 trading day' : `~${d} trading days`;
  }
  if (totalMins < 90) return `~${Math.max(5, Math.round(totalMins))} min`;
  const hrs = totalMins / 60;
  if (hrs < 6.5) return `~${hrs.toFixed(1)} hrs`;
  const days = totalMins / 390;
  return days < 1.4 ? '~1 trading day' : `~${days.toFixed(1)} trading days`;
}

function isExtendedHoursNy(tsMs: number): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour12: false,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(tsMs));
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    if (map.weekday === 'Sat' || map.weekday === 'Sun') return true;
    const h = Number(map.hour === '24' ? '0' : map.hour);
    const m = Number(map.minute);
    const mins = h * 60 + m;
    return mins < 9 * 60 + 30 || mins >= 16 * 60;
  } catch {
    return false;
  }
}

/** Deterministic PRNG for reproducible Random Forest bagging */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/* ----------------------------- Data Quality ------------------------------- */

function cleanAndDedupeCandles(raw: OHLCV[] | undefined): {
  candles: OHLCV[];
  duplicatesRemoved: number;
  suspectedSplits: number;
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { candles: [], duplicatesRemoved: 0, suspectedSplits: 0 };
  }
  const sorted = [...raw]
    .filter(
      (c) =>
        c &&
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0 &&
        c.high >= c.low
    )
    .sort((a, b) => a.time - b.time);

  const deduped: OHLCV[] = [];
  let duplicatesRemoved = 0;
  for (const bar of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === bar.time) {
      deduped[deduped.length - 1] = bar;
      duplicatesRemoved++;
    } else {
      deduped.push(bar);
    }
  }

  let suspectedSplits = 0;
  for (let i = 1; i < deduped.length; i++) {
    const prevClose = deduped[i - 1].close;
    const ratio = deduped[i].open / Math.max(prevClose, 1e-8);
    if (ratio > 1.75 || ratio < 0.55) {
      suspectedSplits++;
    }
  }
  return { candles: deduped, duplicatesRemoved, suspectedSplits };
}

/** Aggregates daily bars into non-overlapping 5-trading-day bars (strictly chronological). */
export function aggregateToFiveDayCandles(daily: OHLCV[]): OHLCV[] {
  const { candles } = cleanAndDedupeCandles(daily);
  const out: OHLCV[] = [];
  const step = 5;
  for (let i = 0; i + step <= candles.length; i += step) {
    const slice = candles.slice(i, i + step);
    let high = -Infinity;
    let low = Infinity;
    let vol = 0;
    for (const b of slice) {
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      vol += Math.max(0, b.volume || 0);
    }
    out.push({
      time: slice[slice.length - 1].time,
      open: slice[0].open,
      high,
      low,
      close: slice[slice.length - 1].close,
      volume: vol,
    });
  }
  // If remainder bars exist at the end, keep partial block strictly when >= 2 bars
  const remStart = out.length * step;
  if (candles.length - remStart >= 2) {
    const slice = candles.slice(remStart);
    out.push({
      time: slice[slice.length - 1].time,
      open: slice[0].open,
      high: Math.max(...slice.map((b) => b.high)),
      low: Math.min(...slice.map((b) => b.low)),
      close: slice[slice.length - 1].close,
      volume: slice.reduce((a, b) => a + Math.max(0, b.volume || 0), 0),
    });
  }
  return out;
}

function buildDataQualityReport(
  tf: PredictiveTimeframe,
  candles: OHLCV[],
  duplicatesRemoved: number,
  suspectedSplits: number,
  availableTimeframes: PredictiveTimeframe[],
  nowMs: number,
  asOfMs: number | null
): DataQualityReport {
  const refNow = asOfMs ?? nowMs;
  const lastBar = candles[candles.length - 1];
  const lastTs = lastBar?.time ?? null;
  const ageMins = lastTs !== null ? Math.max(0, Math.round((refNow - lastTs) / 60000)) : null;

  const isIntraday = tf !== '1d' && tf !== '5d';
  const extendedCount = isIntraday
    ? candles.reduce((acc, b) => acc + (isExtendedHoursNy(b.time) ? 1 : 0), 0)
    : 0;

  let missingBarEstimate = 0;
  if (candles.length >= 10) {
    const expectedGapMs = tfMinutes(tf) * 60000 * (isIntraday ? 1 : 1.45);
    const maxNormalGapMs = isIntraday ? 19 * 60 * 60000 : 5 * 24 * 60 * 60000;
    for (let i = 1; i < candles.length; i++) {
      const gap = candles[i].time - candles[i - 1].time;
      if (gap > expectedGapMs * 2.5 && gap < maxNormalGapMs) {
        missingBarEstimate += Math.min(20, Math.floor(gap / expectedGapMs) - 1);
      }
    }
  }

  const isDelayed = ageMins !== null && (isIntraday ? ageMins > Math.max(20, tfMinutes(tf) * 1.5) : ageMins > 72 * 60);
  const isStale = ageMins !== null && (isIntraday ? ageMins > 4 * 24 * 60 : ageMins > 10 * 24 * 60);
  const sufficient = candles.length >= 40;
  const notes: string[] = [];

  if (!sufficient) {
    notes.push(`Only ${candles.length} valid bars available (minimum 40 required for reliable forecasts).`);
  }
  if (suspectedSplits > 0) {
    notes.push(`Detected ${suspectedSplits} extreme overnight price gap(s); verify split/corporate-action adjustment.`);
  }
  if (missingBarEstimate > 0) {
    notes.push(`Estimated ${missingBarEstimate} missing bar gap(s) in sequence.`);
  }
  if (extendedCount > 0) {
    notes.push(`Detected ${extendedCount} extended-hours bar(s) separated from regular session reference.`);
  }
  if (isDelayed && asOfMs === null) {
    notes.push(`Feed appears delayed (${ageMins}m old relative to clock; market may be closed or delayed feed).`);
  }

  let qualityScore = sufficient ? 92 : 30;
  if (candles.length >= 150) qualityScore += 6;
  qualityScore -= Math.min(25, suspectedSplits * 12);
  qualityScore -= Math.min(18, missingBarEstimate * 1.2);
  if (isStale && asOfMs === null) qualityScore -= 20;
  else if (isDelayed && asOfMs === null) qualityScore -= 8;
  qualityScore = clamp(Math.round(qualityScore), 0, 100);

  return {
    dataSource: sufficient ? 'live' : 'insufficient',
    sufficientForPrediction: sufficient,
    insufficientReason: sufficient
      ? null
      : `Insufficient historical data (${candles.length} bars). At least 40 real candles are required; no synthetic prices were invented.`,
    barsAnalyzed: candles.length,
    lastTimestampMs: lastTs,
    lastBarAgeMinutes: ageMins,
    isDelayed: Boolean(isDelayed && asOfMs === null),
    isStale: Boolean(isStale && asOfMs === null),
    missingBarEstimate,
    duplicateBarsRemoved: duplicatesRemoved,
    suspectedSplitEvents: suspectedSplits,
    splitWarning:
      suspectedSplits > 0
        ? `${suspectedSplits} large overnight price discontinuity detected — check for recent stock splits or reverse splits.`
        : null,
    extendedHoursBarsCount: extendedCount,
    extendedHoursSeparateNote:
      extendedCount > 0
        ? `${extendedCount} pre/post-market bars tagged separately from RTH session levels.`
        : null,
    intradayAvailable: availableTimeframes.some((t) => t !== '1d' && t !== '5d'),
    availableTimeframes,
    qualityScore,
    notes,
  };
}

/* ------------------------ Technical Series Builders ----------------------- */

interface IndicatorSeries {
  ema9: number[];
  ema20: number[];
  ema50: number[];
  ema200: (number | null)[];
  rsi14: number[];
  atr14: number[];
  macd: number[];
  macdSignal: number[];
  macdHist: number[];
  bbUpper: number[];
  bbMid: number[];
  bbLower: number[];
  vwap: (number | null)[];
  supertrendBull: boolean[];
  relVol: number[];
}

function emaArray(values: number[], period: number): number[] {
  const out = new Array<number>(values.length);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

function computeSeries(candles: OHLCV[]): IndicatorSeries {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const ema9 = emaArray(closes, 9);
  const ema20 = emaArray(closes, 20);
  const ema50 = emaArray(closes, 50);
  const ema200Raw = emaArray(closes, 200);
  const ema200 = ema200Raw.map((v, i) => (i >= 199 ? v : null));

  // ATR(14) Wilder smoothing
  const atr14 = new Array<number>(n).fill(0);
  let trSum = 0;
  for (let i = 0; i < n; i++) {
    const tr =
      i === 0
        ? candles[i].high - candles[i].low
        : Math.max(
            candles[i].high - candles[i].low,
            Math.abs(candles[i].high - candles[i - 1].close),
            Math.abs(candles[i].low - candles[i - 1].close)
          );
    if (i < 14) {
      trSum += tr;
      atr14[i] = trSum / (i + 1);
    } else {
      atr14[i] = (atr14[i - 1] * 13 + tr) / 14;
    }
    if (!(atr14[i] > 0)) atr14[i] = Math.max(candles[i].close * 0.01, 1e-4);
  }

  // RSI(14) Wilder
  const rsi14 = new Array<number>(n).fill(50);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    if (i <= 14) {
      avgGain += g / 14;
      avgLoss += l / 14;
    } else {
      avgGain = (avgGain * 13 + g) / 14;
      avgLoss = (avgLoss * 13 + l) / 14;
    }
    rsi14[i] = avgLoss <= 1e-12 ? (avgGain > 0 ? 100 : 50) : 100 - 100 / (1 + avgGain / avgLoss);
  }

  // MACD(12,26,9)
  const ema12 = emaArray(closes, 12);
  const ema26 = emaArray(closes, 26);
  const macd = ema12.map((v, i) => v - ema26[i]);
  const macdSignal = emaArray(macd, 9);
  const macdHist = macd.map((v, i) => v - macdSignal[i]);

  // Bollinger Bands(20, 2)
  const bbUpper = new Array<number>(n);
  const bbMid = new Array<number>(n);
  const bbLower = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 19);
    const len = i - start + 1;
    let sum = 0;
    for (let j = start; j <= i; j++) sum += closes[j];
    const m = sum / len;
    let varSum = 0;
    for (let j = start; j <= i; j++) {
      const diff = closes[j] - m;
      varSum += diff * diff;
    }
    const sd = Math.sqrt(varSum / len);
    bbMid[i] = m;
    bbUpper[i] = m + 2 * sd;
    bbLower[i] = Math.max(0.01, m - 2 * sd);
  }

  // Session/rolling VWAP
  const vwap = new Array<number | null>(n).fill(null);
  let cumPv = 0;
  let cumV = 0;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 19);
    if (i === 0) {
      cumPv = 0;
      cumV = 0;
    }
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const v = Math.max(0, candles[i].volume || 0);
    cumPv += tp * v;
    cumV += v;
    if (i >= 20) {
      const oldTp = (candles[start - 1].high + candles[start - 1].low + candles[start - 1].close) / 3;
      const oldV = Math.max(0, candles[start - 1].volume || 0);
      cumPv -= oldTp * oldV;
      cumV -= oldV;
    }
    vwap[i] = cumV > 0 ? cumPv / cumV : null;
  }

  // Supertrend (10, 3) simplified causal band
  const supertrendBull = new Array<boolean>(n).fill(true);
  let upperBand = candles[0].high;
  let lowerBand = candles[0].low;
  let bull = true;
  for (let i = 1; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + 3 * atr14[i];
    const basicLower = hl2 - 3 * atr14[i];
    upperBand = basicUpper < upperBand || candles[i - 1].close > upperBand ? basicUpper : upperBand;
    lowerBand = basicLower > lowerBand || candles[i - 1].close < lowerBand ? basicLower : lowerBand;
    if (bull && candles[i].close < lowerBand) bull = false;
    else if (!bull && candles[i].close > upperBand) bull = true;
    supertrendBull[i] = bull;
  }

  // Relative Volume (20-bar causal SMA excluding current)
  const relVol = new Array<number>(n).fill(1);
  for (let i = 1; i < n; i++) {
    const start = Math.max(0, i - 20);
    let sum = 0;
    let cnt = 0;
    for (let j = start; j < i; j++) {
      if (candles[j].volume > 0) {
        sum += candles[j].volume;
        cnt++;
      }
    }
    const avg = cnt > 0 ? sum / cnt : 0;
    relVol[i] = avg > 0 && candles[i].volume > 0 ? clamp(candles[i].volume / avg, 0.1, 10) : 1;
  }

  return {
    ema9,
    ema20,
    ema50,
    ema200,
    rsi14,
    atr14,
    macd,
    macdSignal,
    macdHist,
    bbUpper,
    bbMid,
    bbLower,
    vwap,
    supertrendBull,
    relVol,
  };
}

/* --------------------- Multi-Factor Structure Analysis -------------------- */

function findSwings(candles: OHLCV[], left = 3, right = 3) {
  const highs: { idx: number; time: number; price: number }[] = [];
  const lows: { idx: number; time: number; price: number }[] = [];
  for (let i = left; i < candles.length - right; i++) {
    let isH = true;
    let isL = true;
    for (let k = i - left; k <= i + right; k++) {
      if (k === i) continue;
      if (candles[k].high >= candles[i].high) isH = false;
      if (candles[k].low <= candles[i].low) isL = false;
    }
    if (isH) highs.push({ idx: i, time: candles[i].time, price: candles[i].high });
    if (isL) lows.push({ idx: i, time: candles[i].time, price: candles[i].low });
  }
  return { highs, lows };
}

function clusterPriceLevels(
  raw: { price: number; source: string; weight: number }[],
  curPrice: number,
  atr: number
): { supports: PriceLevelCluster[]; resistances: PriceLevelCluster[] } {
  const tol = Math.max(curPrice * 0.009, atr * 0.55);
  const sorted = [...raw].filter((r) => Number.isFinite(r.price) && r.price > 0).sort((a, b) => a.price - b.price);
  const groups: { prices: number[]; sources: Set<string>; weight: number; touches: number }[] = [];

  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(item.price - mean(last.prices)) <= tol) {
      last.prices.push(item.price);
      last.sources.add(item.source);
      last.weight += item.weight;
      last.touches += 1;
    } else {
      groups.push({ prices: [item.price], sources: new Set([item.source]), weight: item.weight, touches: 1 });
    }
  }

  const supports: PriceLevelCluster[] = [];
  const resistances: PriceLevelCluster[] = [];
  for (const g of groups) {
    const level = roundPrice(mean(g.prices));
    const distPct = round2(((level - curPrice) / curPrice) * 100);
    const strength = clamp(Math.round(25 + g.weight * 14 + g.sources.size * 10), 20, 98);
    const cluster: PriceLevelCluster = {
      price: level,
      distancePct: distPct,
      kind: level <= curPrice ? 'SUPPORT' : 'RESISTANCE',
      strength,
      touches: g.touches,
      sources: Array.from(g.sources),
    };
    if (level <= curPrice) supports.push(cluster);
    else resistances.push(cluster);
  }
  supports.sort((a, b) => b.price - a.price);
  resistances.sort((a, b) => a.price - b.price);
  return { supports: supports.slice(0, 6), resistances: resistances.slice(0, 6) };
}

function analyzeVolumeProfile(candles: OHLCV[], lookback = 120): VolumeIntelligence {
  const start = Math.max(0, candles.length - lookback);
  const slice = candles.slice(start);
  const totalVol = slice.reduce((a, b) => a + Math.max(0, b.volume || 0), 0);
  const hasVol = totalVol > 0;
  if (!hasVol || slice.length < 10) {
    return {
      relVol: 1,
      volumeSpike: false,
      volumeConfirmation: 'UNAVAILABLE',
      volumeDivergence: 'NONE',
      poc: null,
      hvnLevels: [],
      lvnLevels: [],
      accumulationBias: 'NEUTRAL',
    };
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const b of slice) {
    if (b.low < lo) lo = b.low;
    if (b.high > hi) hi = b.high;
  }
  const bins = 24;
  const step = Math.max((hi - lo) / bins, 1e-6);
  const hist = new Array<number>(bins).fill(0);
  for (const b of slice) {
    const mid = (b.high + b.low + b.close) / 3;
    const idx = clamp(Math.floor((mid - lo) / step), 0, bins - 1);
    hist[idx] += Math.max(0, b.volume || 0);
  }
  let maxBin = 0;
  for (let i = 1; i < bins; i++) {
    if (hist[i] > hist[maxBin]) maxBin = i;
  }
  const poc = roundPrice(lo + (maxBin + 0.5) * step);
  const avgBin = mean(hist);
  const hvnLevels: number[] = [];
  const lvnLevels: number[] = [];
  for (let i = 0; i < bins; i++) {
    const price = roundPrice(lo + (i + 0.5) * step);
    if (hist[i] >= avgBin * 1.45 && i !== maxBin) hvnLevels.push(price);
    else if (hist[i] > 0 && hist[i] <= avgBin * 0.48) lvnLevels.push(price);
  }

  // RelVol & spike
  const last = slice[slice.length - 1];
  const prev20 = slice.slice(-21, -1);
  const avgV = mean(prev20.map((b) => Math.max(0, b.volume || 0)));
  const relVol = avgV > 0 ? round2(last.volume / avgV) : 1;
  const volumeSpike = relVol >= 1.8;

  // Price vs OBV/Volume Divergence over last 15 bars
  const win = slice.slice(-15);
  let obv = 0;
  const obvArr: number[] = [0];
  for (let i = 1; i < win.length; i++) {
    const dir = win[i].close > win[i - 1].close ? 1 : win[i].close < win[i - 1].close ? -1 : 0;
    obv += dir * win[i].volume;
    obvArr.push(obv);
  }
  const priceUp = win[win.length - 1].close > win[0].close * 1.005;
  const priceDn = win[win.length - 1].close < win[0].close * 0.995;
  const obvUp = obvArr[obvArr.length - 1] > obvArr[0];
  const obvDn = obvArr[obvArr.length - 1] < obvArr[0];

  const volumeDivergence: VolumeIntelligence['volumeDivergence'] =
    priceUp && obvDn ? 'BEARISH' : priceDn && obvUp ? 'BULLISH' : 'NONE';
  const volumeConfirmation: VolumeIntelligence['volumeConfirmation'] =
    volumeDivergence !== 'NONE'
      ? 'DIVERGENT'
      : relVol >= 1.15
      ? 'CONFIRMED'
      : 'WEAK';

  // Accumulation / Distribution Money Flow slope
  let mfSum = 0;
  for (const b of slice.slice(-20)) {
    const r = Math.max(b.high - b.low, 1e-8);
    const mfm = ((b.close - b.low) - (b.high - b.close)) / r;
    mfSum += mfm * Math.max(0, b.volume || 0);
  }
  const recentVol = slice.slice(-20).reduce((a, b) => a + Math.max(0, b.volume || 0), 0);
  const cmf = recentVol > 0 ? mfSum / recentVol : 0;
  const accumulationBias: VolumeIntelligence['accumulationBias'] =
    cmf > 0.1 ? 'ACCUMULATION' : cmf < -0.1 ? 'DISTRIBUTION' : 'NEUTRAL';

  return {
    relVol,
    volumeSpike,
    volumeConfirmation,
    volumeDivergence,
    poc,
    hvnLevels: hvnLevels.slice(0, 4),
    lvnLevels: lvnLevels.slice(0, 4),
    accumulationBias,
  };
}

function detectSupplyDemandZones(candles: OHLCV[], atrSeries: number[]): SupplyDemandZone[] {
  const zones: SupplyDemandZone[] = [];
  const start = Math.max(2, candles.length - 140);
  const curIdx = candles.length - 1;
  for (let i = start; i < curIdx - 2; i++) {
    const atr = Math.max(atrSeries[i] || candles[i].close * 0.015, 1e-6);
    const base = candles[i];
    const next1 = candles[i + 1];
    const next2 = candles[i + 2];
    const impulseUp = next2.close - base.high;
    const impulseDn = base.low - next2.close;
    const impulse = Math.max(impulseUp, impulseDn);
    if (impulse < atr * 1.65) continue;
    const isDemand = impulseUp > impulseDn && next1.close > next1.open;
    const low = roundPrice(base.low);
    const high = roundPrice(base.high);
    const mid = roundPrice((low + high) / 2);

    let tests = 0;
    let mitigated = false;
    for (let j = i + 3; j <= curIdx; j++) {
      if (isDemand) {
        if (candles[j].close < low) {
          mitigated = true;
          break;
        }
        if (candles[j].low <= high) tests++;
      } else {
        if (candles[j].close > high) {
          mitigated = true;
          break;
        }
        if (candles[j].high >= low) tests++;
      }
    }
    const status: SupplyDemandZone['status'] = mitigated
      ? 'MITIGATED'
      : tests === 0
      ? 'UNTESTED'
      : 'TESTED';
    const recency = clamp(1 - (curIdx - i) / 160, 0.2, 1);
    const strength = clamp(
      Math.round((impulse / atr) * 20 + (status === 'UNTESTED' ? 24 : status === 'TESTED' ? 10 : -15) + recency * 20),
      15,
      98
    );

    zones.push({
      id: `${isDemand ? 'D' : 'S'}-${i}`,
      kind: isDemand ? 'DEMAND' : 'SUPPLY',
      low,
      high,
      midpoint: mid,
      strength,
      status,
      impulseAtrRatio: round2(impulse / atr),
      originTime: base.time,
      expectedReaction:
        status === 'MITIGATED'
          ? 'BREAKOUT_WATCH'
          : isDemand
          ? 'REJECTION_UP'
          : 'REJECTION_DOWN',
    });
  }
  return zones
    .filter((z) => z.status !== 'MITIGATED')
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 6);
}

function analyzeLiquidity(
  candles: OHLCV[],
  highs: { idx: number; price: number }[],
  lows: { idx: number; price: number }[],
  atr: number,
  tf: PredictiveTimeframe
): LiquidityAnalysis {
  const cur = candles[candles.length - 1];
  const eqTol = Math.max(cur.close * 0.004, atr * 0.3);
  const equalHighs: { price: number; touches: number }[] = [];
  const equalLows: { price: number; touches: number }[] = [];

  for (let i = Math.max(0, highs.length - 12); i < highs.length; i++) {
    for (let j = i + 1; j < highs.length; j++) {
      if (Math.abs(highs[i].price - highs[j].price) <= eqTol) {
        const p = roundPrice((highs[i].price + highs[j].price) / 2);
        const existing = equalHighs.find((e) => Math.abs(e.price - p) <= eqTol);
        if (existing) existing.touches++;
        else equalHighs.push({ price: p, touches: 2 });
      }
    }
  }
  for (let i = Math.max(0, lows.length - 12); i < lows.length; i++) {
    for (let j = i + 1; j < lows.length; j++) {
      if (Math.abs(lows[i].price - lows[j].price) <= eqTol) {
        const p = roundPrice((lows[i].price + lows[j].price) / 2);
        const existing = equalLows.find((e) => Math.abs(e.price - p) <= eqTol);
        if (existing) existing.touches++;
        else equalLows.push({ price: p, touches: 2 });
      }
    }
  }

  // Previous day / week highs & lows
  let prevDayHigh: number | null = null;
  let prevDayLow: number | null = null;
  let prevWeekHigh: number | null = null;
  let prevWeekLow: number | null = null;
  if (tf === '1d' && candles.length >= 6) {
    prevDayHigh = roundPrice(candles[candles.length - 2].high);
    prevDayLow = roundPrice(candles[candles.length - 2].low);
    const wk = candles.slice(-7, -1);
    prevWeekHigh = roundPrice(Math.max(...wk.map((b) => b.high)));
    prevWeekLow = roundPrice(Math.min(...wk.map((b) => b.low)));
  } else if (candles.length >= 20) {
    const daySpan = tf === '5m' ? 78 : tf === '15m' ? 26 : tf === '30m' ? 13 : tf === '1h' ? 7 : 2;
    const prevSlice = candles.slice(-Math.min(candles.length - 1, daySpan * 2), -Math.min(candles.length - 1, daySpan));
    if (prevSlice.length > 0) {
      prevDayHigh = roundPrice(Math.max(...prevSlice.map((b) => b.high)));
      prevDayLow = roundPrice(Math.min(...prevSlice.map((b) => b.low)));
    }
    const wkSlice = candles.slice(-Math.min(candles.length - 1, daySpan * 5), -1);
    if (wkSlice.length > 0) {
      prevWeekHigh = roundPrice(Math.max(...wkSlice.map((b) => b.high)));
      prevWeekLow = roundPrice(Math.min(...wkSlice.map((b) => b.low)));
    }
  }

  // Recent liquidity sweeps & failed breakouts (last 12 bars)
  const recentSweeps: LiquidityAnalysis['recentSweeps'] = [];
  const failedBreakouts: LiquidityAnalysis['failedBreakouts'] = [];
  const priorStart = Math.max(0, candles.length - 35);
  const priorEnd = Math.max(priorStart + 5, candles.length - 12);
  if (priorEnd < candles.length) {
    const refHigh = Math.max(...candles.slice(priorStart, priorEnd).map((b) => b.high));
    const refLow = Math.min(...candles.slice(priorStart, priorEnd).map((b) => b.low));
    for (let i = priorEnd; i < candles.length; i++) {
      const b = candles[i];
      const barsAgo = candles.length - 1 - i;
      if (b.high > refHigh && b.close < refHigh) {
        recentSweeps.push({ type: 'BEARISH_SWEEP', level: roundPrice(refHigh), barsAgo });
        failedBreakouts.push({ type: 'FAILED_UP', level: roundPrice(refHigh), barsAgo });
      }
      if (b.low < refLow && b.close > refLow) {
        recentSweeps.push({ type: 'BULLISH_SWEEP', level: roundPrice(refLow), barsAgo });
        failedBreakouts.push({ type: 'FAILED_DOWN', level: roundPrice(refLow), barsAgo });
      }
    }
  }

  const stopClusters: LiquidityAnalysis['stopClusters'] = [];
  for (const eq of equalHighs.slice(0, 2)) {
    stopClusters.push({ side: 'BUY_STOPS', price: roundPrice(eq.price + atr * 0.15), note: `Above EQH (${eq.touches} touches)` });
  }
  for (const eq of equalLows.slice(0, 2)) {
    stopClusters.push({ side: 'SELL_STOPS', price: roundPrice(eq.price - atr * 0.15), note: `Below EQL (${eq.touches} touches)` });
  }
  if (prevWeekHigh && prevWeekHigh > cur.close) {
    stopClusters.push({ side: 'BUY_STOPS', price: prevWeekHigh, note: 'Previous week high liquidity' });
  }
  if (prevWeekLow && prevWeekLow < cur.close) {
    stopClusters.push({ side: 'SELL_STOPS', price: prevWeekLow, note: 'Previous week low liquidity' });
  }

  const upsideTarget =
    equalHighs.find((e) => e.price > cur.close)?.price ??
    (prevWeekHigh && prevWeekHigh > cur.close ? prevWeekHigh : null);
  const primaryTargetLabel = upsideTarget
    ? equalHighs.some((e) => e.price === upsideTarget)
      ? 'Equal Highs Liquidity Pool'
      : 'Previous Week High'
    : null;

  return {
    equalHighs: equalHighs.slice(0, 3),
    equalLows: equalLows.slice(0, 3),
    prevDayHigh,
    prevDayLow,
    prevWeekHigh,
    prevWeekLow,
    recentSweeps: recentSweeps.slice(-4),
    failedBreakouts: failedBreakouts.slice(-4),
    stopClusters: stopClusters.slice(0, 5),
    primaryTargetPrice: upsideTarget,
    primaryTargetLabel,
  };
}

function analyzePriceAction(candles: OHLCV[], series: IndicatorSeries): PriceActionSummary {
  const n = candles.length;
  const cur = candles[n - 1];
  const prev = candles[n - 2];
  const patterns: string[] = [];
  const body = Math.abs(cur.close - cur.open);
  const range = Math.max(cur.high - cur.low, 1e-8);
  const upperWick = cur.high - Math.max(cur.open, cur.close);
  const lowerWick = Math.min(cur.open, cur.close) - cur.low;
  const prevBody = Math.abs(prev.close - prev.open);

  if (cur.close > cur.open && prev.close < prev.open && cur.close >= prev.open && cur.open <= prev.close && body > prevBody * 0.9) {
    patterns.push('Bullish Engulfing');
  }
  if (cur.close < cur.open && prev.close > prev.open && cur.open >= prev.close && cur.close <= prev.open && body > prevBody * 0.9) {
    patterns.push('Bearish Engulfing');
  }
  if (lowerWick >= body * 2.0 && lowerWick >= range * 0.55) {
    patterns.push('Bullish Pin Bar / Demand Rejection');
  }
  if (upperWick >= body * 2.0 && upperWick >= range * 0.55) {
    patterns.push('Bearish Pin Bar / Supply Rejection');
  }
  if (range > series.atr14[n - 1] * 1.6 && body / range >= 0.7) {
    patterns.push(cur.close > cur.open ? 'Bullish Expansion Candle' : 'Bearish Expansion Candle');
  }

  // Consolidation / Breakout / Retest
  const bbWidth = (series.bbUpper[n - 1] - series.bbLower[n - 1]) / Math.max(series.bbMid[n - 1], 1e-6);
  const prevBbWidths = [];
  for (let i = Math.max(20, n - 40); i < n - 1; i++) {
    prevBbWidths.push((series.bbUpper[i] - series.bbLower[i]) / Math.max(series.bbMid[i], 1e-6));
  }
  const squeeze = prevBbWidths.length >= 10 && bbWidth <= quantile(prevBbWidths, 0.25);
  const recentHigh = Math.max(...candles.slice(Math.max(0, n - 21), n - 1).map((b) => b.high));
  const recentLow = Math.min(...candles.slice(Math.max(0, n - 21), n - 1).map((b) => b.low));

  const consolidationBreakout: PriceActionSummary['consolidationBreakout'] =
    cur.close > recentHigh
      ? 'UP'
      : cur.close < recentLow
      ? 'DOWN'
      : squeeze
      ? 'SQUEEZE'
      : 'NONE';

  const priorHigh20 = Math.max(...candles.slice(Math.max(0, n - 25), Math.max(1, n - 5)).map((b) => b.high));
  const priorLow20 = Math.min(...candles.slice(Math.max(0, n - 25), Math.max(1, n - 5)).map((b) => b.low));
  const breakoutRetest: PriceActionSummary['breakoutRetest'] =
    cur.low <= priorHigh20 * 1.012 && cur.close > priorHigh20 && prev.close > priorHigh20
      ? 'BULLISH_RETEST'
      : cur.high >= priorLow20 * 0.988 && cur.close < priorLow20 && prev.close < priorLow20
      ? 'BEARISH_RETEST'
      : 'NONE';

  const hNow = series.macdHist[n - 1];
  const hPrev = series.macdHist[Math.max(0, n - 3)];
  const momentumShift: PriceActionSummary['momentumShift'] =
    hNow > 0 && hNow > hPrev * 1.08
      ? 'ACCELERATING_UP'
      : hNow < 0 && hNow < hPrev * 1.08
      ? 'ACCELERATING_DOWN'
      : Math.abs(hNow) < Math.abs(hPrev) * 0.7
      ? 'FADING'
      : 'STEADY';

  return { patterns, breakoutRetest, consolidationBreakout, momentumShift };
}

function buildFeatureVector(candles: OHLCV[], s: IndicatorSeries, idx: number): number[] {
  const c = candles[idx].close;
  const atr = Math.max(s.atr14[idx], c * 0.005);
  const ret5 = idx >= 5 ? (c - candles[idx - 5].close) / candles[idx - 5].close : 0;
  const ret20 = idx >= 20 ? (c - candles[idx - 20].close) / candles[idx - 20].close : ret5;
  const d20 = (c - s.ema20[idx]) / atr;
  const d50 = (c - s.ema50[idx]) / atr;
  const rsiN = (s.rsi14[idx] - 50) / 25;
  const rv = Math.log(clamp(s.relVol[idx], 0.25, 5));
  const atrPct = atr / c;
  const prevAtrPct = idx >= 20 ? s.atr14[idx - 20] / Math.max(candles[idx - 20].close, 1e-6) : atrPct;
  const atrRatio = clamp(atrPct / Math.max(prevAtrPct, 1e-6) - 1, -1, 2);
  const rng = Math.max(candles[idx].high - candles[idx].low, 1e-8);
  const bodyPos = (c - candles[idx].low) / rng - 0.5;
  const slope = (s.ema20[idx] - s.ema20[Math.max(0, idx - 5)]) / atr;
  return [
    clamp(ret5 * 10, -4, 4),
    clamp(ret20 * 5, -4, 4),
    clamp(d20, -4, 4),
    clamp(d50, -4, 4),
    clamp(rsiN, -2.5, 2.5),
    clamp(rv, -1.5, 2),
    clamp(atrRatio, -1.5, 2),
    clamp(bodyPos * 2, -1.2, 1.2),
    clamp(slope, -3, 3),
  ];
}

/* --------------------- Historical Pattern Matching ------------------------ */

function runHistoricalPatternMatcher(
  candles: OHLCV[],
  series: IndicatorSeries,
  horizonBars: number,
  tp1Pct: number,
  tp2Pct: number,
  tp3Pct: number,
  slPct: number,
  directionSign: 1 | -1,
  tf: PredictiveTimeframe
): HistoricalPatternSummary {
  const curIdx = candles.length - 1;
  const curFeat = buildFeatureVector(candles, series, curIdx);
  const weights = [1.2, 1.4, 1.1, 1.0, 0.9, 0.8, 0.7, 0.5, 1.0];
  const minIdx = 25;
  const maxIdx = curIdx - horizonBars - 1; // strictly realized before current bar!

  if (maxIdx <= minIdx + 8) {
    return {
      sampleCount: 0,
      matchedCount: 0,
      horizonBars,
      tp1ReachRatePct: 0,
      tp2ReachRatePct: 0,
      tp3ReachRatePct: 0,
      avgMfePct: 0,
      avgMaePct: 0,
      medianTimeToTp1Bars: null,
      medianTimeToTp1Label: null,
      avgForwardReturnPct: 0,
      recencyWeightedBias: 'NEUTRAL',
      topMatches: [],
    };
  }

  interface MatchRow {
    idx: number;
    sim: number;
    recencyW: number;
    fwdPct: number;
    mfePct: number;
    maePct: number;
    hit1: boolean;
    hit2: boolean;
    hit3: boolean;
    barsTo1: number | null;
  }

  const rows: MatchRow[] = [];
  for (let t = minIdx; t <= maxIdx; t++) {
    const f = buildFeatureVector(candles, series, t);
    let dist2 = 0;
    for (let k = 0; k < f.length; k++) {
      const diff = f[k] - curFeat[k];
      dist2 += weights[k] * diff * diff;
    }
    const sim = Math.exp(-dist2 / 14);
    const age = curIdx - t;
    const recencyW = Math.exp(-age / Math.max(80, candles.length * 0.65));

    const entry = candles[t].close;
    let mfe = 0;
    let mae = 0;
    let hit1 = false;
    let hit2 = false;
    let hit3 = false;
    let hitSl = false;
    let barsTo1: number | null = null;
    for (let j = 1; j <= horizonBars; j++) {
      const b = candles[t + j];
      const fav = directionSign === 1 ? ((b.high - entry) / entry) * 100 : ((entry - b.low) / entry) * 100;
      const adv = directionSign === 1 ? ((entry - b.low) / entry) * 100 : ((b.high - entry) / entry) * 100;
      if (fav > mfe) mfe = fav;
      if (adv > mae) mae = adv;
      if (!hitSl && adv >= slPct && !hit1) hitSl = true;
      if (!hitSl) {
        if (!hit1 && fav >= tp1Pct) {
          hit1 = true;
          barsTo1 = j;
        }
        if (!hit2 && fav >= tp2Pct) hit2 = true;
        if (!hit3 && fav >= tp3Pct) hit3 = true;
      }
    }
    const fwdPct = directionSign * (((candles[t + horizonBars].close - entry) / entry) * 100);
    rows.push({ idx: t, sim, recencyW, fwdPct, mfePct: mfe, maePct: mae, hit1, hit2, hit3, barsTo1 });
  }

  rows.sort((a, b) => b.sim * (0.65 + 0.35 * b.recencyW) - a.sim * (0.65 + 0.35 * a.recencyW));
  const topN = Math.min(rows.length, Math.max(12, Math.min(40, Math.round(rows.length * 0.25))));
  const matched = rows.slice(0, topN);

  let wSum = 0;
  let wFwd = 0;
  let wMfe = 0;
  let wMae = 0;
  let wH1 = 0;
  let wH2 = 0;
  let wH3 = 0;
  const hitTimes: number[] = [];
  for (const m of matched) {
    const w = Math.max(0.05, m.sim * (0.5 + 0.5 * m.recencyW));
    wSum += w;
    wFwd += w * m.fwdPct;
    wMfe += w * m.mfePct;
    wMae += w * m.maePct;
    if (m.hit1) {
      wH1 += w;
      if (m.barsTo1 !== null) hitTimes.push(m.barsTo1);
    }
    if (m.hit2) wH2 += w;
    if (m.hit3) wH3 += w;
  }

  const avgFwd = wSum > 0 ? wFwd / wSum : 0;
  const medBars = hitTimes.length > 0 ? Math.round(quantile(hitTimes, 0.5)) : null;
  const topExamples: HistoricalPatternExample[] = matched.slice(0, 6).map((m) => ({
    time: candles[m.idx].time,
    similarityPct: round2(clamp(m.sim * 100, 10, 99)),
    forwardReturnPct: round2(m.fwdPct),
    mfePct: round2(m.mfePct),
    maePct: round2(m.maePct),
    reachedTp1: m.hit1,
  }));

  return {
    sampleCount: rows.length,
    matchedCount: matched.length,
    horizonBars,
    tp1ReachRatePct: round2(wSum > 0 ? (wH1 / wSum) * 100 : 0),
    tp2ReachRatePct: round2(wSum > 0 ? (wH2 / wSum) * 100 : 0),
    tp3ReachRatePct: round2(wSum > 0 ? (wH3 / wSum) * 100 : 0),
    avgMfePct: round2(wSum > 0 ? wMfe / wSum : 0),
    avgMaePct: round2(wSum > 0 ? wMae / wSum : 0),
    medianTimeToTp1Bars: medBars,
    medianTimeToTp1Label: formatBarsAsTime(medBars, tf),
    avgForwardReturnPct: round2(avgFwd),
    recencyWeightedBias:
      avgFwd > 0.35 ? (directionSign === 1 ? 'BULLISH' : 'BEARISH') : avgFwd < -0.35 ? (directionSign === 1 ? 'BEARISH' : 'BULLISH') : 'NEUTRAL',
    topMatches: topExamples,
  };
}

/* --------------- Chronological ML Suite (XGB / LGB / RF) ------------------ */

interface Stump {
  feat: number;
  thresh: number;
  leftVal: number;
  rightVal: number;
}

/** Regularized Newton-boosted decision stumps (XGBoost-style binary classifier) */
function fitXgboostStumps(X: number[][], y: number[], rounds = 10, lambda = 10, lr = 0.28): { baseLogit: number; stumps: Stump[] } {
  const n = X.length;
  if (n < 12) return { baseLogit: 0, stumps: [] };
  const p0 = clamp(mean(y), 0.05, 0.95);
  const baseLogit = logit(p0);
  const F = new Array<number>(n).fill(baseLogit);
  const stumps: Stump[] = [];
  const d = X[0].length;

  for (let r = 0; r < rounds; r++) {
    const g = new Array<number>(n);
    const h = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(F[i]);
      g[i] = p - y[i];
      h[i] = Math.max(0.02, p * (1 - p));
    }
    let bestGain = 0.02;
    let bestStump: Stump | null = null;
    for (let f = 0; f < d; f++) {
      const vals = X.map((row) => row[f]);
      for (const q of [0.25, 0.5, 0.75]) {
        const th = quantile(vals, q);
        let gl = 0, hl = 0, gr = 0, hr = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][f] <= th) { gl += g[i]; hl += h[i]; }
          else { gr += g[i]; hr += h[i]; }
        }
        const gain = (gl * gl) / (hl + lambda) + (gr * gr) / (hr + lambda) - ((gl + gr) * (gl + gr)) / (hl + hr + lambda);
        if (gain > bestGain) {
          bestGain = gain;
          bestStump = {
            feat: f,
            thresh: th,
            leftVal: clamp(-gl / (hl + lambda), -1.8, 1.8),
            rightVal: clamp(-gr / (hr + lambda), -1.8, 1.8),
          };
        }
      }
    }
    if (!bestStump) break;
    stumps.push(bestStump);
    for (let i = 0; i < n; i++) {
      F[i] += lr * (X[i][bestStump.feat] <= bestStump.thresh ? bestStump.leftVal : bestStump.rightVal);
    }
  }
  return { baseLogit, stumps };
}

function predictXgboost(model: { baseLogit: number; stumps: Stump[] }, x: number[], lr = 0.28): number {
  let z = model.baseLogit;
  for (const s of model.stumps) {
    z += lr * (x[s.feat] <= s.thresh ? s.leftVal : s.rightVal);
  }
  return sigmoid(z);
}

/** Histogram-binned leafwise residual booster (LightGBM-style regressor) */
function fitHistogramBooster(X: number[][], y: number[], rounds = 8, lambda = 8, lr = 0.3): { base: number; stumps: Stump[] } {
  const n = X.length;
  if (n < 12) return { base: mean(y), stumps: [] };
  const base = mean(y);
  const pred = new Array<number>(n).fill(base);
  const stumps: Stump[] = [];
  const d = X[0].length;
  const binQs = [0.16, 0.33, 0.5, 0.67, 0.84];

  for (let r = 0; r < rounds; r++) {
    const res = y.map((yi, i) => yi - pred[i]);
    let bestScore = 1e-4;
    let bestStump: Stump | null = null;
    for (let f = 0; f < d; f++) {
      const vals = X.map((row) => row[f]);
      for (const q of binQs) {
        const th = quantile(vals, q);
        let sl = 0, nl = 0, sr = 0, nr = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][f] <= th) { sl += res[i]; nl++; }
          else { sr += res[i]; nr++; }
        }
        if (nl < 3 || nr < 3) continue;
        const score = (sl * sl) / (nl + lambda) + (sr * sr) / (nr + lambda);
        if (score > bestScore) {
          bestScore = score;
          bestStump = {
            feat: f,
            thresh: th,
            leftVal: sl / (nl + lambda),
            rightVal: sr / (nr + lambda),
          };
        }
      }
    }
    if (!bestStump) break;
    stumps.push(bestStump);
    for (let i = 0; i < n; i++) {
      pred[i] += lr * (X[i][bestStump.feat] <= bestStump.thresh ? bestStump.leftVal : bestStump.rightVal);
    }
  }
  return { base, stumps };
}

function predictHistogramBooster(model: { base: number; stumps: Stump[] }, x: number[], lr = 0.3): number {
  let out = model.base;
  for (const s of model.stumps) {
    out += lr * (x[s.feat] <= s.thresh ? s.leftVal : s.rightVal);
  }
  return out;
}

/** Bagged feature-subsampled regression trees (Random Forest depth-1/2 ensemble) */
function predictRandomForestDistribution(
  X: number[][],
  y: number[],
  xQuery: number[],
  seed: number,
  trees = 24
): { mean: number; q10: number; q25: number; q50: number; q75: number; q90: number } {
  const n = X.length;
  if (n < 12) {
    const q10 = quantile(y, 0.1);
    const q25 = quantile(y, 0.25);
    const q50 = quantile(y, 0.5);
    const q75 = quantile(y, 0.75);
    const q90 = quantile(y, 0.9);
    return { mean: mean(y), q10, q25, q50, q75, q90 };
  }
  const rng = createRng(seed);
  const d = X[0].length;
  const preds: number[] = [];
  for (let t = 0; t < trees; t++) {
    const idxs: number[] = [];
    for (let i = 0; i < n; i++) idxs.push(Math.floor(rng() * n));
    const fTry = [
      Math.floor(rng() * d),
      Math.floor(rng() * d),
      Math.floor(rng() * d),
    ];
    let bestErr = Infinity;
    let bestF = fTry[0];
    let bestTh = 0;
    let bestL = mean(idxs.map((i) => y[i]));
    let bestR = bestL;
    for (const f of fTry) {
      const vals = idxs.map((i) => X[i][f]);
      const th = quantile(vals, 0.3 + rng() * 0.4);
      let sl = 0, nl = 0, sr = 0, nr = 0;
      for (const i of idxs) {
        if (X[i][f] <= th) { sl += y[i]; nl++; }
        else { sr += y[i]; nr++; }
      }
      if (nl < 2 || nr < 2) continue;
      const ml = sl / nl;
      const mr = sr / nr;
      let err = 0;
      for (const i of idxs) {
        const p = X[i][f] <= th ? ml : mr;
        const diff = y[i] - p;
        err += diff * diff;
      }
      if (err < bestErr) {
        bestErr = err;
        bestF = f;
        bestTh = th;
        bestL = ml;
        bestR = mr;
      }
    }
    preds.push(xQuery[bestF] <= bestTh ? bestL : bestR);
  }
  // Combine forest leaf means with empirical residual spread for calibrated quantiles
  const rfMean = mean(preds);
  const residuals = y.map((yi) => yi - mean(y));
  return {
    mean: rfMean,
    q10: rfMean + quantile(residuals, 0.1),
    q25: rfMean + quantile(residuals, 0.25),
    q50: rfMean + quantile(residuals, 0.5),
    q75: rfMean + quantile(residuals, 0.75),
    q90: rfMean + quantile(residuals, 0.9),
  };
}

function trainAndPredictMlModels(
  candles: OHLCV[],
  series: IndicatorSeries,
  horizonBars: number,
  tp1Pct: number,
  tp2Pct: number,
  tp3Pct: number,
  slPct: number,
  directionSign: 1 | -1
): MlDistributionOutput {
  const curIdx = candles.length - 1;
  const maxSampleIdx = curIdx - horizonBars - 1;
  const startIdx = 25;

  const X: number[][] = [];
  const yRet: number[] = [];
  const yMfe: number[] = [];
  const yMae: number[] = [];
  const yTp1: number[] = [];
  const yTp2: number[] = [];
  const yTp3: number[] = [];
  const ySl: number[] = [];

  for (let t = startIdx; t <= maxSampleIdx; t++) {
    const entry = candles[t].close;
    let mfe = 0;
    let mae = 0;
    let first1: 'TP' | 'SL' | 'NONE' = 'NONE';
    let first2: 'TP' | 'SL' | 'NONE' = 'NONE';
    let first3: 'TP' | 'SL' | 'NONE' = 'NONE';
    for (let j = 1; j <= horizonBars; j++) {
      const b = candles[t + j];
      const fav = directionSign === 1 ? ((b.high - entry) / entry) * 100 : ((entry - b.low) / entry) * 100;
      const adv = directionSign === 1 ? ((entry - b.low) / entry) * 100 : ((b.high - entry) / entry) * 100;
      if (fav > mfe) mfe = fav;
      if (adv > mae) mae = adv;
      // Conservative ordering: if both hit in same bar, do NOT credit favorable TP
      const slHit = adv >= slPct;
      if (first1 === 'NONE') {
        if (slHit) first1 = 'SL';
        else if (fav >= tp1Pct) first1 = 'TP';
      }
      if (first2 === 'NONE') {
        if (slHit) first2 = 'SL';
        else if (fav >= tp2Pct) first2 = 'TP';
      }
      if (first3 === 'NONE') {
        if (slHit) first3 = 'SL';
        else if (fav >= tp3Pct) first3 = 'TP';
      }
    }
    X.push(buildFeatureVector(candles, series, t));
    yRet.push(directionSign * (((candles[t + horizonBars].close - entry) / entry) * 100));
    yMfe.push(mfe);
    yMae.push(mae);
    yTp1.push(first1 === 'TP' ? 1 : 0);
    yTp2.push(first2 === 'TP' ? 1 : 0);
    yTp3.push(first3 === 'TP' ? 1 : 0);
    ySl.push(first1 === 'SL' ? 1 : 0);
  }

  const total = X.length;
  const lstmItem: MlModelStatusItem = {
    name: 'LSTM Sequence Network',
    mode: 'EXTERNAL_BACKEND_REQUIRED',
    oosSamples: 0,
    brierScore: null,
    maePct: null,
    statusNote: 'Requires dedicated Python/PyTorch GPU training service; not simulated in Node.',
  };

  if (total < 30) {
    const q10 = quantile(yRet, 0.1);
    const q25 = quantile(yRet, 0.25);
    const q50 = quantile(yRet, 0.5);
    const q75 = quantile(yRet, 0.75);
    const q90 = quantile(yRet, 0.9);
    return {
      trained: false,
      trainSamples: total,
      valSamples: 0,
      testSamples: 0,
      expectedClosePct: round2(mean(yRet)),
      expectedMfePct: round2(mean(yMfe)),
      expectedMaePct: round2(mean(yMae)),
      q10Pct: round2(q10),
      q25Pct: round2(q25),
      q50Pct: round2(q50),
      q75Pct: round2(q75),
      q90Pct: round2(q90),
      probTp1BeforeSl: round2(total > 0 ? mean(yTp1) * 100 : 35),
      probTp2BeforeSl: round2(total > 0 ? mean(yTp2) * 100 : 18),
      probTp3BeforeSl: round2(total > 0 ? mean(yTp3) * 100 : 9),
      probSlFirst: round2(total > 0 ? mean(ySl) * 100 : 40),
      calibratedBrierScore: null,
      rawBrierScore: null,
      calibrationNote: 'Insufficient chronological samples (<30) for full Train/Val/Test ML split.',
      models: [
        { name: 'XGBoost-Style GBDT', mode: 'LIVE_TRAINED', oosSamples: 0, brierScore: null, maePct: null, statusNote: 'Needs >= 30 historical setups.' },
        { name: 'LightGBM-Style Histogram', mode: 'LIVE_TRAINED', oosSamples: 0, brierScore: null, maePct: null, statusNote: 'Needs >= 30 historical setups.' },
        { name: 'Random Forest', mode: 'LIVE_TRAINED', oosSamples: 0, brierScore: null, maePct: null, statusNote: 'Needs >= 30 historical setups.' },
        lstmItem,
      ],
    };
  }

  // Purged chronological 60% train / 20% val / 20% OOS test
  const embargo = Math.min(3, Math.floor(horizonBars * 0.25));
  const trainEnd = Math.floor(total * 0.6);
  const valStart = Math.min(total - 1, trainEnd + embargo);
  const valEnd = Math.floor(total * 0.8);
  const testStart = Math.min(total - 1, valEnd + embargo);

  const Xtr = X.slice(0, trainEnd);
  const Xval = X.slice(valStart, valEnd);
  const Xte = X.slice(testStart);

  const tp1Model = fitXgboostStumps(Xtr, yTp1.slice(0, trainEnd));
  const tp2Model = fitXgboostStumps(Xtr, yTp2.slice(0, trainEnd));
  const tp3Model = fitXgboostStumps(Xtr, yTp3.slice(0, trainEnd));
  const slModel = fitXgboostStumps(Xtr, ySl.slice(0, trainEnd));

  const retModel = fitHistogramBooster(Xtr, yRet.slice(0, trainEnd));
  const mfeModel = fitHistogramBooster(Xtr, yMfe.slice(0, trainEnd));
  const maeModel = fitHistogramBooster(Xtr, yMae.slice(0, trainEnd));

  // Validation shrinkage calibration against base rate to avoid overconfident probabilities
  const baseRateTp1 = clamp(mean(yTp1.slice(0, valEnd)), 0.04, 0.96);
  let bestShrink = 0.65;
  let bestValBrier = Infinity;
  if (Xval.length >= 6) {
    for (const s of [0.25, 0.45, 0.65, 0.85, 1.0]) {
      let bSum = 0;
      for (let i = 0; i < Xval.length; i++) {
        const raw = predictXgboost(tp1Model, Xval[i]);
        const cal = baseRateTp1 + s * (raw - baseRateTp1);
        const y = yTp1[valStart + i];
        bSum += (cal - y) * (cal - y);
      }
      const b = bSum / Xval.length;
      if (b < bestValBrier) {
        bestValBrier = b;
        bestShrink = s;
      }
    }
  }

  // OOS Test evaluation
  let rawBrierSum = 0;
  let calBrierSum = 0;
  let lgbMaeSum = 0;
  for (let i = 0; i < Xte.length; i++) {
    const raw = predictXgboost(tp1Model, Xte[i]);
    const cal = clamp(baseRateTp1 + bestShrink * (raw - baseRateTp1), 0.02, 0.98);
    const yt = yTp1[testStart + i];
    rawBrierSum += (raw - yt) * (raw - yt);
    calBrierSum += (cal - yt) * (cal - yt);
    lgbMaeSum += Math.abs(predictHistogramBooster(retModel, Xte[i]) - yRet[testStart + i]);
  }
  const rawBrier = Xte.length > 0 ? round2(rawBrierSum / Xte.length) : null;
  const calBrier = Xte.length > 0 ? round2(calBrierSum / Xte.length) : null;
  const lgbMae = Xte.length > 0 ? round2(lgbMaeSum / Xte.length) : null;

  // Refit final inference models on Train+Val (leaving OOS metrics strictly untouched)
  const Xfit = X.slice(0, valEnd);
  const fTp1 = fitXgboostStumps(Xfit, yTp1.slice(0, valEnd));
  const fTp2 = fitXgboostStumps(Xfit, yTp2.slice(0, valEnd));
  const fTp3 = fitXgboostStumps(Xfit, yTp3.slice(0, valEnd));
  const fSl = fitXgboostStumps(Xfit, ySl.slice(0, valEnd));
  const fRet = fitHistogramBooster(Xfit, yRet.slice(0, valEnd));
  const fMfe = fitHistogramBooster(Xfit, yMfe.slice(0, valEnd));
  const fMae = fitHistogramBooster(Xfit, yMae.slice(0, valEnd));

  const xCur = buildFeatureVector(candles, series, curIdx);
  const rfDist = predictRandomForestDistribution(Xfit, yRet.slice(0, valEnd), xCur, total * 37 + horizonBars);

  // RF OOS MAE
  let rfMaeSum = 0;
  for (let i = 0; i < Math.min(Xte.length, 25); i++) {
    const rfp = predictRandomForestDistribution(Xtr, yRet.slice(0, trainEnd), Xte[i], 101 + i, 12);
    rfMaeSum += Math.abs(rfp.mean - yRet[testStart + i]);
  }
  const rfMae = Xte.length > 0 ? round2(rfMaeSum / Math.min(Xte.length, 25)) : null;

  const calProb = (raw: number, base: number) => clamp(base + bestShrink * (raw - base), 0.03, 0.92);
  let p1 = calProb(predictXgboost(fTp1, xCur), mean(yTp1.slice(0, valEnd)));
  let p2 = Math.min(p1 * 0.92, calProb(predictXgboost(fTp2, xCur), mean(yTp2.slice(0, valEnd))));
  let p3 = Math.min(p2 * 0.9, calProb(predictXgboost(fTp3, xCur), mean(yTp3.slice(0, valEnd))));
  const pSl = calProb(predictXgboost(fSl, xCur), mean(ySl.slice(0, valEnd)));

  const expClose = 0.55 * predictHistogramBooster(fRet, xCur) + 0.45 * rfDist.mean;
  const expMfe = Math.max(0.25, predictHistogramBooster(fMfe, xCur));
  const expMae = Math.max(0.25, predictHistogramBooster(fMae, xCur));

  return {
    trained: true,
    trainSamples: Xtr.length,
    valSamples: Xval.length,
    testSamples: Xte.length,
    expectedClosePct: round2(expClose),
    expectedMfePct: round2(expMfe),
    expectedMaePct: round2(expMae),
    q10Pct: round2(rfDist.q10),
    q25Pct: round2(rfDist.q25),
    q50Pct: round2(rfDist.q50),
    q75Pct: round2(rfDist.q75),
    q90Pct: round2(rfDist.q90),
    probTp1BeforeSl: round2(p1 * 100),
    probTp2BeforeSl: round2(p2 * 100),
    probTp3BeforeSl: round2(p3 * 100),
    probSlFirst: round2(pSl * 100),
    calibratedBrierScore: calBrier,
    rawBrierScore: rawBrier,
    calibrationNote: `Chronological 60/20/20 split with ${embargo}-bar embargo; validation shrinkage factor ${bestShrink.toFixed(2)}.`,
    models: [
      {
        name: 'XGBoost-Style GBDT',
        mode: 'LIVE_TRAINED',
        oosSamples: Xte.length,
        brierScore: calBrier,
        maePct: null,
        statusNote: 'Trained live on server for TP1/TP2/TP3/SL first-touch probabilities.',
      },
      {
        name: 'LightGBM-Style Histogram',
        mode: 'LIVE_TRAINED',
        oosSamples: Xte.length,
        brierScore: null,
        maePct: lgbMae,
        statusNote: 'Quantile-binned residual booster for close return, MFE & MAE.',
      },
      {
        name: 'Random Forest',
        mode: 'LIVE_TRAINED',
        oosSamples: Xte.length,
        brierScore: null,
        maePct: rfMae,
        statusNote: '24-tree bagged ensemble for Q10–Q90 return distribution.',
      },
      lstmItem,
    ],
  };
}

/* --------------------- Ambiguity-Safe Backtest Engine --------------------- */

function runPredictiveBacktest(
  candles: OHLCV[],
  series: IndicatorSeries,
  tf: PredictiveTimeframe,
  tp1Pct: number,
  tp2Pct: number,
  tp3Pct: number,
  slPct: number,
  intradayCandles?: OHLCV[]
): PredictiveBacktestSummary {
  const horizonBars = tfHorizonBars(tf);
  const start = 40;
  const end = candles.length - horizonBars - 1;
  if (end <= start + 5) {
    return {
      totalSetups: 0,
      tp1HitRatePct: 0,
      tp2HitRatePct: 0,
      tp3HitRatePct: 0,
      invalidationFirstRatePct: 0,
      ambiguousCount: 0,
      ambiguousPct: 0,
      intradayResolvedCount: 0,
      avgTimeToTp1Label: null,
      avgTimeToTp2Label: null,
      avgTimeToTp3Label: null,
      avgMfePct: 0,
      avgMaePct: 0,
      avgForecastErrorPct: 0,
      brierScore: null,
      directionalAccuracyPct: 0,
      directionalSamples: 0,
      directionalCorrect: 0,
      calibrationBuckets: [],
      byCondition: [],
      byTimeframe: [],
      dataNote: 'Insufficient bars for chronological target backtest.',
    };
  }

  // Group intraday bars by UTC day for intrabar order resolution on daily backtests
  const intradayByDay = new Map<string, OHLCV[]>();
  if (tf === '1d' && Array.isArray(intradayCandles) && intradayCandles.length > 0) {
    for (const ib of intradayCandles) {
      const dayKey = new Date(ib.time).toISOString().slice(0, 10);
      const list = intradayByDay.get(dayKey);
      if (list) list.push(ib);
      else intradayByDay.set(dayKey, [ib]);
    }
  }

  // Keep evaluation windows non-overlapping where possible. This reduces
  // dependence between adjacent observations and makes the sample count clearer.
  const step = Math.max(horizonBars, Math.floor((end - start) / 100));
  const latestIdx = candles.length - 1;
  const latestPrice = Math.max(candles[latestIdx].close, 1e-8);
  const latestAtrPct = Math.max(
    0.05,
    (series.atr14[latestIdx] / latestPrice) * 100
  );
  let total = 0;
  let tp1Hits = 0;
  let tp2Hits = 0;
  let tp3Hits = 0;
  let slFirst = 0;
  let ambiguous = 0;
  let intradayResolved = 0;
  const t1Times: number[] = [];
  const t2Times: number[] = [];
  const t3Times: number[] = [];
  const mfes: number[] = [];
  const maes: number[] = [];
  const errors: number[] = [];
  // No probability is inferred from TP/SL distances. A Brier score is only
  // reported when genuine out-of-sample probabilities are available.
  let directionalSamples = 0;
  let directionalCorrect = 0;
  const condMap = new Map<string, { n: number; h1: number; err: number }>();

  for (let i = start; i <= end; i += step) {
    const entry = candles[i].close;
    const isBull = series.ema20[i] >= series.ema50[i] && series.supertrendBull[i];
    const dir = isBull ? 1 : -1;
    const atrPct = (series.atr14[i] / entry) * 100;
    const cond =
      atrPct >= 4.0
        ? 'VOLATILE'
        : Math.abs(series.ema20[i] - series.ema50[i]) / Math.max(series.atr14[i], 1e-6) >= 0.9
        ? 'TRENDING'
        : 'RANGING';

    // Preserve the current target distances as ATR multiples, then scale each
    // historical setup using ATR known at that historical entry (no future ATR).
    const sampleAtrPct = Math.max(0.05, (series.atr14[i] / Math.max(entry, 1e-8)) * 100);
    const tp1SamplePct = clamp((tp1Pct / latestAtrPct) * sampleAtrPct, 0.2, 18);
    const tp2SamplePct = clamp((tp2Pct / latestAtrPct) * sampleAtrPct, 0.3, 32);
    const tp3SamplePct = clamp((tp3Pct / latestAtrPct) * sampleAtrPct, 0.4, 52);
    const slSamplePct = clamp((slPct / latestAtrPct) * sampleAtrPct, 0.2, 15);

    const pTp1 = dir === 1 ? entry * (1 + tp1SamplePct / 100) : entry * (1 - tp1SamplePct / 100);
    const pTp2 = dir === 1 ? entry * (1 + tp2SamplePct / 100) : entry * (1 - tp2SamplePct / 100);
    const pTp3 = dir === 1 ? entry * (1 + tp3SamplePct / 100) : entry * (1 - tp3SamplePct / 100);
    const pSl = dir === 1 ? entry * (1 - slSamplePct / 100) : entry * (1 + slSamplePct / 100);

    let hit1 = false, hit2 = false, hit3 = false, hitSl = false, isAmb = false;
    let mfe = 0, mae = 0;

    for (let j = 1; j <= horizonBars; j++) {
      const b = candles[i + j];
      const fav = dir === 1 ? ((b.high - entry) / entry) * 100 : ((entry - b.low) / entry) * 100;
      const adv = dir === 1 ? ((entry - b.low) / entry) * 100 : ((b.high - entry) / entry) * 100;
      if (fav > mfe) mfe = fav;
      if (adv > mae) mae = adv;

      const tSl = dir === 1 ? b.low <= pSl : b.high >= pSl;
      const t1 = dir === 1 ? b.high >= pTp1 : b.low <= pTp1;
      const t2 = dir === 1 ? b.high >= pTp2 : b.low <= pTp2;
      const t3 = dir === 1 ? b.high >= pTp3 : b.low <= pTp3;

      if (!hit1 && !hitSl && t1 && tSl) {
        // Try resolving with real intraday candles first
        const dayKey = new Date(b.time).toISOString().slice(0, 10);
        const dayBars = intradayByDay.get(dayKey);
        if (dayBars && dayBars.length > 0) {
          let resolved = false;
          for (const ib of dayBars) {
            const iSl = dir === 1 ? ib.low <= pSl : ib.high >= pSl;
            const i1 = dir === 1 ? ib.high >= pTp1 : ib.low <= pTp1;
            if (iSl && i1) break;
            if (iSl) { hitSl = true; resolved = true; intradayResolved++; break; }
            if (i1) { hit1 = true; t1Times.push(j); resolved = true; intradayResolved++; break; }
          }
          if (!resolved) {
            isAmb = true;
            break;
          }
        } else {
          isAmb = true;
          break;
        }
      } else {
        if (!hit1 && !hitSl && tSl) { hitSl = true; break; }
        if (!hit1 && !hitSl && t1) { hit1 = true; t1Times.push(j); }
        if (!hit2 && !hitSl && t2) { hit2 = true; t2Times.push(j); }
        if (!hit3 && !hitSl && t3) { hit3 = true; t3Times.push(j); }
      }
    }

    const realizedPct = dir * (((candles[i + horizonBars].close - entry) / entry) * 100);
    const estPct = clamp(tp1Pct * 0.55, 0.25, 25);
    const errPct = Math.abs(realizedPct - estPct);

    total++;
    if (isAmb) ambiguous++;
    else {
      if (hit1) tp1Hits++;
      if (hit2) tp2Hits++;
      if (hit3) tp3Hits++;
      if (hitSl && !hit1) slFirst++;
      // Directional outcome is evaluated separately from TP/SL outcome.
      if (Math.abs(realizedPct) >= 0.05) {
        directionalSamples++;
        if (realizedPct > 0) directionalCorrect++;
      }
    }
    mfes.push(mfe);
    maes.push(mae);
    errors.push(errPct);

    // Exclude unresolved same-candle TP/SL cases from condition-level rates.
    if (!isAmb) {
      const prevC = condMap.get(cond) || { n: 0, h1: 0, err: 0 };
      prevC.n++;
      if (hit1) prevC.h1++;
      prevC.err += errPct;
      condMap.set(cond, prevC);
    }
  }

  const nonAmb = Math.max(1, total - ambiguous);
  // This backtest does not replay the historical ML model's probability output.
  // Returning null is more honest than manufacturing probabilities from target distances.
  const brier: number | null = null;
  const calibrationBuckets: PredictiveCalibrationBucket[] = [];

  const byCondition: PredictiveConditionAccuracy[] = Array.from(condMap.entries()).map(([condition, v]) => ({
    condition,
    samples: v.n,
    tp1HitRatePct: round2((v.h1 / Math.max(1, v.n)) * 100),
    avgForecastErrorPct: round2(v.err / Math.max(1, v.n)),
  }));

  return {
    totalSetups: total,
    tp1HitRatePct: round2((tp1Hits / nonAmb) * 100),
    tp2HitRatePct: round2((tp2Hits / nonAmb) * 100),
    tp3HitRatePct: round2((tp3Hits / nonAmb) * 100),
    invalidationFirstRatePct: round2((slFirst / nonAmb) * 100),
    ambiguousCount: ambiguous,
    ambiguousPct: round2((ambiguous / Math.max(1, total)) * 100),
    intradayResolvedCount: intradayResolved,
    avgTimeToTp1Label: t1Times.length > 0 ? formatBarsAsTime(mean(t1Times), tf) : null,
    avgTimeToTp2Label: t2Times.length > 0 ? formatBarsAsTime(mean(t2Times), tf) : null,
    avgTimeToTp3Label: t3Times.length > 0 ? formatBarsAsTime(mean(t3Times), tf) : null,
    avgMfePct: round2(mean(mfes)),
    avgMaePct: round2(mean(maes)),
    avgForecastErrorPct: round2(mean(errors)),
    brierScore: brier,
    directionalAccuracyPct:
      directionalSamples > 0
        ? round2((directionalCorrect / directionalSamples) * 100)
        : 0,
    directionalSamples,
    directionalCorrect,
    calibrationBuckets,
    byCondition,
    byTimeframe: [],
    dataNote:
      ambiguous > 0
        ? `${ambiguous} setup(s) touched both TP1 and invalidation inside the same unresolved candle and were excluded as AMBIGUOUS (never credited as wins).`
        : 'All evaluated setups resolved unambiguously without favorable assumptions.',
  };
}

/* --------------------- Single-Timeframe Analyzer Core --------------------- */

interface SingleTfAnalysis {
  timeframe: PredictiveTimeframe;
  candles: OHLCV[];
  bias: PredictiveBias;
  confidencePct: number;
  dataQuality: DataQualityReport;
  marketStructure: MarketStructureSummary;
  liquidity: LiquidityAnalysis;
  volume: VolumeIntelligence;
  technicals: TechnicalSnapshot;
  supplyDemandZones: SupplyDemandZone[];
  priceAction: PriceActionSummary;
  targets: DynamicTakeProfitTarget[];
  invalidation: InvalidationLevel;
  historicalPatterns: HistoricalPatternSummary;
  ml: MlDistributionOutput;
  backtest: PredictiveBacktestSummary;
  expectedRangeLow: number;
  expectedRangeHigh: number;
  expectedRangeLowPct: number;
  expectedRangeHighPct: number;
  explanationSummary: string[];
  invalidationRisks: string[];
}

function analyzeSingleTimeframe(
  tf: PredictiveTimeframe,
  rawCandles: OHLCV[],
  availableTfs: PredictiveTimeframe[],
  nowMs: number,
  asOfMs: number | null,
  intradayForDailyBt?: OHLCV[]
): SingleTfAnalysis | null {
  const { candles, duplicatesRemoved, suspectedSplits } = cleanAndDedupeCandles(rawCandles);
  if (candles.length < 40) return null;

  const dataQuality = buildDataQualityReport(tf, candles, duplicatesRemoved, suspectedSplits, availableTfs, nowMs, asOfMs);
  const s = computeSeries(candles);
  const n = candles.length;
  const idx = n - 1;
  const price = candles[idx].close;
  const atr = Math.max(s.atr14[idx], price * 0.005);
  const atrPct = round2((atr / price) * 100);
  const horizonBars = tfHorizonBars(tf);

  // Swings & Market Structure
  const { highs, lows } = findSwings(candles, 3, 3);
  const sequence: string[] = [];
  if (highs.length >= 2) sequence.push(highs[highs.length - 1].price > highs[highs.length - 2].price ? 'HH' : 'LH');
  if (lows.length >= 2) sequence.push(lows[lows.length - 1].price > lows[lows.length - 2].price ? 'HL' : 'LL');

  const lastSwH = highs[highs.length - 1]?.price;
  const lastSwL = lows[lows.length - 1]?.price;
  const bos: MarketStructureSummary['bos'] =
    lastSwH !== undefined && price > lastSwH && candles[idx - 1].close <= lastSwH
      ? 'BULLISH_BOS'
      : lastSwL !== undefined && price < lastSwL && candles[idx - 1].close >= lastSwL
      ? 'BEARISH_BOS'
      : 'NONE';

  const prevBullStruct = highs.length >= 2 && lows.length >= 2 && highs[highs.length - 2].price > highs[0].price;
  const choch: MarketStructureSummary['choch'] =
    bos === 'BEARISH_BOS' && prevBullStruct
      ? 'BEARISH_CHOCH'
      : bos === 'BULLISH_BOS' && !prevBullStruct
      ? 'BULLISH_CHOCH'
      : 'NONE';

  const emaGapAtr = Math.abs(s.ema20[idx] - s.ema50[idx]) / atr;
  const trendStrength = clamp(Math.round(emaGapAtr * 35 + (s.supertrendBull[idx] ? 15 : 10)), 15, 98);
  const trend: MarketStructureSummary['trend'] =
    s.ema20[idx] > s.ema50[idx] && sequence.includes('HH')
      ? 'UPTREND'
      : s.ema20[idx] < s.ema50[idx] && sequence.includes('LL')
      ? 'DOWNTREND'
      : 'CONSOLIDATION';

  const volume = analyzeVolumeProfile(candles, 120);
  const supplyDemandZones = detectSupplyDemandZones(candles, s.atr14);
  const liquidity = analyzeLiquidity(candles, highs, lows, atr, tf);
  const priceAction = analyzePriceAction(candles, s);

  // Fibonacci retracements & extensions over last 80 bars swing
  const fibWin = candles.slice(Math.max(0, n - 80));
  const fibHi = Math.max(...fibWin.map((b) => b.high));
  const fibLo = Math.min(...fibWin.map((b) => b.low));
  const fibRng = Math.max(fibHi - fibLo, atr);
  const fibRetracements = [
    { ratio: '0.382', price: roundPrice(fibHi - fibRng * 0.382) },
    { ratio: '0.500', price: roundPrice(fibHi - fibRng * 0.5) },
    { ratio: '0.618', price: roundPrice(fibHi - fibRng * 0.618) },
  ];

  // Directional bias from multi-factor votes
  let bullPts = 0;
  let bearPts = 0;
  if (s.ema20[idx] > s.ema50[idx]) bullPts += 1.5; else bearPts += 1.5;
  if (s.ema9[idx] > s.ema20[idx]) bullPts += 1; else bearPts += 1;
  if (s.supertrendBull[idx]) bullPts += 1.2; else bearPts += 1.2;
  if (s.macdHist[idx] > 0) bullPts += 0.8; else bearPts += 0.8;
  if (trend === 'UPTREND') bullPts += 1.2; else if (trend === 'DOWNTREND') bearPts += 1.2;
  if (volume.accumulationBias === 'ACCUMULATION') bullPts += 0.8; else if (volume.accumulationBias === 'DISTRIBUTION') bearPts += 0.8;
  if (bos === 'BULLISH_BOS' || choch === 'BULLISH_CHOCH') bullPts += 1.0;
  if (bos === 'BEARISH_BOS' || choch === 'BEARISH_CHOCH') bearPts += 1.0;
  const bias: PredictiveBias =
    bullPts > bearPts + 1.0 ? 'BULLISH' : bearPts > bullPts + 1.0 ? 'BEARISH' : 'NEUTRAL';
  const dirSign: 1 | -1 = bias === 'BEARISH' ? -1 : 1;

  const fibExtensions =
    dirSign === 1
      ? [
          { ratio: '1.272', price: roundPrice(fibHi + fibRng * 0.272) },
          { ratio: '1.618', price: roundPrice(fibHi + fibRng * 0.618) },
          { ratio: '2.000', price: roundPrice(fibHi + fibRng * 1.0) },
        ]
      : [
          { ratio: '1.272', price: roundPrice(Math.max(0.01, fibLo - fibRng * 0.272)) },
          { ratio: '1.618', price: roundPrice(Math.max(0.01, fibLo - fibRng * 0.618)) },
          { ratio: '2.000', price: roundPrice(Math.max(0.01, fibLo - fibRng * 1.0)) },
        ];

  const technicals: TechnicalSnapshot = {
    rsi14: round2(s.rsi14[idx]),
    macd: roundPrice(s.macd[idx]),
    macdSignal: roundPrice(s.macdSignal[idx]),
    macdHist: roundPrice(s.macdHist[idx]),
    ema9: roundPrice(s.ema9[idx]),
    ema20: roundPrice(s.ema20[idx]),
    ema50: roundPrice(s.ema50[idx]),
    ema200: s.ema200[idx] !== null ? roundPrice(s.ema200[idx]!) : null,
    vwap: s.vwap[idx] !== null ? roundPrice(s.vwap[idx]!) : null,
    atr14: roundPrice(atr),
    atrPct,
    supertrendBias: s.supertrendBull[idx] ? 'BULLISH' : 'BEARISH',
    bbUpper: roundPrice(s.bbUpper[idx]),
    bbMid: roundPrice(s.bbMid[idx]),
    bbLower: roundPrice(s.bbLower[idx]),
    bbWidthPct: round2(((s.bbUpper[idx] - s.bbLower[idx]) / Math.max(s.bbMid[idx], 1e-6)) * 100),
    fibRetracements,
    fibExtensions,
  };

  // Cluster S/R levels from swings, zones, liquidity, volume profile, EMAs
  const rawLevels: { price: number; source: string; weight: number }[] = [];
  for (const h of highs.slice(-10)) rawLevels.push({ price: h.price, source: 'Swing High', weight: 1.5 });
  for (const l of lows.slice(-10)) rawLevels.push({ price: l.price, source: 'Swing Low', weight: 1.5 });
  for (const z of supplyDemandZones) rawLevels.push({ price: z.midpoint, source: z.kind === 'SUPPLY' ? 'Supply Zone' : 'Demand Zone', weight: 1.8 });
  if (volume.poc) rawLevels.push({ price: volume.poc, source: 'Volume POC', weight: 2.0 });
  for (const hv of volume.hvnLevels) rawLevels.push({ price: hv, source: 'Volume HVN', weight: 1.2 });
  for (const eh of liquidity.equalHighs) rawLevels.push({ price: eh.price, source: 'Equal Highs Liquidity', weight: 1.6 });
  for (const el of liquidity.equalLows) rawLevels.push({ price: el.price, source: 'Equal Lows Liquidity', weight: 1.6 });
  if (liquidity.prevWeekHigh) rawLevels.push({ price: liquidity.prevWeekHigh, source: 'Prev Week High', weight: 1.2 });
  if (liquidity.prevWeekLow) rawLevels.push({ price: liquidity.prevWeekLow, source: 'Prev Week Low', weight: 1.2 });
  const { supports, resistances } = clusterPriceLevels(rawLevels, price, atr);

  const marketStructure: MarketStructureSummary = {
    trend,
    sequence,
    bos,
    choch,
    trendStrength,
    consolidating: priceAction.consolidationBreakout === 'SQUEEZE' || trend === 'CONSOLIDATION',
    swingHighs: highs.slice(-8).map((h) => ({ time: h.time, price: roundPrice(h.price) })),
    swingLows: lows.slice(-8).map((l) => ({ time: l.time, price: roundPrice(l.price) })),
    supports,
    resistances,
  };

  // Baseline ATR-scaled candidate distances (refined below by confluence & ML)
  const volScale = Math.sqrt(horizonBars);
  const baseSlDistPct = clamp(atrPct * 1.45, 0.6, 12);
  const rawTp1Pct = clamp(atrPct * Math.max(1.2, volScale * 0.42), 0.7, 18);
  const rawTp2Pct = clamp(atrPct * Math.max(2.1, volScale * 0.74), rawTp1Pct * 1.5, 32);
  const rawTp3Pct = clamp(atrPct * Math.max(3.2, volScale * 1.12), rawTp2Pct * 1.38, 52);

  // Train chronological ML models & historical pattern matcher on real past bars
  const historicalPatterns = runHistoricalPatternMatcher(
    candles,
    s,
    horizonBars,
    rawTp1Pct,
    rawTp2Pct,
    rawTp3Pct,
    baseSlDistPct,
    dirSign,
    tf
  );
  const ml = trainAndPredictMlModels(candles, s, horizonBars, rawTp1Pct, rawTp2Pct, rawTp3Pct, baseSlDistPct, dirSign);

  // Dynamic Confluence TP Calculator (combines S/R, Liquidity, Supply/Demand, Fib, VP, ATR & ML)
  const candidateLevels: { price: number; pct: number; source: string; weight: number }[] = [];
  const addCand = (lvl: number | null | undefined, source: string, weight: number) => {
    if (lvl === null || lvl === undefined || !Number.isFinite(lvl) || lvl <= 0) return;
    const pct = dirSign * (((lvl - price) / price) * 100);
    if (pct >= Math.max(0.35, atrPct * 0.35) && pct <= Math.max(rawTp3Pct * 1.45, 10)) {
      candidateLevels.push({ price: lvl, pct, source, weight });
    }
  };
  for (const r of dirSign === 1 ? resistances : supports) addCand(r.price, r.sources[0] || 'Structure S/R', 1.6);
  for (const z of supplyDemandZones) addCand(z.midpoint, z.kind === 'SUPPLY' ? 'Supply Zone' : 'Demand Zone', 1.8);
  for (const fe of fibExtensions) addCand(fe.price, `Fib ${fe.ratio} Ext`, 1.4);
  if (liquidity.primaryTargetPrice) addCand(liquidity.primaryTargetPrice, liquidity.primaryTargetLabel || 'Liquidity Target', 1.7);
  for (const hv of volume.hvnLevels) addCand(hv, 'Volume HVN', 1.2);
  addCand(volume.poc, 'Volume POC', 1.3);
  addCand(price * (1 + (dirSign * Math.max(rawTp1Pct, ml.expectedMfePct * 0.55)) / 100), 'ML/ATR Distribution P50', 1.5);
  addCand(price * (1 + (dirSign * Math.max(rawTp2Pct, ml.expectedMfePct * 0.9)) / 100), 'ML/ATR Distribution P75', 1.5);
  addCand(price * (1 + (dirSign * Math.max(rawTp3Pct, ml.expectedMfePct * 1.25)) / 100), 'ML/ATR Distribution P90', 1.2);

  // Merge candidates near each anchor distance
  const pickTarget = (
    label: 'TP1' | 'TP2' | 'TP3',
    role: string,
    targetPct: number,
    minPct: number,
    histReachPct: number,
    mlProbPct: number
  ): DynamicTakeProfitTarget => {
    const band = Math.max(targetPct * 0.28, atrPct * 0.7);
    const nearby = candidateLevels.filter((c) => c.pct >= minPct && Math.abs(c.pct - targetPct) <= band);
    const wSum = nearby.reduce((a, b) => a + b.weight, 0);
    const finalPct = nearby.length > 0 && wSum > 0 ? clamp(nearby.reduce((a, b) => a + b.pct * b.weight, 0) / wSum, minPct, 65) : targetPct;
    const finalPrice = roundPrice(Math.max(0.01, price * (1 + (dirSign * finalPct) / 100)));
    const sources = Array.from(new Set(nearby.map((c) => c.source)));

    const blendedProb = clamp(
      ml.trained ? 0.58 * mlProbPct + 0.42 * histReachPct : histReachPct > 0 ? histReachPct : label === 'TP1' ? 42 : label === 'TP2' ? 24 : 12,
      3,
      88
    );

    const reliable =
      label === 'TP1'
        ? blendedProb >= 24 && dataQuality.sufficientForPrediction
        : label === 'TP2'
        ? blendedProb >= 15 && historicalPatterns.matchedCount >= 10
        : blendedProb >= 10 && historicalPatterns.matchedCount >= 12 && sources.length >= 1;

    const unreliableReason = reliable
      ? null
      : label === 'TP3'
      ? `Low calibrated probability (${round2(blendedProb)}%) or insufficient confluence/historical support for extended TP3.`
      : label === 'TP2'
      ? `Insufficient historical reach rate (${round2(histReachPct)}%) to confirm intermediate TP2 reliably.`
      : 'Data sample or probability too weak for a reliable target.';

    const reasons: string[] = [];
    if (sources.length > 0) reasons.push(`Confluence with ${sources.slice(0, 3).join(', ')} near ${finalPrice}.`);
    else reasons.push(`Volatility/distribution projection (${atrPct}% ATR over ${horizonBars} bars).`);
    if (volume.volumeConfirmation === 'CONFIRMED') reasons.push(`Volume confirmation (${volume.relVol}x relative volume).`);
    if (liquidity.primaryTargetPrice && Math.abs(((liquidity.primaryTargetPrice - finalPrice) / finalPrice) * 100) < 2) {
      reasons.push(`Aligned with ${liquidity.primaryTargetLabel || 'key liquidity pool'}.`);
    }
    if (priceAction.patterns.length > 0 && label === 'TP1') {
      reasons.push(`Price action support: ${priceAction.patterns[0]}.`);
    }

    const estBars =
      label === 'TP1'
        ? historicalPatterns.medianTimeToTp1Bars ?? Math.max(1, Math.round(horizonBars * 0.45))
        : label === 'TP2'
        ? Math.max(2, Math.round((historicalPatterns.medianTimeToTp1Bars ?? horizonBars * 0.45) * 1.65))
        : Math.max(3, Math.round(horizonBars * 0.95));

    return {
      label,
      role,
      price: finalPrice,
      distancePct: round2(dirSign * finalPct),
      probabilityPct: round2(blendedProb),
      estimatedBars: estBars,
      estimatedTimeLabel: formatBarsAsTime(estBars, tf),
      reliable,
      unreliableReason,
      confluenceSources: sources.length > 0 ? sources : ['ATR / ML Distribution'],
      reasons,
      historicalEvidence: [
        `${historicalPatterns.matchedCount} similar setups reached ${round2(histReachPct)}% of the time before invalidation.`,
        ml.trained ? `Chronological GBDT model estimates ${round2(mlProbPct)}% calibrated hit-first probability.` : 'Using empirical historical reach rate (ML sample < 30).',
      ],
    };
  };

  const tp1 = pickTarget('TP1', 'First Realistic Objective', rawTp1Pct, Math.max(0.4, atrPct * 0.4), historicalPatterns.tp1ReachRatePct, ml.probTp1BeforeSl);
  const tp2 = pickTarget('TP2', 'Intermediate Objective', Math.max(rawTp2Pct, Math.abs(tp1.distancePct) * 1.4), Math.abs(tp1.distancePct) * 1.25, historicalPatterns.tp2ReachRatePct, ml.probTp2BeforeSl);
  const tp3 = pickTarget('TP3', 'Extended Objective', Math.max(rawTp3Pct, Math.abs(tp2.distancePct) * 1.35), Math.abs(tp2.distancePct) * 1.2, historicalPatterns.tp3ReachRatePct, ml.probTp3BeforeSl);

  // Invalidation level anchored to opposite swing/zone/ATR
  const oppositePool = dirSign === 1 ? supports : resistances;
  const structInv = oppositePool.find((l) => Math.abs(l.distancePct) >= atrPct * 0.7 && Math.abs(l.distancePct) <= baseSlDistPct * 1.6);
  const invPrice = structInv
    ? roundPrice(structInv.price * (dirSign === 1 ? 0.996 : 1.004))
    : roundPrice(Math.max(0.01, price * (1 - (dirSign * baseSlDistPct) / 100)));
  const invPct = round2(((invPrice - price) / price) * 100);
  const invalidation: InvalidationLevel = {
    price: invPrice,
    distancePct: invPct,
    probabilityFirstPct: round2(clamp(ml.trained ? ml.probSlFirst : 100 - tp1.probabilityPct, 8, 88)),
    reasons: [
      structInv
        ? `Break beyond ${structInv.sources[0] || 'structure'} invalidates the current thesis.`
        : `ATR-buffered stop (${round2(Math.abs(invPct))}%) guards against noise whipsaw.`,
      dirSign === 1
        ? `Close below ${invPrice} signals bearish structure failure.`
        : `Close above ${invPrice} signals bullish structure reclaim.`,
    ],
  };

  // Ambiguity-safe chronological backtest on real candles
  const backtest = runPredictiveBacktest(
    candles,
    s,
    tf,
    Math.abs(tp1.distancePct),
    Math.abs(tp2.distancePct),
    Math.abs(tp3.distancePct),
    Math.abs(invPct),
    intradayForDailyBt
  );

  // Expected distribution price range
  const lowPct = ml.trained ? Math.min(ml.q10Pct, -atrPct * 0.8) : -atrPct * Math.sqrt(horizonBars) * 0.55;
  const highPct = ml.trained ? Math.max(ml.q90Pct, Math.abs(tp1.distancePct)) : Math.max(atrPct * Math.sqrt(horizonBars) * 0.7, Math.abs(tp1.distancePct));
  const dirLowPct = dirSign === 1 ? lowPct : -highPct;
  const dirHighPct = dirSign === 1 ? highPct : -lowPct;
  const expectedRangeLow = roundPrice(Math.max(0.01, price * (1 + dirLowPct / 100)));
  const expectedRangeHigh = roundPrice(Math.max(0.01, price * (1 + dirHighPct / 100)));

  // Confidence grounded in OOS Brier calibration + structure clarity + data quality
  const brierBonus = ml.calibratedBrierScore !== null ? clamp((0.27 - ml.calibratedBrierScore) * 140, -15, 22) : 0;
  const conf = clamp(
    Math.round(42 + (trendStrength - 40) * 0.25 + brierBonus + (dataQuality.qualityScore - 70) * 0.2 + (bias === 'NEUTRAL' ? -10 : 5)),
    22,
    88
  );

  const explanationSummary = [
    `Primary bias is ${bias} on ${tfLabel(tf)} (${trend}, ${sequence.join(' → ') || 'mixed swings'}, trend strength ${trendStrength}/100).`,
    `TP1 (${tp1.price}, ${tp1.distancePct > 0 ? '+' : ''}${tp1.distancePct}%) carries a ${tp1.probabilityPct}% calibrated probability before invalidation (${tp1.estimatedTimeLabel}).`,
    volume.poc ? `Volume Profile POC sits at ${volume.poc}; flow is ${volume.accumulationBias.toLowerCase()} with ${volume.relVol}x relative volume.` : 'Volume profile unavailable or zero volume.',
    `Historical pattern matcher found ${historicalPatterns.matchedCount} comparable setups with ${historicalPatterns.avgMfePct}% avg MFE vs ${historicalPatterns.avgMaePct}% avg MAE.`,
  ];

  const invalidationRisks = [
    `A decisive close beyond ${invalidation.price} (${invalidation.distancePct}%) invalidates the ${bias.toLowerCase()} target sequence.`,
    volume.volumeDivergence !== 'NONE'
      ? `Active ${volume.volumeDivergence.toLowerCase()} volume divergence warns of potential momentum exhaustion.`
      : 'Watch for sudden volume drop-off or failed breakout wicks near TP1.',
    ...(dataQuality.splitWarning ? [dataQuality.splitWarning] : []),
  ];

  return {
    timeframe: tf,
    candles,
    bias,
    confidencePct: conf,
    dataQuality,
    marketStructure,
    liquidity,
    volume,
    technicals,
    supplyDemandZones,
    priceAction,
    targets: [tp1, tp2, tp3],
    invalidation,
    historicalPatterns,
    ml,
    backtest,
    expectedRangeLow,
    expectedRangeHigh,
    expectedRangeLowPct: round2(dirLowPct),
    expectedRangeHighPct: round2(dirHighPct),
    explanationSummary,
    invalidationRisks,
  };
}

/* -------------------------- Public Orchestrator --------------------------- */

export interface PredictiveEngineInput {
  symbol: string;
  primaryTimeframe?: PredictiveTimeframe;
  asOfMs?: number | null;
  nowMs?: number;
  candlesByTimeframe: Partial<Record<PredictiveTimeframe, OHLCV[]>>;
}

export function buildPredictivePriceIntelligence(
  input: PredictiveEngineInput
): PredictivePriceIntelligence {
  const nowMs = input.nowMs ?? Date.now();
  const asOfMs = input.asOfMs ?? null;
  const tfOrder: PredictiveTimeframe[] = ['5m', '15m', '30m', '1h', '4h', '1d', '5d'];

  // Automatically derive 5d bars from 1d if not explicitly provided
  const rawMap: Partial<Record<PredictiveTimeframe, OHLCV[]>> = { ...input.candlesByTimeframe };
  if (!rawMap['5d'] && rawMap['1d'] && rawMap['1d']!.length >= 50) {
    const derived = aggregateToFiveDayCandles(rawMap['1d']!);
    if (derived.length >= 12) rawMap['5d'] = derived;
  }

  const availableTimeframes: PredictiveTimeframe[] = tfOrder.filter(
    (tf) => Array.isArray(rawMap[tf]) && rawMap[tf]!.length >= 40
  );

  // Use 15m or 5m intraday candles to resolve intrabar TP/SL ambiguity on daily backtest
  const intradayForBt = rawMap['15m'] ?? rawMap['5m'] ?? rawMap['1h'];

  const analyses = new Map<PredictiveTimeframe, SingleTfAnalysis>();
  for (const tf of tfOrder) {
    const bars = rawMap[tf];
    if (!bars || bars.length < 40) continue;
    const res = analyzeSingleTimeframe(
      tf,
      bars,
      availableTimeframes,
      nowMs,
      asOfMs,
      tf === '1d' ? intradayForBt : undefined
    );
    if (res) analyses.set(tf, res);
  }

  // Fallback empty report if no timeframe has sufficient real market data
  if (analyses.size === 0) {
    const fallbackBars =
      rawMap['1d'] || rawMap['1h'] || rawMap['15m'] || rawMap['5m'] || [];
    const curPrice = fallbackBars[fallbackBars.length - 1]?.close ?? 0;
    const dq = buildDataQualityReport(
      input.primaryTimeframe ?? '1d',
      fallbackBars,
      0,
      0,
      [],
      nowMs,
      asOfMs
    );
    return {
      symbol: input.symbol,
      currentPrice: roundPrice(curPrice),
      generatedAtMs: nowMs,
      asOfMs,
      bias: 'NEUTRAL',
      confidencePct: 0,
      bestTimeframe: input.primaryTimeframe ?? '1d',
      bestTimeframeReason: 'Insufficient real market data across all timeframes.',
      dataQuality: dq,
      targets: [],
      invalidation: null,
      expectedRange: null,
      horizons: [],
      multiTimeframe: [],
      marketStructure: {
        trend: 'CONSOLIDATION',
        sequence: [],
        bos: 'NONE',
        choch: 'NONE',
        trendStrength: 0,
        consolidating: true,
        swingHighs: [],
        swingLows: [],
        supports: [],
        resistances: [],
      },
      liquidity: {
        equalHighs: [],
        equalLows: [],
        prevDayHigh: null,
        prevDayLow: null,
        prevWeekHigh: null,
        prevWeekLow: null,
        recentSweeps: [],
        failedBreakouts: [],
        stopClusters: [],
        primaryTargetPrice: null,
        primaryTargetLabel: null,
      },
      volume: {
        relVol: 1,
        volumeSpike: false,
        volumeConfirmation: 'UNAVAILABLE',
        volumeDivergence: 'NONE',
        poc: null,
        hvnLevels: [],
        lvnLevels: [],
        accumulationBias: 'NEUTRAL',
      },
      technicals: {
        rsi14: 50,
        macd: 0,
        macdSignal: 0,
        macdHist: 0,
        ema9: curPrice,
        ema20: curPrice,
        ema50: curPrice,
        ema200: null,
        vwap: null,
        atr14: 0,
        atrPct: 0,
        supertrendBias: 'BULLISH',
        bbUpper: curPrice,
        bbMid: curPrice,
        bbLower: curPrice,
        bbWidthPct: 0,
        fibRetracements: [],
        fibExtensions: [],
      },
      supplyDemandZones: [],
      priceAction: { patterns: [], breakoutRetest: 'NONE', consolidationBreakout: 'NONE', momentumShift: 'STEADY' },
      historicalPatterns: {
        sampleCount: 0,
        matchedCount: 0,
        horizonBars: 10,
        tp1ReachRatePct: 0,
        tp2ReachRatePct: 0,
        tp3ReachRatePct: 0,
        avgMfePct: 0,
        avgMaePct: 0,
        medianTimeToTp1Bars: null,
        medianTimeToTp1Label: null,
        avgForwardReturnPct: 0,
        recencyWeightedBias: 'NEUTRAL',
        topMatches: [],
      },
      ml: {
        trained: false,
        trainSamples: 0,
        valSamples: 0,
        testSamples: 0,
        expectedClosePct: 0,
        expectedMfePct: 0,
        expectedMaePct: 0,
        q10Pct: 0,
        q25Pct: 0,
        q50Pct: 0,
        q75Pct: 0,
        q90Pct: 0,
        probTp1BeforeSl: 0,
        probTp2BeforeSl: 0,
        probTp3BeforeSl: 0,
        probSlFirst: 0,
        calibratedBrierScore: null,
        rawBrierScore: null,
        calibrationNote: 'Insufficient data to train models.',
        models: [
          { name: 'LSTM Sequence Network', mode: 'EXTERNAL_BACKEND_REQUIRED', oosSamples: 0, brierScore: null, maePct: null, statusNote: 'Requires external Python/PyTorch GPU backend.' },
        ],
      },
      backtest: {
        totalSetups: 0,
        tp1HitRatePct: 0,
        tp2HitRatePct: 0,
        tp3HitRatePct: 0,
        invalidationFirstRatePct: 0,
        ambiguousCount: 0,
        ambiguousPct: 0,
        intradayResolvedCount: 0,
        avgTimeToTp1Label: null,
        avgTimeToTp2Label: null,
        avgTimeToTp3Label: null,
        avgMfePct: 0,
        avgMaePct: 0,
        avgForecastErrorPct: 0,
        brierScore: null,
        directionalAccuracyPct: 0,
        directionalSamples: 0,
        directionalCorrect: 0,
        calibrationBuckets: [],
        byCondition: [],
        byTimeframe: [],
        dataNote: dq.insufficientReason || 'Insufficient real data.',
      },
      explanationSummary: [dq.insufficientReason || 'Insufficient real data to generate a reliable prediction.'],
      invalidationRisks: [],
      externalInfraNotes: [
        'Deep LSTM sequence models require an external Python/PyTorch GPU training service; XGBoost-style GBDT, LightGBM-style histogram boosting, and Random Forest train live on the Node backend.',
      ],
      chartCandles: fallbackBars.slice(-100),
    };
  }

  // Pick best prediction timeframe based on OOS Brier, trend clarity, data depth, and confidence
  let bestTf: PredictiveTimeframe = Array.from(analyses.keys())[0];
  let bestScore = -Infinity;
  for (const [tf, a] of analyses.entries()) {
    const brierPart = a.ml.calibratedBrierScore !== null ? (0.28 - a.ml.calibratedBrierScore) * 100 : 0;
    const depthPart = Math.min(20, a.candles.length / 15);
    const clarityPart = a.marketStructure.trendStrength * 0.25;
    const biasPart = a.bias === 'NEUTRAL' ? -8 : 6;
    const score = a.confidencePct * 0.6 + brierPart + depthPart + clarityPart + biasPart;
    if (score > bestScore) {
      bestScore = score;
      bestTf = tf;
    }
  }

  const chosen =
    (input.primaryTimeframe && analyses.get(input.primaryTimeframe)) ||
    analyses.get(bestTf)!;
  const bestAnalysis = analyses.get(bestTf)!;
  const currentPrice = chosen.candles[chosen.candles.length - 1].close;

  // Build Future Price Forecasts for 15m, 30m, 1h, 4h, Market Close, 1d, 5d
  const horizonSpecs: {
    key: HorizonPriceForecast['key'];
    label: string;
    preferredTf: PredictiveTimeframe;
    targetMins: number;
  }[] = [
    { key: '15m', label: '15 Minutes', preferredTf: '15m', targetMins: 15 },
    { key: '30m', label: '30 Minutes', preferredTf: '30m', targetMins: 30 },
    { key: '1h', label: '1 Hour', preferredTf: '1h', targetMins: 60 },
    { key: '4h', label: '4 Hours', preferredTf: '4h', targetMins: 240 },
    { key: 'close', label: 'Market Close', preferredTf: '1h', targetMins: 390 },
    { key: '1d', label: '1 Trading Day', preferredTf: '1d', targetMins: 390 },
    { key: '5d', label: '5 Trading Days', preferredTf: '5d', targetMins: 1950 },
  ];

  const horizons: HorizonPriceForecast[] = horizonSpecs.map((spec) => {
    const native = analyses.get(spec.preferredTf);
    const src = native ?? chosen;
    const srcHorMins = tfHorizonBars(src.timeframe) * tfMinutes(src.timeframe);
    const ratio = clamp(spec.targetMins / Math.max(srcHorMins, 15), 0.08, 2.2);
    const sqrtR = Math.sqrt(ratio);
    const sign = src.bias === 'BEARISH' ? -1 : 1;

    const rawCentral = src.ml.trained
      ? src.ml.expectedClosePct * ratio * 0.65
      : sign * src.technicals.atrPct * 0.2 * sqrtR;
    const clampedCentral = clamp(rawCentral, -src.technicals.atrPct * sqrtR * 1.4, src.technicals.atrPct * sqrtR * 1.4);
    const halfSpread = Math.max(
      src.technicals.atrPct * 0.45 * sqrtR,
      (Math.abs(src.ml.q75Pct - src.ml.q25Pct) * 0.65) * sqrtR
    );
    const loPct = clampedCentral - halfSpread;
    const hiPct = clampedCentral + halfSpread;
    const keyLvls = [
      src.marketStructure.supports[0]?.price,
      src.marketStructure.resistances[0]?.price,
      src.volume.poc,
    ].filter((x): x is number => typeof x === 'number' && x > 0);

    return {
      key: spec.key,
      label: spec.label,
      sourceTimeframe: src.timeframe,
      centralPrice: roundPrice(Math.max(0.01, currentPrice * (1 + clampedCentral / 100))),
      lowerPrice: roundPrice(Math.max(0.01, currentPrice * (1 + loPct / 100))),
      upperPrice: roundPrice(Math.max(0.01, currentPrice * (1 + hiPct / 100))),
      centralPct: round2(clampedCentral),
      lowerPct: round2(loPct),
      upperPct: round2(hiPct),
      confidencePct: clamp(Math.round(src.confidencePct * (native ? 1 : 0.72)), 18, 85),
      basis: native ? 'NATIVE_TIMEFRAME_MODEL' : 'VOLATILITY_SCALED_PROXY',
      keyLevels: keyLvls.slice(0, 3),
    };
  });

  const multiTimeframe: TimeframePredictionSummary[] = tfOrder
    .filter((tf) => analyses.has(tf))
    .map((tf) => {
      const a = analyses.get(tf)!;
      const tp1 = a.targets[0];
      return {
        timeframe: tf,
        label: tfLabel(tf),
        bars: a.candles.length,
        bias: a.bias,
        confidencePct: a.confidencePct,
        tp1Price: tp1 ? tp1.price : null,
        tp1Pct: tp1 ? tp1.distancePct : null,
        tp1ProbPct: tp1 ? tp1.probabilityPct : null,
        invalidationPrice: a.invalidation.price,
        expectedRangeLow: a.expectedRangeLow,
        expectedRangeHigh: a.expectedRangeHigh,
        oosBrierScore: a.ml.calibratedBrierScore,
        isBestTimeframe: tf === bestTf,
      };
    });

  const byTimeframeBt = Array.from(analyses.entries()).map(([tf, a]) => ({
    timeframe: tf,
    samples: a.backtest.totalSetups,
    tp1HitRatePct: a.backtest.tp1HitRatePct,
    avgForecastErrorPct: a.backtest.avgForecastErrorPct,
  }));

  const mergedBacktest: PredictiveBacktestSummary = {
    ...chosen.backtest,
    byTimeframe: byTimeframeBt,
  };

  return {
    symbol: input.symbol,
    currentPrice: roundPrice(currentPrice),
    generatedAtMs: nowMs,
    asOfMs,
    bias: chosen.bias,
    confidencePct: chosen.confidencePct,
    bestTimeframe: bestTf,
    bestTimeframeReason: `${tfLabel(bestTf)} scored highest on OOS probability calibration (${bestAnalysis.ml.calibratedBrierScore !== null ? `Brier ${bestAnalysis.ml.calibratedBrierScore}` : 'empirical'}), ${bestAnalysis.candles.length} bars depth, and trend clarity (${bestAnalysis.marketStructure.trendStrength}/100).`,
    dataQuality: chosen.dataQuality,
    targets: chosen.targets,
    invalidation: chosen.invalidation,
    expectedRange: {
      low: chosen.expectedRangeLow,
      high: chosen.expectedRangeHigh,
      lowPct: chosen.expectedRangeLowPct,
      highPct: chosen.expectedRangeHighPct,
      horizonLabel: `${tfHorizonBars(chosen.timeframe)} × ${tfLabel(chosen.timeframe)}`,
    },
    horizons,
    multiTimeframe,
    marketStructure: chosen.marketStructure,
    liquidity: chosen.liquidity,
    volume: chosen.volume,
    technicals: chosen.technicals,
    supplyDemandZones: chosen.supplyDemandZones,
    priceAction: chosen.priceAction,
    historicalPatterns: chosen.historicalPatterns,
    ml: chosen.ml,
    backtest: mergedBacktest,
    explanationSummary: chosen.explanationSummary,
    invalidationRisks: chosen.invalidationRisks,
    externalInfraNotes: [
      'XGBoost-style GBDT, LightGBM-style histogram boosting, and Random Forest are trained live on real chronological candle history on the backend.',
      'Deep LSTM sequence models require an external Python/PyTorch GPU microservice; they are marked as External Backend Required rather than simulated.',
      'Historical intraday coverage for daily-bar ambiguity resolution uses up to 60 days of Yahoo Finance 15m/5m candles; older dates use conservative AMBIGUOUS tagging when both TP and invalidation occur inside one bar.',
    ],
    chartCandles: chosen.candles.slice(-110),
  };
}
