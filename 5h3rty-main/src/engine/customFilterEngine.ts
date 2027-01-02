import {
  CustomFilterComparator,
  CustomFilterOperand,
  CustomFilterOperator,
  CustomIndicatorFilter,
  RegularScreenerRow,
} from '../types/regularScreener';

export type ScreenerMetricGroup =
  | 'Price & Volume'
  | 'Performance & Range'
  | 'Moving Averages'
  | 'MA Distance %'
  | 'Oscillators'
  | 'Trend & Volatility'
  | 'Volume Flow'
  | 'Valuation'
  | 'Profitability'
  | 'Growth & Earnings'
  | 'Health & Balance'
  | 'Ownership & Scores';

export interface ScreenerMetricDef {
  key: keyof RegularScreenerRow & string;
  label: string;
  shortLabel: string;
  group: ScreenerMetricGroup;
}

export const REGULAR_SCREENER_METRICS: ScreenerMetricDef[] = [
  // Price & Volume
  { key: 'price', label: 'Price ($)', shortLabel: 'Price', group: 'Price & Volume' },
  { key: 'open', label: 'Open ($)', shortLabel: 'Open', group: 'Price & Volume' },
  { key: 'high', label: 'High ($)', shortLabel: 'High', group: 'Price & Volume' },
  { key: 'low', label: 'Low ($)', shortLabel: 'Low', group: 'Price & Volume' },
  { key: 'volume', label: 'Volume', shortLabel: 'Vol', group: 'Price & Volume' },
  { key: 'avgVolume', label: 'Avg Volume (20)', shortLabel: 'Avg Vol', group: 'Price & Volume' },
  { key: 'relVol', label: 'Relative Volume (x)', shortLabel: 'RelVol', group: 'Price & Volume' },
  { key: 'dollarVolume', label: 'Dollar Volume ($)', shortLabel: '$ Vol', group: 'Price & Volume' },
  { key: 'marketCap', label: 'Market Cap ($)', shortLabel: 'Mkt Cap', group: 'Price & Volume' },
  { key: 'enterpriseValue', label: 'Enterprise Value ($)', shortLabel: 'EV', group: 'Price & Volume' },
  { key: 'pivotP', label: 'Pivot Point (Classic)', shortLabel: 'Pivot P', group: 'Price & Volume' },
  { key: 'pivotR1', label: 'Pivot R1 (Resistance)', shortLabel: 'Pivot R1', group: 'Price & Volume' },
  { key: 'pivotS1', label: 'Pivot S1 (Support)', shortLabel: 'Pivot S1', group: 'Price & Volume' },

  // Performance & Range
  { key: 'change1dPct', label: '1D Change (%)', shortLabel: '1D %', group: 'Performance & Range' },
  { key: 'change5dPct', label: '1W / 5-Bar Change (%)', shortLabel: '5D %', group: 'Performance & Range' },
  { key: 'change21dPct', label: '1M / 21-Bar Change (%)', shortLabel: '1M %', group: 'Performance & Range' },
  { key: 'change63dPct', label: '3M / 63-Bar Change (%)', shortLabel: '3M %', group: 'Performance & Range' },
  { key: 'change126dPct', label: '6M / 126-Bar Change (%)', shortLabel: '6M %', group: 'Performance & Range' },
  { key: 'change252dPct', label: '1Y / 252-Bar Change (%)', shortLabel: '1Y %', group: 'Performance & Range' },
  { key: 'high52w', label: '52-Week High ($)', shortLabel: '52W High', group: 'Performance & Range' },
  { key: 'low52w', label: '52-Week Low ($)', shortLabel: '52W Low', group: 'Performance & Range' },
  { key: 'dist52wHighPct', label: 'Dist. from 52W High (%)', shortLabel: 'vs 52W H%', group: 'Performance & Range' },
  { key: 'dist52wLowPct', label: 'Dist. from 52W Low (%)', shortLabel: 'vs 52W L%', group: 'Performance & Range' },
  { key: 'range52wPosPct', label: '52W Range Position (%)', shortLabel: '52W Pos%', group: 'Performance & Range' },

  // Moving Averages
  { key: 'sma10', label: 'SMA 10', shortLabel: 'SMA 10', group: 'Moving Averages' },
  { key: 'sma20', label: 'SMA 20', shortLabel: 'SMA 20', group: 'Moving Averages' },
  { key: 'sma50', label: 'SMA 50', shortLabel: 'SMA 50', group: 'Moving Averages' },
  { key: 'sma100', label: 'SMA 100', shortLabel: 'SMA 100', group: 'Moving Averages' },
  { key: 'sma200', label: 'SMA 200', shortLabel: 'SMA 200', group: 'Moving Averages' },
  { key: 'ema9', label: 'EMA 9', shortLabel: 'EMA 9', group: 'Moving Averages' },
  { key: 'ema12', label: 'EMA 12', shortLabel: 'EMA 12', group: 'Moving Averages' },
  { key: 'ema20', label: 'EMA 20', shortLabel: 'EMA 20', group: 'Moving Averages' },
  { key: 'ema26', label: 'EMA 26', shortLabel: 'EMA 26', group: 'Moving Averages' },
  { key: 'ema50', label: 'EMA 50', shortLabel: 'EMA 50', group: 'Moving Averages' },
  { key: 'ema100', label: 'EMA 100', shortLabel: 'EMA 100', group: 'Moving Averages' },
  { key: 'ema200', label: 'EMA 200', shortLabel: 'EMA 200', group: 'Moving Averages' },
  { key: 'wma20', label: 'WMA 20 (Weighted)', shortLabel: 'WMA 20', group: 'Moving Averages' },
  { key: 'hma20', label: 'HMA 20 (Hull)', shortLabel: 'HMA 20', group: 'Moving Averages' },
  { key: 'vwap', label: 'VWAP', shortLabel: 'VWAP', group: 'Moving Averages' },
  { key: 'ichimokuTenkan', label: 'Ichimoku Conversion (9)', shortLabel: 'Tenkan', group: 'Moving Averages' },
  { key: 'ichimokuKijun', label: 'Ichimoku Base (26)', shortLabel: 'Kijun', group: 'Moving Averages' },
  { key: 'ichimokuSenkouA', label: 'Ichimoku Lead A', shortLabel: 'Senkou A', group: 'Moving Averages' },
  { key: 'ichimokuSenkouB', label: 'Ichimoku Lead B (52)', shortLabel: 'Senkou B', group: 'Moving Averages' },

  // MA Distance %
  { key: 'distEma20Pct', label: 'Price vs EMA 20 (%)', shortLabel: 'vs E20%', group: 'MA Distance %' },
  { key: 'distEma50Pct', label: 'Price vs EMA 50 (%)', shortLabel: 'vs E50%', group: 'MA Distance %' },
  { key: 'distEma200Pct', label: 'Price vs EMA 200 (%)', shortLabel: 'vs E200%', group: 'MA Distance %' },
  { key: 'distSma50Pct', label: 'Price vs SMA 50 (%)', shortLabel: 'vs S50%', group: 'MA Distance %' },
  { key: 'distSma200Pct', label: 'Price vs SMA 200 (%)', shortLabel: 'vs S200%', group: 'MA Distance %' },
  { key: 'distVwapPct', label: 'Price vs VWAP (%)', shortLabel: 'vs VWAP%', group: 'MA Distance %' },

  // Oscillators
  { key: 'rsi7', label: 'RSI (7)', shortLabel: 'RSI 7', group: 'Oscillators' },
  { key: 'rsi14', label: 'RSI (14)', shortLabel: 'RSI 14', group: 'Oscillators' },
  { key: 'rsi21', label: 'RSI (21)', shortLabel: 'RSI 21', group: 'Oscillators' },
  { key: 'stochK', label: 'Stochastic %K (14,3)', shortLabel: 'Stoch %K', group: 'Oscillators' },
  { key: 'stochD', label: 'Stochastic %D (3)', shortLabel: 'Stoch %D', group: 'Oscillators' },
  { key: 'stochRsiK', label: 'Stoch RSI %K (14,14,3)', shortLabel: 'SRSI %K', group: 'Oscillators' },
  { key: 'stochRsiD', label: 'Stoch RSI %D (3)', shortLabel: 'SRSI %D', group: 'Oscillators' },
  { key: 'cci20', label: 'CCI (20)', shortLabel: 'CCI 20', group: 'Oscillators' },
  { key: 'williamsR14', label: 'Williams %R (14)', shortLabel: 'Will %R', group: 'Oscillators' },
  { key: 'mfi14', label: 'Money Flow Index (14)', shortLabel: 'MFI 14', group: 'Oscillators' },
  { key: 'uo', label: 'Ultimate Oscillator (7,14,28)', shortLabel: 'UO', group: 'Oscillators' },
  { key: 'cmo14', label: 'Chande Momentum (14)', shortLabel: 'CMO 14', group: 'Oscillators' },
  { key: 'roc10', label: 'ROC (10) %', shortLabel: 'ROC 10%', group: 'Oscillators' },
  { key: 'roc20', label: 'ROC (20) %', shortLabel: 'ROC 20%', group: 'Oscillators' },
  { key: 'momentum10', label: 'Momentum (10)', shortLabel: 'MOM 10', group: 'Oscillators' },
  { key: 'ao', label: 'Awesome Oscillator', shortLabel: 'AO', group: 'Oscillators' },
  { key: 'tsi', label: 'True Strength Index', shortLabel: 'TSI', group: 'Oscillators' },
  { key: 'macdLine', label: 'MACD Line (12,26)', shortLabel: 'MACD', group: 'Oscillators' },
  { key: 'macdSignal', label: 'MACD Signal (9)', shortLabel: 'MACD Sig', group: 'Oscillators' },
  { key: 'macdHist', label: 'MACD Histogram', shortLabel: 'MACD Hist', group: 'Oscillators' },
  { key: 'bullPower13', label: 'Elder Bull Power (13)', shortLabel: 'Bull Pwr', group: 'Oscillators' },
  { key: 'bearPower13', label: 'Elder Bear Power (13)', shortLabel: 'Bear Pwr', group: 'Oscillators' },

  // Trend & Volatility
  { key: 'adx14', label: 'ADX (14)', shortLabel: 'ADX 14', group: 'Trend & Volatility' },
  { key: 'plusDi14', label: '+DI (14)', shortLabel: '+DI', group: 'Trend & Volatility' },
  { key: 'minusDi14', label: '-DI (14)', shortLabel: '-DI', group: 'Trend & Volatility' },
  { key: 'aroonUp25', label: 'Aroon Up (25)', shortLabel: 'Aroon Up', group: 'Trend & Volatility' },
  { key: 'aroonDown25', label: 'Aroon Down (25)', shortLabel: 'Aroon Dn', group: 'Trend & Volatility' },
  { key: 'aroonOsc25', label: 'Aroon Oscillator (25)', shortLabel: 'Aroon Osc', group: 'Trend & Volatility' },
  { key: 'supertrendValue', label: 'Supertrend Level', shortLabel: 'Supertrend', group: 'Trend & Volatility' },
  { key: 'psar', label: 'Parabolic SAR', shortLabel: 'PSAR', group: 'Trend & Volatility' },
  { key: 'vortexPlus14', label: 'Vortex +VI (14)', shortLabel: '+VI', group: 'Trend & Volatility' },
  { key: 'vortexMinus14', label: 'Vortex -VI (14)', shortLabel: '-VI', group: 'Trend & Volatility' },
  { key: 'efficiencyRatio10', label: 'Kaufman Efficiency Ratio (10)', shortLabel: 'ER 10', group: 'Trend & Volatility' },
  { key: 'atr14', label: 'ATR (14)', shortLabel: 'ATR 14', group: 'Trend & Volatility' },
  { key: 'atrPct', label: 'ATR % of Price', shortLabel: 'ATR %', group: 'Trend & Volatility' },
  { key: 'histVol20', label: 'Historical Volatility 20 (%)', shortLabel: 'HV 20%', group: 'Trend & Volatility' },
  { key: 'volatilityRating', label: 'Volatility Rating (1–10)', shortLabel: 'Vol Rating', group: 'Trend & Volatility' },
  { key: 'bbUpper', label: 'Bollinger Upper (20,2)', shortLabel: 'BB Upper', group: 'Trend & Volatility' },
  { key: 'bbMiddle', label: 'Bollinger Middle (20)', shortLabel: 'BB Mid', group: 'Trend & Volatility' },
  { key: 'bbLower', label: 'Bollinger Lower (20,2)', shortLabel: 'BB Lower', group: 'Trend & Volatility' },
  { key: 'bbWidthPct', label: 'Bollinger Bandwidth (%)', shortLabel: 'BB W%', group: 'Trend & Volatility' },
  { key: 'bbPercentB', label: 'Bollinger %B', shortLabel: 'BB %B', group: 'Trend & Volatility' },
  { key: 'kcUpper', label: 'Keltner Upper (20,2)', shortLabel: 'KC Upper', group: 'Trend & Volatility' },
  { key: 'kcMiddle', label: 'Keltner Middle (20)', shortLabel: 'KC Mid', group: 'Trend & Volatility' },
  { key: 'kcLower', label: 'Keltner Lower (20,2)', shortLabel: 'KC Lower', group: 'Trend & Volatility' },
  { key: 'donchianHigh20', label: 'Donchian High (20)', shortLabel: 'DC High', group: 'Trend & Volatility' },
  { key: 'donchianLow20', label: 'Donchian Low (20)', shortLabel: 'DC Low', group: 'Trend & Volatility' },
  { key: 'donchianMid20', label: 'Donchian Mid (20)', shortLabel: 'DC Mid', group: 'Trend & Volatility' },

  // Volume Flow
  { key: 'obv', label: 'On-Balance Volume (OBV)', shortLabel: 'OBV', group: 'Volume Flow' },
  { key: 'cmf20', label: 'Chaikin Money Flow (20)', shortLabel: 'CMF 20', group: 'Volume Flow' },
  { key: 'adLine', label: 'Accumulation / Distribution', shortLabel: 'A/D Line', group: 'Volume Flow' },
  { key: 'forceIndex13', label: 'Elder Force Index (13)', shortLabel: 'Force 13', group: 'Volume Flow' },

  // Valuation
  { key: 'peRatio', label: 'P/E Ratio (TTM)', shortLabel: 'P/E', group: 'Valuation' },
  { key: 'forwardPe', label: 'Forward P/E', shortLabel: 'Fwd P/E', group: 'Valuation' },
  { key: 'pegRatio', label: 'PEG Ratio', shortLabel: 'PEG', group: 'Valuation' },
  { key: 'psRatio', label: 'P/S Ratio', shortLabel: 'P/S', group: 'Valuation' },
  { key: 'pbRatio', label: 'P/B Ratio', shortLabel: 'P/B', group: 'Valuation' },
  { key: 'evToEbitda', label: 'EV / EBITDA', shortLabel: 'EV/EBITDA', group: 'Valuation' },
  { key: 'evToFcf', label: 'EV / FCF', shortLabel: 'EV/FCF', group: 'Valuation' },
  { key: 'fcfYieldPct', label: 'FCF Yield (%)', shortLabel: 'FCF Yld%', group: 'Valuation' },
  { key: 'earningsYieldPct', label: 'Earnings Yield (%)', shortLabel: 'Earn Yld%', group: 'Valuation' },
  { key: 'dividendYieldPct', label: 'Dividend Yield (%)', shortLabel: 'Div %', group: 'Valuation' },
  { key: 'trailingEps', label: 'Trailing EPS ($)', shortLabel: 'EPS TTM', group: 'Valuation' },
  { key: 'forwardEps', label: 'Forward EPS ($)', shortLabel: 'Fwd EPS', group: 'Valuation' },
  { key: 'analystTargetPrice', label: 'Analyst Target Price ($)', shortLabel: 'Target $', group: 'Valuation' },
  { key: 'analystUpsidePct', label: 'Analyst Upside (%)', shortLabel: 'Upside %', group: 'Valuation' },
  { key: 'analystCount', label: 'Analyst Count', shortLabel: 'Analysts', group: 'Valuation' },

  // Profitability
  { key: 'grossMarginPct', label: 'Gross Margin (%)', shortLabel: 'Gross %', group: 'Profitability' },
  { key: 'operatingMarginPct', label: 'Operating Margin (%)', shortLabel: 'Op %', group: 'Profitability' },
  { key: 'profitMarginPct', label: 'Net Profit Margin (%)', shortLabel: 'Net %', group: 'Profitability' },
  { key: 'ebitdaMarginPct', label: 'EBITDA Margin (%)', shortLabel: 'EBITDA %', group: 'Profitability' },
  { key: 'fcfMarginPct', label: 'FCF Margin (%)', shortLabel: 'FCF %', group: 'Profitability' },
  { key: 'roePct', label: 'ROE (%)', shortLabel: 'ROE %', group: 'Profitability' },
  { key: 'roaPct', label: 'ROA (%)', shortLabel: 'ROA %', group: 'Profitability' },
  { key: 'roicPct', label: 'ROIC (%)', shortLabel: 'ROIC %', group: 'Profitability' },

  // Growth & Earnings
  { key: 'revenueGrowthPct', label: 'Revenue Growth YoY (%)', shortLabel: 'Rev Gr%', group: 'Growth & Earnings' },
  { key: 'revenueCagr5YPct', label: 'Revenue 5Y CAGR (%)', shortLabel: 'Rev 5Y%', group: 'Growth & Earnings' },
  { key: 'epsGrowthPct', label: 'EPS Growth YoY (%)', shortLabel: 'EPS Gr%', group: 'Growth & Earnings' },
  { key: 'epsCagr5YPct', label: 'EPS 5Y CAGR (%)', shortLabel: 'EPS 5Y%', group: 'Growth & Earnings' },
  { key: 'forwardEpsGrowthPct', label: 'Forward EPS Growth (%)', shortLabel: 'Fwd EPS%', group: 'Growth & Earnings' },
  { key: 'fcfGrowthYoYPct', label: 'FCF Growth YoY (%)', shortLabel: 'FCF Gr%', group: 'Growth & Earnings' },
  { key: 'earningsSurpriseAvgPct', label: 'Avg Earnings Surprise (%)', shortLabel: 'Surprise%', group: 'Growth & Earnings' },
  { key: 'earningsBeatCount', label: 'Earnings Beats (Quarters)', shortLabel: 'Beats', group: 'Growth & Earnings' },
  { key: 'earningsTotalQuarters', label: 'Tracked Earnings Quarters', shortLabel: 'Total Q', group: 'Growth & Earnings' },

  // Health & Balance
  { key: 'debtToEquity', label: 'Debt / Equity', shortLabel: 'D/E', group: 'Health & Balance' },
  { key: 'debtToEbitda', label: 'Debt / EBITDA', shortLabel: 'D/EBITDA', group: 'Health & Balance' },
  { key: 'currentRatio', label: 'Current Ratio', shortLabel: 'Curr Ratio', group: 'Health & Balance' },
  { key: 'quickRatio', label: 'Quick Ratio', shortLabel: 'Quick Ratio', group: 'Health & Balance' },
  { key: 'interestCoverage', label: 'Interest Coverage', shortLabel: 'Int Cov', group: 'Health & Balance' },
  { key: 'freeCashFlowTTM', label: 'Free Cash Flow TTM ($)', shortLabel: 'FCF TTM', group: 'Health & Balance' },
  { key: 'operatingCashFlowTTM', label: 'Operating Cash Flow TTM ($)', shortLabel: 'OCF TTM', group: 'Health & Balance' },
  { key: 'netIncomeTTM', label: 'Net Income TTM ($)', shortLabel: 'Net Inc', group: 'Health & Balance' },
  { key: 'ebitdaTTM', label: 'EBITDA TTM ($)', shortLabel: 'EBITDA', group: 'Health & Balance' },
  { key: 'totalCash', label: 'Total Cash ($)', shortLabel: 'Cash', group: 'Health & Balance' },
  { key: 'totalDebt', label: 'Total Debt ($)', shortLabel: 'Debt', group: 'Health & Balance' },
  { key: 'netCash', label: 'Net Cash ($)', shortLabel: 'Net Cash', group: 'Health & Balance' },

  // Ownership & Scores
  { key: 'techScore', label: 'Technical Score', shortLabel: 'Tech Score', group: 'Ownership & Scores' },
  { key: 'confidence', label: 'Signal Confidence (%)', shortLabel: 'Conf %', group: 'Ownership & Scores' },
  { key: 'fundScore', label: 'Fundamental Score (0–100)', shortLabel: 'Fund Score', group: 'Ownership & Scores' },
  { key: 'fundProfitabilityScore', label: 'Fund. Profitability Score', shortLabel: 'Prof Score', group: 'Ownership & Scores' },
  { key: 'fundGrowthScore', label: 'Fund. Growth Score', shortLabel: 'Gr Score', group: 'Ownership & Scores' },
  { key: 'fundHealthScore', label: 'Fund. Health Score', shortLabel: 'Hlth Score', group: 'Ownership & Scores' },
  { key: 'fundValuationScore', label: 'Fund. Valuation Score', shortLabel: 'Val Score', group: 'Ownership & Scores' },
  { key: 'fundManagementScore', label: 'Fund. Management Score', shortLabel: 'Mgmt Score', group: 'Ownership & Scores' },
  { key: 'dataCompletenessPct', label: 'Fund. Data Completeness (%)', shortLabel: 'Data %', group: 'Ownership & Scores' },
  { key: 'insiderOwnershipPct', label: 'Insider Ownership (%)', shortLabel: 'Insider %', group: 'Ownership & Scores' },
  { key: 'institutionalOwnershipPct', label: 'Institutional Ownership (%)', shortLabel: 'Inst %', group: 'Ownership & Scores' },
  { key: 'netInsiderShares6M', label: 'Net Insider Shares (6M)', shortLabel: 'Ins Shs', group: 'Ownership & Scores' },
  { key: 'insiderBuyTxCount6M', label: 'Insider Buy Tx (6M)', shortLabel: 'Ins Buys', group: 'Ownership & Scores' },
  { key: 'insiderSellTxCount6M', label: 'Insider Sell Tx (6M)', shortLabel: 'Ins Sells', group: 'Ownership & Scores' },
  { key: 'shareDilutionYoYPct', label: 'Share Dilution YoY (%)', shortLabel: 'Dilution%', group: 'Ownership & Scores' },
  { key: 'sharesOutstanding', label: 'Shares Outstanding', shortLabel: 'Shares Out', group: 'Ownership & Scores' },
];

export const CUSTOM_OPERATOR_SYMBOLS: Record<CustomFilterOperator, string> = {
  add: '+',
  sub: '−',
  mul: '×',
  div: '÷',
};

export const CUSTOM_COMPARATOR_SYMBOLS: Record<CustomFilterComparator, string> = {
  none: 'Column only',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  eq: '=',
  neq: '≠',
};

export const CUSTOM_METRIC_GROUPS: ScreenerMetricGroup[] = [
  'Price & Volume',
  'Performance & Range',
  'Moving Averages',
  'MA Distance %',
  'Oscillators',
  'Trend & Volatility',
  'Volume Flow',
  'Valuation',
  'Profitability',
  'Growth & Earnings',
  'Health & Balance',
  'Ownership & Scores',
];

const METRIC_MAP = new Map<string, ScreenerMetricDef>(
  REGULAR_SCREENER_METRICS.map((m) => [m.key, m])
);

const VALID_OPERATORS = new Set<CustomFilterOperator>(['add', 'sub', 'mul', 'div']);
const VALID_COMPARATORS = new Set<CustomFilterComparator>(['none', 'gt', 'gte', 'lt', 'lte', 'eq', 'neq']);
const CUSTOM_REF_PREFIX = 'custom:';

export function getOperandValue(
  row: RegularScreenerRow,
  operand: CustomFilterOperand,
  computed: Record<string, number | null>
): number | null {
  if (!operand) return null;
  if (operand.kind === 'number') {
    return Number.isFinite(operand.value) ? operand.value : null;
  }
  const key = operand.key;
  if (key.startsWith(CUSTOM_REF_PREFIX)) {
    const refId = key.slice(CUSTOM_REF_PREFIX.length);
    const val = computed[refId];
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
  }
  if (!METRIC_MAP.has(key)) return null;
  const raw = (row as unknown as Record<string, unknown>)[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function evaluateCustomIndicator(
  row: RegularScreenerRow,
  filter: CustomIndicatorFilter,
  computed: Record<string, number | null>
): number | null {
  const a = getOperandValue(row, filter.left, computed);
  const b = getOperandValue(row, filter.right, computed);
  if (a === null || b === null) return null;
  let result: number;
  switch (filter.operator) {
    case 'add':
      result = a + b;
      break;
    case 'sub':
      result = a - b;
      break;
    case 'mul':
      result = a * b;
      break;
    case 'div':
      if (Math.abs(b) < 1e-12) return null;
      result = a / b;
      break;
    default:
      return null;
  }
  if (!Number.isFinite(result)) return null;
  return Number(result.toFixed(4));
}

function compareCustomValues(
  value: number,
  comparator: CustomFilterComparator,
  target: number
): boolean {
  const tol = Math.max(0.01, Math.abs(target) * 0.001);
  switch (comparator) {
    case 'none':
      return true;
    case 'gt':
      return value > target;
    case 'gte':
      return value >= target;
    case 'lt':
      return value < target;
    case 'lte':
      return value <= target;
    case 'eq':
      return Math.abs(value - target) <= tol;
    case 'neq':
      return Math.abs(value - target) > tol;
    default:
      return true;
  }
}

export function evaluateAllCustomFilters(
  row: RegularScreenerRow,
  filters?: CustomIndicatorFilter[]
): { values: Record<string, number | null>; passed: boolean } {
  const values: Record<string, number | null> = {};
  if (!Array.isArray(filters) || filters.length === 0) {
    return { values, passed: true };
  }
  let passed = true;
  for (const cf of filters) {
    if (!cf || !cf.id) continue;
    const val = evaluateCustomIndicator(row, cf, values);
    values[cf.id] = val;
    if (!cf.enabled) continue;
    if (cf.comparator !== 'none') {
      if (val === null) {
        passed = false;
        continue;
      }
      const targetVal = getOperandValue(row, cf.target, values);
      if (targetVal === null || !compareCustomValues(val, cf.comparator, targetVal)) {
        passed = false;
      }
    }
  }
  return { values, passed };
}

function sanitizeOperand(raw: unknown): CustomFilterOperand | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind === 'number') {
    const num = Number(obj.value);
    if (!Number.isFinite(num)) return null;
    return { kind: 'number', value: num };
  }
  if (obj.kind === 'metric' && typeof obj.key === 'string') {
    const k = obj.key.trim();
    if (METRIC_MAP.has(k) || k.startsWith(CUSTOM_REF_PREFIX)) {
      return { kind: 'metric', key: k.slice(0, 80) };
    }
  }
  return null;
}

export function sanitizeCustomFilters(raw: unknown): CustomIndicatorFilter[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomIndicatorFilter[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : '';
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 36) : 'Custom';
    const left = sanitizeOperand(obj.left);
    const right = sanitizeOperand(obj.right);
    const op = VALID_OPERATORS.has(obj.operator as CustomFilterOperator)
      ? (obj.operator as CustomFilterOperator)
      : 'div';
    const comp = VALID_COMPARATORS.has(obj.comparator as CustomFilterComparator)
      ? (obj.comparator as CustomFilterComparator)
      : 'none';
    const target = sanitizeOperand(obj.target) ?? { kind: 'number', value: 0 };
    if (!id || !left || !right) continue;
    out.push({
      id,
      name,
      enabled: obj.enabled !== false,
      left,
      operator: op,
      right,
      comparator: comp,
      target,
    });
  }
  return out;
}

export function formatOperandLabel(
  operand: CustomFilterOperand,
  allFilters: CustomIndicatorFilter[] = []
): string {
  if (operand.kind === 'number') {
    return String(operand.value);
  }
  if (operand.key.startsWith(CUSTOM_REF_PREFIX)) {
    const refId = operand.key.slice(CUSTOM_REF_PREFIX.length);
    const found = allFilters.find((f) => f.id === refId);
    return found ? found.name : 'Custom';
  }
  return METRIC_MAP.get(operand.key)?.shortLabel ?? operand.key;
}

export function formatCustomFormula(
  filter: Pick<CustomIndicatorFilter, 'left' | 'operator' | 'right' | 'comparator' | 'target'>,
  allFilters: CustomIndicatorFilter[] = []
): string {
  const lhs = formatOperandLabel(filter.left, allFilters);
  const rhs = formatOperandLabel(filter.right, allFilters);
  const op = CUSTOM_OPERATOR_SYMBOLS[filter.operator];
  const base = `${lhs} ${op} ${rhs}`;
  if (filter.comparator === 'none') return base;
  return `${base} ${CUSTOM_COMPARATOR_SYMBOLS[filter.comparator]} ${formatOperandLabel(filter.target, allFilters)}`;
}

export function formatCustomValue(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(val / 1e3).toFixed(1)}K`;
  if (abs >= 100) return val.toFixed(1);
  if (abs >= 1) return val.toFixed(2);
  if (abs >= 0.01) return val.toFixed(3);
  return val.toFixed(4);
}
