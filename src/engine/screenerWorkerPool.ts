import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import {
  MarketType,
  OHLCV,
  ScreenerRow,
  SignalType,
  Timeframe,
  TradeStyle,
} from '../types/market';
import { MarketBenchmarkData } from './marketContext';

export interface WorkerEvalPayload {
  candles: OHLCV[];
  fullCandles?: OHLCV[];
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
  benchmarkContext?: MarketBenchmarkData;
}

interface WorkerSlot {
  worker: Worker;
  inFlight: number;
  benchmarkId: number;
  dead: boolean;
}

interface PendingTask {
  resolve: (row: ScreenerRow | null) => void;
  slot: WorkerSlot;
}

function packCandles(candles: OHLCV[]): Float64Array {
  const n = candles.length;
  const buf = new Float64Array(n * 6);
  for (let i = 0, o = 0; i < n; i++, o += 6) {
    const c = candles[i];
    buf[o] = c.time;
    buf[o + 1] = c.open;
    buf[o + 2] = c.high;
    buf[o + 3] = c.low;
    buf[o + 4] = c.close;
    buf[o + 5] = c.volume;
  }
  return buf;
}

const MAX_WORKERS = Math.max(2, Math.min(4, os.cpus().length || 2));
const pool: WorkerSlot[] = [];
const pending = new Map<number, PendingTask>();
const benchmarkIds = new WeakMap<MarketBenchmarkData, number>();
let nextBenchmarkId = 1;
let nextJobId = 1;
let poolDisabled = false;
let poolInitialized = false;

export function getScreenerBenchmarkId(ctx?: MarketBenchmarkData): number {
  if (!ctx) return 0;
  let id = benchmarkIds.get(ctx);
  if (id === undefined) {
    id = nextBenchmarkId++;
    benchmarkIds.set(ctx, id);
  }
  return id;
}

function resolveWorkerUrl(): URL {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const tsPath = path.join(thisDir, 'screenerWorker.ts');
  return new URL(`file://${tsPath}`);
}

function spawnSlot(): WorkerSlot | null {
  try {
    const workerUrl = resolveWorkerUrl();
    const isTsRuntime = process.execArgv.some((a) => a.includes('tsx')) || workerUrl.pathname.endsWith('.ts');
    const worker = new Worker(workerUrl, {
      execArgv: isTsRuntime ? ['--import', 'tsx'] : [],
    });
    const slot: WorkerSlot = {
      worker,
      inFlight: 0,
      benchmarkId: -1,
      dead: false,
    };
    worker.unref();
    worker.on('message', (msg: { id: number; row: ScreenerRow | null }) => {
      const task = pending.get(msg.id);
      if (!task) return;
      pending.delete(msg.id);
      task.slot.inFlight = Math.max(0, task.slot.inFlight - 1);
      task.resolve(msg.row ?? null);
    });
    const handleFailure = () => {
      slot.dead = true;
      for (const [id, task] of pending.entries()) {
        if (task.slot === slot) {
          pending.delete(id);
          task.resolve(null);
        }
      }
    };
    worker.on('error', handleFailure);
    worker.on('exit', handleFailure);
    return slot;
  } catch {
    return null;
  }
}

function ensurePool(): boolean {
  if (poolDisabled) return false;
  if (!poolInitialized) {
    poolInitialized = true;
    for (let i = 0; i < MAX_WORKERS; i++) {
      const slot = spawnSlot();
      if (!slot) {
        poolDisabled = true;
        return false;
      }
      pool.push(slot);
    }
  }
  let alive = 0;
  for (let i = 0; i < pool.length; i++) {
    if (!pool[i].dead) alive++;
  }
  if (alive === 0) {
    poolDisabled = true;
    return false;
  }
  return true;
}

export function isScreenerWorkerPoolAvailable(): boolean {
  return ensurePool();
}

export function evaluateCandidateInWorker(
  payload: WorkerEvalPayload
): Promise<ScreenerRow | null> | null {
  if (!ensurePool()) return null;

  // Pick alive worker with fewest in-flight jobs
  let best: WorkerSlot | null = null;
  for (let i = 0; i < pool.length; i++) {
    const s = pool[i];
    if (s.dead) continue;
    if (!best || s.inFlight < best.inFlight) {
      best = s;
    }
  }
  if (!best) return null;

  const benchId = getScreenerBenchmarkId(payload.benchmarkContext);
  if (benchId > 0 && best.benchmarkId !== benchId && payload.benchmarkContext) {
    best.benchmarkId = benchId;
    const spyBuf = payload.benchmarkContext.spyCandles
      ? packCandles(payload.benchmarkContext.spyCandles)
      : undefined;
    const vixBuf = payload.benchmarkContext.vixCandles
      ? packCandles(payload.benchmarkContext.vixCandles)
      : undefined;
    const transfer: ArrayBuffer[] = [];
    if (spyBuf) transfer.push(spyBuf.buffer as ArrayBuffer);
    if (vixBuf) transfer.push(vixBuf.buffer as ArrayBuffer);
    best.worker.postMessage(
      {
        type: 'setBenchmark',
        benchmarkId: benchId,
        spyBuf,
        vixBuf,
      },
      transfer
    );
  }

  const candlesBuf = packCandles(payload.candles);
  const fullCandlesBuf =
    payload.asOfMs != null && payload.fullCandles ? packCandles(payload.fullCandles) : undefined;
  const transferList: ArrayBuffer[] = [candlesBuf.buffer as ArrayBuffer];
  if (fullCandlesBuf) transferList.push(fullCandlesBuf.buffer as ArrayBuffer);

  const id = nextJobId++;
  best.inFlight++;

  return new Promise<ScreenerRow | null>((resolve) => {
    pending.set(id, { resolve, slot: best! });
    try {
      best!.worker.postMessage(
        {
          type: 'eval',
          id,
          candlesBuf,
          fullCandlesBuf,
          item: payload.item,
          market: payload.market,
          timeframe: payload.timeframe,
          tradeStyle: payload.tradeStyle,
          signalChoice: payload.signalChoice,
          wantedCallsArr: payload.wantedCallsArr,
          minConfidence: payload.minConfidence,
          minWinRate: payload.minWinRate,
          minAbsScore: payload.minAbsScore,
          targetProfitPct: payload.targetProfitPct,
          maxRiskPct: payload.maxRiskPct,
          holdDays: payload.holdDays,
          asOfMs: payload.asOfMs,
          volatilityRatings: payload.volatilityRatings,
          minVolatility: payload.minVolatility,
          maxVolatility: payload.maxVolatility,
          benchmarkId: benchId,
        },
        transferList
      );
    } catch {
      pending.delete(id);
      best!.inFlight = Math.max(0, best!.inFlight - 1);
      resolve(null);
    }
  });
}

export async function shutdownScreenerWorkerPool(): Promise<void> {
  const slots = pool.splice(0, pool.length);
  await Promise.all(
    slots.map((s) => s.worker.terminate().catch(() => undefined))
  );
  poolInitialized = false;
  poolDisabled = false;
}
