import { parentPort } from 'worker_threads';
import {
  MarketType,
  OHLCV,
  ScreenerRow,
  SignalType,
  Timeframe,
  TradeStyle,
} from '../types/market';
import { evaluateForScreener } from './indicators';
import { passesPrecisionFilter } from './precisionFilter';
import { computeForwardOutcome } from './timeTravel';
import { MarketBenchmarkData } from './marketContext';
import { buildScreenerRow, matchesVolatilityFilter } from './screenerEngine';

interface SetBenchmarkMsg {
  type: 'setBenchmark';
  benchmarkId: number;
  spyBuf?: Float64Array;
  vixBuf?: Float64Array;
}

interface EvalJobMsg {
  type: 'eval';
  id: number;
  candlesBuf: Float64Array;
  fullCandlesBuf?: Float64Array;
  item: {
    Symbol: string;
    Name?: string;
    Sector?: string;
    Industry?: string;
  };
  market: MarketType;
  timeframe: Timeframe;
  tradeStyle: TradeStyle;
  signalChoice: string;
  wantedCallsArr: SignalType[];
  minConfidence: number;
  minWinRate: number;
  minAbsScore: number;
  targetProfitPct: number;
  maxRiskPct: number;
  holdDays: number;
  asOfMs: number | null;
  volatilityRatings?: number[];
  minVolatility?: number;
  maxVolatility?: number;
  benchmarkId: number;
}

type WorkerMsg = SetBenchmarkMsg | EvalJobMsg;

let cachedBenchmarkId = -1;
let cachedBenchmark: MarketBenchmarkData | undefined;
const wantedCache = new Map<string, Set<SignalType>>();
const volSetCache = new Map<string, Set<number>>();

function unpackCandles(buf: Float64Array): OHLCV[] {
  const n = (buf.length / 6) | 0;
  const out = new Array<OHLCV>(n);
  for (let i = 0, o = 0; i < n; i++, o += 6) {
    out[i] = {
      time: buf[o],
      open: buf[o + 1],
      high: buf[o + 2],
      low: buf[o + 3],
      close: buf[o + 4],
      volume: buf[o + 5],
    };
  }
  return out;
}

function getWantedSet(signalChoice: string, arr: SignalType[]): Set<SignalType> {
  const key = `${signalChoice}:${arr.join('|')}`;
  let s = wantedCache.get(key);
  if (!s) {
    s = new Set(arr);
    if (wantedCache.size > 32) wantedCache.clear();
    wantedCache.set(key, s);
  }
  return s;
}

function getVolSet(ratings?: number[]): Set<number> | undefined {
  if (!Array.isArray(ratings) || ratings.length === 0) return undefined;
  const key = ratings.join(',');
  let s = volSetCache.get(key);
  if (!s) {
    s = new Set(ratings.map((r) => Math.max(1, Math.min(10, Math.round(r)))));
    if (volSetCache.size > 32) volSetCache.clear();
    volSetCache.set(key, s);
  }
  return s;
}

parentPort?.on('message', (msg: WorkerMsg) => {
  if (msg.type === 'setBenchmark') {
    cachedBenchmarkId = msg.benchmarkId;
    cachedBenchmark = {
      spyCandles: msg.spyBuf ? unpackCandles(msg.spyBuf) : undefined,
      vixCandles: msg.vixBuf ? unpackCandles(msg.vixBuf) : undefined,
    };
    return;
  }

  let row: ScreenerRow | null = null;
  try {
    const candles = unpackCandles(msg.candlesBuf);
    const wantedCalls = getWantedSet(msg.signalChoice, msg.wantedCallsArr);
    const benchmarkContext =
      msg.market === 'stocks' && msg.benchmarkId === cachedBenchmarkId
        ? cachedBenchmark
        : undefined;

    const ev = evaluateForScreener(
      candles,
      msg.item.Symbol,
      msg.market,
      msg.timeframe,
      msg.tradeStyle,
      {
        wantedCalls,
        minConfidence: msg.minConfidence,
        minWinRate: msg.minWinRate,
        minAbsScore: msg.minAbsScore,
        precisionMode: 'standard',
        targetProfitPct: msg.targetProfitPct,
        maxRiskPct: msg.maxRiskPct,
      },
      msg.asOfMs ?? undefined,
      {
        ...(msg.market === 'stocks' && benchmarkContext ? { benchmarkContext } : {}),
        holdDays: msg.holdDays,
      }
    );

    if (
      ev &&
      wantedCalls.has(ev.signal) &&
      passesPrecisionFilter(ev, {
        minConfidence: msg.minConfidence,
        minWinRate: msg.minWinRate,
        minAbsScore: msg.minAbsScore,
        precisionMode: 'standard',
        targetProfitPct: msg.targetProfitPct,
        maxRiskPct: msg.maxRiskPct,
      })
    ) {
      const volRating = ev.volatilityRating ?? 5;
      const allowedVolSet = getVolSet(msg.volatilityRatings);
      if (
        matchesVolatilityFilter(
          volRating,
          {
            volatilityRatings: msg.volatilityRatings,
            minVolatility: msg.minVolatility,
            maxVolatility: msg.maxVolatility,
          },
          allowedVolSet
        )
      ) {
        const forwardOutcome =
          msg.asOfMs != null && msg.fullCandlesBuf
            ? computeForwardOutcome(
                unpackCandles(msg.fullCandlesBuf),
                msg.asOfMs,
                ev.price,
                msg.holdDays,
                ev.signal,
                msg.timeframe,
                msg.market
              )
            : null;
        row = buildScreenerRow(
          ev,
          msg.item,
          msg.signalChoice,
          { minWinRate: msg.minWinRate, minAbsScore: msg.minAbsScore },
          msg.asOfMs != null ? { asOfMs: msg.asOfMs, forwardOutcome } : undefined,
          msg.targetProfitPct
        );
      }
    }
  } catch {
    row = null;
  }

  parentPort?.postMessage({ id: msg.id, row });
});
