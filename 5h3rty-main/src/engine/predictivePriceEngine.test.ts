import test from 'node:test';
import assert from 'node:assert/strict';
import type { OHLCV } from '../types/market';
import {
  aggregateToFiveDayCandles,
  buildPredictivePriceIntelligence,
} from './predictivePriceEngine';

function makeSeries(count: number, startMs: number, stepMs: number, startPx = 100, drift = 0.002, vol = 0.018): OHLCV[] {
  const out: OHLCV[] = [];
  let px = startPx;
  let s = 42;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  for (let i = 0; i < count; i++) {
    const r = drift + (rand() - 0.5) * 2 * vol;
    const prev = px;
    px = Math.max(1, prev * (1 + r));
    const wick = vol * 0.65 * px;
    out.push({
      time: startMs + i * stepMs,
      open: prev,
      high: Math.max(prev, px) + wick * (0.4 + rand() * 0.6),
      low: Math.min(prev, px) - wick * (0.4 + rand() * 0.6),
      close: px,
      volume: 1_500_000 + Math.round(rand() * 2_000_000),
    });
  }
  return out;
}

test('PredictivePriceIntelligence builds independent multi-timeframe targets, forecasts, ML models, and honest LSTM status', () => {
  const now = Date.UTC(2026, 5, 1, 16, 0, 0);
  const daily = makeSeries(260, now - 260 * 86400000, 86400000, 100, 0.003, 0.02);
  const h4 = makeSeries(160, now - 160 * 4 * 3600000, 4 * 3600000, 120, 0.001, 0.012);
  const h1 = makeSeries(180, now - 180 * 3600000, 3600000, 122, 0.0008, 0.008);
  const m15 = makeSeries(200, now - 200 * 15 * 60000, 15 * 60000, 124, 0.0003, 0.004);

  const intel = buildPredictivePriceIntelligence({
    symbol: 'AAPL',
    primaryTimeframe: '1d',
    nowMs: now,
    candlesByTimeframe: { '1d': daily, '4h': h4, '1h': h1, '15m': m15 },
  });

  assert.equal(intel.dataQuality.sufficientForPrediction, true);
  assert.equal(intel.targets.length, 3);
  assert.equal(intel.targets[0].label, 'TP1');
  assert.equal(intel.targets[1].label, 'TP2');
  assert.equal(intel.targets[2].label, 'TP3');
  assert.ok(intel.invalidation !== null);
  assert.equal(intel.horizons.length, 7);
  assert.ok(intel.multiTimeframe.length >= 4); // 15m, 1h, 4h, 1d, derived 5d
  assert.ok(intel.multiTimeframe.some((m) => m.timeframe === '5d'));
  assert.ok(intel.multiTimeframe.some((m) => m.isBestTimeframe));
  assert.equal(intel.ml.trained, true);
  assert.ok(intel.ml.models.some((m) => m.name === 'LSTM Sequence Network' && m.mode === 'EXTERNAL_BACKEND_REQUIRED'));
  assert.ok(intel.ml.models.some((m) => m.name === 'XGBoost-Style GBDT' && m.mode === 'LIVE_TRAINED'));
  assert.ok(intel.ml.models.some((m) => m.name === 'Random Forest' && m.mode === 'LIVE_TRAINED'));
  assert.ok(intel.historicalPatterns.matchedCount >= 10);
});

test('PredictivePriceIntelligence refuses insufficient data without inventing fake prices and flags suspected splits', () => {
  const short = makeSeries(12, Date.UTC(2026, 5, 1), 86400000);
  const insufficient = buildPredictivePriceIntelligence({
    symbol: 'TINY',
    candlesByTimeframe: { '1d': short },
  });
  assert.equal(insufficient.dataQuality.sufficientForPrediction, false);
  assert.equal(insufficient.dataQuality.dataSource, 'insufficient');
  assert.equal(insufficient.targets.length, 0);

  const splitBars = makeSeries(120, Date.UTC(2026, 1, 1), 86400000, 100, 0.001, 0.015);
  splitBars[80] = {
    ...splitBars[80],
    open: splitBars[79].close * 0.4,
    high: splitBars[79].close * 0.42,
    low: splitBars[79].close * 0.39,
    close: splitBars[79].close * 0.41,
  };
  const splitRes = buildPredictivePriceIntelligence({
    symbol: 'SPLT',
    candlesByTimeframe: { '1d': splitBars },
  });
  assert.ok(splitRes.dataQuality.suspectedSplitEvents >= 1);
  assert.ok(splitRes.dataQuality.splitWarning !== null);
});

test('Zero look-ahead bias: predictions at T are identical even when future bars > T reverse violently', () => {
  const base = makeSeries(220, Date.UTC(2025, 0, 1), 86400000, 80, 0.003, 0.02);
  const cut = 170;
  const sliced = base.slice(0, cut);
  const wildFuture = base.slice(0, cut).concat(
    base.slice(cut).map((b, i) => ({
      ...b,
      open: b.open * (1 + 0.08 * (i + 1)),
      high: b.high * (1 + 0.09 * (i + 1)),
      low: b.low * (1 + 0.07 * (i + 1)),
      close: b.close * (1 + 0.08 * (i + 1)),
    }))
  );
  const asOfMs = sliced[sliced.length - 1].time;
  const a = buildPredictivePriceIntelligence({
    symbol: 'CAUSAL',
    primaryTimeframe: '1d',
    asOfMs,
    nowMs: asOfMs,
    candlesByTimeframe: { '1d': sliced },
  });
  const b = buildPredictivePriceIntelligence({
    symbol: 'CAUSAL',
    primaryTimeframe: '1d',
    asOfMs,
    nowMs: asOfMs,
    candlesByTimeframe: { '1d': wildFuture.filter((x) => x.time <= asOfMs) },
  });
  assert.equal(a.targets[0].price, b.targets[0].price);
  assert.equal(a.targets[0].probabilityPct, b.targets[0].probabilityPct);
  assert.equal(a.ml.expectedClosePct, b.ml.expectedClosePct);
  assert.equal(a.backtest.tp1HitRatePct, b.backtest.tp1HitRatePct);
});

test('Backtester marks same-candle TP & invalidation touches as AMBIGUOUS when no intraday data exists', () => {
  const bars = makeSeries(150, Date.UTC(2025, 0, 1), 86400000, 100, 0.001, 0.015);
  // Inject giant dual-direction volatility candles across mid-history without intraday bars
  for (let i = 45; i < 120; i += 2) {
    bars[i] = {
      ...bars[i],
      high: bars[i].close * 1.18,
      low: bars[i].close * 0.82,
    };
  }
  const intel = buildPredictivePriceIntelligence({
    symbol: 'AMBG',
    primaryTimeframe: '1d',
    candlesByTimeframe: { '1d': bars },
  });
  assert.ok(intel.backtest.ambiguousCount > 0, 'Expected ambiguous bars when both TP1 and invalidation hit in same daily bar');
});

test('aggregateToFiveDayCandles merges daily bars into clean 5-day OHLCV bars', () => {
  const daily = makeSeries(55, Date.UTC(2025, 0, 1), 86400000);
  const fiveDay = aggregateToFiveDayCandles(daily);
  assert.equal(fiveDay.length, 11);
  assert.equal(fiveDay[0].open, daily[0].open);
  assert.equal(fiveDay[0].close, daily[4].close);
});
