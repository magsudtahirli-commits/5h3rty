export type StockCheckRange = '1d' | '5d' | '1mo' | '3mo' | '6mo' | 'ytd' | '1y' | '5y' | 'max' | 'custom';
export type StockCheckPresetRange = Exclude<StockCheckRange, 'custom'>;

export interface StockCheckChartPoint {
  time: number; // Unix seconds
  price: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface StockCheckChartResult {
  symbol: string;
  range: StockCheckRange;
  interval: string;
  baselinePrice: number | null;
  latestPrice: number | null;
  change: number | null;
  changePct: number | null;
  periodHigh: number | null;
  periodLow: number | null;
  customFrom?: string | null;
  customTo?: string | null;
  points: StockCheckChartPoint[];
}

export interface StockCheckPerformanceItem {
  range: StockCheckPresetRange;
  label: string;
  change: number | null;
  changePct: number | null;
  startPrice: number | null;
  endPrice: number | null;
}

export interface StockCheckNewsItem {
  title: string;
  publisher: string;
  link: string;
  publishedMs: number;
  ageLabel: string;
}

export interface StockCheckProfile {
  sector: string | null;
  industry: string | null;
  country: string | null;
  website: string | null;
  employees: number | null;
  description: string | null;
}

export interface StockCheckStats {
  previousClose: number | null;
  open: number | null;
  bid: number | null;
  bidSize: number | null;
  ask: number | null;
  askSize: number | null;
  dayLow: number | null;
  dayHigh: number | null;
  week52Low: number | null;
  week52High: number | null;
  volume: number | null;
  avgVolume: number | null;
  marketCap: number | null;
  enterpriseValue: number | null;
  beta: number | null;
  trailingPe: number | null;
  forwardPe: number | null;
  trailingEps: number | null;
  forwardEps: number | null;
  earningsDate: string | null;
  dividendRate: number | null;
  dividendYieldPct: number | null;
  exDividendDate: string | null;
  targetMeanPrice: number | null;
  analystCount: number | null;
  sharesOutstanding: number | null;
  profitMarginPct: number | null;
  revenueGrowthPct: number | null;
  priceToBook: number | null;
  priceToSales: number | null;
  shortPctOfFloat: number | null;
}

export interface StockCheckSearchItem {
  symbol: string;
  name: string;
  exchange: string | null;
  quoteType: string | null;
}

export interface StockCheckResponse {
  symbol: string;
  companyName: string;
  exchange: string | null;
  quoteType: string | null;
  currency: string;
  marketState: string;
  price: number | null;
  change: number | null;
  changePct: number | null;
  regularPrice: number | null;
  regularChange: number | null;
  regularChangePct: number | null;
  regularTimeSec: number | null;
  preMarketPrice: number | null;
  preMarketChange: number | null;
  preMarketChangePct: number | null;
  postMarketPrice: number | null;
  postMarketChange: number | null;
  postMarketChangePct: number | null;
  fetchedAtMs: number;
  chart: StockCheckChartResult;
  performance: StockCheckPerformanceItem[];
  stats: StockCheckStats;
  profile: StockCheckProfile;
  news: StockCheckNewsItem[];
}

export interface StockCheckLiveTick {
  symbol: string;
  marketState: string;
  currency: string;
  price: number | null;
  regularPrice: number | null;
  regularChange: number | null;
  regularChangePct: number | null;
  regularTimeSec: number | null;
  preMarketPrice: number | null;
  preMarketChange: number | null;
  preMarketChangePct: number | null;
  postMarketPrice: number | null;
  postMarketChange: number | null;
  postMarketChangePct: number | null;
  previousClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  tickTimeMs: number;
  chartPoint: StockCheckChartPoint | null;
}
