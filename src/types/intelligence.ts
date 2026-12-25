export interface PortfolioPosition {
  id: string;
  symbol: string;
  shares: number;
  avgCost: number;
  addedAt: number;
}

export interface WatchlistAlertItem {
  symbol: string;
  addedAt: number;
  targetAbove?: number | null;
  targetBelow?: number | null;
  alertOnSignalChange: boolean;
  alertOnBreakout: boolean;
  alertOnReversal: boolean;
  alertOnVolume: boolean;
  lastSignal?: string;
  lastPrice?: number;
  lastCheckedAt?: number;
}

export interface WatchlistAlertNotification {
  id: string;
  symbol: string;
  kind: 'SIGNAL_CHANGE' | 'BREAKOUT' | 'REVERSAL' | 'VOLUME' | 'TARGET_ABOVE' | 'TARGET_BELOW';
  severity: 'high' | 'medium' | 'info';
  message: string;
  price: number;
  signal: string;
  timestamp: number;
}

export interface TrackedSignalRecord {
  id: string;
  symbol: string;
  timeframe: string;
  tradeStyle: string;
  signal: string;
  score: number;
  confidence: number;
  grade: string;
  regime: string;
  entryPrice: number;
  targetPrice: number | null;
  stopLoss: number | null;
  createdAt: number;
  currentPrice?: number;
  actualReturnPct?: number;
  maxFavorablePct?: number;
  outcome?: 'HIT' | 'MISS' | 'PENDING';
  lastCheckedAt?: number;
}

export interface EquityPoint {
  time: number;
  dateLabel: string;
  value: number;
  drawdownPct: number;
}

export interface StrategyBacktestSummary {
  id: string;
  name: string;
  description: string;
  tradesCount: number;
  winRate: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  sharpeRatio: number;
  avgTradePct: number;
  finalEquity: number;
  equityCurve: EquityPoint[];
}

export interface CustomBacktestResult {
  symbol: string;
  timeframe: string;
  startDate: string;
  endDate: string;
  initialCapital: number;
  barsAnalyzed: number;
  strategies: StrategyBacktestSummary[];
  aiSignalStats: {
    signal: string;
    confidence: number;
    winRate: number;
    profitFactor: number;
    maxDrawdownPct: number;
    strategyReturnPct: number;
    buyHoldReturnPct: number;
    tradesCount: number;
  };
}

export interface PortfolioEnrichedPosition {
  id: string;
  symbol: string;
  name: string;
  sector: string;
  shares: number;
  avgCost: number;
  livePrice: number;
  marketValue: number;
  costBasis: number;
  pnlDollars: number;
  pnlPct: number;
  dayChangePct: number;
  weightPct: number;
  volatilityAnnPct: number;
  signal: string;
  confidence: number;
}

export interface PortfolioAnalysisResult {
  totalValue: number;
  totalCost: number;
  totalPnlDollars: number;
  totalPnlPct: number;
  diversificationScore: number;
  hhiIndex: number;
  estimatedAnnVolPct: number;
  estimatedMaxDdPct: number;
  positions: PortfolioEnrichedPosition[];
  sectorExposure: Array<{ sector: string; value: number; weightPct: number; count: number }>;
  correlationMatrix: {
    symbols: string[];
    values: number[][];
  };
  suggestions: string[];
}

export interface DcfModelInputs {
  revenueGrowthPct: number;
  fcfMarginPct: number;
  discountRatePct: number;
  terminalGrowthPct: number;
  projectionYears: number;
}

export interface DcfModelResult {
  intrinsicValuePerShare: number;
  currentPrice: number;
  upsidePct: number;
  verdict: 'UNDERVALUED' | 'FAIR VALUE' | 'OVERVALUED';
  pvOfCashFlows: number;
  pvOfTerminalValue: number;
  enterpriseValue: number;
  equityValue: number;
}

export interface ShortOptionsActivity {
  shortFloatPct: number | null;
  shortRatioDays: number | null;
  sharesShort: number | null;
  sharesShortPrior: number | null;
  squeezeRiskScore: number;
  squeezeRiskLabel: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
  optionsAvailable: boolean;
  optionsNote: string;
  callVolume: number;
  putVolume: number;
  callOI: number;
  putOI: number;
  putCallRatio: number | null;
  unusualContracts: Array<{
    contractSymbol: string;
    type: 'CALL' | 'PUT';
    strike: number;
    expiration: string;
    volume: number;
    openInterest: number;
    volOiRatio: number;
    impliedVolPct: number | null;
  }>;
}

export interface SectorPerformanceItem {
  symbol: string;
  sector: string;
  price: number;
  chg1dPct: number;
  chg5dPct: number;
  chg1mPct: number;
  chg3mPct: number;
  relStrength1mVsSpy: number;
  trend: 'LEADING' | 'IMPROVING' | 'WEAKENING' | 'LAGGING';
  universeCount: number;
  advancers: number;
  decliners: number;
  topOpportunities: Array<{ symbol: string; name: string; price: number; changePct: number | null }>;
}

export interface SectorIntelligenceResult {
  spyChg1dPct: number;
  spyChg1mPct: number;
  spyChg3mPct: number;
  sectors: SectorPerformanceItem[];
  strongestSectors: string[];
  weakestSectors: string[];
  rotationSummary: string;
  updatedAt: string;
}

export interface MacroAssetQuote {
  symbol: string;
  label: string;
  category: 'RATES' | 'INFLATION' | 'VOLATILITY' | 'COMMODITIES' | 'FX' | 'EQUITIES';
  price: number;
  changePct: number;
  interpretation: string;
}

export interface EconomicIntelligenceResult {
  yieldCurveSpread10y3m: number | null;
  curveStatus: 'INVERTED' | 'FLAT' | 'NORMAL' | 'UNKNOWN';
  inflationBias: string;
  rateRegime: string;
  macroQuotes: MacroAssetQuote[];
  fedAndMacroHeadlines: Array<{
    title: string;
    publisher: string;
    publishedAt: string;
    category: 'INFLATION' | 'RATES_FED' | 'EMPLOYMENT' | 'GDP' | 'MACRO';
    sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    link: string;
  }>;
  economicCalendar: Array<{
    event: string;
    category: string;
    frequency: string;
    impact: 'HIGH' | 'MEDIUM';
    watchMetric: string;
    sectorEffect: string;
  }>;
  sectorImpactMatrix: Array<{
    sector: string;
    rateSensitivity: 'BENEFITS' | 'SENSITIVE' | 'MIXED';
    inflationSensitivity: 'BENEFITS' | 'SENSITIVE' | 'MIXED';
    outlook: string;
  }>;
  updatedAt: string;
}

export interface OpportunityRankingItem {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  changePct: number | null;
  signal: string;
  confidence: number;
  grade: string;
  projectedMovePct: number | null;
  riskReward: number | null;
  fundamentalScore: number | null;
  peRatio: number | null;
  revenueGrowthPct: number | null;
  rsi: number | null;
  relVol: number | null;
  compositeScore: number;
  categories: Array<'OVERALL' | 'UNDERVALUED' | 'GROWTH' | 'MOMENTUM' | 'BREAKOUT' | 'IMPROVING'>;
  explanation: string;
}

export interface ComparisonRow {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  signal: string;
  confidence: number;
  technicalScore: number;
  fundamentalScore: number | null;
  valuationScore: number | null;
  growthScore: number | null;
  peRatio: number | null;
  forwardPe: number | null;
  psRatio: number | null;
  revenueGrowthPct: number | null;
  netMarginPct: number | null;
  rsi: number | null;
  riskReward: number | null;
  bullishCount: number;
  bearishCount: number;
  overallScore: number;
  rank: number;
  strengthSummary: string;
}

export type ResearchReportType =
  | 'COMPREHENSIVE'
  | 'TECHNICAL'
  | 'FUNDAMENTAL'
  | 'VALUATION'
  | 'EARNINGS'
  | 'RISK';

export interface AutomatedReportPayload {
  symbol: string;
  companyName: string;
  reportType: ResearchReportType;
  generatedAt: string;
  price: number;
  signal: string;
  confidence: number;
  grade: string;
  ratingLabel: string;
  executiveSummary: string;
  sections: Array<{
    title: string;
    bullets: string[];
    metrics?: Array<{ label: string; value: string }>;
  }>;
  disclaimer: string;
}
