import { FundamentalClassification, FundamentalQualityFilter, MarketCapFilter } from './fundamental';
import { SignalType, Timeframe } from './market';

export type RegularScreenerSortBy =
  | 'market_cap_desc'
  | 'volume_desc'
  | 'rel_vol_desc'
  | 'change_1d_desc'
  | 'change_1d_asc'
  | 'rsi_asc'
  | 'rsi_desc'
  | 'adx_desc'
  | 'pe_asc'
  | 'forward_pe_asc'
  | 'peg_asc'
  | 'dividend_desc'
  | 'rev_growth_desc'
  | 'eps_growth_desc'
  | 'roic_desc'
  | 'roe_desc'
  | 'profit_margin_desc'
  | 'fund_score_desc'
  | 'tech_score_desc'
  | 'dist_52w_high_asc'
  | 'change_5d_desc'
  | 'change_21d_desc'
  | 'change_63d_desc'
  | 'change_252d_desc'
  | 'stoch_k_asc'
  | 'cci_asc'
  | 'mfi_asc'
  | 'atr_pct_desc'
  | 'hist_vol_desc'
  | 'ev_ebitda_asc'
  | 'ps_asc'
  | 'pb_asc'
  | 'fcf_yield_desc'
  | 'analyst_upside_desc'
  | 'insider_own_desc'
  | 'inst_own_desc'
  | 'cmf_desc'
  | 'dollar_vol_desc'
  | `custom:${string}:desc`
  | `custom:${string}:asc`;

export type MaFilterMode = 'any' | 'above' | 'below';
export type DirectionFilterMode = 'any' | 'bullish' | 'bearish';
export type RegularSignalFilter = 'all' | 'any_buy' | 'strong_buy' | 'any_sell' | 'strong_sell' | 'neutral';

export type CustomFilterOperator = 'add' | 'sub' | 'mul' | 'div';
export type CustomFilterComparator = 'none' | 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';

export type CustomFilterOperand =
  | { kind: 'metric'; key: string }
  | { kind: 'number'; value: number };

export interface CustomIndicatorFilter {
  id: string;
  name: string;
  enabled: boolean;
  left: CustomFilterOperand;
  operator: CustomFilterOperator;
  right: CustomFilterOperand;
  comparator: CustomFilterComparator;
  target: CustomFilterOperand;
}

export interface RegularScreenerFilters {
  // Universe & Timeframe
  universeScope: 'benchmark' | 'sp500' | 'tech_giants' | 'whole_market';
  timeframe: Timeframe;
  customTickers?: string[];
  maxAnalyze?: number;
  startOffset?: number;
  chunkMs?: number;

  // Descriptive & Price
  sector: string; // 'ALL' or keyword
  industry: string; // 'ALL' or keyword
  country: string; // 'ALL' or keyword
  marketCap: MarketCapFilter;
  minPrice: number | null;
  maxPrice: number | null;
  minAvgVolume: number | null;
  minRelVol: number | null;
  minDollarVolume: number | null;
  minChange1dPct: number | null;
  maxChange1dPct: number | null;
  minChange5dPct: number | null;
  maxChange5dPct: number | null;
  minChange21dPct: number | null;
  minChange63dPct: number | null;
  minChange252dPct: number | null;

  // Fundamental Quality & Score
  qualityFilter: FundamentalQualityFilter;
  minFundScore: number | null;
  maxFundScore: number | null;

  // Valuation & Dividends
  maxPe: number | null;
  minPe: number | null;
  maxForwardPe: number | null;
  maxPeg: number | null;
  maxPs: number | null;
  maxPb: number | null;
  maxEvToEbitda: number | null;
  maxEvToFcf: number | null;
  minFcfYieldPct: number | null;
  minEarningsYieldPct: number | null;
  minDividendYieldPct: number | null;
  minAnalystUpsidePct: number | null;

  // Growth & Profitability
  minRevenueGrowthPct: number | null;
  minRevenueCagr5YPct: number | null;
  minEpsGrowthPct: number | null;
  minEpsCagr5YPct: number | null;
  minForwardEpsGrowthPct: number | null;
  minFcfGrowthYoYPct: number | null;
  minEarningsSurprisePct: number | null;
  minGrossMarginPct: number | null;
  minOperatingMarginPct: number | null;
  minProfitMarginPct: number | null;
  minEbitdaMarginPct: number | null;
  minFcfMarginPct: number | null;
  minRoePct: number | null;
  minRoaPct: number | null;
  minRoicPct: number | null;

  // Financial Health
  maxDebtToEquity: number | null;
  maxDebtToEbitda: number | null;
  minCurrentRatio: number | null;
  minQuickRatio: number | null;
  minInterestCoverage: number | null;
  positiveFcfOnly: boolean;
  netCashPositiveOnly: boolean;

  // Ownership & Capital Allocation
  minInsiderOwnPct: number | null;
  minInstOwnPct: number | null;
  maxShareDilutionPct: number | null;
  netInsiderBuyingOnly: boolean;

  // Technical Filters
  signalFilter: RegularSignalFilter;
  minRsi: number | null;
  maxRsi: number | null;
  minRsi7: number | null;
  maxRsi7: number | null;
  minStochK: number | null;
  maxStochK: number | null;
  minStochRsiK: number | null;
  maxStochRsiK: number | null;
  minCci: number | null;
  maxCci: number | null;
  minWilliamsR: number | null;
  maxWilliamsR: number | null;
  minMfi: number | null;
  maxMfi: number | null;
  minUo: number | null;
  maxUo: number | null;
  minCmo: number | null;
  maxCmo: number | null;
  minRoc10: number | null;
  maxRoc10: number | null;
  minAdx: number | null;
  maxAdx: number | null;
  minAroonOsc: number | null;
  maxAroonOsc: number | null;
  minCmf: number | null;
  maxCmf: number | null;
  minAtrPct: number | null;
  maxAtrPct: number | null;
  minHistVol: number | null;
  maxHistVol: number | null;
  maxBbWidthPct: number | null;
  ema20Filter: MaFilterMode;
  ema50Filter: MaFilterMode;
  ema200Filter: MaFilterMode;
  sma50Filter: MaFilterMode;
  sma200Filter: MaFilterMode;
  vwapFilter: MaFilterMode;
  ichimokuCloudFilter: MaFilterMode;
  goldenCrossOnly: boolean;
  deathCrossOnly: boolean;
  macdFilter: DirectionFilterMode;
  supertrendFilter: DirectionFilterMode;
  bbSqueezeOnly: boolean;
  maxDist52wHighPct: number | null; // e.g., 5 = within 5% of 52W high
  maxDist52wLowPct: number | null; // e.g., 10 = within 10% of 52W low
  minVolatilityRating: number | null;
  maxVolatilityRating: number | null;

  // Custom Formula Indicators & Filters
  customFilters?: CustomIndicatorFilter[];

  // Sorting
  sortBy: RegularScreenerSortBy;
}

export interface RegularScreenerRow {
  ticker: string;
  company: string;
  sector: string;
  industry: string;
  country: string;
  price: number;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  change1dPct: number;
  change5dPct?: number | null;
  change21dPct?: number | null;
  change63dPct?: number | null;
  change126dPct?: number | null;
  change252dPct?: number | null;
  marketCap: number | null;
  enterpriseValue?: number | null;
  volume: number;
  avgVolume: number;
  relVol: number;
  dollarVolume?: number | null;

  // Fundamental scores & metadata
  fundScore: number | null;
  fundClass: FundamentalClassification | null;
  fundProfitabilityScore?: number | null;
  fundGrowthScore?: number | null;
  fundHealthScore?: number | null;
  fundValuationScore?: number | null;
  fundManagementScore?: number | null;
  dataCompletenessPct?: number | null;

  // Valuation & per share
  trailingEps?: number | null;
  forwardEps?: number | null;
  peRatio: number | null;
  forwardPe: number | null;
  pegRatio: number | null;
  psRatio: number | null;
  pbRatio: number | null;
  evToEbitda?: number | null;
  evToFcf?: number | null;
  fcfYieldPct?: number | null;
  earningsYieldPct?: number | null;
  dividendYieldPct: number | null;
  analystTargetPrice?: number | null;
  analystUpsidePct?: number | null;
  analystCount?: number | null;

  // Growth & earnings quality
  revenueGrowthPct: number | null;
  revenueCagr5YPct?: number | null;
  epsGrowthPct: number | null;
  epsCagr5YPct?: number | null;
  forwardEpsGrowthPct?: number | null;
  fcfGrowthYoYPct?: number | null;
  earningsSurpriseAvgPct?: number | null;
  earningsBeatCount?: number | null;
  earningsTotalQuarters?: number | null;

  // Profitability & margins
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  profitMarginPct: number | null;
  ebitdaMarginPct?: number | null;
  fcfMarginPct?: number | null;
  roePct: number | null;
  roaPct?: number | null;
  roicPct: number | null;

  // Financial health & balance sheet
  debtToEquity: number | null;
  debtToEbitda: number | null;
  currentRatio: number | null;
  quickRatio?: number | null;
  interestCoverage?: number | null;
  freeCashFlowTTM: number | null;
  operatingCashFlowTTM?: number | null;
  netIncomeTTM?: number | null;
  ebitdaTTM?: number | null;
  totalCash?: number | null;
  totalDebt?: number | null;
  netCash?: number | null;

  // Ownership & capital allocation
  insiderOwnershipPct?: number | null;
  institutionalOwnershipPct?: number | null;
  netInsiderShares6M?: number | null;
  insiderBuyTxCount6M?: number | null;
  insiderSellTxCount6M?: number | null;
  shareDilutionYoYPct?: number | null;
  sharesOutstanding?: number | null;

  // Technical core
  timeframe: Timeframe;
  techSignal: SignalType;
  techScore: number;
  confidence: number;
  volatilityRating: number;
  dataSource: string;

  // Moving Averages & Ichimoku
  sma10?: number | null;
  sma20?: number | null;
  sma50?: number | null;
  sma100?: number | null;
  sma200?: number | null;
  ema9?: number | null;
  ema12?: number | null;
  ema20: number | null;
  ema26?: number | null;
  ema50: number | null;
  ema100?: number | null;
  ema200: number | null;
  wma20?: number | null;
  hma20?: number | null;
  vwap: number | null;
  ichimokuTenkan?: number | null;
  ichimokuKijun?: number | null;
  ichimokuSenkouA?: number | null;
  ichimokuSenkouB?: number | null;
  distEma20Pct?: number | null;
  distEma50Pct?: number | null;
  distEma200Pct?: number | null;
  distSma50Pct?: number | null;
  distSma200Pct?: number | null;
  distVwapPct?: number | null;
  aboveEma20: boolean | null;
  aboveEma50: boolean | null;
  aboveEma200: boolean | null;
  aboveSma50?: boolean | null;
  aboveSma200?: boolean | null;
  aboveVwap: boolean | null;
  aboveIchimokuCloud?: boolean | null;
  goldenCross: boolean | null;

  // Oscillators & Momentum
  rsi7?: number | null;
  rsi14: number | null;
  rsi21?: number | null;
  stochK?: number | null;
  stochD?: number | null;
  stochRsiK?: number | null;
  stochRsiD?: number | null;
  cci20?: number | null;
  williamsR14?: number | null;
  roc10?: number | null;
  roc20?: number | null;
  momentum10?: number | null;
  ao?: number | null;
  uo?: number | null;
  mfi14?: number | null;
  cmo14?: number | null;
  tsi?: number | null;
  macdLine?: number | null;
  macdSignal?: number | null;
  macdHist?: number | null;
  macdState: 'bullish' | 'bearish' | 'neutral';
  bullPower13?: number | null;
  bearPower13?: number | null;

  // Trend & Directional
  adx14: number | null;
  plusDi14?: number | null;
  minusDi14?: number | null;
  aroonUp25?: number | null;
  aroonDown25?: number | null;
  aroonOsc25?: number | null;
  supertrendValue?: number | null;
  supertrendDir: 'bullish' | 'bearish' | 'neutral';
  psar?: number | null;
  vortexPlus14?: number | null;
  vortexMinus14?: number | null;
  efficiencyRatio10?: number | null;

  // Volatility, Bands & Pivots
  atr14?: number | null;
  atrPct?: number | null;
  bbUpper?: number | null;
  bbMiddle?: number | null;
  bbLower?: number | null;
  bbWidthPct?: number | null;
  bbPercentB?: number | null;
  bbSqueeze: boolean;
  kcUpper?: number | null;
  kcMiddle?: number | null;
  kcLower?: number | null;
  donchianHigh20?: number | null;
  donchianLow20?: number | null;
  donchianMid20?: number | null;
  histVol20?: number | null;
  high52w?: number | null;
  low52w?: number | null;
  dist52wHighPct: number | null;
  dist52wLowPct: number | null;
  range52wPosPct?: number | null;
  pivotP?: number | null;
  pivotR1?: number | null;
  pivotS1?: number | null;

  // Volume Flow
  obv?: number | null;
  cmf20?: number | null;
  adLine?: number | null;
  forceIndex13?: number | null;

  // Computed custom indicator values keyed by CustomIndicatorFilter.id
  customValues?: Record<string, number | null>;
}

export const DEFAULT_REGULAR_SCREENER_FILTERS: RegularScreenerFilters = {
  universeScope: 'benchmark',
  timeframe: '1d',
  sector: 'ALL',
  industry: 'ALL',
  country: 'ALL',
  marketCap: 'all',
  minPrice: null,
  maxPrice: null,
  minAvgVolume: null,
  minRelVol: null,
  minDollarVolume: null,
  minChange1dPct: null,
  maxChange1dPct: null,
  minChange5dPct: null,
  maxChange5dPct: null,
  minChange21dPct: null,
  minChange63dPct: null,
  minChange252dPct: null,
  qualityFilter: 'all',
  minFundScore: null,
  maxFundScore: null,
  maxPe: null,
  minPe: null,
  maxForwardPe: null,
  maxPeg: null,
  maxPs: null,
  maxPb: null,
  maxEvToEbitda: null,
  maxEvToFcf: null,
  minFcfYieldPct: null,
  minEarningsYieldPct: null,
  minDividendYieldPct: null,
  minAnalystUpsidePct: null,
  minRevenueGrowthPct: null,
  minRevenueCagr5YPct: null,
  minEpsGrowthPct: null,
  minEpsCagr5YPct: null,
  minForwardEpsGrowthPct: null,
  minFcfGrowthYoYPct: null,
  minEarningsSurprisePct: null,
  minGrossMarginPct: null,
  minOperatingMarginPct: null,
  minProfitMarginPct: null,
  minEbitdaMarginPct: null,
  minFcfMarginPct: null,
  minRoePct: null,
  minRoaPct: null,
  minRoicPct: null,
  maxDebtToEquity: null,
  maxDebtToEbitda: null,
  minCurrentRatio: null,
  minQuickRatio: null,
  minInterestCoverage: null,
  positiveFcfOnly: false,
  netCashPositiveOnly: false,
  minInsiderOwnPct: null,
  minInstOwnPct: null,
  maxShareDilutionPct: null,
  netInsiderBuyingOnly: false,
  signalFilter: 'all',
  minRsi: null,
  maxRsi: null,
  minRsi7: null,
  maxRsi7: null,
  minStochK: null,
  maxStochK: null,
  minStochRsiK: null,
  maxStochRsiK: null,
  minCci: null,
  maxCci: null,
  minWilliamsR: null,
  maxWilliamsR: null,
  minMfi: null,
  maxMfi: null,
  minUo: null,
  maxUo: null,
  minCmo: null,
  maxCmo: null,
  minRoc10: null,
  maxRoc10: null,
  minAdx: null,
  maxAdx: null,
  minAroonOsc: null,
  maxAroonOsc: null,
  minCmf: null,
  maxCmf: null,
  minAtrPct: null,
  maxAtrPct: null,
  minHistVol: null,
  maxHistVol: null,
  maxBbWidthPct: null,
  ema20Filter: 'any',
  ema50Filter: 'any',
  ema200Filter: 'any',
  sma50Filter: 'any',
  sma200Filter: 'any',
  vwapFilter: 'any',
  ichimokuCloudFilter: 'any',
  goldenCrossOnly: false,
  deathCrossOnly: false,
  macdFilter: 'any',
  supertrendFilter: 'any',
  bbSqueezeOnly: false,
  maxDist52wHighPct: null,
  maxDist52wLowPct: null,
  minVolatilityRating: null,
  maxVolatilityRating: null,
  customFilters: [],
  sortBy: 'market_cap_desc',
};
