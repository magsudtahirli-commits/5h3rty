import {
  MarketNewsSession,
  NewsSentiment,
  PreMarketCatalystType,
} from './premarketNews';

export type StockNewsSourceFeed =
  | 'Yahoo News'
  | 'Yahoo RSS'
  | 'Google News'
  | 'SEC EDGAR 8-K';

export interface StockNewsArticle {
  id: string;
  title: string;
  summary: string;
  publisher: string;
  sourceFeed: StockNewsSourceFeed;
  link: string;
  publishedMs: number;
  publishedAtEt: string;
  ageLabel: string;
  session: MarketNewsSession;
  catalystType: PreMarketCatalystType;
  sentiment: NewsSentiment;
  catalystScore: number;
}

export interface StockNewsResponse {
  symbol: string;
  companyName: string;
  sector: string | null;
  industry: string | null;
  price: number | null;
  change: number | null;
  changePct: number | null;
  preMarketPrice: number | null;
  preMarketChangePct: number | null;
  lookbackHours: number;
  fetchedAtMs: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  sourcesUsed: string[];
  articles: StockNewsArticle[];
}
