import { OHLCV } from '../types/market';

export interface AllScreenerTechnicals {
  // Candle & Volume
  open: number | null;
  high: number | null;
  low: number | null;
  dollarVolume: number | null;

  // Performance %
  change5dPct: number | null;
  change21dPct: number | null;
  change63dPct: number | null;
  change126dPct: number | null;
  change252dPct: number | null;
  high52w: number | null;
  low52w: number | null;
  dist52wHighPct: number | null;
  dist52wLowPct: number | null;
  range52wPosPct: number | null;

  // Moving Averages
  sma10: number | null;
  sma20: number | null;
  sma50: number | null;
  sma100: number | null;
  sma200: number | null;
  ema9: number | null;
  ema12: number | null;
  ema20: number | null;
  ema26: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  wma20: number | null;
  hma20: number | null;
  ichimokuTenkan: number | null;
  ichimokuKijun: number | null;
  ichimokuSenkouA: number | null;
  ichimokuSenkouB: number | null;

  // Price vs MA Distance %
  distEma20Pct: number | null;
  distEma50Pct: number | null;
  distEma200Pct: number | null;
  distSma50Pct: number | null;
  distSma200Pct: number | null;

  // Oscillators & Momentum
  rsi7: number | null;
  rsi14: number | null;
  rsi21: number | null;
  stochK: number | null;
  stochD: number | null;
  stochRsiK: number | null;
  stochRsiD: number | null;
  cci20: number | null;
  williamsR14: number | null;
  roc10: number | null;
  roc20: number | null;
  momentum10: number | null;
  ao: number | null;
  uo: number | null;
  mfi14: number | null;
  cmo14: number | null;
  tsi: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  macdState: 'bullish' | 'bearish' | 'neutral';
  bullPower13: number | null;
  bearPower13: number | null;

  // Trend & Directional
  plusDi14: number | null;
  minusDi14: number | null;
  aroonUp25: number | null;
  aroonDown25: number | null;
  aroonOsc25: number | null;
  supertrendValue: number | null;
  supertrendDir: 'bullish' | 'bearish' | 'neutral';
  psar: number | null;
  vortexPlus14: number | null;
  vortexMinus14: number | null;
  efficiencyRatio10: number | null;

  // Volatility & Bands
  atr14: number | null;
  atrPct: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  bbWidthPct: number | null;
  bbPercentB: number | null;
  kcUpper: number | null;
  kcMiddle: number | null;
  kcLower: number | null;
  donchianHigh20: number | null;
  donchianLow20: number | null;
  donchianMid20: number | null;
  histVol20: number | null;

  // Volume & Money Flow
  obv: number | null;
  cmf20: number | null;
  adLine: number | null;
  forceIndex13: number | null;

  // Classic Pivot Points (from prior bar)
  pivotP: number | null;
  pivotR1: number | null;
  pivotS1: number | null;
}

function round(v: number | null | undefined, digits = 2): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return Number(v.toFixed(digits));
}

function roundPrice(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return Number(v.toFixed(Math.abs(v) >= 10 ? 2 : 4));
}

function pctDiff(a: number, b: number | null): number | null {
  if (b === null || !Number.isFinite(b) || Math.abs(b) < 1e-12) return null;
  return round(((a - b) / b) * 100, 2);
}

function smaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function smaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return Number.isFinite(sum / period) ? sum / period : null;
}

function emaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function emaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  for (let i = period; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return Number.isFinite(ema) ? ema : null;
}

function wmaAt(values: number[], endIdx: number, period: number): number | null {
  if (endIdx < period - 1 || period <= 0) return null;
  let num = 0;
  const den = (period * (period + 1)) / 2;
  for (let i = 0; i < period; i++) {
    num += values[endIdx - period + 1 + i] * (i + 1);
  }
  return num / den;
}

function calcHmaLast(values: number[], period: number): number | null {
  const half = Math.max(1, Math.floor(period / 2));
  const sqrtLen = Math.max(1, Math.round(Math.sqrt(period)));
  if (values.length < period + sqrtLen) return null;
  const diff: number[] = [];
  for (let i = values.length - sqrtLen; i < values.length; i++) {
    const wHalf = wmaAt(values, i, half);
    const wFull = wmaAt(values, i, period);
    if (wHalf === null || wFull === null) return null;
    diff.push(2 * wHalf - wFull);
  }
  return wmaAt(diff, diff.length - 1, sqrtLen);
}

function calcRsiSeries(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  let ag = gains / period;
  let al = losses / period;
  out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}

function calcStochastic(candles: OHLCV[], period = 14, smoothK = 3, smoothD = 3): { k: number | null; d: number | null } {
  if (candles.length < period + smoothK + smoothD) return { k: null, d: null };
  const rawK: number[] = [];
  for (let i = period - 1; i < candles.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    rawK.push(hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100);
  }
  const kSeries = smaSeries(rawK, smoothK).filter((v): v is number => v !== null);
  if (kSeries.length < smoothD) return { k: null, d: null };
  return {
    k: round(kSeries[kSeries.length - 1], 2),
    d: round(smaLast(kSeries, smoothD), 2),
  };
}

function calcStochRsi(rsiVals: Array<number | null>, period = 14, smoothK = 3, smoothD = 3): { k: number | null; d: number | null } {
  const clean = rsiVals.filter((v): v is number => v !== null);
  if (clean.length < period + smoothK + smoothD) return { k: null, d: null };
  const raw: number[] = [];
  for (let i = period - 1; i < clean.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (clean[j] > hi) hi = clean[j];
      if (clean[j] < lo) lo = clean[j];
    }
    raw.push(hi === lo ? 50 : ((clean[i] - lo) / (hi - lo)) * 100);
  }
  const kSeries = smaSeries(raw, smoothK).filter((v): v is number => v !== null);
  if (kSeries.length < smoothD) return { k: null, d: null };
  return {
    k: round(kSeries[kSeries.length - 1], 2),
    d: round(smaLast(kSeries, smoothD), 2),
  };
}

function calcMacd(closes: number[]): {
  line: number | null;
  signal: number | null;
  hist: number | null;
  state: 'bullish' | 'bearish' | 'neutral';
} {
  if (closes.length < 35) return { line: null, signal: null, hist: null, state: 'neutral' };
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const macdArr: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (e12[i] !== null && e26[i] !== null) {
      macdArr.push((e12[i] as number) - (e26[i] as number));
    }
  }
  if (macdArr.length < 9) return { line: null, signal: null, hist: null, state: 'neutral' };
  const sig = emaLast(macdArr, 9);
  const line = macdArr[macdArr.length - 1];
  if (sig === null) return { line: round(line, 4), signal: null, hist: null, state: 'neutral' };
  const hist = line - sig;
  return {
    line: round(line, 4),
    signal: round(sig, 4),
    hist: round(hist, 4),
    state: hist > 0 ? 'bullish' : hist < 0 ? 'bearish' : 'neutral',
  };
}

function calcAtrLast(candles: OHLCV[], period = 14): number | null {
  if (candles.length <= period) return null;
  let atr = 0;
  for (let i = 1; i <= period; i++) {
    atr += Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }
  atr /= period;
  for (let i = period + 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    atr = (atr * (period - 1) + tr) / period;
  }
  return Number.isFinite(atr) ? atr : null;
}

function calcSupertrend(candles: OHLCV[], period = 10, mult = 3): { value: number | null; dir: 'bullish' | 'bearish' | 'neutral' } {
  if (candles.length < period + 2) return { value: null, dir: 'neutral' };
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
  let dir = 1;
  for (let i = period + 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    atr = (atr * (period - 1) + tr) / period;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + mult * atr;
    const basicLower = hl2 - mult * atr;
    const prevClose = candles[i - 1].close;
    upperBand = i === period + 1 || basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
    lowerBand = i === period + 1 || basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;
    if (candles[i].close > upperBand) dir = 1;
    else if (candles[i].close < lowerBand) dir = -1;
  }
  return {
    value: roundPrice(dir > 0 ? lowerBand : upperBand),
    dir: dir > 0 ? 'bullish' : 'bearish',
  };
}

function calcDirectionalIndicators(candles: OHLCV[], period = 14): { plusDi: number | null; minusDi: number | null } {
  if (candles.length <= period + 1) return { plusDi: null, minusDi: null };
  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 1; i <= period; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    trSmooth += tr;
    plusSmooth += up > dn && up > 0 ? up : 0;
    minusSmooth += dn > up && dn > 0 ? dn : 0;
  }
  for (let i = period + 1; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    trSmooth = trSmooth - trSmooth / period + tr;
    plusSmooth = plusSmooth - plusSmooth / period + (up > dn && up > 0 ? up : 0);
    minusSmooth = minusSmooth - minusSmooth / period + (dn > up && dn > 0 ? dn : 0);
  }
  if (trSmooth <= 1e-12) return { plusDi: null, minusDi: null };
  return {
    plusDi: round((plusSmooth / trSmooth) * 100, 1),
    minusDi: round((minusSmooth / trSmooth) * 100, 1),
  };
}

function calcParabolicSar(candles: OHLCV[], step = 0.02, maxStep = 0.2): number | null {
  if (candles.length < 5) return null;
  let bull = candles[1].close >= candles[0].close;
  let sar = bull ? candles[0].low : candles[0].high;
  let ep = bull ? candles[0].high : candles[0].low;
  let af = step;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    sar = sar + af * (ep - sar);
    if (bull) {
      if (i >= 2) sar = Math.min(sar, candles[i - 1].low, candles[i - 2].low);
      if (c.low < sar) {
        bull = false;
        sar = ep;
        ep = c.low;
        af = step;
      } else if (c.high > ep) {
        ep = c.high;
        af = Math.min(maxStep, af + step);
      }
    } else {
      if (i >= 2) sar = Math.max(sar, candles[i - 1].high, candles[i - 2].high);
      if (c.high > sar) {
        bull = true;
        sar = ep;
        ep = c.high;
        af = step;
      } else if (c.low < ep) {
        ep = c.low;
        af = Math.min(maxStep, af + step);
      }
    }
  }
  return roundPrice(sar);
}

function calcTsi(closes: number[], r = 25, s = 13): number | null {
  if (closes.length < r + s + 5) return null;
  const pc: number[] = [];
  const absPc: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    pc.push(d);
    absPc.push(Math.abs(d));
  }
  const pc1 = emaSeries(pc, r).filter((v): v is number => v !== null);
  const abs1 = emaSeries(absPc, r).filter((v): v is number => v !== null);
  const pc2 = emaLast(pc1, s);
  const abs2 = emaLast(abs1, s);
  if (pc2 === null || abs2 === null || Math.abs(abs2) < 1e-12) return null;
  return round((100 * pc2) / abs2, 2);
}

function calcAroon(candles: OHLCV[], period = 25): { up: number | null; down: number | null; osc: number | null } {
  if (candles.length < period + 1) return { up: null, down: null, osc: null };
  const start = candles.length - period - 1;
  let hiIdx = start;
  let loIdx = start;
  for (let i = start; i < candles.length; i++) {
    if (candles[i].high >= candles[hiIdx].high) hiIdx = i;
    if (candles[i].low <= candles[loIdx].low) loIdx = i;
  }
  const up = ((period - (candles.length - 1 - hiIdx)) / period) * 100;
  const down = ((period - (candles.length - 1 - loIdx)) / period) * 100;
  return { up: round(up, 1), down: round(down, 1), osc: round(up - down, 1) };
}

function calcMidpoint(candles: OHLCV[], period: number): number | null {
  if (candles.length < period) return null;
  let hh = -Infinity;
  let ll = Infinity;
  for (let i = candles.length - period; i < candles.length; i++) {
    if (candles[i].high > hh) hh = candles[i].high;
    if (candles[i].low < ll) ll = candles[i].low;
  }
  return (hh + ll) / 2;
}

export function computeAllScreenerTechnicals(candles: OHLCV[]): AllScreenerTechnicals {
  const n = candles.length;
  const latest = candles[n - 1];
  const prev = n >= 2 ? candles[n - 2] : latest;
  const price = latest.close;
  const closes = candles.map((c) => c.close);

  const changeNPct = (bars: number): number | null => {
    if (n <= bars) return null;
    const base = candles[n - 1 - bars].close;
    if (!base || base <= 0) return null;
    return round(((price - base) / base) * 100, 2);
  };

  // 52W Range
  const lookback252 = candles.slice(-252);
  const high52w = Math.max(...lookback252.map((c) => c.high));
  const low52w = Math.min(...lookback252.map((c) => c.low));
  const dist52wHighPct = high52w > 0 ? round(((price - high52w) / high52w) * 100, 2) : null;
  const dist52wLowPct = low52w > 0 ? round(((price - low52w) / low52w) * 100, 2) : null;
  const range52wPosPct = high52w > low52w ? round(((price - low52w) / (high52w - low52w)) * 100, 1) : null;

  // Moving Averages
  const sma10 = smaLast(closes, 10);
  const sma20 = smaLast(closes, 20);
  const sma50 = smaLast(closes, 50);
  const sma100 = smaLast(closes, 100);
  const sma200 = smaLast(closes, 200);
  const ema9 = emaLast(closes, 9);
  const ema12 = emaLast(closes, 12);
  const ema13 = emaLast(closes, 13);
  const ema20 = emaLast(closes, 20);
  const ema26 = emaLast(closes, 26);
  const ema50 = emaLast(closes, 50);
  const ema100 = emaLast(closes, 100);
  const ema200 = emaLast(closes, 200);
  const wma20 = wmaAt(closes, n - 1, 20);
  const hma20 = calcHmaLast(closes, 20);

  // Ichimoku
  const tenkan = calcMidpoint(candles, 9);
  const kijun = calcMidpoint(candles, 26);
  const senkouA = tenkan !== null && kijun !== null ? (tenkan + kijun) / 2 : null;
  const senkouB = calcMidpoint(candles, 52);

  // Oscillators
  const rsi7Arr = calcRsiSeries(closes, 7);
  const rsi14Arr = calcRsiSeries(closes, 14);
  const rsi21Arr = calcRsiSeries(closes, 21);
  const rsi7 = round(rsi7Arr[n - 1], 2);
  const rsi14 = round(rsi14Arr[n - 1], 2);
  const rsi21 = round(rsi21Arr[n - 1], 2);
  const stoch = calcStochastic(candles, 14, 3, 3);
  const stochRsi = calcStochRsi(rsi14Arr, 14, 3, 3);

  // CCI 20
  let cci20: number | null = null;
  if (n >= 20) {
    const tps: number[] = [];
    for (let i = n - 20; i < n; i++) tps.push((candles[i].high + candles[i].low + candles[i].close) / 3);
    const meanTp = tps.reduce((a, b) => a + b, 0) / 20;
    const meanDev = tps.reduce((a, b) => a + Math.abs(b - meanTp), 0) / 20;
    cci20 = meanDev > 1e-12 ? round((tps[tps.length - 1] - meanTp) / (0.015 * meanDev), 1) : 0;
  }

  // Williams %R 14
  let williamsR14: number | null = null;
  if (n >= 14) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = n - 14; i < n; i++) {
      if (candles[i].high > hh) hh = candles[i].high;
      if (candles[i].low < ll) ll = candles[i].low;
    }
    williamsR14 = hh > ll ? round(((hh - price) / (hh - ll)) * -100, 1) : -50;
  }

  // ROC & Momentum
  const roc10 = n > 10 && closes[n - 11] > 0 ? round(((price - closes[n - 11]) / closes[n - 11]) * 100, 2) : null;
  const roc20 = n > 20 && closes[n - 21] > 0 ? round(((price - closes[n - 21]) / closes[n - 21]) * 100, 2) : null;
  const momentum10 = n > 10 ? roundPrice(price - closes[n - 11]) : null;

  // Awesome Oscillator (SMA5 - SMA34 of median price)
  const medians = candles.map((c) => (c.high + c.low) / 2);
  const aoSma5 = smaLast(medians, 5);
  const aoSma34 = smaLast(medians, 34);
  const ao = aoSma5 !== null && aoSma34 !== null ? round(aoSma5 - aoSma34, 4) : null;

  // Ultimate Oscillator (7, 14, 28)
  let uo: number | null = null;
  if (n >= 29) {
    const bp: number[] = [];
    const tr: number[] = [];
    for (let i = n - 28; i < n; i++) {
      const pc = candles[i - 1].close;
      bp.push(candles[i].close - Math.min(candles[i].low, pc));
      tr.push(Math.max(candles[i].high, pc) - Math.min(candles[i].low, pc));
    }
    const avg = (len: number) => {
      let sBp = 0;
      let sTr = 0;
      for (let i = bp.length - len; i < bp.length; i++) {
        sBp += bp[i];
        sTr += tr[i];
      }
      return sTr > 1e-12 ? sBp / sTr : 0.5;
    };
    uo = round((100 * (4 * avg(7) + 2 * avg(14) + avg(28))) / 7, 1);
  }

  // MFI 14
  let mfi14: number | null = null;
  if (n >= 15) {
    let posFlow = 0;
    let negFlow = 0;
    for (let i = n - 14; i < n; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
      const mf = tp * (candles[i].volume || 0);
      if (tp > prevTp) posFlow += mf;
      else if (tp < prevTp) negFlow += mf;
    }
    if (negFlow === 0) mfi14 = posFlow === 0 ? 50 : 100;
    else mfi14 = round(100 - 100 / (1 + posFlow / negFlow), 1);
  }

  // CMO 14
  let cmo14: number | null = null;
  if (n >= 15) {
    let upSum = 0;
    let dnSum = 0;
    for (let i = n - 14; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      if (d > 0) upSum += d;
      else dnSum -= d;
    }
    cmo14 = upSum + dnSum > 1e-12 ? round(((upSum - dnSum) / (upSum + dnSum)) * 100, 1) : 0;
  }

  const macd = calcMacd(closes);
  const tsi = calcTsi(closes);
  const bullPower13 = ema13 !== null ? roundPrice(latest.high - ema13) : null;
  const bearPower13 = ema13 !== null ? roundPrice(latest.low - ema13) : null;

  // Trend & Directional
  const di = calcDirectionalIndicators(candles, 14);
  const aroon = calcAroon(candles, 25);
  const st = calcSupertrend(candles, 10, 3);
  const psar = calcParabolicSar(candles);

  // Vortex 14
  let vortexPlus14: number | null = null;
  let vortexMinus14: number | null = null;
  if (n >= 15) {
    let vmP = 0;
    let vmM = 0;
    let trSum = 0;
    for (let i = n - 14; i < n; i++) {
      vmP += Math.abs(candles[i].high - candles[i - 1].low);
      vmM += Math.abs(candles[i].low - candles[i - 1].high);
      trSum += Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
    }
    if (trSum > 1e-12) {
      vortexPlus14 = round(vmP / trSum, 3);
      vortexMinus14 = round(vmM / trSum, 3);
    }
  }

  // Kaufman Efficiency Ratio 10
  let efficiencyRatio10: number | null = null;
  if (n >= 11) {
    const change = Math.abs(closes[n - 1] - closes[n - 11]);
    let vol = 0;
    for (let i = n - 10; i < n; i++) vol += Math.abs(closes[i] - closes[i - 1]);
    efficiencyRatio10 = vol > 1e-12 ? round(change / vol, 3) : 0;
  }

  // Volatility & Bands
  const atr14 = calcAtrLast(candles, 14);
  const atrPct = atr14 !== null && price > 0 ? round((atr14 / price) * 100, 2) : null;

  let bbUpper: number | null = null;
  let bbMiddle: number | null = null;
  let bbLower: number | null = null;
  let bbWidthPct: number | null = null;
  let bbPercentB: number | null = null;
  if (n >= 20 && sma20 !== null) {
    let varSum = 0;
    for (let i = n - 20; i < n; i++) {
      const d = closes[i] - sma20;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / 20);
    bbMiddle = roundPrice(sma20);
    bbUpper = roundPrice(sma20 + 2 * sd);
    bbLower = roundPrice(sma20 - 2 * sd);
    if (sma20 > 0) bbWidthPct = round(((4 * sd) / sma20) * 100, 2);
    if (sd > 1e-12) bbPercentB = round((price - (sma20 - 2 * sd)) / (4 * sd), 3);
  }

  // Keltner Channels (EMA20 ± 2 * ATR14)
  const kcMiddle = roundPrice(ema20);
  const kcUpper = ema20 !== null && atr14 !== null ? roundPrice(ema20 + 2 * atr14) : null;
  const kcLower = ema20 !== null && atr14 !== null ? roundPrice(ema20 - 2 * atr14) : null;

  // Donchian Channels 20
  let donchianHigh20: number | null = null;
  let donchianLow20: number | null = null;
  let donchianMid20: number | null = null;
  if (n >= 20) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let i = n - 20; i < n; i++) {
      if (candles[i].high > hh) hh = candles[i].high;
      if (candles[i].low < ll) ll = candles[i].low;
    }
    donchianHigh20 = roundPrice(hh);
    donchianLow20 = roundPrice(ll);
    donchianMid20 = roundPrice((hh + ll) / 2);
  }

  // Historical Volatility 20 (annualized %)
  let histVol20: number | null = null;
  if (n >= 21) {
    const rets: number[] = [];
    for (let i = n - 20; i < n; i++) {
      if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
    }
    if (rets.length >= 15) {
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const v = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
      histVol20 = round(Math.sqrt(v) * Math.sqrt(252) * 100, 1);
    }
  }

  // Volume & Money Flow
  let obv = 0;
  let adLine = 0;
  const fiRaw: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const vol = c.volume || 0;
    if (i > 0) {
      if (c.close > candles[i - 1].close) obv += vol;
      else if (c.close < candles[i - 1].close) obv -= vol;
      fiRaw.push((c.close - candles[i - 1].close) * vol);
    }
    const hl = c.high - c.low;
    if (hl > 1e-12) {
      const mfm = ((c.close - c.low) - (c.high - c.close)) / hl;
      adLine += mfm * vol;
    }
  }
  const forceIndex13 = fiRaw.length >= 13 ? round(emaLast(fiRaw, 13), 0) : null;

  // Chaikin Money Flow 20
  let cmf20: number | null = null;
  if (n >= 20) {
    let mfvSum = 0;
    let volSum = 0;
    for (let i = n - 20; i < n; i++) {
      const c = candles[i];
      const vol = c.volume || 0;
      const hl = c.high - c.low;
      if (hl > 1e-12) {
        const mfm = ((c.close - c.low) - (c.high - c.close)) / hl;
        mfvSum += mfm * vol;
      }
      volSum += vol;
    }
    cmf20 = volSum > 0 ? round(mfvSum / volSum, 3) : 0;
  }

  // Classic Pivot Points from prior bar
  const pivotP = (prev.high + prev.low + prev.close) / 3;
  const pivotR1 = 2 * pivotP - prev.low;
  const pivotS1 = 2 * pivotP - prev.high;

  return {
    open: roundPrice(latest.open),
    high: roundPrice(latest.high),
    low: roundPrice(latest.low),
    dollarVolume: round(price * (latest.volume || 0), 0),

    change5dPct: changeNPct(5),
    change21dPct: changeNPct(21),
    change63dPct: changeNPct(63),
    change126dPct: changeNPct(126),
    change252dPct: changeNPct(252),
    high52w: roundPrice(high52w),
    low52w: roundPrice(low52w),
    dist52wHighPct,
    dist52wLowPct,
    range52wPosPct,

    sma10: roundPrice(sma10),
    sma20: roundPrice(sma20),
    sma50: roundPrice(sma50),
    sma100: roundPrice(sma100),
    sma200: roundPrice(sma200),
    ema9: roundPrice(ema9),
    ema12: roundPrice(ema12),
    ema20: roundPrice(ema20),
    ema26: roundPrice(ema26),
    ema50: roundPrice(ema50),
    ema100: roundPrice(ema100),
    ema200: roundPrice(ema200),
    wma20: roundPrice(wma20),
    hma20: roundPrice(hma20),
    ichimokuTenkan: roundPrice(tenkan),
    ichimokuKijun: roundPrice(kijun),
    ichimokuSenkouA: roundPrice(senkouA),
    ichimokuSenkouB: roundPrice(senkouB),

    distEma20Pct: pctDiff(price, ema20),
    distEma50Pct: pctDiff(price, ema50),
    distEma200Pct: pctDiff(price, ema200),
    distSma50Pct: pctDiff(price, sma50),
    distSma200Pct: pctDiff(price, sma200),

    rsi7,
    rsi14,
    rsi21,
    stochK: stoch.k,
    stochD: stoch.d,
    stochRsiK: stochRsi.k,
    stochRsiD: stochRsi.d,
    cci20,
    williamsR14,
    roc10,
    roc20,
    momentum10,
    ao,
    uo,
    mfi14,
    cmo14,
    tsi,
    macdLine: macd.line,
    macdSignal: macd.signal,
    macdHist: macd.hist,
    macdState: macd.state,
    bullPower13,
    bearPower13,

    plusDi14: di.plusDi,
    minusDi14: di.minusDi,
    aroonUp25: aroon.up,
    aroonDown25: aroon.down,
    aroonOsc25: aroon.osc,
    supertrendValue: st.value,
    supertrendDir: st.dir,
    psar,
    vortexPlus14,
    vortexMinus14,
    efficiencyRatio10,

    atr14: roundPrice(atr14),
    atrPct,
    bbUpper,
    bbMiddle,
    bbLower,
    bbWidthPct,
    bbPercentB,
    kcUpper,
    kcMiddle,
    kcLower,
    donchianHigh20,
    donchianLow20,
    donchianMid20,
    histVol20,

    obv: Math.round(obv),
    cmf20,
    adLine: Math.round(adLine),
    forceIndex13,

    pivotP: roundPrice(pivotP),
    pivotR1: roundPrice(pivotR1),
    pivotS1: roundPrice(pivotS1),
  };
}
