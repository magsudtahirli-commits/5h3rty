import { OHLCV, Timeframe } from '../types/market';

export type CustomTimeframeUnit = 'm' | 'h' | 'd' | 'w' | 'M';

export interface ParsedTimeframe {
  raw: string;       // canonical key e.g. '3m', '45m', '2h', '3d', '1w', '1M'
  label: string;     // display label e.g. '3m', '45m', '2h', '3d', '1W', '1M'
  value: number;
  unit: CustomTimeframeUnit;
  baseTimeframe: Timeframe;
  isNative: boolean;
  isIntraday: boolean;
}

const NATIVE_MAP: Record<string, Timeframe> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
  'd': '1d',
};

export function parseCustomTimeframe(input: string): ParsedTimeframe | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;

  if (trimmed === 'D' || trimmed === '1D' || trimmed === '1d') {
    return { raw: '1d', label: 'D', value: 1, unit: 'd', baseTimeframe: '1d', isNative: true, isIntraday: false };
  }
  if (trimmed === 'W' || trimmed === '1W' || trimmed === '1w') {
    return { raw: '1w', label: 'W', value: 1, unit: 'w', baseTimeframe: '1d', isNative: false, isIntraday: false };
  }
  if (trimmed === 'M' || trimmed === '1M') {
    return { raw: '1M', label: 'M', value: 1, unit: 'M', baseTimeframe: '1d', isNative: false, isIntraday: false };
  }

  const m = trimmed.match(/^(\d{1,3}(?:\.\d{1,2})?)\s*(min|mins|m|hr|hrs|h|day|days|d|wk|wks|w|mo|mos|M)$/i);
  if (!m) return null;
  const rawNum = Number(m[1]);
  if (!Number.isFinite(rawNum) || rawNum <= 0 || rawNum > 500) return null;
  const value = Number(rawNum.toFixed(2));

  const rawUnit = m[2];
  let unit: CustomTimeframeUnit;
  if (rawUnit === 'M' || /^mos?$/i.test(rawUnit)) {
    unit = 'M';
  } else if (/^m(ins?)?$/i.test(rawUnit)) {
    unit = 'm';
  } else if (/^(h|hrs?)$/i.test(rawUnit)) {
    unit = 'h';
  } else if (/^(d|days?)$/i.test(rawUnit)) {
    unit = 'd';
  } else if (/^(w|wks?)$/i.test(rawUnit)) {
    unit = 'w';
  } else {
    return null;
  }

  if (unit === 'm' && (value < 1 || value > 240)) return null;
  if (unit === 'h' && (value < 0.05 || value > 24 || value * 60 < 1)) return null;
  if (unit === 'd' && (value < 0.5 || value > 90)) return null;
  if (unit === 'w' && (value < 1 || value > 52)) return null;
  if (unit === 'M' && (value < 1 || value > 12)) return null;

  // Normalize exact equivalents to native/hour/day timeframes
  if (unit === 'm' && value === 60) return parseCustomTimeframe('1h');
  if (unit === 'm' && value === 120) return parseCustomTimeframe('2h');
  if (unit === 'm' && value === 180) return parseCustomTimeframe('3h');
  if (unit === 'm' && value === 240) return parseCustomTimeframe('4h');
  if (unit === 'h' && value === 24) return parseCustomTimeframe('1d');
  if (unit === 'h' && Math.abs(value - 0.5) < 1e-6) return parseCustomTimeframe('30m');
  if (unit === 'h' && Math.abs(value - 0.25) < 1e-6) return parseCustomTimeframe('15m');

  const raw = `${value}${unit}`;
  const label =
    raw === '1d'
      ? 'D'
      : raw === '1w'
      ? 'W'
      : raw === '1M'
      ? 'M'
      : unit === 'w'
      ? `${value}W`
      : raw;

  const native = NATIVE_MAP[raw];
  if (native) {
    return {
      raw: native,
      label,
      value,
      unit,
      baseTimeframe: native,
      isNative: true,
      isIntraday: unit === 'm' || unit === 'h',
    };
  }

  // Pick largest exact-divisor base timeframe supported by /api/candles
  let baseTimeframe: Timeframe = '1d';
  if (unit === 'm') {
    if (Number.isInteger(value)) {
      if (value % 30 === 0) baseTimeframe = '30m';
      else if (value % 15 === 0) baseTimeframe = '15m';
      else if (value % 5 === 0) baseTimeframe = '5m';
      else baseTimeframe = '1m';
    } else {
      // Decimal minute intervals (e.g. 7.5m, 8.5m) aggregate accurately from 1m bars
      baseTimeframe = '1m';
    }
  } else if (unit === 'h') {
    const totalMin = value * 60;
    const roundedMin = Math.round(totalMin);
    if (Math.abs(totalMin - roundedMin) < 1e-6) {
      if (roundedMin % 240 === 0) baseTimeframe = '4h';
      else if (roundedMin % 60 === 0) baseTimeframe = '1h';
      else if (roundedMin % 30 === 0) baseTimeframe = '30m';
      else if (roundedMin % 15 === 0) baseTimeframe = '15m';
      else if (roundedMin % 5 === 0) baseTimeframe = '5m';
      else baseTimeframe = '1m';
    } else {
      baseTimeframe = '1m';
    }
  } else if (unit === 'd' && !Number.isInteger(value)) {
    baseTimeframe = '1h';
  } else {
    baseTimeframe = '1d';
  }

  return {
    raw,
    label,
    value,
    unit,
    baseTimeframe,
    isNative: false,
    isIntraday: unit === 'm' || unit === 'h' || (unit === 'd' && !Number.isInteger(value)),
  };
}

export function getBucketTime(unixSec: number, parsed: ParsedTimeframe): number {
  if (parsed.unit === 'm') {
    const sec = Math.max(60, Math.round(parsed.value * 60));
    return Math.floor(unixSec / sec) * sec;
  }
  if (parsed.unit === 'h') {
    const sec = Math.max(60, Math.round(parsed.value * 3600));
    return Math.floor(unixSec / sec) * sec;
  }
  if (parsed.unit === 'd') {
    if (parsed.value === 1) return unixSec;
    if (!Number.isInteger(parsed.value)) {
      const sec = Math.max(3600, Math.round(parsed.value * 86400));
      return Math.floor(unixSec / sec) * sec;
    }
    const dayIndex = Math.floor(unixSec / 86400);
    return Math.floor(dayIndex / parsed.value) * parsed.value * 86400;
  }
  if (parsed.unit === 'w') {
    if (!Number.isInteger(parsed.value)) {
      const sec = Math.max(86400, Math.round(parsed.value * 7 * 86400));
      return Math.floor(unixSec / sec) * sec;
    }
    const d = new Date(unixSec * 1000);
    const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = (dayOfWeek + 6) % 7;
    const mondayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
    if (parsed.value === 1) return Math.floor(mondayMs / 1000);
    const weekIdx = Math.floor(mondayMs / (7 * 86400 * 1000));
    return Math.floor(weekIdx / parsed.value) * parsed.value * 7 * 86400;
  }
  // unit === 'M' (calendar month buckets for integers, 30-day buckets for decimals)
  if (!Number.isInteger(parsed.value)) {
    const sec = Math.max(86400, Math.round(parsed.value * 30 * 86400));
    return Math.floor(unixSec / sec) * sec;
  }
  const d = new Date(unixSec * 1000);
  const totalMonths = d.getUTCFullYear() * 12 + d.getUTCMonth();
  const bucketMonth = Math.floor(totalMonths / parsed.value) * parsed.value;
  const yr = Math.floor(bucketMonth / 12);
  const mo = bucketMonth % 12;
  return Math.floor(Date.UTC(yr, mo, 1) / 1000);
}

/**
 * Returns the Unix-second timestamp when the candle starting at `candleStartSec` closes.
 */
export function getCandleEndTimeSec(candleStartSec: number, parsed: ParsedTimeframe): number {
  if (parsed.unit === 'm') {
    return candleStartSec + Math.max(60, Math.round(parsed.value * 60));
  }
  if (parsed.unit === 'h') {
    return candleStartSec + Math.max(60, Math.round(parsed.value * 3600));
  }
  if (parsed.unit === 'd') {
    return candleStartSec + Math.round(parsed.value * 86400);
  }
  if (parsed.unit === 'w') {
    return candleStartSec + Math.round(parsed.value * 7 * 86400);
  }
  if (!Number.isInteger(parsed.value)) {
    return candleStartSec + Math.round(parsed.value * 30 * 86400);
  }
  // Calendar month buckets
  const d = new Date(candleStartSec * 1000);
  const totalMonths = d.getUTCFullYear() * 12 + d.getUTCMonth() + parsed.value;
  const yr = Math.floor(totalMonths / 12);
  const mo = totalMonths % 12;
  return Math.floor(Date.UTC(yr, mo, 1) / 1000);
}

/**
 * Formats remaining candle seconds in TradingView style (MM:SS, HH:MM:SS, or Xd HHh).
 */
export function formatCandleCountdown(remainingSec: number): string {
  const s = Math.max(0, Math.floor(remainingSec));
  if (s >= 86400) {
    const days = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    return `${days}d ${String(hrs).padStart(2, '0')}h`;
  }
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Aggregate clean, unix-second sorted OHLCV candles into any custom timeframe.
 */
export function aggregateCandlesToTimeframe(candles: OHLCV[], parsed: ParsedTimeframe): OHLCV[] {
  if (parsed.isNative || candles.length === 0) return candles;

  const out: OHLCV[] = [];
  let currentBucket: number | null = null;
  let current: OHLCV | null = null;

  for (const bar of candles) {
    const bucket = getBucketTime(bar.time, parsed);
    if (currentBucket !== bucket || !current) {
      if (current) out.push(current);
      currentBucket = bucket;
      current = {
        time: bucket,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume || 0,
      };
    } else {
      if (bar.high > current.high) current.high = bar.high;
      if (bar.low < current.low) current.low = bar.low;
      current.close = bar.close;
      current.volume += bar.volume || 0;
    }
  }
  if (current) out.push(current);
  return out;
}
