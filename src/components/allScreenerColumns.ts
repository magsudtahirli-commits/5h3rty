import { RegularScreenerRow } from '../types/regularScreener';
import { formatCompactCurrency } from '../engine/fundamentalEngine';

export type ColumnViewKey =
  | 'overview'
  | 'performance'
  | 'mas'
  | 'oscillators'
  | 'volatility'
  | 'valuation'
  | 'growth'
  | 'health'
  | 'ownership'
  | 'all';

export interface ScreenerColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render: (r: RegularScreenerRow) => string;
  className?: (r: RegularScreenerRow) => string;
  csvValue: (r: RegularScreenerRow) => unknown;
  views: Array<Exclude<ColumnViewKey, 'all'>>;
}

const fmtN = (v: number | null | undefined, digits = 2, suffix = ''): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}${suffix}`;
};

const fmtP = (v: number | null | undefined, digits = 1): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
};

const fmtMoney = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return formatCompactCurrency(v);
};

const fmtPrice = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `$${v.toFixed(Math.abs(v) >= 10 ? 2 : 4)}`;
};

const fmtCompact = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}${(a / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
};

const signCls = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'text-[#5D606B]';
  return v > 0 ? 'text-[#089981]' : v < 0 ? 'text-[#F23645]' : 'text-[#D1D4DC]';
};

const oscCls = (v: number | null | undefined, low: number, high: number): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'text-[#5D606B]';
  if (v <= low) return 'text-[#089981]';
  if (v >= high) return 'text-[#F23645]';
  return 'text-[#D1D4DC]';
};

const bullBear = (b: boolean | null | undefined): string => (b === null || b === undefined ? '·' : b ? '▲' : '▼');

export const COLUMN_VIEW_TABS: Array<[ColumnViewKey, string]> = [
  ['overview', 'Overview'],
  ['performance', 'Performance'],
  ['mas', 'Moving Avgs'],
  ['oscillators', 'Oscillators'],
  ['volatility', 'Volatility & Flow'],
  ['valuation', 'Valuation'],
  ['growth', 'Growth & Margins'],
  ['health', 'Health & Balance'],
  ['ownership', 'Ownership & Scores'],
  ['all', 'All Indicators'],
];

export const ALL_SCREENER_COLUMNS: ScreenerColumnDef[] = [
  // Overview core
  {
    key: 'marketCap', label: 'Mkt Cap', align: 'right',
    views: ['overview', 'valuation'],
    render: (r) => fmtMoney(r.marketCap),
    csvValue: (r) => r.marketCap ?? '',
  },
  {
    key: 'relVol', label: 'Vol / Rel', align: 'right',
    views: ['overview', 'volatility'],
    render: (r) => `${fmtCompact(r.volume)} (${r.relVol.toFixed(1)}x)`,
    className: (r) => (r.relVol >= 1.5 ? 'text-cyan-300' : 'text-[#B2B5BE]'),
    csvValue: (r) => r.relVol,
  },
  {
    key: 'dollarVolume', label: '$ Vol', align: 'right',
    views: ['performance', 'volatility'],
    render: (r) => fmtMoney(r.dollarVolume),
    csvValue: (r) => r.dollarVolume ?? '',
  },
  {
    key: 'sector', label: 'Sector', align: 'left',
    views: ['overview'],
    render: (r) => r.sector,
    className: () => 'font-sans text-[#868993] max-w-[115px] truncate',
    csvValue: (r) => r.sector,
  },
  {
    key: 'fundScore', label: 'Fund Score', align: 'right',
    views: ['overview', 'valuation', 'ownership'],
    render: (r) => (r.fundScore !== null ? String(r.fundScore) : '—'),
    className: (r) =>
      r.fundScore === null ? 'text-[#5D606B]' : r.fundScore >= 65 ? 'text-[#089981]' : r.fundScore >= 45 ? 'text-amber-300' : 'text-[#F23645]',
    csvValue: (r) => r.fundScore ?? '',
  },
  {
    key: 'techSignal', label: 'Signal', align: 'left',
    views: ['overview', 'oscillators'],
    render: (r) => r.techSignal.replace(' / BULLISH BIAS', '').replace(' / BEARISH BIAS', '').replace(' / WAIT', ''),
    className: (r) =>
      r.techSignal.includes('BUY') ? 'text-[#089981] font-semibold' : r.techSignal.includes('SELL') ? 'text-[#F23645] font-semibold' : 'text-[#B2B5BE]',
    csvValue: (r) => r.techSignal,
  },

  // Performance & Range
  { key: 'change5dPct', label: '5D %', align: 'right', views: ['performance'], render: (r) => fmtP(r.change5dPct), className: (r) => signCls(r.change5dPct), csvValue: (r) => r.change5dPct ?? '' },
  { key: 'change21dPct', label: '1M %', align: 'right', views: ['performance'], render: (r) => fmtP(r.change21dPct), className: (r) => signCls(r.change21dPct), csvValue: (r) => r.change21dPct ?? '' },
  { key: 'change63dPct', label: '3M %', align: 'right', views: ['performance'], render: (r) => fmtP(r.change63dPct), className: (r) => signCls(r.change63dPct), csvValue: (r) => r.change63dPct ?? '' },
  { key: 'change126dPct', label: '6M %', align: 'right', views: ['performance'], render: (r) => fmtP(r.change126dPct), className: (r) => signCls(r.change126dPct), csvValue: (r) => r.change126dPct ?? '' },
  { key: 'change252dPct', label: '1Y %', align: 'right', views: ['performance'], render: (r) => fmtP(r.change252dPct), className: (r) => signCls(r.change252dPct), csvValue: (r) => r.change252dPct ?? '' },
  { key: 'high52w', label: '52W High', align: 'right', views: ['performance'], render: (r) => fmtPrice(r.high52w), csvValue: (r) => r.high52w ?? '' },
  { key: 'low52w', label: '52W Low', align: 'right', views: ['performance'], render: (r) => fmtPrice(r.low52w), csvValue: (r) => r.low52w ?? '' },
  { key: 'dist52wHighPct', label: 'vs 52W H', align: 'right', views: ['performance'], render: (r) => fmtP(r.dist52wHighPct), className: (r) => signCls(r.dist52wHighPct), csvValue: (r) => r.dist52wHighPct ?? '' },
  { key: 'dist52wLowPct', label: 'vs 52W L', align: 'right', views: ['performance'], render: (r) => fmtP(r.dist52wLowPct), className: (r) => signCls(r.dist52wLowPct), csvValue: (r) => r.dist52wLowPct ?? '' },
  { key: 'range52wPosPct', label: '52W Pos%', align: 'right', views: ['performance'], render: (r) => fmtN(r.range52wPosPct, 0, '%'), csvValue: (r) => r.range52wPosPct ?? '' },
  { key: 'pivotP', label: 'Pivot P', align: 'right', views: ['performance'], render: (r) => fmtPrice(r.pivotP), csvValue: (r) => r.pivotP ?? '' },
  { key: 'pivotR1', label: 'Pivot R1', align: 'right', views: ['performance'], render: (r) => fmtPrice(r.pivotR1), csvValue: (r) => r.pivotR1 ?? '' },
  { key: 'pivotS1', label: 'Pivot S1', align: 'right', views: ['performance'], render: (r) => fmtPrice(r.pivotS1), csvValue: (r) => r.pivotS1 ?? '' },

  // Moving Averages & Ichimoku
  { key: 'emaStack', label: 'E20/50/200', align: 'center', views: ['mas'], render: (r) => `${bullBear(r.aboveEma20)} ${bullBear(r.aboveEma50)} ${bullBear(r.aboveEma200)}`, csvValue: (r) => `${bullBear(r.aboveEma20)}${bullBear(r.aboveEma50)}${bullBear(r.aboveEma200)}` },
  { key: 'sma10', label: 'SMA 10', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.sma10), csvValue: (r) => r.sma10 ?? '' },
  { key: 'sma20', label: 'SMA 20', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.sma20), csvValue: (r) => r.sma20 ?? '' },
  { key: 'sma50', label: 'SMA 50', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.sma50), csvValue: (r) => r.sma50 ?? '' },
  { key: 'sma100', label: 'SMA 100', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.sma100), csvValue: (r) => r.sma100 ?? '' },
  { key: 'sma200', label: 'SMA 200', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.sma200), csvValue: (r) => r.sma200 ?? '' },
  { key: 'ema9', label: 'EMA 9', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema9), csvValue: (r) => r.ema9 ?? '' },
  { key: 'ema12', label: 'EMA 12', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema12), csvValue: (r) => r.ema12 ?? '' },
  { key: 'ema20', label: 'EMA 20', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema20), csvValue: (r) => r.ema20 ?? '' },
  { key: 'ema26', label: 'EMA 26', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema26), csvValue: (r) => r.ema26 ?? '' },
  { key: 'ema50', label: 'EMA 50', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema50), csvValue: (r) => r.ema50 ?? '' },
  { key: 'ema100', label: 'EMA 100', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema100), csvValue: (r) => r.ema100 ?? '' },
  { key: 'ema200', label: 'EMA 200', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ema200), csvValue: (r) => r.ema200 ?? '' },
  { key: 'wma20', label: 'WMA 20', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.wma20), csvValue: (r) => r.wma20 ?? '' },
  { key: 'hma20', label: 'HMA 20', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.hma20), csvValue: (r) => r.hma20 ?? '' },
  { key: 'vwap', label: 'VWAP', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.vwap), csvValue: (r) => r.vwap ?? '' },
  { key: 'distEma20Pct', label: 'vs E20%', align: 'right', views: ['mas'], render: (r) => fmtP(r.distEma20Pct), className: (r) => signCls(r.distEma20Pct), csvValue: (r) => r.distEma20Pct ?? '' },
  { key: 'distEma50Pct', label: 'vs E50%', align: 'right', views: ['mas'], render: (r) => fmtP(r.distEma50Pct), className: (r) => signCls(r.distEma50Pct), csvValue: (r) => r.distEma50Pct ?? '' },
  { key: 'distEma200Pct', label: 'vs E200%', align: 'right', views: ['mas'], render: (r) => fmtP(r.distEma200Pct), className: (r) => signCls(r.distEma200Pct), csvValue: (r) => r.distEma200Pct ?? '' },
  { key: 'distVwapPct', label: 'vs VWAP%', align: 'right', views: ['mas'], render: (r) => fmtP(r.distVwapPct), className: (r) => signCls(r.distVwapPct), csvValue: (r) => r.distVwapPct ?? '' },
  { key: 'ichimokuTenkan', label: 'Tenkan', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ichimokuTenkan), csvValue: (r) => r.ichimokuTenkan ?? '' },
  { key: 'ichimokuKijun', label: 'Kijun', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ichimokuKijun), csvValue: (r) => r.ichimokuKijun ?? '' },
  { key: 'ichimokuSenkouA', label: 'Senkou A', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ichimokuSenkouA), csvValue: (r) => r.ichimokuSenkouA ?? '' },
  { key: 'ichimokuSenkouB', label: 'Senkou B', align: 'right', views: ['mas'], render: (r) => fmtPrice(r.ichimokuSenkouB), csvValue: (r) => r.ichimokuSenkouB ?? '' },

  // Oscillators & Momentum
  { key: 'rsi14', label: 'RSI 14', align: 'right', views: ['overview', 'oscillators'], render: (r) => fmtN(r.rsi14, 1), className: (r) => oscCls(r.rsi14, 30, 70), csvValue: (r) => r.rsi14 ?? '' },
  { key: 'rsi7', label: 'RSI 7', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.rsi7, 1), className: (r) => oscCls(r.rsi7, 30, 70), csvValue: (r) => r.rsi7 ?? '' },
  { key: 'rsi21', label: 'RSI 21', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.rsi21, 1), className: (r) => oscCls(r.rsi21, 30, 70), csvValue: (r) => r.rsi21 ?? '' },
  { key: 'stochK', label: 'Stoch %K', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.stochK, 1), className: (r) => oscCls(r.stochK, 20, 80), csvValue: (r) => r.stochK ?? '' },
  { key: 'stochD', label: 'Stoch %D', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.stochD, 1), csvValue: (r) => r.stochD ?? '' },
  { key: 'stochRsiK', label: 'SRSI %K', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.stochRsiK, 1), className: (r) => oscCls(r.stochRsiK, 20, 80), csvValue: (r) => r.stochRsiK ?? '' },
  { key: 'stochRsiD', label: 'SRSI %D', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.stochRsiD, 1), csvValue: (r) => r.stochRsiD ?? '' },
  { key: 'cci20', label: 'CCI 20', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.cci20, 0), className: (r) => oscCls(r.cci20, -100, 100), csvValue: (r) => r.cci20 ?? '' },
  { key: 'williamsR14', label: 'Will %R', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.williamsR14, 1), className: (r) => oscCls(r.williamsR14, -80, -20), csvValue: (r) => r.williamsR14 ?? '' },
  { key: 'mfi14', label: 'MFI 14', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.mfi14, 1), className: (r) => oscCls(r.mfi14, 20, 80), csvValue: (r) => r.mfi14 ?? '' },
  { key: 'uo', label: 'UO', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.uo, 1), className: (r) => oscCls(r.uo, 30, 70), csvValue: (r) => r.uo ?? '' },
  { key: 'cmo14', label: 'CMO 14', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.cmo14, 1), className: (r) => oscCls(r.cmo14, -50, 50), csvValue: (r) => r.cmo14 ?? '' },
  { key: 'roc10', label: 'ROC 10%', align: 'right', views: ['oscillators'], render: (r) => fmtP(r.roc10), className: (r) => signCls(r.roc10), csvValue: (r) => r.roc10 ?? '' },
  { key: 'roc20', label: 'ROC 20%', align: 'right', views: ['oscillators'], render: (r) => fmtP(r.roc20), className: (r) => signCls(r.roc20), csvValue: (r) => r.roc20 ?? '' },
  { key: 'momentum10', label: 'MOM 10', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.momentum10, 2), className: (r) => signCls(r.momentum10), csvValue: (r) => r.momentum10 ?? '' },
  { key: 'ao', label: 'AO', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.ao, 2), className: (r) => signCls(r.ao), csvValue: (r) => r.ao ?? '' },
  { key: 'tsi', label: 'TSI', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.tsi, 1), className: (r) => signCls(r.tsi), csvValue: (r) => r.tsi ?? '' },
  { key: 'macdLine', label: 'MACD', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.macdLine, 2), className: (r) => signCls(r.macdLine), csvValue: (r) => r.macdLine ?? '' },
  { key: 'macdSignal', label: 'MACD Sig', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.macdSignal, 2), csvValue: (r) => r.macdSignal ?? '' },
  { key: 'macdHist', label: 'MACD Hist', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.macdHist, 2), className: (r) => signCls(r.macdHist), csvValue: (r) => r.macdHist ?? '' },
  { key: 'bullPower13', label: 'Bull Pwr', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.bullPower13, 2), className: (r) => signCls(r.bullPower13), csvValue: (r) => r.bullPower13 ?? '' },
  { key: 'bearPower13', label: 'Bear Pwr', align: 'right', views: ['oscillators'], render: (r) => fmtN(r.bearPower13, 2), className: (r) => signCls(r.bearPower13), csvValue: (r) => r.bearPower13 ?? '' },

  // Trend, Volatility & Flow
  { key: 'adx14', label: 'ADX 14', align: 'right', views: ['volatility'], render: (r) => fmtN(r.adx14, 1), csvValue: (r) => r.adx14 ?? '' },
  { key: 'plusDi14', label: '+DI', align: 'right', views: ['volatility'], render: (r) => fmtN(r.plusDi14, 1), className: () => 'text-[#089981]', csvValue: (r) => r.plusDi14 ?? '' },
  { key: 'minusDi14', label: '-DI', align: 'right', views: ['volatility'], render: (r) => fmtN(r.minusDi14, 1), className: () => 'text-[#F23645]', csvValue: (r) => r.minusDi14 ?? '' },
  { key: 'aroonUp25', label: 'Aroon Up', align: 'right', views: ['volatility'], render: (r) => fmtN(r.aroonUp25, 0), csvValue: (r) => r.aroonUp25 ?? '' },
  { key: 'aroonDown25', label: 'Aroon Dn', align: 'right', views: ['volatility'], render: (r) => fmtN(r.aroonDown25, 0), csvValue: (r) => r.aroonDown25 ?? '' },
  { key: 'aroonOsc25', label: 'Aroon Osc', align: 'right', views: ['volatility'], render: (r) => fmtN(r.aroonOsc25, 0), className: (r) => signCls(r.aroonOsc25), csvValue: (r) => r.aroonOsc25 ?? '' },
  { key: 'supertrendDir', label: 'ST', align: 'center', views: ['volatility'], render: (r) => (r.supertrendDir === 'bullish' ? 'Bull' : r.supertrendDir === 'bearish' ? 'Bear' : '—'), className: (r) => (r.supertrendDir === 'bullish' ? 'text-[#089981]' : r.supertrendDir === 'bearish' ? 'text-[#F23645]' : 'text-[#5D606B]'), csvValue: (r) => r.supertrendDir },
  { key: 'psar', label: 'PSAR', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.psar), csvValue: (r) => r.psar ?? '' },
  { key: 'vortexPlus14', label: '+VI', align: 'right', views: ['volatility'], render: (r) => fmtN(r.vortexPlus14, 2), csvValue: (r) => r.vortexPlus14 ?? '' },
  { key: 'vortexMinus14', label: '-VI', align: 'right', views: ['volatility'], render: (r) => fmtN(r.vortexMinus14, 2), csvValue: (r) => r.vortexMinus14 ?? '' },
  { key: 'efficiencyRatio10', label: 'ER 10', align: 'right', views: ['volatility'], render: (r) => fmtN(r.efficiencyRatio10, 2), csvValue: (r) => r.efficiencyRatio10 ?? '' },
  { key: 'atr14', label: 'ATR 14', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.atr14), csvValue: (r) => r.atr14 ?? '' },
  { key: 'atrPct', label: 'ATR %', align: 'right', views: ['volatility'], render: (r) => fmtN(r.atrPct, 2, '%'), csvValue: (r) => r.atrPct ?? '' },
  { key: 'histVol20', label: 'HV 20%', align: 'right', views: ['volatility'], render: (r) => fmtN(r.histVol20, 1, '%'), csvValue: (r) => r.histVol20 ?? '' },
  { key: 'bbUpper', label: 'BB Up', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.bbUpper), csvValue: (r) => r.bbUpper ?? '' },
  { key: 'bbLower', label: 'BB Low', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.bbLower), csvValue: (r) => r.bbLower ?? '' },
  { key: 'bbWidthPct', label: 'BB W%', align: 'right', views: ['volatility'], render: (r) => fmtN(r.bbWidthPct, 2, '%'), csvValue: (r) => r.bbWidthPct ?? '' },
  { key: 'bbPercentB', label: 'BB %B', align: 'right', views: ['volatility'], render: (r) => fmtN(r.bbPercentB, 2), csvValue: (r) => r.bbPercentB ?? '' },
  { key: 'bbSqueeze', label: 'Squeeze', align: 'center', views: ['volatility'], render: (r) => (r.bbSqueeze ? 'SQZ' : '—'), className: (r) => (r.bbSqueeze ? 'text-amber-300 font-semibold' : 'text-[#5D606B]'), csvValue: (r) => (r.bbSqueeze ? 'Yes' : 'No') },
  { key: 'kcUpper', label: 'KC Up', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.kcUpper), csvValue: (r) => r.kcUpper ?? '' },
  { key: 'kcLower', label: 'KC Low', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.kcLower), csvValue: (r) => r.kcLower ?? '' },
  { key: 'donchianHigh20', label: 'DC High', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.donchianHigh20), csvValue: (r) => r.donchianHigh20 ?? '' },
  { key: 'donchianLow20', label: 'DC Low', align: 'right', views: ['volatility'], render: (r) => fmtPrice(r.donchianLow20), csvValue: (r) => r.donchianLow20 ?? '' },
  { key: 'cmf20', label: 'CMF 20', align: 'right', views: ['volatility'], render: (r) => fmtN(r.cmf20, 3), className: (r) => signCls(r.cmf20), csvValue: (r) => r.cmf20 ?? '' },
  { key: 'obv', label: 'OBV', align: 'right', views: ['volatility'], render: (r) => fmtCompact(r.obv), csvValue: (r) => r.obv ?? '' },
  { key: 'adLine', label: 'A/D Line', align: 'right', views: ['volatility'], render: (r) => fmtCompact(r.adLine), csvValue: (r) => r.adLine ?? '' },
  { key: 'forceIndex13', label: 'Force 13', align: 'right', views: ['volatility'], render: (r) => fmtCompact(r.forceIndex13), className: (r) => signCls(r.forceIndex13), csvValue: (r) => r.forceIndex13 ?? '' },

  // Valuation
  { key: 'peRatio', label: 'P/E', align: 'right', views: ['overview', 'valuation'], render: (r) => fmtN(r.peRatio, 1), csvValue: (r) => r.peRatio ?? '' },
  { key: 'forwardPe', label: 'Fwd P/E', align: 'right', views: ['valuation'], render: (r) => fmtN(r.forwardPe, 1), csvValue: (r) => r.forwardPe ?? '' },
  { key: 'pegRatio', label: 'PEG', align: 'right', views: ['valuation'], render: (r) => fmtN(r.pegRatio, 2), csvValue: (r) => r.pegRatio ?? '' },
  { key: 'psRatio', label: 'P/S', align: 'right', views: ['valuation'], render: (r) => fmtN(r.psRatio, 1), csvValue: (r) => r.psRatio ?? '' },
  { key: 'pbRatio', label: 'P/B', align: 'right', views: ['valuation'], render: (r) => fmtN(r.pbRatio, 1), csvValue: (r) => r.pbRatio ?? '' },
  { key: 'evToEbitda', label: 'EV/EBITDA', align: 'right', views: ['valuation'], render: (r) => fmtN(r.evToEbitda, 1), csvValue: (r) => r.evToEbitda ?? '' },
  { key: 'evToFcf', label: 'EV/FCF', align: 'right', views: ['valuation'], render: (r) => fmtN(r.evToFcf, 1), csvValue: (r) => r.evToFcf ?? '' },
  { key: 'fcfYieldPct', label: 'FCF Yld%', align: 'right', views: ['valuation'], render: (r) => fmtN(r.fcfYieldPct, 2, '%'), className: (r) => signCls(r.fcfYieldPct), csvValue: (r) => r.fcfYieldPct ?? '' },
  { key: 'earningsYieldPct', label: 'Earn Yld%', align: 'right', views: ['valuation'], render: (r) => fmtN(r.earningsYieldPct, 2, '%'), csvValue: (r) => r.earningsYieldPct ?? '' },
  { key: 'dividendYieldPct', label: 'Div %', align: 'right', views: ['valuation'], render: (r) => fmtN(r.dividendYieldPct, 2, '%'), className: () => 'text-cyan-300', csvValue: (r) => r.dividendYieldPct ?? '' },
  { key: 'trailingEps', label: 'EPS TTM', align: 'right', views: ['valuation'], render: (r) => fmtPrice(r.trailingEps), csvValue: (r) => r.trailingEps ?? '' },
  { key: 'forwardEps', label: 'Fwd EPS', align: 'right', views: ['valuation'], render: (r) => fmtPrice(r.forwardEps), csvValue: (r) => r.forwardEps ?? '' },
  { key: 'analystTargetPrice', label: 'Target $', align: 'right', views: ['valuation'], render: (r) => fmtPrice(r.analystTargetPrice), csvValue: (r) => r.analystTargetPrice ?? '' },
  { key: 'analystUpsidePct', label: 'Upside %', align: 'right', views: ['valuation'], render: (r) => fmtP(r.analystUpsidePct), className: (r) => signCls(r.analystUpsidePct), csvValue: (r) => r.analystUpsidePct ?? '' },
  { key: 'analystCount', label: 'Analysts', align: 'right', views: ['valuation'], render: (r) => fmtN(r.analystCount, 0), csvValue: (r) => r.analystCount ?? '' },

  // Growth & Margins
  { key: 'revenueGrowthPct', label: 'Rev YoY', align: 'right', views: ['growth'], render: (r) => fmtP(r.revenueGrowthPct), className: (r) => signCls(r.revenueGrowthPct), csvValue: (r) => r.revenueGrowthPct ?? '' },
  { key: 'revenueCagr5YPct', label: 'Rev 5Y%', align: 'right', views: ['growth'], render: (r) => fmtP(r.revenueCagr5YPct), className: (r) => signCls(r.revenueCagr5YPct), csvValue: (r) => r.revenueCagr5YPct ?? '' },
  { key: 'epsGrowthPct', label: 'EPS YoY', align: 'right', views: ['growth'], render: (r) => fmtP(r.epsGrowthPct), className: (r) => signCls(r.epsGrowthPct), csvValue: (r) => r.epsGrowthPct ?? '' },
  { key: 'epsCagr5YPct', label: 'EPS 5Y%', align: 'right', views: ['growth'], render: (r) => fmtP(r.epsCagr5YPct), className: (r) => signCls(r.epsCagr5YPct), csvValue: (r) => r.epsCagr5YPct ?? '' },
  { key: 'forwardEpsGrowthPct', label: 'Fwd EPS%', align: 'right', views: ['growth'], render: (r) => fmtP(r.forwardEpsGrowthPct), className: (r) => signCls(r.forwardEpsGrowthPct), csvValue: (r) => r.forwardEpsGrowthPct ?? '' },
  { key: 'fcfGrowthYoYPct', label: 'FCF Gr%', align: 'right', views: ['growth'], render: (r) => fmtP(r.fcfGrowthYoYPct), className: (r) => signCls(r.fcfGrowthYoYPct), csvValue: (r) => r.fcfGrowthYoYPct ?? '' },
  { key: 'earningsSurpriseAvgPct', label: 'Surprise%', align: 'right', views: ['growth'], render: (r) => fmtP(r.earningsSurpriseAvgPct), className: (r) => signCls(r.earningsSurpriseAvgPct), csvValue: (r) => r.earningsSurpriseAvgPct ?? '' },
  { key: 'earningsBeatCount', label: 'Beats', align: 'right', views: ['growth'], render: (r) => (r.earningsBeatCount !== null && r.earningsBeatCount !== undefined ? `${r.earningsBeatCount}/${r.earningsTotalQuarters ?? '?'}` : '—'), csvValue: (r) => r.earningsBeatCount ?? '' },
  { key: 'grossMarginPct', label: 'Gross %', align: 'right', views: ['growth'], render: (r) => fmtN(r.grossMarginPct, 1, '%'), csvValue: (r) => r.grossMarginPct ?? '' },
  { key: 'operatingMarginPct', label: 'Op %', align: 'right', views: ['growth'], render: (r) => fmtN(r.operatingMarginPct, 1, '%'), csvValue: (r) => r.operatingMarginPct ?? '' },
  { key: 'profitMarginPct', label: 'Net %', align: 'right', views: ['growth'], render: (r) => fmtN(r.profitMarginPct, 1, '%'), csvValue: (r) => r.profitMarginPct ?? '' },
  { key: 'ebitdaMarginPct', label: 'EBITDA %', align: 'right', views: ['growth'], render: (r) => fmtN(r.ebitdaMarginPct, 1, '%'), csvValue: (r) => r.ebitdaMarginPct ?? '' },
  { key: 'fcfMarginPct', label: 'FCF %', align: 'right', views: ['growth'], render: (r) => fmtN(r.fcfMarginPct, 1, '%'), csvValue: (r) => r.fcfMarginPct ?? '' },
  { key: 'roePct', label: 'ROE %', align: 'right', views: ['growth'], render: (r) => fmtN(r.roePct, 1, '%'), csvValue: (r) => r.roePct ?? '' },
  { key: 'roaPct', label: 'ROA %', align: 'right', views: ['growth'], render: (r) => fmtN(r.roaPct, 1, '%'), csvValue: (r) => r.roaPct ?? '' },
  { key: 'roicPct', label: 'ROIC %', align: 'right', views: ['growth'], render: (r) => fmtN(r.roicPct, 1, '%'), csvValue: (r) => r.roicPct ?? '' },

  // Health & Balance
  { key: 'debtToEquity', label: 'D/E', align: 'right', views: ['health'], render: (r) => fmtN(r.debtToEquity, 2), csvValue: (r) => r.debtToEquity ?? '' },
  { key: 'debtToEbitda', label: 'D/EBITDA', align: 'right', views: ['health'], render: (r) => fmtN(r.debtToEbitda, 2), csvValue: (r) => r.debtToEbitda ?? '' },
  { key: 'currentRatio', label: 'Curr Ratio', align: 'right', views: ['health'], render: (r) => fmtN(r.currentRatio, 2), csvValue: (r) => r.currentRatio ?? '' },
  { key: 'quickRatio', label: 'Quick Ratio', align: 'right', views: ['health'], render: (r) => fmtN(r.quickRatio, 2), csvValue: (r) => r.quickRatio ?? '' },
  { key: 'interestCoverage', label: 'Int Cov', align: 'right', views: ['health'], render: (r) => fmtN(r.interestCoverage, 1), csvValue: (r) => r.interestCoverage ?? '' },
  { key: 'freeCashFlowTTM', label: 'FCF TTM', align: 'right', views: ['health'], render: (r) => fmtMoney(r.freeCashFlowTTM), className: (r) => signCls(r.freeCashFlowTTM), csvValue: (r) => r.freeCashFlowTTM ?? '' },
  { key: 'operatingCashFlowTTM', label: 'OCF TTM', align: 'right', views: ['health'], render: (r) => fmtMoney(r.operatingCashFlowTTM), csvValue: (r) => r.operatingCashFlowTTM ?? '' },
  { key: 'netIncomeTTM', label: 'Net Inc', align: 'right', views: ['health'], render: (r) => fmtMoney(r.netIncomeTTM), className: (r) => signCls(r.netIncomeTTM), csvValue: (r) => r.netIncomeTTM ?? '' },
  { key: 'ebitdaTTM', label: 'EBITDA', align: 'right', views: ['health'], render: (r) => fmtMoney(r.ebitdaTTM), csvValue: (r) => r.ebitdaTTM ?? '' },
  { key: 'totalCash', label: 'Cash', align: 'right', views: ['health'], render: (r) => fmtMoney(r.totalCash), csvValue: (r) => r.totalCash ?? '' },
  { key: 'totalDebt', label: 'Debt', align: 'right', views: ['health'], render: (r) => fmtMoney(r.totalDebt), csvValue: (r) => r.totalDebt ?? '' },
  { key: 'netCash', label: 'Net Cash', align: 'right', views: ['health'], render: (r) => fmtMoney(r.netCash), className: (r) => signCls(r.netCash), csvValue: (r) => r.netCash ?? '' },
  { key: 'enterpriseValue', label: 'EV', align: 'right', views: ['health'], render: (r) => fmtMoney(r.enterpriseValue), csvValue: (r) => r.enterpriseValue ?? '' },

  // Ownership & Scores
  { key: 'techScore', label: 'Tech Score', align: 'right', views: ['ownership'], render: (r) => fmtN(r.techScore, 1), csvValue: (r) => r.techScore },
  { key: 'confidence', label: 'Conf %', align: 'right', views: ['ownership'], render: (r) => fmtN(r.confidence, 0, '%'), csvValue: (r) => r.confidence },
  { key: 'fundProfitabilityScore', label: 'Prof Sc', align: 'right', views: ['ownership'], render: (r) => fmtN(r.fundProfitabilityScore, 0), csvValue: (r) => r.fundProfitabilityScore ?? '' },
  { key: 'fundGrowthScore', label: 'Gr Sc', align: 'right', views: ['ownership'], render: (r) => fmtN(r.fundGrowthScore, 0), csvValue: (r) => r.fundGrowthScore ?? '' },
  { key: 'fundHealthScore', label: 'Hlth Sc', align: 'right', views: ['ownership'], render: (r) => fmtN(r.fundHealthScore, 0), csvValue: (r) => r.fundHealthScore ?? '' },
  { key: 'fundValuationScore', label: 'Val Sc', align: 'right', views: ['ownership'], render: (r) => fmtN(r.fundValuationScore, 0), csvValue: (r) => r.fundValuationScore ?? '' },
  { key: 'fundManagementScore', label: 'Mgmt Sc', align: 'right', views: ['ownership'], render: (r) => fmtN(r.fundManagementScore, 0), csvValue: (r) => r.fundManagementScore ?? '' },
  { key: 'insiderOwnershipPct', label: 'Insider %', align: 'right', views: ['ownership'], render: (r) => fmtN(r.insiderOwnershipPct, 1, '%'), csvValue: (r) => r.insiderOwnershipPct ?? '' },
  { key: 'institutionalOwnershipPct', label: 'Inst %', align: 'right', views: ['ownership'], render: (r) => fmtN(r.institutionalOwnershipPct, 1, '%'), csvValue: (r) => r.institutionalOwnershipPct ?? '' },
  { key: 'netInsiderShares6M', label: 'Ins Shs 6M', align: 'right', views: ['ownership'], render: (r) => fmtCompact(r.netInsiderShares6M), className: (r) => signCls(r.netInsiderShares6M), csvValue: (r) => r.netInsiderShares6M ?? '' },
  { key: 'insiderBuyTxCount6M', label: 'Ins Buys', align: 'right', views: ['ownership'], render: (r) => fmtN(r.insiderBuyTxCount6M, 0), csvValue: (r) => r.insiderBuyTxCount6M ?? '' },
  { key: 'insiderSellTxCount6M', label: 'Ins Sells', align: 'right', views: ['ownership'], render: (r) => fmtN(r.insiderSellTxCount6M, 0), csvValue: (r) => r.insiderSellTxCount6M ?? '' },
  { key: 'shareDilutionYoYPct', label: 'Dilution%', align: 'right', views: ['ownership'], render: (r) => fmtP(r.shareDilutionYoYPct), className: (r) => (r.shareDilutionYoYPct && r.shareDilutionYoYPct > 2 ? 'text-[#F23645]' : r.shareDilutionYoYPct && r.shareDilutionYoYPct < 0 ? 'text-[#089981]' : 'text-[#D1D4DC]'), csvValue: (r) => r.shareDilutionYoYPct ?? '' },
  { key: 'sharesOutstanding', label: 'Shares Out', align: 'right', views: ['ownership'], render: (r) => fmtCompact(r.sharesOutstanding), csvValue: (r) => r.sharesOutstanding ?? '' },
];

export function getColumnsForView(view: ColumnViewKey): ScreenerColumnDef[] {
  if (view === 'all') return ALL_SCREENER_COLUMNS;
  return ALL_SCREENER_COLUMNS.filter((c) => c.views.includes(view));
}
