import { OHLCV } from '../types/market';

export interface SeriesPoint {
  time: number; // unix seconds
  value: number;
}

export function normalizeUnixSeconds(time: number): number {
  if (!Number.isFinite(time)) return 0;
  return time > 1e12 ? Math.floor(time / 1000) : Math.floor(time);
}

export function toUniqueSortedCandles(raw: OHLCV[]): OHLCV[] {
  const map = new Map<number, OHLCV>();
  for (const c of raw) {
    if (
      !c ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close)
    ) {
      continue;
    }
    const t = normalizeUnixSeconds(c.time);
    if (t <= 0) continue;
    map.set(t, { ...c, time: t, volume: Number.isFinite(c.volume) ? c.volume : 0 });
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export function calcSma(candles: OHLCV[], period: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  if (candles.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) {
      out.push({ time: candles[i].time, value: sum / period });
    }
  }
  return out;
}

export function calcEma(candles: OHLCV[], period: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  if (candles.length < period || period <= 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  let ema = sum / period;
  out.push({ time: candles[period - 1].time, value: ema });
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: ema });
  }
  return out;
}

export function calcBollinger(
  candles: OHLCV[],
  period: number = 20,
  mult: number = 2
): { upper: SeriesPoint[]; middle: SeriesPoint[]; lower: SeriesPoint[] } {
  const upper: SeriesPoint[] = [];
  const middle: SeriesPoint[] = [];
  const lower: SeriesPoint[] = [];
  if (candles.length < period) return { upper, middle, lower };

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    const t = candles[i].time;
    middle.push({ time: t, value: mean });
    upper.push({ time: t, value: mean + mult * sd });
    lower.push({ time: t, value: mean - mult * sd });
  }
  return { upper, middle, lower };
}

export function calcVwap(candles: OHLCV[], intraday: boolean): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  let cumPV = 0;
  let cumV = 0;
  let prevDay = '';
  for (const c of candles) {
    if (intraday) {
      const day = new Date(c.time * 1000).toISOString().slice(0, 10);
      if (day !== prevDay) {
        cumPV = 0;
        cumV = 0;
        prevDay = day;
      }
    }
    const tp = (c.high + c.low + c.close) / 3;
    const v = c.volume > 0 ? c.volume : 1;
    cumPV += tp * v;
    cumV += v;
    out.push({ time: c.time, value: cumPV / cumV });
  }
  return out;
}

export function calcSupertrend(
  candles: OHLCV[],
  period: number = 10,
  mult: number = 3
): { up: SeriesPoint[]; down: SeriesPoint[]; full: Array<{ time: number; value: number; dir: 1 | -1 }> } {
  const up: SeriesPoint[] = [];
  const down: SeriesPoint[] = [];
  const full: Array<{ time: number; value: number; dir: 1 | -1 }> = [];
  if (candles.length <= period + 1) return { up, down, full };

  let atr = 0;
  for (let i = 1; i <= period; i++) {
    atr += Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }
  atr /= period;

  let upperBand = 0;
  let lowerBand = 0;
  let dir: 1 | -1 = 1;
  for (let i = period + 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    atr = (atr * (period - 1) + tr) / period;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const bu = hl2 + mult * atr;
    const bl = hl2 - mult * atr;
    const pc = candles[i - 1].close;
    upperBand = i === period + 1 || bu < upperBand || pc > upperBand ? bu : upperBand;
    lowerBand = i === period + 1 || bl > lowerBand || pc < lowerBand ? bl : lowerBand;
    if (candles[i].close > upperBand) dir = 1;
    else if (candles[i].close < lowerBand) dir = -1;
    const val = dir === 1 ? lowerBand : upperBand;
    full.push({ time: candles[i].time, value: val, dir });
    if (dir === 1) up.push({ time: candles[i].time, value: val });
    else down.push({ time: candles[i].time, value: val });
  }
  return { up, down, full };
}

export function calcRsi(candles: OHLCV[], period: number = 14): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  if (candles.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = candles[i].close - candles[i - 1].close;
    if (d >= 0) gains += d;
    else losses -= d;
  }
  let ag = gains / period;
  let al = losses / period;
  out.push({ time: candles[period].time, value: al === 0 ? 100 : 100 - 100 / (1 + ag / al) });
  for (let i = period + 1; i < candles.length; i++) {
    const d = candles[i].close - candles[i - 1].close;
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    out.push({ time: candles[i].time, value: al === 0 ? 100 : 100 - 100 / (1 + ag / al) });
  }
  return out;
}

export function calcMacd(
  candles: OHLCV[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): { macd: SeriesPoint[]; signal: SeriesPoint[]; histogram: Array<{ time: number; value: number; color: string }> } {
  const macd: SeriesPoint[] = [];
  const signal: SeriesPoint[] = [];
  const histogram: Array<{ time: number; value: number; color: string }> = [];
  if (candles.length < slow + signalPeriod) return { macd, signal, histogram };

  const kf = 2 / (fast + 1);
  const ks = 2 / (slow + 1);
  const ksig = 2 / (signalPeriod + 1);

  let ef = candles.slice(0, fast).reduce((s, c) => s + c.close, 0) / fast;
  let es = candles.slice(0, slow).reduce((s, c) => s + c.close, 0) / slow;
  for (let i = fast; i < slow; i++) ef = candles[i].close * kf + ef * (1 - kf);

  const rawMacd: Array<{ time: number; value: number }> = [{ time: candles[slow - 1].time, value: ef - es }];
  for (let i = slow; i < candles.length; i++) {
    ef = candles[i].close * kf + ef * (1 - kf);
    es = candles[i].close * ks + es * (1 - ks);
    rawMacd.push({ time: candles[i].time, value: ef - es });
  }

  let sig = rawMacd.slice(0, signalPeriod).reduce((s, p) => s + p.value, 0) / signalPeriod;
  for (let i = signalPeriod - 1; i < rawMacd.length; i++) {
    if (i >= signalPeriod) sig = rawMacd[i].value * ksig + sig * (1 - ksig);
    const m = rawMacd[i].value;
    const h = m - sig;
    const t = rawMacd[i].time;
    macd.push({ time: t, value: m });
    signal.push({ time: t, value: sig });
    histogram.push({
      time: t,
      value: h,
      color: h >= 0 ? 'rgba(8,153,129,0.75)' : 'rgba(242,54,69,0.75)',
    });
  }
  return { macd, signal, histogram };
}
