import { OHLCV } from './market';

export type PredictiveTimeframe = '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '5d';

export type PredictiveBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface DataQualityReport {
  dataSource: 'live' | 'insufficient';
  sufficientForPrediction: boolean;
  insufficientReason: string | null;
  barsAnalyzed: number;
  lastTimestampMs: number | null;
  lastBarAgeMinutes: number | null;
  isDelayed: boolean;
  isStale: boolean;
  missingBarEstimate: number;
  duplicateBarsRemoved: number;
  suspectedSplitEvents: number;
  splitWarning: string | null;
  extendedHoursBarsCount: number;
  extendedHoursSeparateNote: string | null;
  intradayAvailable: boolean;
  availableTimeframes: PredictiveTimeframe[];
  qualityScore: number; // 0-100
  notes: string[];
}

export interface PriceLevelCluster {
  price: number;
  distancePct: number;
  kind: 'SUPPORT' | 'RESISTANCE';
  strength: number; // 0-100
  touches: number;
  sources: string[];
}

export interface LiquidityAnalysis {
  equalHighs: { price: number; touches: number }[];
  equalLows: { price: number; touches: number }[];
  prevDayHigh: number | null;
  prevDayLow: number | null;
  prevWeekHigh: number | null;
  prevWeekLow: number | null;
  recentSweeps: { type: 'BULLISH_SWEEP' | 'BEARISH_SWEEP'; level: number; barsAgo: number }[];
  failedBreakouts: { type: 'FAILED_UP' | 'FAILED_DOWN'; level: number; barsAgo: number }[];
  stopClusters: { side: 'BUY_STOPS' | 'SELL_STOPS'; price: number; note: string }[];
  primaryTargetPrice: number | null;
  primaryTargetLabel: string | null;
}

export interface VolumeIntelligence {
  relVol: number;
  volumeSpike: boolean;
  volumeConfirmation: 'CONFIRMED' | 'WEAK' | 'DIVERGENT' | 'UNAVAILABLE';
  volumeDivergence: 'BULLISH' | 'BEARISH' | 'NONE';
  poc: number | null;
  hvnLevels: number[];
  lvnLevels: number[];
  accumulationBias: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
}

export interface TechnicalSnapshot {
  rsi14: number;
  macd: number;
  macdSignal: number;
  macdHist: number;
  ema9: number;
  ema20: number;
  ema50: number;
  ema200: number | null;
  vwap: number | null;
  atr14: number;
  atrPct: number;
  supertrendBias: 'BULLISH' | 'BEARISH';
  bbUpper: number;
  bbMid: number;
  bbLower: number;
  bbWidthPct: number;
  fibRetracements: { ratio: string; price: number }[];
  fibExtensions: { ratio: string; price: number }[];
}

export interface SupplyDemandZone {
  id: string;
  kind: 'SUPPLY' | 'DEMAND';
  low: number;
  high: number;
  midpoint: number;
  strength: number; // 0-100
  status: 'UNTESTED' | 'TESTED' | 'MITIGATED';
  impulseAtrRatio: number;
  originTime: number;
  expectedReaction: 'REJECTION_DOWN' | 'REJECTION_UP' | 'BREAKOUT_WATCH';
}

export interface PriceActionSummary {
  patterns: string[];
  breakoutRetest: 'BULLISH_RETEST' | 'BEARISH_RETEST' | 'NONE';
  consolidationBreakout: 'UP' | 'DOWN' | 'SQUEEZE' | 'NONE';
  momentumShift: 'ACCELERATING_UP' | 'ACCELERATING_DOWN' | 'FADING' | 'STEADY';
}

export interface MarketStructureSummary {
  trend: 'UPTREND' | 'DOWNTREND' | 'CONSOLIDATION';
  sequence: string[]; // e.g. ['HH', 'HL', 'HH']
  bos: 'BULLISH_BOS' | 'BEARISH_BOS' | 'NONE';
  choch: 'BULLISH_CHOCH' | 'BEARISH_CHOCH' | 'NONE';
  trendStrength: number; // 0-100
  consolidating: boolean;
  swingHighs: { time: number; price: number }[];
  swingLows: { time: number; price: number }[];
  supports: PriceLevelCluster[];
  resistances: PriceLevelCluster[];
}

export interface HistoricalPatternExample {
  time: number;
  similarityPct: number;
  forwardReturnPct: number;
  mfePct: number;
  maePct: number;
  reachedTp1: boolean;
}

export interface HistoricalPatternSummary {
  sampleCount: number;
  matchedCount: number;
  horizonBars: number;
  tp1ReachRatePct: number;
  tp2ReachRatePct: number;
  tp3ReachRatePct: number;
  avgMfePct: number;
  avgMaePct: number;
  medianTimeToTp1Bars: number | null;
  medianTimeToTp1Label: string | null;
  avgForwardReturnPct: number;
  recencyWeightedBias: PredictiveBias;
  topMatches: HistoricalPatternExample[];
}

export interface MlModelStatusItem {
  name: 'XGBoost-Style GBDT' | 'LightGBM-Style Histogram' | 'Random Forest' | 'LSTM Sequence Network';
  mode: 'LIVE_TRAINED' | 'EXTERNAL_BACKEND_REQUIRED';
  oosSamples: number;
  brierScore: number | null;
  maePct: number | null;
  statusNote: string;
}

export interface MlDistributionOutput {
  trained: boolean;
  trainSamples: number;
  valSamples: number;
  testSamples: number;
  expectedClosePct: number;
  expectedMfePct: number;
  expectedMaePct: number;
  q10Pct: number;
  q25Pct: number;
  q50Pct: number;
  q75Pct: number;
  q90Pct: number;
  probTp1BeforeSl: number;
  probTp2BeforeSl: number;
  probTp3BeforeSl: number;
  probSlFirst: number;
  calibratedBrierScore: number | null;
  rawBrierScore: number | null;
  calibrationNote: string;
  models: MlModelStatusItem[];
}

export interface DynamicTakeProfitTarget {
  label: 'TP1' | 'TP2' | 'TP3';
  role: string;
  price: number;
  distancePct: number;
  probabilityPct: number; // calibrated probability of hitting before invalidation
  estimatedBars: number | null;
  estimatedTimeLabel: string;
  reliable: boolean;
  unreliableReason: string | null;
  confluenceSources: string[];
  reasons: string[];
  historicalEvidence: string[];
}

export interface InvalidationLevel {
  price: number;
  distancePct: number;
  probabilityFirstPct: number;
  reasons: string[];
}

export interface HorizonPriceForecast {
  key: '15m' | '30m' | '1h' | '4h' | 'close' | '1d' | '5d';
  label: string;
  sourceTimeframe: PredictiveTimeframe;
  centralPrice: number;
  lowerPrice: number;
  upperPrice: number;
  centralPct: number;
  lowerPct: number;
  upperPct: number;
  confidencePct: number;
  basis: 'NATIVE_TIMEFRAME_MODEL' | 'VOLATILITY_SCALED_PROXY';
  keyLevels: number[];
}

export interface TimeframePredictionSummary {
  timeframe: PredictiveTimeframe;
  label: string;
  bars: number;
  bias: PredictiveBias;
  confidencePct: number;
  tp1Price: number | null;
  tp1Pct: number | null;
  tp1ProbPct: number | null;
  invalidationPrice: number | null;
  expectedRangeLow: number;
  expectedRangeHigh: number;
  oosBrierScore: number | null;
  isBestTimeframe: boolean;
}

export interface PredictiveCalibrationBucket {
  label: string;
  count: number;
  predictedProbAvgPct: number;
  realizedHitRatePct: number;
}

export interface PredictiveConditionAccuracy {
  condition: string;
  samples: number;
  tp1HitRatePct: number;
  avgForecastErrorPct: number;
}

export interface PredictiveBacktestSummary {
  totalSetups: number;
  tp1HitRatePct: number;
  tp2HitRatePct: number;
  tp3HitRatePct: number;
  invalidationFirstRatePct: number;
  ambiguousCount: number;
  ambiguousPct: number;
  intradayResolvedCount: number;
  avgTimeToTp1Label: string | null;
  avgTimeToTp2Label: string | null;
  avgTimeToTp3Label: string | null;
  avgMfePct: number;
  avgMaePct: number;
  avgForecastErrorPct: number;
  brierScore: number | null;
  /** Directional accuracy of the historical technical-bias rule, not ML accuracy. */
  directionalAccuracyPct: number;
  directionalSamples: number;
  directionalCorrect: number;
  calibrationBuckets: PredictiveCalibrationBucket[];
  byCondition: PredictiveConditionAccuracy[];
  byTimeframe: {
    timeframe: PredictiveTimeframe;
    samples: number;
    tp1HitRatePct: number;
    avgForecastErrorPct: number;
  }[];
  dataNote: string;
}

export interface PredictivePriceIntelligence {
  symbol: string;
  currentPrice: number;
  generatedAtMs: number;
  asOfMs: number | null;
  bias: PredictiveBias;
  confidencePct: number;
  bestTimeframe: PredictiveTimeframe;
  bestTimeframeReason: string;
  dataQuality: DataQualityReport;
  targets: DynamicTakeProfitTarget[];
  invalidation: InvalidationLevel | null;
  expectedRange: {
    low: number;
    high: number;
    lowPct: number;
    highPct: number;
    horizonLabel: string;
  } | null;
  horizons: HorizonPriceForecast[];
  multiTimeframe: TimeframePredictionSummary[];
  marketStructure: MarketStructureSummary;
  liquidity: LiquidityAnalysis;
  volume: VolumeIntelligence;
  technicals: TechnicalSnapshot;
  supplyDemandZones: SupplyDemandZone[];
  priceAction: PriceActionSummary;
  historicalPatterns: HistoricalPatternSummary;
  ml: MlDistributionOutput;
  backtest: PredictiveBacktestSummary;
  explanationSummary: string[];
  invalidationRisks: string[];
  externalInfraNotes: string[];
  chartCandles: OHLCV[];
}
