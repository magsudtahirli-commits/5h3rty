import {
  DcfModelInputs,
  DcfModelResult,
  EquityPoint,
  StrategyBacktestSummary,
  TrackedSignalRecord,
} from '../types/intelligence';
import { OHLCV } from '../types/market';

export function computeDcfIntrinsicValue(params: {
  currentPrice: number;
  freeCashFlow: number | null;
  revenue: number | null;
  sharesOutstanding: number | null;
  totalCash: number | null;
  totalDebt: number | null;
  inputs: DcfModelInputs;
}): DcfModelResult {
  const { currentPrice, freeCashFlow, revenue, sharesOutstanding, totalCash, totalDebt, inputs } = params;
  const g = Math.max(-0.2, Math.min(0.45, inputs.revenueGrowthPct / 100));
  const wacc = Math.max(0.05, Math.min(0.22, inputs.discountRatePct / 100));
  const tg = Math.max(0, Math.min(wacc - 0.015, inputs.terminalGrowthPct / 100));
  const years = Math.max(3, Math.min(10, Math.round(inputs.projectionYears)));

  const baseFcf =
    freeCashFlow !== null && freeCashFlow > 0
      ? freeCashFlow
      : revenue !== null && revenue > 0
      ? revenue * Math.max(0.02, inputs.fcfMarginPct / 100)
      : 0;

  if (!baseFcf || !sharesOutstanding || sharesOutstanding <= 0 || currentPrice <= 0) {
    return {
      intrinsicValuePerShare: 0,
      currentPrice,
      upsidePct: 0,
      verdict: 'FAIR VALUE',
      pvOfCashFlows: 0,
      pvOfTerminalValue: 0,
      enterpriseValue: 0,
      equityValue: 0,
    };
  }

  let pvCf = 0;
  let projectedFcf = baseFcf;
  for (let yr = 1; yr <= years; yr++) {
    // Smooth fade toward terminal growth in later years
    const fadeFactor = yr <= Math.ceil(years / 2) ? 1 : Math.max(0.4, 1 - (yr - Math.ceil(years / 2)) * 0.14);
    const yrGrowth = tg + (g - tg) * fadeFactor;
    projectedFcf *= 1 + yrGrowth;
    pvCf += projectedFcf / Math.pow(1 + wacc, yr);
  }

  const terminalValue = (projectedFcf * (1 + tg)) / (wacc - tg);
  const pvTerminal = terminalValue / Math.pow(1 + wacc, years);
  const ev = pvCf + pvTerminal;
  const netCash = (totalCash ?? 0) - (totalDebt ?? 0);
  const equityValue = Math.max(0, ev + netCash);
  const intrinsicPerShare = equityValue / sharesOutstanding;
  const upsidePct = ((intrinsicPerShare - currentPrice) / currentPrice) * 100;
  const verdict: DcfModelResult['verdict'] =
    upsidePct >= 15 ? 'UNDERVALUED' : upsidePct <= -15 ? 'OVERVALUED' : 'FAIR VALUE';

  return {
    intrinsicValuePerShare: Number(intrinsicPerShare.toFixed(2)),
    currentPrice,
    upsidePct: Number(upsidePct.toFixed(1)),
    verdict,
    pvOfCashFlows: Math.round(pvCf),
    pvOfTerminalValue: Math.round(pvTerminal),
    enterpriseValue: Math.round(ev),
    equityValue: Math.round(equityValue),
  };
}

export function computePositionSizing(params: {
  accountSize: number;
  riskPct: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1?: number | null;
  takeProfit2?: number | null;
  atrPct?: number | null;
}) {
  const { accountSize, riskPct, entryPrice, stopLoss, takeProfit1, takeProfit2, atrPct } = params;
  const safeAccount = Math.max(0, accountSize);
  const safeRiskPct = Math.max(0.1, Math.min(20, riskPct));
  const maxRiskDollars = safeAccount * (safeRiskPct / 100);
  const riskPerShare = Math.abs(entryPrice - stopLoss);
  const isLong = stopLoss < entryPrice;
  const shares = riskPerShare > 0 ? Math.floor(maxRiskDollars / riskPerShare) : 0;
  const positionValue = shares * entryPrice;
  const pctOfAccount = safeAccount > 0 ? (positionValue / safeAccount) * 100 : 0;
  const riskPctPerShare = entryPrice > 0 ? (riskPerShare / entryPrice) * 100 : 0;

  const tp1 =
    takeProfit1 && takeProfit1 > 0
      ? takeProfit1
      : isLong
      ? entryPrice + riskPerShare * 2
      : Math.max(0.01, entryPrice - riskPerShare * 2);
  const tp2 =
    takeProfit2 && takeProfit2 > 0
      ? takeProfit2
      : isLong
      ? entryPrice + riskPerShare * 3
      : Math.max(0.01, entryPrice - riskPerShare * 3);
  const tp3 = isLong ? entryPrice + riskPerShare * 4 : Math.max(0.01, entryPrice - riskPerShare * 4);

  const rr1 = riskPerShare > 0 ? Math.abs(tp1 - entryPrice) / riskPerShare : 0;
  const rr2 = riskPerShare > 0 ? Math.abs(tp2 - entryPrice) / riskPerShare : 0;
  const rr3 = riskPerShare > 0 ? Math.abs(tp3 - entryPrice) / riskPerShare : 0;

  const volAdjustedRiskLabel =
    atrPct == null
      ? 'MODERATE'
      : atrPct >= 5
      ? 'VERY HIGH'
      : atrPct >= 3
      ? 'HIGH'
      : atrPct >= 1.5
      ? 'MODERATE'
      : 'LOW';

  return {
    direction: isLong ? 'LONG' : 'SHORT',
    shares,
    positionValue: Number(positionValue.toFixed(2)),
    pctOfAccount: Number(pctOfAccount.toFixed(1)),
    maxRiskDollars: Number(maxRiskDollars.toFixed(2)),
    riskPerShare: Number(riskPerShare.toFixed(2)),
    riskPctPerShare: Number(riskPctPerShare.toFixed(2)),
    volAdjustedRiskLabel,
    scenarios: [
      { label: 'TP1 (Conservative)', price: Number(tp1.toFixed(2)), rr: Number(rr1.toFixed(2)), profitDollars: Number((shares * Math.abs(tp1 - entryPrice)).toFixed(2)) },
      { label: 'TP2 (Base Target)', price: Number(tp2.toFixed(2)), rr: Number(rr2.toFixed(2)), profitDollars: Number((shares * Math.abs(tp2 - entryPrice)).toFixed(2)) },
      { label: 'TP3 (Stretch)', price: Number(tp3.toFixed(2)), rr: Number(rr3.toFixed(2)), profitDollars: Number((shares * Math.abs(tp3 - entryPrice)).toFixed(2)) },
    ],
  };
}

function calcEma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(values[0] ?? 0);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcRsi(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(50);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = Math.max(0, delta);
    const loss = Math.max(0, -delta);
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    if (i >= period) {
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

export function simulateMultiStrategyBacktest(
  candles: OHLCV[],
  initialCapital = 10000
): StrategyBacktestSummary[] {
  if (candles.length < 25) return [];
  const closes = candles.map((c) => c.close);
  const ema9 = calcEma(closes, 9);
  const ema21 = calcEma(closes, 21);
  const rsi14 = calcRsi(closes, 14);

  const runStrategy = (
    id: string,
    name: string,
    description: string,
    shouldEnter: (i: number) => boolean,
    shouldExit: (i: number) => boolean
  ): StrategyBacktestSummary => {
    let cash = initialCapital;
    let shares = 0;
    let entryPrice = 0;
    let peak = initialCapital;
    let maxDd = 0;
    const tradeReturns: number[] = [];
    const barReturns: number[] = [];
    const curve: EquityPoint[] = [];

    for (let i = 0; i < candles.length; i++) {
      const price = candles[i].close;
      if (shares === 0 && i >= 21 && shouldEnter(i)) {
        shares = cash / price;
        entryPrice = price;
        cash = 0;
      } else if (shares > 0 && (shouldExit(i) || i === candles.length - 1)) {
        const exitProceeds = shares * price;
        const retPct = entryPrice > 0 ? ((price - entryPrice) / entryPrice) * 100 : 0;
        tradeReturns.push(retPct);
        cash = exitProceeds;
        shares = 0;
        entryPrice = 0;
      }
      const eq = cash + shares * price;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      if (curve.length > 0) {
        const prevEq = curve[curve.length - 1].value;
        if (prevEq > 0) barReturns.push((eq - prevEq) / prevEq);
      }
      curve.push({
        time: candles[i].time,
        dateLabel: new Date(candles[i].time).toISOString().slice(0, 10),
        value: Number(eq.toFixed(2)),
        drawdownPct: Number(dd.toFixed(2)),
      });
    }

    const wins = tradeReturns.filter((r) => r > 0);
    const losses = tradeReturns.filter((r) => r <= 0);
    const grossWin = wins.reduce((s, r) => s + r, 0);
    const grossLoss = Math.abs(losses.reduce((s, r) => s + r, 0));
    const finalEquity = curve[curve.length - 1]?.value ?? initialCapital;
    const totalReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
    const avgBar = barReturns.length > 0 ? barReturns.reduce((s, r) => s + r, 0) / barReturns.length : 0;
    const stdBar =
      barReturns.length > 1
        ? Math.sqrt(barReturns.reduce((s, r) => s + Math.pow(r - avgBar, 2), 0) / (barReturns.length - 1))
        : 0;
    const sharpe = stdBar > 0 ? (avgBar / stdBar) * Math.sqrt(252) : 0;

    // Downsample curve cleanly to <= 90 points for fast charting
    const step = Math.max(1, Math.floor(curve.length / 90));
    const sampled = curve.filter((_, idx) => idx % step === 0 || idx === curve.length - 1);

    return {
      id,
      name,
      description,
      tradesCount: tradeReturns.length,
      winRate: tradeReturns.length > 0 ? Number(((wins.length / tradeReturns.length) * 100).toFixed(1)) : 0,
      totalReturnPct: Number(totalReturnPct.toFixed(2)),
      maxDrawdownPct: Number(maxDd.toFixed(2)),
      profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0,
      sharpeRatio: Number(sharpe.toFixed(2)),
      avgTradePct:
        tradeReturns.length > 0
          ? Number((tradeReturns.reduce((s, r) => s + r, 0) / tradeReturns.length).toFixed(2))
          : 0,
      finalEquity: Number(finalEquity.toFixed(2)),
      equityCurve: sampled,
    };
  };

  return [
    runStrategy(
      'ema_trend',
      'EMA 9/21 Trend Follow',
      'Enters long when EMA9 crosses above EMA21 and exits on bearish cross.',
      (i) => ema9[i] > ema21[i] && ema9[i - 1] <= ema21[i - 1],
      (i) => ema9[i] < ema21[i]
    ),
    runStrategy(
      'rsi_reversion',
      'RSI Mean Reversion',
      'Buys oversold dips (RSI < 34) and takes profits into strength (RSI > 66).',
      (i) => rsi14[i] < 34 && candles[i].close > candles[i].open,
      (i) => rsi14[i] > 66
    ),
    runStrategy(
      'donchian_breakout',
      '20-Bar Breakout',
      'Captures momentum breakouts above the prior 20-bar high; exits below 10-bar low.',
      (i) => {
        let hi = -Infinity;
        for (let j = Math.max(0, i - 20); j < i; j++) hi = Math.max(hi, candles[j].high);
        return candles[i].close > hi;
      },
      (i) => {
        let lo = Infinity;
        for (let j = Math.max(0, i - 10); j < i; j++) lo = Math.min(lo, candles[j].low);
        return candles[i].close < lo;
      }
    ),
    runStrategy(
      'buy_hold',
      'Buy & Hold Benchmark',
      'Buys on start date and holds through the end date for baseline comparison.',
      (i) => i === 21,
      () => false
    ),
  ];
}

export function aggregateSignalPerformance(records: TrackedSignalRecord[]) {
  const evaluated = records.filter((r) => r.actualReturnPct !== undefined);
  const directionalReturn = (r: TrackedSignalRecord) => {
    const raw = r.actualReturnPct ?? 0;
    return r.signal.includes('SELL') ? -raw : raw;
  };
  const groupStats = (items: TrackedSignalRecord[]) => {
    const done = items.filter((r) => r.outcome === 'HIT' || r.outcome === 'MISS');
    const hits = done.filter((r) => r.outcome === 'HIT').length;
    const avgMove =
      items.filter((r) => r.actualReturnPct !== undefined).length > 0
        ? items
            .filter((r) => r.actualReturnPct !== undefined)
            .reduce((s, r) => s + directionalReturn(r), 0) /
          items.filter((r) => r.actualReturnPct !== undefined).length
        : 0;
    return {
      total: items.length,
      evaluated: done.length,
      hits,
      hitRate: done.length > 0 ? Number(((hits / done.length) * 100).toFixed(1)) : 0,
      avgDirReturnPct: Number(avgMove.toFixed(2)),
    };
  };

  const mapBy = (keyFn: (r: TrackedSignalRecord) => string) => {
    const groups = new Map<string, TrackedSignalRecord[]>();
    for (const r of records) {
      const k = keyFn(r) || 'OTHER';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    return Array.from(groups.entries())
      .map(([key, items]) => ({ key, ...groupStats(items) }))
      .sort((a, b) => b.total - a.total);
  };

  return {
    overall: groupStats(records),
    evaluatedCount: evaluated.length,
    byTicker: mapBy((r) => r.symbol).slice(0, 12),
    byTimeframe: mapBy((r) => r.timeframe),
    byRegime: mapBy((r) => r.regime).slice(0, 8),
    bySignalTier: mapBy((r) => r.signal),
    strongBuyVsBuy: {
      strongBuy: groupStats(records.filter((r) => r.signal === 'STRONG BUY')),
      buy: groupStats(records.filter((r) => r.signal === 'BUY / BULLISH BIAS')),
      strongSell: groupStats(records.filter((r) => r.signal === 'STRONG SELL')),
      sell: groupStats(records.filter((r) => r.signal === 'SELL / BEARISH BIAS')),
    },
  };
}

export function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 5) return 0;
  const xs = a.slice(-n);
  const ys = b.slice(-n);
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 0 ? Number((num / den).toFixed(2)) : 0;
}
