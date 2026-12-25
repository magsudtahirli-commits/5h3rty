import type express from 'express';
import { EvaluationResult, MarketType, OHLCV, Timeframe, TradeStyle } from '../src/types/market.ts';
import {
  AutomatedReportPayload,
  ComparisonRow,
  EconomicIntelligenceResult,
  MacroAssetQuote,
  OpportunityRankingItem,
  PortfolioAnalysisResult,
  PortfolioEnrichedPosition,
  PortfolioPosition,
  ResearchReportType,
  SectorIntelligenceResult,
  SectorPerformanceItem,
  ShortOptionsActivity,
  TrackedSignalRecord,
  WatchlistAlertItem,
  WatchlistAlertNotification,
} from '../src/types/intelligence.ts';
import { fetchLiveMarketPulse, fetchLiveNewsFeed } from '../src/engine/liveNewsFeed.ts';
import { runPreMarketNewsScreener } from '../src/engine/preMarketNews.ts';
import { analyzeCompanyFundamentals } from '../src/engine/fundamentalScreener.ts';
import { ensureWholeUniverseLoaded, findUniverseItem } from '../src/engine/universe.ts';
import { fetchLiveQuotesBatch } from '../src/engine/wholeMarketFeed.ts';
import { fetchYahooChartRange, getMarketCandlesWithMeta } from '../src/engine/dataFetcher.ts';
import {
  pearsonCorrelation,
  simulateMultiStrategyBacktest,
} from '../src/engine/intelligenceAnalytics.ts';
import { numOrNull, warmYahooCrumb } from '../src/engine/fundamentalDataFetcher.ts';
import { detectMacdCrossoverState } from '../src/engine/indicators.ts';

export interface IntelligenceRouteDeps {
  evaluateAssetCached: (
    symbol: string,
    market: MarketType,
    days?: number,
    timeframe?: Timeframe,
    style?: TradeStyle,
    asOfMs?: number | null,
    asOfTimezone?: string
  ) => Promise<EvaluationResult | null>;
  generateNarrative: (systemPrompt: string, userPrompt: string) => Promise<string | null>;
}

const SECTOR_ETFS: Array<{ symbol: string; sector: string }> = [
  { symbol: 'XLK', sector: 'Technology' },
  { symbol: 'XLF', sector: 'Financials' },
  { symbol: 'XLV', sector: 'Healthcare' },
  { symbol: 'XLE', sector: 'Energy' },
  { symbol: 'XLY', sector: 'Consumer Discretionary' },
  { symbol: 'XLP', sector: 'Consumer Staples' },
  { symbol: 'XLI', sector: 'Industrials' },
  { symbol: 'XLB', sector: 'Materials' },
  { symbol: 'XLRE', sector: 'Real Estate' },
  { symbol: 'XLU', sector: 'Utilities' },
  { symbol: 'XLC', sector: 'Communication Services' },
];

const DEFAULT_OPPORTUNITY_POOL = [
  'NVDA', 'AAPL', 'MSFT', 'AMZN', 'META', 'GOOGL', 'AVGO', 'AMD', 'TSLA', 'NFLX',
  'JPM', 'V', 'LLY', 'UNH', 'COST', 'WMT', 'XOM', 'CVX', 'CAT', 'GE',
  'PLTR', 'CRM', 'ORCL', 'NOW', 'PANW', 'CRWD', 'SMCI', 'MU', 'INTC', 'COIN',
];

function cleanSym(raw: unknown): string {
  const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  return /^[A-Z0-9.-]{1,12}$/.test(s) ? s : '';
}

function pctChange(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0) return 0;
  return Number((((to - from) / from) * 100).toFixed(2));
}

function computeLogReturns(candles: OHLCV[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const cur = candles[i].close;
    if (prev > 0 && cur > 0) out.push(Math.log(cur / prev));
  }
  return out;
}

function annualizedVolPct(candles: OHLCV[], lookback = 60): number {
  const slice = candles.slice(-Math.max(10, lookback));
  const rets = computeLogReturns(slice);
  if (rets.length < 5) return 0;
  const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
  const variance = rets.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / Math.max(1, rets.length - 1);
  return Number((Math.sqrt(variance * 252) * 100).toFixed(1));
}

function maxDrawdownPctFromCandles(candles: OHLCV[]): number {
  let peak = 0;
  let maxDd = 0;
  for (const c of candles) {
    if (c.high > peak) peak = c.high;
    if (peak > 0) {
      const dd = ((peak - c.low) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return Number(maxDd.toFixed(1));
}

async function fetchShortAndOptionsActivity(symbol: string): Promise<ShortOptionsActivity> {
  let shortFloatPct: number | null = null;
  let shortRatioDays: number | null = null;
  let sharesShort: number | null = null;
  let sharesShortPrior: number | null = null;

  try {
    await warmYahooCrumb();
    const qsUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      symbol
    )}?modules=defaultKeyStatistics`;
    const resp = await fetch(qsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MaqsudTradingAI/1.0)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (resp.ok) {
      const json: any = await resp.json();
      const stats = json?.quoteSummary?.result?.[0]?.defaultKeyStatistics;
      if (stats) {
        const spf = numOrNull(stats.shortPercentOfFloat);
        shortFloatPct = spf !== null ? Number((spf * 100).toFixed(2)) : null;
        shortRatioDays = numOrNull(stats.shortRatio);
        sharesShort = numOrNull(stats.sharesShort);
        sharesShortPrior = numOrNull(stats.sharesShortPriorMonth);
      }
    }
  } catch {
    // leave nulls honestly
  }

  let squeezeScore = 15;
  if (shortFloatPct !== null) {
    if (shortFloatPct >= 25) squeezeScore += 45;
    else if (shortFloatPct >= 15) squeezeScore += 32;
    else if (shortFloatPct >= 8) squeezeScore += 18;
    else if (shortFloatPct >= 4) squeezeScore += 8;
  }
  if (shortRatioDays !== null) {
    if (shortRatioDays >= 8) squeezeScore += 25;
    else if (shortRatioDays >= 5) squeezeScore += 16;
    else if (shortRatioDays >= 3) squeezeScore += 8;
  }
  if (sharesShort !== null && sharesShortPrior !== null && sharesShortPrior > 0) {
    const chg = (sharesShort - sharesShortPrior) / sharesShortPrior;
    if (chg > 0.15) squeezeScore += 15;
    else if (chg < -0.1) squeezeScore -= 8;
  }
  squeezeScore = Math.max(0, Math.min(100, Math.round(squeezeScore)));
  const squeezeRiskLabel: ShortOptionsActivity['squeezeRiskLabel'] =
    squeezeScore >= 75 ? 'EXTREME' : squeezeScore >= 55 ? 'HIGH' : squeezeScore >= 35 ? 'MODERATE' : 'LOW';

  let optionsAvailable = false;
  let optionsNote = 'Live options chain unavailable from Yahoo Finance right now for this ticker.';
  let callVolume = 0;
  let putVolume = 0;
  let callOI = 0;
  let putOI = 0;
  const unusualContracts: ShortOptionsActivity['unusualContracts'] = [];

  try {
    const optUrl = `https://query1.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`;
    const optRes = await fetch(optUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MaqsudTradingAI/1.0)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (optRes.ok) {
      const optJson: any = await optRes.json();
      const result = optJson?.optionChain?.result?.[0];
      const chain = result?.options?.[0];
      if (chain && (Array.isArray(chain.calls) || Array.isArray(chain.puts))) {
        const expDate = chain.expirationDate
          ? new Date(chain.expirationDate * 1000).toISOString().slice(0, 10)
          : '';
        const processSide = (items: any[], type: 'CALL' | 'PUT') => {
          for (const c of items || []) {
            const vol = Number(c?.volume || 0);
            const oi = Number(c?.openInterest || 0);
            if (type === 'CALL') {
              callVolume += vol;
              callOI += oi;
            } else {
              putVolume += vol;
              putOI += oi;
            }
            if (vol >= 200 && oi > 0 && vol / oi >= 1.5) {
              unusualContracts.push({
                contractSymbol: String(c.contractSymbol || ''),
                type,
                strike: Number(c.strike || 0),
                expiration: expDate,
                volume: vol,
                openInterest: oi,
                volOiRatio: Number((vol / oi).toFixed(2)),
                impliedVolPct: Number.isFinite(c.impliedVolatility)
                  ? Number((c.impliedVolatility * 100).toFixed(1))
                  : null,
              });
            }
          }
        };
        processSide(chain.calls, 'CALL');
        processSide(chain.puts, 'PUT');
        if (callVolume + putVolume + callOI + putOI > 0) {
          optionsAvailable = true;
          optionsNote = `Nearest expiration (${expDate || 'front month'}) live options volume & OI from Yahoo Finance.`;
        }
      }
    }
  } catch {
    optionsAvailable = false;
  }

  unusualContracts.sort((a, b) => b.volOiRatio - a.volOiRatio);

  return {
    shortFloatPct,
    shortRatioDays,
    sharesShort,
    sharesShortPrior,
    squeezeRiskScore: squeezeScore,
    squeezeRiskLabel,
    optionsAvailable,
    optionsNote,
    callVolume,
    putVolume,
    callOI,
    putOI,
    putCallRatio: callVolume > 0 ? Number((putVolume / callVolume).toFixed(2)) : null,
    unusualContracts: unusualContracts.slice(0, 8),
  };
}

export function registerIntelligenceRoutes(
  app: express.Express,
  deps: IntelligenceRouteDeps
): void {
  // 1. AI Market Intelligence (real-time news, pre-market, earnings, economic, breaking alerts, impact score)
  app.get('/api/intelligence/market-news', async (req, res) => {
    try {
      const symbol = cleanSym(req.query.symbol);
      const [pulse, generalNews, preMarketRes, econNews] = await Promise.allSettled([
        fetchLiveMarketPulse({}),
        fetchLiveNewsFeed({ topicQuery: symbol || null, maxItems: 22 }),
        runPreMarketNewsScreener({
          sessionFilter: 'all_recent',
          catalystType: 'ALL',
          sentiment: 'ALL',
          sector: 'ALL',
          keyword: '',
          customTickers: symbol ? [symbol] : [],
          minAbsMovePct: null,
          sortBy: 'highest_impact',
          lookbackHours: 48,
        }),
        fetchLiveNewsFeed({
          topicQuery: 'Federal Reserve inflation CPI jobs GDP interest rates',
          maxItems: 12,
        }),
      ]);

      const headlines = generalNews.status === 'fulfilled' ? generalNews.value.headlines : [];
      const pmItems = preMarketRes.status === 'fulfilled' ? preMarketRes.value.items : [];
      const econHeadlines = econNews.status === 'fulfilled' ? econNews.value.headlines : [];

      const breakingAlerts = pmItems
        .filter((it) => it.catalystScore >= 60 || Math.abs(it.preMarketChangePct ?? 0) >= 3)
        .slice(0, 12)
        .map((it) => ({
          symbol: it.symbol,
          title: it.title,
          publisher: it.publisher,
          catalystType: it.catalystType,
          sentiment: it.sentiment,
          catalystScore: it.catalystScore,
          movePct: it.preMarketChangePct,
          session: it.session,
          publishedAt: it.publishedAtEt,
          link: it.link,
          impactPrediction:
            it.sentiment === 'BULLISH'
              ? `Positive catalyst (${it.catalystScore}/100) — watch for momentum continuation or pullback entry.`
              : it.sentiment === 'BEARISH'
              ? `Negative catalyst (${it.catalystScore}/100) — elevated gap-down or fade risk.`
              : `Mixed/neutral catalyst (${it.catalystScore}/100) — await price confirmation above/below VWAP.`,
        }));

      const earningsNews = pmItems
        .filter((it) => it.catalystType === 'EARNINGS' || /earnings|eps|revenue|guidance/i.test(it.title))
        .slice(0, 12);

      return res.json({
        marketPulse: pulse.status === 'fulfilled' ? pulse.value : null,
        breakingAlerts,
        preMarketItems: pmItems.slice(0, 20),
        earningsNews,
        economicHeadlines: econHeadlines.slice(0, 12),
        generalHeadlines: headlines.slice(0, 20),
        updatedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load market intelligence' });
    }
  });

  // 2. AI Market Prediction (short/long-term direction, continuation vs reversal, vol forecast, bull/bear scenarios)
  app.get('/api/intelligence/predict', async (req, res) => {
    try {
      const symbol = cleanSym(req.query.symbol) || 'SPY';
      const [dailyEv, fiveDayEv] = await Promise.allSettled([
        deps.evaluateAssetCached(symbol, 'stocks', 14, '1d', 'swing'),
        deps.evaluateAssetCached(symbol, 'stocks', 5, '1d', 'swing'),
      ]);
      const d = dailyEv.status === 'fulfilled' ? dailyEv.value : null;
      const s5 = fiveDayEv.status === 'fulfilled' ? fiveDayEv.value : d;
      if (!d) {
        return res.status(404).json({ error: `Could not evaluate ${symbol}` });
      }
      const candles = d.candles || [];
      const volAnn = annualizedVolPct(candles, 30);
      const volDaily = volAnn / Math.sqrt(252);
      const macdCross = detectMacdCrossoverState(d.indicators || [], d.atr);
      const macd5d = s5 ? detectMacdCrossoverState(s5.indicators || [], s5.atr) : null;

      const adx = d.adx ?? 20;
      const contScore = Math.min(
        92,
        Math.max(
          15,
          Math.round(
            (adx >= 25 ? 62 : adx >= 18 ? 48 : 34) +
              (d.htfAligned ? 14 : -8) +
              (d.signal.includes('STRONG') ? 10 : 0) -
              (macdCross && macdCross.direction !== (d.score >= 0 ? 'BULLISH' : 'BEARISH') && macdCross.status !== 'NONE' ? 14 : 0)
          )
        )
      );
      const reversalProb = Math.min(
        85,
        Math.max(
          8,
          Math.round(
            100 -
              contScore +
              (d.rsi >= 72 || d.rsi <= 32 ? 18 : 0) +
              (d.divergence !== 'none' ? 12 : 0)
          )
        )
      );

      const move5d = d.price * (volDaily / 100) * Math.sqrt(5);
      const move20d = d.price * (volDaily / 100) * Math.sqrt(20);
      const s5PredPct = s5?.probabilities?.projectedPricePct ?? 0;
      const s5PotentialPct = s5?.probabilities?.potentialMaxMovePct ?? (move5d / Math.max(0.01, d.price)) * 100;
      const s5Low = s5?.stopLoss && s5.signal.includes('BUY')
        ? s5.stopLoss
        : d.price - move5d * (s5PredPct > 0 ? 0.72 : 1.0);
      const s5High = s5?.takeProfit && s5.signal.includes('BUY')
        ? s5.takeProfit
        : d.price * (1 + Math.max(s5PotentialPct, (move5d / Math.max(0.01, d.price)) * 100 * (s5PredPct < 0 ? 0.72 : 1.0)) / 100);

      return res.json({
        symbol: d.symbol,
        name: d.name,
        price: d.price,
        shortTerm: {
          horizon: '1–5 Trading Days',
          direction: s5?.signal || d.signal,
          confidence: s5?.confidence ?? d.confidence,
          projectedMovePct: Number(s5PredPct.toFixed(2)),
          projectedRangeLow: Number(Math.max(0.01, s5Low).toFixed(2)),
          projectedRangeHigh: Number(Math.max(0.01, s5High).toFixed(2)),
          macdState: macd5d?.summary || macdCross?.summary || 'No imminent MACD crossover.',
        },
        longTerm: {
          horizon: '1–3 Months',
          direction: d.mtf?.macroBias || d.htfBias || d.signal,
          confidence: d.confidence,
          projectedRangeLow: Number((d.price - move20d).toFixed(2)),
          projectedRangeHigh: Number((d.price + move20d).toFixed(2)),
          regime: d.detailedRegime || d.regime,
        },
        trendContinuationProb: contScore,
        reversalProb: Math.min(95, reversalProb),
        volatility: {
          annualizedPct: volAnn,
          dailyPct: Number(volDaily.toFixed(2)),
          atr: d.atr,
          atrPct: d.price > 0 ? Number(((d.atr / d.price) * 100).toFixed(2)) : 0,
          rating: volAnn >= 55 ? 'HIGH' : volAnn >= 30 ? 'MODERATE' : 'LOW',
        },
        scenarios: {
          bullish: {
            target: Number((d.takeProfit2 || d.price + move20d * 1.15).toFixed(2)),
            upsidePct: Number((((d.takeProfit2 || d.price + move20d * 1.15) - d.price) / d.price * 100).toFixed(2)),
            probabilityPct: d.probabilities?.buyProbability ?? 35,
            catalyst: `Sustained close above ${d.vwap ? `$${d.vwap.toFixed(2)} VWAP` : 'EMA21'} with expanding volume and positive MTF alignment.`,
          },
          base: {
            target: Number((d.price * (1 + (d.probabilities?.projectedPricePct ?? 0) / 100)).toFixed(2)),
            movePct: Number((d.probabilities?.projectedPricePct ?? 0).toFixed(2)),
            probabilityPct: d.probabilities?.noTradeProbability ?? 30,
            catalyst: 'Consolidation inside recent volatility range while market awaits fresh catalysts.',
          },
          bearish: {
            target: Number((d.stopLoss || d.price - move20d).toFixed(2)),
            downsidePct: Number((((d.stopLoss || d.price - move20d) - d.price) / d.price * 100).toFixed(2)),
            probabilityPct: d.probabilities?.sellProbability ?? 35,
            catalyst: 'Loss of key support/EMA200 or bearish MACD cross triggering systematic selling.',
          },
        },
        evaluation: d,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Prediction failed' });
    }
  });

  // 3. Advanced AI Backtesting (custom start/end dates + 4-strategy comparison + equity curves)
  app.post('/api/intelligence/backtest', async (req, res) => {
    try {
      const symbol = cleanSym(req.body?.symbol) || 'AAPL';
      const timeframe = (['1d', '1h', '4h'].includes(req.body?.timeframe)
        ? req.body.timeframe
        : '1d') as Timeframe;
      const initialCapital = Math.max(500, Math.min(10_000_000, Number(req.body?.initialCapital) || 10000));
      const nowMs = Date.now();
      const defaultStart = nowMs - 365 * 86400 * 1000;
      const startMs = req.body?.startDate ? Date.parse(String(req.body.startDate)) : defaultStart;
      const endMs = req.body?.endDate ? Date.parse(String(req.body.endDate)) + 86399 * 1000 : nowMs;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
        return res.status(400).json({ error: 'Invalid date range.' });
      }

      const fetchStartMs = startMs - 45 * 86400 * 1000;
      const fetchEndMs = Math.min(endMs, nowMs);

      const rawCandles = await fetchYahooChartRange(symbol, timeframe, fetchStartMs, fetchEndMs, 25).catch(() => null);
      const candles = rawCandles || [];
      const inRange = candles.filter((c) => c.time >= startMs && c.time <= endMs);
      const used = inRange.length >= 30 ? inRange : candles.slice(-260);
      if (used.length < 25) {
        return res.status(404).json({ error: `Not enough historical bars for ${symbol} in that range.` });
      }

      const strategies = simulateMultiStrategyBacktest(used, initialCapital);
      const ev = await deps.evaluateAssetCached(symbol, 'stocks', 14, '1d', 'swing');

      return res.json({
        symbol,
        timeframe,
        startDate: new Date(used[0].time).toISOString().slice(0, 10),
        endDate: new Date(used[used.length - 1].time).toISOString().slice(0, 10),
        initialCapital,
        barsAnalyzed: used.length,
        strategies,
        aiSignalStats: {
          signal: ev?.signal || 'NEUTRAL / WAIT',
          confidence: ev?.confidence ?? 0,
          winRate: ev?.backtest?.winRate ?? 0,
          profitFactor: ev?.backtest?.profitFactor ?? 0,
          maxDrawdownPct: ev?.backtest?.maxDrawdown ?? 0,
          strategyReturnPct: ev?.backtest?.strategyReturn ?? 0,
          buyHoldReturnPct: ev?.backtest?.buyHoldReturn ?? 0,
          tradesCount: ev?.backtest?.tradesCount ?? 0,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Backtest failed' });
    }
  });

  // 4. AI Portfolio Intelligence (real quotes, sector exposure, correlation matrix, HHI, vol, suggestions)
  app.post('/api/intelligence/portfolio', async (req, res) => {
    try {
      const rawPositions = Array.isArray(req.body?.positions) ? req.body.positions : [];
      const positions: PortfolioPosition[] = rawPositions
        .map((p: any) => ({
          id: String(p?.id || Math.random()),
          symbol: cleanSym(p?.symbol),
          shares: Number(p?.shares || 0),
          avgCost: Number(p?.avgCost || 0),
          addedAt: Number(p?.addedAt || Date.now()),
        }))
        .filter((p: PortfolioPosition) => p.symbol && p.shares > 0)
        .slice(0, 25);

      if (positions.length === 0) {
        return res.json({
          totalValue: 0,
          totalCost: 0,
          totalPnlDollars: 0,
          totalPnlPct: 0,
          diversificationScore: 0,
          hhiIndex: 0,
          estimatedAnnVolPct: 0,
          estimatedMaxDdPct: 0,
          positions: [],
          sectorExposure: [],
          correlationMatrix: { symbols: [], values: [] },
          suggestions: ['Add one or more positions to analyze diversification, risk, and correlations.'],
        } satisfies PortfolioAnalysisResult);
      }

      const loadedUni = await ensureWholeUniverseLoaded(2000).catch(() => null);
      const uniStocks = loadedUni?.stocks || [];
      const symbols = Array.from(new Set(positions.map((p) => p.symbol)));
      const quoteMap = await fetchLiveQuotesBatch(symbols, null).catch(() => new Map());

      const seriesMap = new Map<string, OHLCV[]>();
      const evMap = new Map<string, EvaluationResult>();
      await Promise.allSettled(
        symbols.slice(0, 12).map(async (sym) => {
          const [cRes, evRes] = await Promise.allSettled([
            getMarketCandlesWithMeta(sym, 'stocks', '1d'),
            deps.evaluateAssetCached(sym, 'stocks', 14, '1d', 'swing'),
          ]);
          if (cRes.status === 'fulfilled' && cRes.value?.candles?.length) {
            seriesMap.set(sym, cRes.value.candles);
          }
          if (evRes.status === 'fulfilled' && evRes.value) {
            evMap.set(sym, evRes.value);
          }
        })
      );

      let totalValue = 0;
      let totalCost = 0;
      const enrichedRaw = positions.map((p) => {
        const meta = findUniverseItem(p.symbol, uniStocks);
        const q = quoteMap.get(p.symbol);
        const ev = evMap.get(p.symbol);
        const livePrice = q?.price ?? ev?.price ?? meta?.Price ?? p.avgCost;
        const marketValue = livePrice * p.shares;
        const costBasis = p.avgCost * p.shares;
        const pnlDollars = marketValue - costBasis;
        const pnlPct = costBasis > 0 ? (pnlDollars / costBasis) * 100 : 0;
        totalValue += marketValue;
        totalCost += costBasis;
        const candles = seriesMap.get(p.symbol) || [];
        return {
          id: p.id,
          symbol: p.symbol,
          name: meta?.Name || ev?.name || p.symbol,
          sector: meta?.Sector || ev?.sector || 'Unknown',
          shares: p.shares,
          avgCost: p.avgCost,
          livePrice: Number(livePrice.toFixed(2)),
          marketValue: Number(marketValue.toFixed(2)),
          costBasis: Number(costBasis.toFixed(2)),
          pnlDollars: Number(pnlDollars.toFixed(2)),
          pnlPct: Number(pnlPct.toFixed(2)),
          dayChangePct: Number((q?.changePct ?? meta?.ChangePct ?? 0).toFixed(2)),
          weightPct: 0,
          volatilityAnnPct: annualizedVolPct(candles, 60),
          signal: ev?.signal || 'NEUTRAL / WAIT',
          confidence: ev?.confidence ?? 0,
        } satisfies PortfolioEnrichedPosition;
      });

      const sectorMap = new Map<string, { value: number; count: number }>();
      let hhi = 0;
      let weightedVol = 0;
      let weightedDd = 0;

      const enriched = enrichedRaw.map((pos) => {
        const weight = totalValue > 0 ? pos.marketValue / totalValue : 0;
        const weightPct = Number((weight * 100).toFixed(1));
        hhi += weight * weight;
        weightedVol += weight * pos.volatilityAnnPct;
        const c = seriesMap.get(pos.symbol) || [];
        weightedDd += weight * maxDrawdownPctFromCandles(c.slice(-120));
        const curSec = sectorMap.get(pos.sector) || { value: 0, count: 0 };
        curSec.value += pos.marketValue;
        curSec.count += 1;
        sectorMap.set(pos.sector, curSec);
        return { ...pos, weightPct };
      });

      const sectorExposure = Array.from(sectorMap.entries())
        .map(([sector, info]) => ({
          sector,
          value: Number(info.value.toFixed(2)),
          weightPct: totalValue > 0 ? Number(((info.value / totalValue) * 100).toFixed(1)) : 0,
          count: info.count,
        }))
        .sort((a, b) => b.weightPct - a.weightPct);

      const corrSymbols = symbols.filter((s) => (seriesMap.get(s)?.length || 0) >= 20).slice(0, 8);
      const returnMap = new Map<string, number[]>();
      for (const s of corrSymbols) {
        returnMap.set(s, computeLogReturns((seriesMap.get(s) || []).slice(-90)));
      }
      const values = corrSymbols.map((a) =>
        corrSymbols.map((b) => (a === b ? 1 : pearsonCorrelation(returnMap.get(a) || [], returnMap.get(b) || [])))
      );

      const diversificationScore = Math.max(0, Math.min(100, Math.round((1 - hhi) * 125)));
      const suggestions: string[] = [];
      const topSector = sectorExposure[0];
      if (topSector && topSector.weightPct >= 50) {
        suggestions.push(
          `Heavy ${topSector.sector} concentration (${topSector.weightPct}%). Consider trimming or adding defensive/uncorrelated sectors.`
        );
      }
      const overweightPos = enriched.find((p) => p.weightPct >= 35);
      if (overweightPos) {
        suggestions.push(
          `${overweightPos.symbol} makes up ${overweightPos.weightPct}% of the portfolio. Single-stock exposure above 25% elevates drawdown risk.`
        );
      }
      const sellPositions = enriched.filter((p) => p.signal.includes('SELL'));
      if (sellPositions.length > 0) {
        suggestions.push(
          `Active bearish technical signals on: ${sellPositions.map((p) => p.symbol).join(', ')}. Review stop-losses or rebalance into stronger setups.`
        );
      }
      let highCorrPair: string | null = null;
      for (let i = 0; i < corrSymbols.length; i++) {
        for (let j = i + 1; j < corrSymbols.length; j++) {
          if (values[i][j] >= 0.78) {
            highCorrPair = `${corrSymbols[i]}/${corrSymbols[j]} (${values[i][j].toFixed(2)})`;
            break;
          }
        }
        if (highCorrPair) break;
      }
      if (highCorrPair) {
        suggestions.push(
          `High correlation detected between ${highCorrPair}. Both positions tend to move together during selloffs.`
        );
      }
      if (suggestions.length === 0) {
        suggestions.push('Portfolio diversification and risk balance look healthy with no major concentration alerts.');
      }

      const totalPnlDollars = totalValue - totalCost;
      const totalPnlPct = totalCost > 0 ? (totalPnlDollars / totalCost) * 100 : 0;

      return res.json({
        totalValue: Number(totalValue.toFixed(2)),
        totalCost: Number(totalCost.toFixed(2)),
        totalPnlDollars: Number(totalPnlDollars.toFixed(2)),
        totalPnlPct: Number(totalPnlPct.toFixed(2)),
        diversificationScore,
        hhiIndex: Number(hhi.toFixed(3)),
        estimatedAnnVolPct: Number((weightedVol * 0.88).toFixed(1)),
        estimatedMaxDdPct: Number((weightedDd * 0.85).toFixed(1)),
        positions: enriched.sort((a, b) => b.weightPct - a.weightPct),
        sectorExposure,
        correlationMatrix: { symbols: corrSymbols, values },
        suggestions,
      } satisfies PortfolioAnalysisResult);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Portfolio analysis failed' });
    }
  });

  // 5, 6 & 12. Combined Company Research (Earnings, DCF/Valuation/Comps/Statements, Insider/13F/Short/Options)
  app.get('/api/intelligence/research', async (req, res) => {
    try {
      const symbol = cleanSym(req.query.symbol) || 'AAPL';
      const [fundRes, evalRes, newsRes, shortOptRes] = await Promise.allSettled([
        analyzeCompanyFundamentals(symbol, { includePeers: true, includeSec: true }),
        deps.evaluateAssetCached(symbol, 'stocks', 14, '1d', 'swing'),
        runPreMarketNewsScreener({
          sessionFilter: 'all_recent',
          catalystType: 'ALL',
          sentiment: 'ALL',
          sector: 'ALL',
          keyword: '',
          customTickers: [symbol],
          minAbsMovePct: null,
          sortBy: 'latest_time',
          lookbackHours: 168,
        }),
        fetchShortAndOptionsActivity(symbol),
      ]);

      const fund = fundRes.status === 'fulfilled' ? fundRes.value : null;
      const ev = evalRes.status === 'fulfilled' ? evalRes.value : null;
      if (!fund && !ev) {
        return res.status(404).json({ error: `Could not load research for ${symbol}` });
      }
      const shortOptions =
        shortOptRes.status === 'fulfilled'
          ? shortOptRes.value
          : {
              shortFloatPct: null,
              shortRatioDays: null,
              sharesShort: null,
              sharesShortPrior: null,
              squeezeRiskScore: 0,
              squeezeRiskLabel: 'LOW' as const,
              optionsAvailable: false,
              optionsNote: 'Options data unavailable.',
              callVolume: 0,
              putVolume: 0,
              callOI: 0,
              putOI: 0,
              putCallRatio: null,
              unusualContracts: [],
            };

      const price = ev?.price ?? fund?.price ?? 0;
      const volAnn = ev?.candles ? annualizedVolPct(ev.candles, 60) : 35;
      const impliedEarnMovePct = Number(Math.max(3, Math.min(22, (volAnn / Math.sqrt(252)) * 2.8)).toFixed(1));

      return res.json({
        symbol,
        fundamentals: fund,
        technical: ev,
        recentNews: newsRes.status === 'fulfilled' ? newsRes.value.items.slice(0, 10) : [],
        shortOptions,
        earningsScenarios: {
          impliedMovePct: impliedEarnMovePct,
          bullPrice: Number((price * (1 + impliedEarnMovePct / 100)).toFixed(2)),
          basePrice: Number(price.toFixed(2)),
          bearPrice: Number((price * (1 - impliedEarnMovePct / 100)).toFixed(2)),
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Research lookup failed' });
    }
  });

  // 7. AI Watchlist Intelligence (signal changes, breakouts, reversals, unusual volume, price targets)
  app.post('/api/intelligence/watchlist', async (req, res) => {
    try {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const items: WatchlistAlertItem[] = rawItems
        .map((w: any) => ({
          symbol: cleanSym(w?.symbol),
          addedAt: Number(w?.addedAt || Date.now()),
          targetAbove: w?.targetAbove != null && Number(w.targetAbove) > 0 ? Number(w.targetAbove) : null,
          targetBelow: w?.targetBelow != null && Number(w.targetBelow) > 0 ? Number(w.targetBelow) : null,
          alertOnSignalChange: Boolean(w?.alertOnSignalChange ?? true),
          alertOnBreakout: Boolean(w?.alertOnBreakout ?? true),
          alertOnReversal: Boolean(w?.alertOnReversal ?? true),
          alertOnVolume: Boolean(w?.alertOnVolume ?? true),
          lastSignal: typeof w?.lastSignal === 'string' ? w.lastSignal : undefined,
          lastPrice: Number.isFinite(w?.lastPrice) ? Number(w.lastPrice) : undefined,
        }))
        .filter((w: WatchlistAlertItem) => Boolean(w.symbol))
        .slice(0, 20);

      const alerts: WatchlistAlertNotification[] = [];
      const snapshots: Array<{
        symbol: string;
        price: number;
        signal: string;
        confidence: number;
        grade: string;
        rsi: number;
        relVol: number;
        macdStatus: string;
        entryZone: { low: number; high: number } | null;
        stopLoss: number | null;
        takeProfit: number | null;
        changeFromLastPct: number | null;
      }> = [];

      await Promise.allSettled(
        items.map(async (item) => {
          const ev = await deps.evaluateAssetCached(item.symbol, 'stocks', 14, '1d', 'swing');
          if (!ev) return;
          const macd = detectMacdCrossoverState(ev.indicators || [], ev.atr);
          const lastInd = ev.indicators?.[ev.indicators.length - 1];
          const chg =
            item.lastPrice && item.lastPrice > 0
              ? Number((((ev.price - item.lastPrice) / item.lastPrice) * 100).toFixed(2))
              : null;

          snapshots.push({
            symbol: ev.symbol,
            price: ev.price,
            signal: ev.signal,
            confidence: ev.confidence,
            grade: ev.grade,
            rsi: Number(ev.rsi.toFixed(1)),
            relVol: Number((ev.relVol ?? 1).toFixed(2)),
            macdStatus: macd?.status || 'NONE',
            entryZone: ev.entryZone || null,
            stopLoss: ev.stopLoss ?? null,
            takeProfit: ev.takeProfit ?? null,
            changeFromLastPct: chg,
          });

          const now = Date.now();
          if (item.alertOnSignalChange && item.lastSignal && item.lastSignal !== ev.signal) {
            alerts.push({
              id: `${ev.symbol}-sig-${now}`,
              symbol: ev.symbol,
              kind: 'SIGNAL_CHANGE',
              severity: ev.signal.includes('STRONG') ? 'high' : 'medium',
              message: `Signal shifted from ${item.lastSignal} → ${ev.signal} (${ev.confidence}%).`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
          if (item.alertOnBreakout && (lastInd?.brkUp || lastInd?.brkDn)) {
            alerts.push({
              id: `${ev.symbol}-brk-${now}`,
              symbol: ev.symbol,
              kind: 'BREAKOUT',
              severity: 'high',
              message: lastInd.brkUp
                ? `Upside Donchian breakout triggered at $${ev.price.toFixed(2)}.`
                : `Downside breakdown triggered at $${ev.price.toFixed(2)}.`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
          if (
            item.alertOnReversal &&
            (macd?.status === 'BULLISH_CROSS_IMMINENT' ||
              macd?.status === 'BEARISH_CROSS_IMMINENT' ||
              macd?.status === 'BULLISH_CROSS_JUST_FIRED' ||
              macd?.status === 'BEARISH_CROSS_JUST_FIRED' ||
              ev.divergence !== 'none')
          ) {
            alerts.push({
              id: `${ev.symbol}-rev-${now}`,
              symbol: ev.symbol,
              kind: 'REVERSAL',
              severity: 'medium',
              message: macd?.summary || `RSI ${ev.divergence} divergence detected.`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
          if (item.alertOnVolume && (ev.relVol ?? 0) >= 1.65) {
            alerts.push({
              id: `${ev.symbol}-vol-${now}`,
              symbol: ev.symbol,
              kind: 'VOLUME',
              severity: 'medium',
              message: `Unusual volume spike: ${(ev.relVol ?? 0).toFixed(2)}x relative volume.`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
          if (item.targetAbove && ev.price >= item.targetAbove) {
            alerts.push({
              id: `${ev.symbol}-ta-${now}`,
              symbol: ev.symbol,
              kind: 'TARGET_ABOVE',
              severity: 'high',
              message: `Reached upside target $${item.targetAbove.toFixed(2)} (now $${ev.price.toFixed(2)}).`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
          if (item.targetBelow && ev.price <= item.targetBelow) {
            alerts.push({
              id: `${ev.symbol}-tb-${now}`,
              symbol: ev.symbol,
              kind: 'TARGET_BELOW',
              severity: 'high',
              message: `Dropped below target $${item.targetBelow.toFixed(2)} (now $${ev.price.toFixed(2)}).`,
              price: ev.price,
              signal: ev.signal,
              timestamp: now,
            });
          }
        })
      );

      return res.json({ snapshots, alerts, checkedAt: new Date().toISOString() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Watchlist check failed' });
    }
  });

  // 9. AI Stock Comparison (up to 5 tickers side by side + composite ranking)
  app.post('/api/intelligence/compare', async (req, res) => {
    try {
      const raw = Array.isArray(req.body?.symbols) ? req.body.symbols : [];
      const symbols: string[] = Array.from(
        new Set<string>(raw.map((x: unknown) => cleanSym(x)).filter((s: string) => Boolean(s)))
      ).slice(0, 5);
      if (symbols.length < 2) {
        return res.status(400).json({ error: 'Enter at least 2 tickers to compare.' });
      }

      const settled = await Promise.allSettled(
        symbols.map(async (sym) => {
          const [evRes, fRes] = await Promise.allSettled([
            deps.evaluateAssetCached(sym, 'stocks', 14, '1d', 'swing'),
            analyzeCompanyFundamentals(sym, { includePeers: false, includeSec: false }),
          ]);
          const ev = evRes.status === 'fulfilled' ? evRes.value : null;
          const f = fRes.status === 'fulfilled' ? fRes.value : null;
          if (!ev && !f) return null;

          const techScore = ev ? Math.min(100, Math.max(0, 50 + ev.score * 8 + (ev.confidence - 50) * 0.45)) : 50;
          const fundScore = f?.overallScore ?? null;
          const valCat = f?.categories?.valuation;
          const growthCat = f?.categories?.growth;
          const overall = fundScore !== null ? techScore * 0.45 + fundScore * 0.55 : techScore;

          return {
            symbol: sym,
            name: f?.companyName || ev?.name || sym,
            sector: f?.sector || ev?.sector || 'Unknown',
            price: ev?.price ?? f?.price ?? 0,
            signal: ev?.signal || 'N/A',
            confidence: ev?.confidence ?? 0,
            technicalScore: Number(techScore.toFixed(1)),
            fundamentalScore: fundScore !== null ? Number(fundScore.toFixed(1)) : null,
            valuationScore: valCat ? Number(valCat.normalizedPct.toFixed(1)) : null,
            growthScore: growthCat ? Number(growthCat.normalizedPct.toFixed(1)) : null,
            peRatio: f?.raw?.peRatio ?? null,
            forwardPe: f?.raw?.forwardPe ?? null,
            psRatio: f?.raw?.priceToSales ?? null,
            revenueGrowthPct: f?.raw?.revenueGrowthYoYPct ?? null,
            netMarginPct: f?.raw?.netMarginPct ?? null,
            rsi: ev ? Number(ev.rsi.toFixed(1)) : null,
            riskReward: ev?.riskReward ?? null,
            bullishCount: ev?.signalTally?.bullishCount ?? 0,
            bearishCount: ev?.signalTally?.bearishCount ?? 0,
            overallScore: Number(overall.toFixed(1)),
            rank: 0,
            strengthSummary:
              overall >= 68
                ? 'Leader — balanced technical + fundamental strength'
                : overall >= 52
                ? 'Balanced — selective entry recommended'
                : 'Laggard — weaker setup or stretched valuation',
          } satisfies ComparisonRow;
        })
      );

      const rows = settled
        .map((r) => (r.status === 'fulfilled' ? r.value : null))
        .filter((r): r is ComparisonRow => r !== null)
        .sort((a, b) => b.overallScore - a.overallScore)
        .map((r, i) => ({ ...r, rank: i + 1 }));

      return res.json({ rows });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Comparison failed' });
    }
  });

  // 10. Signal Performance Outcome Evaluator (updates actual forward return & HIT/MISS)
  app.post('/api/intelligence/signal-outcomes', async (req, res) => {
    try {
      const records: TrackedSignalRecord[] = Array.isArray(req.body?.records)
        ? req.body.records.slice(0, 100)
        : [];
      const syms = Array.from(new Set(records.map((r) => cleanSym(r.symbol)).filter(Boolean)));
      if (syms.length === 0) return res.json({ records: [] });

      const quotes = await fetchLiveQuotesBatch(syms, null).catch(() => new Map());
      const now = Date.now();

      const updated = records.map((r) => {
        const sym = cleanSym(r.symbol);
        const q = quotes.get(sym);
        const curPrice = q?.price ?? r.currentPrice;
        if (!curPrice || !r.entryPrice) return r;
        const retPct = Number((((curPrice - r.entryPrice) / r.entryPrice) * 100).toFixed(2));
        const isSell = r.signal.includes('SELL');
        const isNeutral = r.signal.includes('NEUTRAL');
        const dirRet = isSell ? -retPct : retPct;
        let outcome: TrackedSignalRecord['outcome'] = 'PENDING';
        if (isNeutral) {
          outcome = Math.abs(retPct) <= 2 ? 'HIT' : 'MISS';
        } else if (dirRet >= 0.35) {
          outcome = 'HIT';
        } else if (dirRet <= -0.35) {
          outcome = 'MISS';
        }
        return {
          ...r,
          currentPrice: Number(curPrice.toFixed(2)),
          actualReturnPct: retPct,
          maxFavorablePct: Math.max(r.maxFavorablePct ?? dirRet, dirRet),
          outcome,
          lastCheckedAt: now,
        };
      });

      return res.json({ records: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Outcome check failed' });
    }
  });

  // 11. AI Sector Intelligence (11 SPDR Sector ETFs + SPY rotation + universe breadth)
  app.get('/api/intelligence/sectors', async (_req, res) => {
    try {
      const loadedUni = await ensureWholeUniverseLoaded(2500).catch(() => null);
      const uniStocks = loadedUni?.stocks || [];

      const spyRes = await getMarketCandlesWithMeta('SPY', 'stocks', '1d').catch(() => null);
      const spyCandles = spyRes?.candles || [];
      const spyLast = spyCandles[spyCandles.length - 1]?.close ?? 0;
      const spy1d = spyCandles.length >= 2 ? pctChange(spyCandles[spyCandles.length - 2].close, spyLast) : 0;
      const spy1m = spyCandles.length >= 22 ? pctChange(spyCandles[spyCandles.length - 22].close, spyLast) : 0;
      const spy3m = spyCandles.length >= 64 ? pctChange(spyCandles[spyCandles.length - 64].close, spyLast) : 0;

      const settled = await Promise.allSettled(
        SECTOR_ETFS.map(async ({ symbol, sector }) => {
          const cRes = await getMarketCandlesWithMeta(symbol, 'stocks', '1d');
          const c = cRes.candles || [];
          if (c.length < 5) return null;
          const last = c[c.length - 1].close;
          const chg1dPct = c.length >= 2 ? pctChange(c[c.length - 2].close, last) : 0;
          const chg5dPct = c.length >= 6 ? pctChange(c[c.length - 6].close, last) : 0;
          const chg1mPct = c.length >= 22 ? pctChange(c[c.length - 22].close, last) : 0;
          const chg3mPct = c.length >= 64 ? pctChange(c[c.length - 64].close, last) : 0;
          const relStrength1mVsSpy = Number((chg1mPct - spy1m).toFixed(2));
          const rs3m = chg3mPct - spy3m;
          const trend: SectorPerformanceItem['trend'] =
            relStrength1mVsSpy >= 0 && rs3m >= 0
              ? 'LEADING'
              : relStrength1mVsSpy >= 0 && rs3m < 0
              ? 'IMPROVING'
              : relStrength1mVsSpy < 0 && rs3m >= 0
              ? 'WEAKENING'
              : 'LAGGING';

          const matches = uniStocks.filter((s) =>
            (s.Sector || '').toLowerCase().includes(sector.split(' ')[0].toLowerCase())
          );
          const advancers = matches.filter((s) => (s.ChangePct ?? 0) > 0).length;
          const decliners = matches.filter((s) => (s.ChangePct ?? 0) < 0).length;
          const topOpportunities = [...matches]
            .filter((s) => s.Price && s.Price > 5)
            .sort((a, b) => (b.MarketCap ?? 0) - (a.MarketCap ?? 0))
            .slice(0, 3)
            .map((s) => ({
              symbol: s.Symbol,
              name: s.Name,
              price: s.Price || 0,
              changePct: s.ChangePct ?? null,
            }));

          return {
            symbol,
            sector,
            price: Number(last.toFixed(2)),
            chg1dPct,
            chg5dPct,
            chg1mPct,
            chg3mPct,
            relStrength1mVsSpy,
            trend,
            universeCount: matches.length,
            advancers,
            decliners,
            topOpportunities,
          } satisfies SectorPerformanceItem;
        })
      );

      const sectors = settled
        .map((r) => (r.status === 'fulfilled' ? r.value : null))
        .filter((r): r is SectorPerformanceItem => r !== null)
        .sort((a, b) => b.chg1mPct - a.chg1mPct);

      const strongestSectors = sectors.slice(0, 3).map((s) => `${s.sector} (${s.chg1mPct >= 0 ? '+' : ''}${s.chg1mPct}% 1M)`);
      const weakestSectors = [...sectors]
        .reverse()
        .slice(0, 3)
        .map((s) => `${s.sector} (${s.chg1mPct >= 0 ? '+' : ''}${s.chg1mPct}% 1M)`);

      const leading = sectors.filter((s) => s.trend === 'LEADING').map((s) => s.sector);
      const improving = sectors.filter((s) => s.trend === 'IMPROVING').map((s) => s.sector);

      return res.json({
        spyChg1dPct: spy1d,
        spyChg1mPct: spy1m,
        spyChg3mPct: spy3m,
        sectors,
        strongestSectors,
        weakestSectors,
        rotationSummary:
          leading.length > 0
            ? `Capital is leading in ${leading.join(', ')}${improving.length > 0 ? ` and rotating into ${improving.join(', ')}` : ''}.`
            : 'Broad sector rotation is mixed with no single dominant leader.',
        updatedAt: new Date().toISOString(),
      } satisfies SectorIntelligenceResult);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Sector intelligence failed' });
    }
  });

  // 13. AI Economic Intelligence (Treasury yields, curve spread, inflation/Fed/jobs/GDP news, sector impact matrix)
  app.get('/api/intelligence/economic', async (_req, res) => {
    try {
      const macroSpecs: Array<{
        symbol: string;
        label: string;
        category: MacroAssetQuote['category'];
        interpretation: string;
      }> = [
        { symbol: '^IRX', label: '3-Month T-Bill Yield', category: 'RATES', interpretation: 'Short-end Fed policy expectations' },
        { symbol: '^FVX', label: '5-Year Treasury Yield', category: 'RATES', interpretation: 'Medium-term rate & growth pricing' },
        { symbol: '^TNX', label: '10-Year Treasury Yield', category: 'RATES', interpretation: 'Benchmark discount rate for equities' },
        { symbol: '^TYX', label: '30-Year Treasury Yield', category: 'RATES', interpretation: 'Long-term inflation & fiscal risk' },
        { symbol: 'TLT', label: '20+ Yr Treasury ETF', category: 'RATES', interpretation: 'Long bond price trend (inverse of yields)' },
        { symbol: 'TIP', label: 'TIPS Inflation Bond ETF', category: 'INFLATION', interpretation: 'Inflation-protected bond demand' },
        { symbol: '^VIX', label: 'CBOE VIX Index', category: 'VOLATILITY', interpretation: 'Implied 30-day S&P 500 volatility' },
        { symbol: 'DX-Y.NYB', label: 'US Dollar Index (DXY)', category: 'FX', interpretation: 'USD strength vs global peers' },
        { symbol: 'CL=F', label: 'WTI Crude Oil', category: 'COMMODITIES', interpretation: 'Energy & input-cost inflation pulse' },
        { symbol: 'GC=F', label: 'Gold Futures', category: 'COMMODITIES', interpretation: 'Safe-haven & real-rate hedge' },
      ];

      const [quotesRes, macroNewsRes] = await Promise.allSettled([
        fetchLiveQuotesBatch(
          macroSpecs.map((m) => m.symbol),
          null
        ),
        fetchLiveNewsFeed({
          topicQuery: 'Federal Reserve CPI inflation payrolls unemployment GDP FOMC',
          maxItems: 18,
        }),
      ]);

      const quoteMap = quotesRes.status === 'fulfilled' ? quotesRes.value : new Map();

      // Fetch index/futures symbols (^TNX, ^IRX, ^VIX, CL=F, GC=F) directly via Yahoo v8 chart API if batch omitted them
      const missingSpecs = macroSpecs.filter((spec) => !quoteMap.get(spec.symbol)?.price);
      if (missingSpecs.length > 0) {
        await Promise.allSettled(
          missingSpecs.map(async (spec) => {
            const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
              spec.symbol
            )}?interval=1d&range=5d`;
            const resp = await fetch(url, {
              headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MaqsudTradingAI/1.0)' },
              signal: AbortSignal.timeout(4000),
            });
            if (!resp.ok) return;
            const json: any = await resp.json();
            const meta = json?.chart?.result?.[0]?.meta;
            const closes: number[] = (json?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter(
              (n: any) => Number.isFinite(n)
            );
            const price = Number.isFinite(meta?.regularMarketPrice)
              ? Number(meta.regularMarketPrice)
              : closes[closes.length - 1];
            const prevClose = Number.isFinite(meta?.chartPreviousClose)
              ? Number(meta.chartPreviousClose)
              : closes.length >= 2
              ? closes[closes.length - 2]
              : price;
            if (Number.isFinite(price) && price > 0) {
              quoteMap.set(spec.symbol, {
                symbol: spec.symbol,
                price,
                changePct: prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0,
              });
            }
          })
        );
      }

      const macroQuotes: MacroAssetQuote[] = macroSpecs
        .map((spec) => {
          const q = quoteMap.get(spec.symbol);
          if (!q || q.price == null) return null;
          return {
            ...spec,
            price: Number(q.price.toFixed(2)),
            changePct: Number((q.changePct ?? 0).toFixed(2)),
          };
        })
        .filter((x): x is MacroAssetQuote => x !== null);

      const y10 = quoteMap.get('^TNX')?.price ?? null;
      const y3m = quoteMap.get('^IRX')?.price ?? null;
      const spread = y10 !== null && y3m !== null ? Number((y10 - y3m).toFixed(2)) : null;
      const curveStatus: EconomicIntelligenceResult['curveStatus'] =
        spread === null ? 'UNKNOWN' : spread < -0.05 ? 'INVERTED' : spread < 0.25 ? 'FLAT' : 'NORMAL';

      const rawHeadlines = macroNewsRes.status === 'fulfilled' ? macroNewsRes.value.headlines : [];
      const fedAndMacroHeadlines = rawHeadlines.slice(0, 14).map((h) => {
        const txt = `${h.title} ${h.summary || ''}`.toLowerCase();
        const category: EconomicIntelligenceResult['fedAndMacroHeadlines'][number]['category'] =
          /cpi|pce|inflation|prices/.test(txt)
            ? 'INFLATION'
            : /fed|fomc|powell|rate cut|rate hike|interest rate/.test(txt)
            ? 'RATES_FED'
            : /payroll|jobs|unemployment|labor|nfp/.test(txt)
            ? 'EMPLOYMENT'
            : /gdp|recession|growth/.test(txt)
            ? 'GDP'
            : 'MACRO';
        const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
          /cool|ease|cut|strong|beat|rally|lower inflation|soft landing/.test(txt)
            ? 'BULLISH'
            : /surge|hot|spike|hike|recession|layoff|selloff|warning/.test(txt)
            ? 'BEARISH'
            : 'NEUTRAL';
        return {
          title: h.title,
          publisher: h.publisher || 'Market Wire',
          publishedAt: h.ageLabel || h.publishedAtEt || '',
          category,
          sentiment,
          link: h.link || '',
        };
      });

      const rateRegime =
        y10 === null
          ? 'Rate telemetry unavailable'
          : y10 >= 4.5
          ? `Restrictive yields (10Y ${y10.toFixed(2)}%) — pressures high-multiple growth`
          : y10 >= 3.6
          ? `Neutral-elevated yields (10Y ${y10.toFixed(2)}%) — favors profitable quality`
          : `Accommodative yields (10Y ${y10.toFixed(2)}%) — supportive for duration & growth`;

      return res.json({
        yieldCurveSpread10y3m: spread,
        curveStatus,
        inflationBias:
          (quoteMap.get('CL=F')?.changePct ?? 0) > 2
            ? 'Rising commodity input pressure'
            : (quoteMap.get('TIP')?.changePct ?? 0) < -0.5
            ? 'Inflation expectations easing modestly'
            : 'Stable inflation pricing',
        rateRegime,
        macroQuotes,
        fedAndMacroHeadlines,
        economicCalendar: [
          { event: 'CPI Inflation Report', category: 'Inflation', frequency: 'Monthly (mid-month)', impact: 'HIGH', watchMetric: 'Core CPI MoM / YoY', sectorEffect: 'Growth/Tech & Utilities sensitive' },
          { event: 'FOMC Rate Decision & Press Conf', category: 'Monetary Policy', frequency: 'Every 6 weeks', impact: 'HIGH', watchMetric: 'Fed Funds & Dot Plot', sectorEffect: 'Financials, REITs, Small Caps' },
          { event: 'Non-Farm Payrolls (NFP)', category: 'Employment', frequency: '1st Friday monthly', impact: 'HIGH', watchMetric: 'Jobs Added & Avg Hourly Earnings', sectorEffect: 'Broad S&P 500, Consumer Disc.' },
          { event: 'Core PCE Price Index', category: 'Inflation', frequency: 'Monthly (late month)', impact: 'HIGH', watchMetric: 'Fed preferred inflation gauge', sectorEffect: 'Duration equities & Treasury ETFs' },
          { event: 'US GDP Release', category: 'Growth', frequency: 'Quarterly (Adv/Rev/Final)', impact: 'HIGH', watchMetric: 'Real GDP QoQ Annualized', sectorEffect: 'Industrials, Energy, Cyclicals' },
          { event: 'ISM Manufacturing / Services PMI', category: 'Activity', frequency: 'Monthly (1st week)', impact: 'MEDIUM', watchMetric: '50 expansion/contraction line', sectorEffect: 'Industrials, Materials, Semis' },
        ],
        sectorImpactMatrix: [
          { sector: 'Technology', rateSensitivity: 'SENSITIVE', inflationSensitivity: 'SENSITIVE', outlook: y10 && y10 > 4.5 ? 'Valuation headwind from high yields' : 'Supported by stable yields & AI capex' },
          { sector: 'Financials', rateSensitivity: 'BENEFITS', inflationSensitivity: 'MIXED', outlook: spread && spread > 0 ? 'Steeper curve supports net interest margin' : 'Flat/inverted curve compresses spreads' },
          { sector: 'Energy', rateSensitivity: 'MIXED', inflationSensitivity: 'BENEFITS', outlook: 'Natural inflation hedge tied closely to crude trends' },
          { sector: 'Utilities & REITs', rateSensitivity: 'SENSITIVE', inflationSensitivity: 'MIXED', outlook: 'Benefit sharply when Treasury yields fall' },
          { sector: 'Healthcare & Staples', rateSensitivity: 'MIXED', inflationSensitivity: 'BENEFITS', outlook: 'Defensive pricing power during macro slowdowns' },
        ],
        updatedAt: new Date().toISOString(),
      } satisfies EconomicIntelligenceResult);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Economic intelligence failed' });
    }
  });

  // 14. AI Automated Research Reports (Comprehensive / Technical / Fundamental / Valuation / Earnings / Risk)
  app.post('/api/intelligence/report', async (req, res) => {
    try {
      const symbol = cleanSym(req.body?.symbol) || 'AAPL';
      const validTypes: ResearchReportType[] = [
        'COMPREHENSIVE', 'TECHNICAL', 'FUNDAMENTAL', 'VALUATION', 'EARNINGS', 'RISK',
      ];
      const reportType: ResearchReportType = validTypes.includes(req.body?.reportType)
        ? req.body.reportType
        : 'COMPREHENSIVE';

      const [evRes, fRes, soRes] = await Promise.allSettled([
        deps.evaluateAssetCached(symbol, 'stocks', 14, '1d', 'swing'),
        analyzeCompanyFundamentals(symbol, { includePeers: true, includeSec: true }),
        fetchShortAndOptionsActivity(symbol),
      ]);
      const ev = evRes.status === 'fulfilled' ? evRes.value : null;
      const f = fRes.status === 'fulfilled' ? fRes.value : null;
      const so = soRes.status === 'fulfilled' ? soRes.value : null;
      if (!ev && !f) {
        return res.status(404).json({ error: `Could not generate report for ${symbol}` });
      }

      const price = ev?.price ?? f?.price ?? 0;
      const companyName = f?.companyName || ev?.name || symbol;
      const signal = ev?.signal || 'NEUTRAL / WAIT';
      const confidence = ev?.confidence ?? 50;
      const grade = ev?.grade || 'C';
      const tally = ev?.signalTally;
      const macd = ev ? detectMacdCrossoverState(ev.indicators || [], ev.atr) : null;

      const sections: AutomatedReportPayload['sections'] = [];
      if (reportType === 'COMPREHENSIVE' || reportType === 'TECHNICAL') {
        sections.push({
          title: 'Technical Analysis & Momentum',
          metrics: [
            { label: 'Signal', value: signal },
            { label: 'Confidence', value: `${confidence}% (${grade})` },
            { label: 'RSI (14)', value: ev ? ev.rsi.toFixed(1) : 'N/A' },
            { label: 'ADX', value: ev?.adx != null ? ev.adx.toFixed(1) : 'N/A' },
            { label: 'Indicator Tally', value: tally ? `${tally.bullishCount}B / ${tally.bearishCount}S / ${tally.neutralCount}N` : 'N/A' },
            { label: 'HTF Bias', value: ev?.htfBias || 'N/A' },
          ],
          bullets: [
            ...(macd && macd.status !== 'NONE' ? [macd.summary] : ['MACD shows no imminent crossover trigger.']),
            ...(ev?.reasons?.slice(0, 4) || []),
          ],
        });
      }
      if (reportType === 'COMPREHENSIVE' || reportType === 'FUNDAMENTAL') {
        sections.push({
          title: 'Fundamental Strength & Quality',
          metrics: [
            { label: 'Overall Score', value: f ? `${f.overallScore.toFixed(0)}/100` : 'N/A' },
            { label: 'Classification', value: f?.classification || 'N/A' },
            { label: 'Rev Growth YoY', value: f?.raw?.revenueGrowthYoYPct != null ? `${f.raw.revenueGrowthYoYPct.toFixed(1)}%` : 'N/A' },
            { label: 'Net Margin', value: f?.raw?.netMarginPct != null ? `${f.raw.netMarginPct.toFixed(1)}%` : 'N/A' },
            { label: 'ROE', value: f?.raw?.roePct != null ? `${f.raw.roePct.toFixed(1)}%` : 'N/A' },
            { label: 'Debt / Equity', value: f?.raw?.debtToEquity != null ? f.raw.debtToEquity.toFixed(2) : 'N/A' },
          ],
          bullets: [
            f?.thesis?.headline || 'Fundamental metrics sourced from live filings and Yahoo Finance.',
            ...(f?.thesis?.competitiveAdvantage ? [`Moat: ${f.thesis.competitiveAdvantage}`] : []),
          ],
        });
      }
      if (reportType === 'COMPREHENSIVE' || reportType === 'VALUATION') {
        sections.push({
          title: 'Valuation & Peer Multiples',
          metrics: [
            { label: 'P/E (TTM)', value: f?.raw?.peRatio != null ? f.raw.peRatio.toFixed(1) : 'N/A' },
            { label: 'Forward P/E', value: f?.raw?.forwardPe != null ? f.raw.forwardPe.toFixed(1) : 'N/A' },
            { label: 'P/S Ratio', value: f?.raw?.priceToSales != null ? f.raw.priceToSales.toFixed(1) : 'N/A' },
            { label: 'EV / EBITDA', value: f?.raw?.evToEbitda != null ? f.raw.evToEbitda.toFixed(1) : 'N/A' },
            { label: 'P/B Ratio', value: f?.raw?.priceToBook != null ? f.raw.priceToBook.toFixed(1) : 'N/A' },
            { label: 'PEG Ratio', value: f?.raw?.pegRatio != null ? f.raw.pegRatio.toFixed(2) : 'N/A' },
          ],
          bullets: [
            f?.competitors && f.competitors.length > 0
              ? `Peer comparison set: ${f.competitors.map((p) => `${p.symbol} (P/E ${p.peRatio != null ? p.peRatio.toFixed(1) : 'N/A'})`).join(', ')}.`
              : 'No direct peer multiples returned in this feed.',
          ],
        });
      }
      if (reportType === 'COMPREHENSIVE' || reportType === 'EARNINGS') {
        sections.push({
          title: 'Earnings & Institutional Activity',
          metrics: [
            { label: 'Avg EPS Surprise', value: f?.raw?.earningsSurpriseAvgPct != null ? `${f.raw.earningsSurpriseAvgPct.toFixed(1)}%` : 'N/A' },
            { label: 'Beats (Last 4Q)', value: f?.raw?.earningsBeatCount != null && f?.raw?.earningsTotalQuarters != null ? `${f.raw.earningsBeatCount}/${f.raw.earningsTotalQuarters}` : 'N/A' },
            { label: 'Insider Own %', value: f?.raw?.insiderOwnershipPct != null ? `${f.raw.insiderOwnershipPct.toFixed(1)}%` : 'N/A' },
            { label: 'Inst. Own %', value: f?.raw?.institutionalOwnershipPct != null ? `${f.raw.institutionalOwnershipPct.toFixed(1)}%` : 'N/A' },
            { label: 'Short % Float', value: so?.shortFloatPct != null ? `${so.shortFloatPct.toFixed(1)}%` : 'N/A' },
            { label: 'Squeeze Risk', value: so ? `${so.squeezeRiskLabel} (${so.squeezeRiskScore}/100)` : 'N/A' },
          ],
          bullets: [
            f?.raw?.insiderBuyTxCount6M != null || f?.raw?.insiderSellTxCount6M != null
              ? `6-Month Insider Transactions: ${f?.raw?.insiderBuyTxCount6M ?? 0} buys vs ${f?.raw?.insiderSellTxCount6M ?? 0} sells.`
              : 'No recent insider transaction breakdown returned.',
            so?.optionsNote || 'Options telemetry unavailable.',
          ],
        });
      }
      if (reportType === 'COMPREHENSIVE' || reportType === 'RISK') {
        sections.push({
          title: 'Risk Management & Execution Levels',
          metrics: [
            { label: 'Entry Zone', value: ev?.entryZone ? `$${ev.entryZone.low.toFixed(2)}–$${ev.entryZone.high.toFixed(2)}` : 'N/A' },
            { label: 'Stop Loss', value: ev?.stopLoss != null ? `$${ev.stopLoss.toFixed(2)}` : 'N/A' },
            { label: 'Take Profit 1', value: ev?.takeProfit != null ? `$${ev.takeProfit.toFixed(2)}` : 'N/A' },
            { label: 'Take Profit 2', value: ev?.takeProfit2 != null ? `$${ev.takeProfit2.toFixed(2)}` : 'N/A' },
            { label: 'Risk / Reward', value: ev?.riskReward != null ? `${ev.riskReward.toFixed(2)}x` : 'N/A' },
            { label: 'Max Backtest DD', value: ev?.backtest?.maxDrawdown != null ? `${ev.backtest.maxDrawdown.toFixed(1)}%` : 'N/A' },
          ],
          bullets: [
            ...(ev?.warnings?.slice(0, 5) || ['No major active risk warnings triggered on the daily timeframe.']),
            ...(ev?.backtest ? [`Historical backtest: ${ev.backtest.winRate.toFixed(1)}% win rate across ${ev.backtest.tradesCount} trades (Profit Factor ${ev.backtest.profitFactor.toFixed(2)}).`] : []),
          ],
        });
      }

      const defaultSummary = `${companyName} (${symbol}) is trading at $${price.toFixed(2)} with a ${signal} technical rating (${confidence}% confidence, Grade ${grade})${f ? ` and a ${f.overallScore.toFixed(0)}/100 fundamental score (${f.classification})` : ''}. ${tally ? `The technical indicator tally reads ${tally.bullishCount} bullish, ${tally.bearishCount} bearish, and ${tally.neutralCount} neutral.` : ''} ${ev?.entryZone && ev?.stopLoss && ev?.takeProfit ? `Key levels sit around entry $${ev.entryZone.low.toFixed(2)}–$${ev.entryZone.high.toFixed(2)}, stop $${ev.stopLoss.toFixed(2)}, and target $${ev.takeProfit.toFixed(2)}.` : ''}`;

      const aiSummary = await deps
        .generateNarrative(
          'You are an institutional equity research analyst writing a crisp 3-sentence executive summary strictly using the provided verified numbers. No hype, no emojis, no invented facts.',
          JSON.stringify({ symbol, companyName, reportType, price, signal, confidence, grade, tally, fundamentalScore: f?.overallScore, pe: f?.raw?.peRatio, revGrowth: f?.raw?.revenueGrowthYoYPct, shortFloat: so?.shortFloatPct, warnings: ev?.warnings?.slice(0, 3) })
        )
        .catch(() => null);

      const ratingLabel =
        signal.includes('STRONG BUY') && (f?.overallScore ?? 60) >= 60
          ? 'HIGH-CONVICTION BUY'
          : signal.includes('BUY')
          ? 'OUTPERFORM / BUY BIAS'
          : signal.includes('STRONG SELL')
          ? 'UNDERPERFORM / STRONG SELL'
          : signal.includes('SELL')
          ? 'CAUTIOUS / SELL BIAS'
          : 'HOLD / NEUTRAL';

      const payload: AutomatedReportPayload = {
        symbol,
        companyName,
        reportType,
        generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        price: Number(price.toFixed(2)),
        signal,
        confidence,
        grade,
        ratingLabel,
        executiveSummary: aiSummary || defaultSummary,
        sections,
        disclaimer:
          'Generated by Maqsud Trading AI using live market data and public financial feeds. For informational and educational research only—not individualized financial advice. Verify all figures before placing trades.',
      };

      return res.json({ report: payload });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Report generation failed' });
    }
  });

  // 15. AI Opportunity Ranking (Overall, Undervalued, Growth, Momentum, Breakout, Improving)
  app.get('/api/intelligence/opportunities', async (_req, res) => {
    try {
      const loadedUni = await ensureWholeUniverseLoaded(2000).catch(() => null);
      const uniStocks = loadedUni?.stocks || [];
      const pool = DEFAULT_OPPORTUNITY_POOL.slice(0, 18);

      const settled = await Promise.allSettled(
        pool.map(async (sym) => {
          const [evRes, fRes] = await Promise.allSettled([
            deps.evaluateAssetCached(sym, 'stocks', 14, '1d', 'swing'),
            analyzeCompanyFundamentals(sym, { includePeers: false, includeSec: false }),
          ]);
          const ev = evRes.status === 'fulfilled' ? evRes.value : null;
          const f = fRes.status === 'fulfilled' ? fRes.value : null;
          if (!ev) return null;

          const meta = findUniverseItem(sym, uniStocks);
          const pe = f?.raw?.peRatio ?? null;
          const fpe = f?.raw?.forwardPe ?? null;
          const revG = f?.raw?.revenueGrowthYoYPct ?? null;
          const fScore = f?.overallScore ?? null;
          const lastInd = ev.indicators?.[ev.indicators.length - 1];
          const macd = detectMacdCrossoverState(ev.indicators || [], ev.atr);

          const categories: OpportunityRankingItem['categories'] = ['OVERALL'];
          const reasons: string[] = [];

          if ((pe !== null && pe > 0 && pe < 25) || (fpe !== null && fpe > 0 && fpe < 22)) {
            categories.push('UNDERVALUED');
            reasons.push(`reasonable valuation (Fwd P/E ${fpe != null ? fpe.toFixed(1) : pe?.toFixed(1)})`);
          }
          if (revG !== null && revG >= 15) {
            categories.push('GROWTH');
            reasons.push(`+${revG.toFixed(1)}% YoY revenue growth`);
          }
          if (ev.signal.includes('BUY') && ev.confidence >= 55) {
            categories.push('MOMENTUM');
            reasons.push(`${ev.signal} (${ev.confidence}% conf)`);
          }
          if (lastInd?.brkUp || ev.bbSqueeze || macd?.status === 'BULLISH_CROSS_IMMINENT' || macd?.status === 'BULLISH_CROSS_JUST_FIRED') {
            categories.push('BREAKOUT');
            reasons.push(
              lastInd?.brkUp
                ? 'active Donchian breakout'
                : macd?.status?.includes('BULLISH_CROSS')
                ? 'MACD bullish cross turning up'
                : 'volatility squeeze setup'
            );
          }
          if ((fScore !== null && fScore >= 65) && (f?.raw?.earningsBeatCount ?? 0) >= 3) {
            categories.push('IMPROVING');
            reasons.push(`strong ${fScore.toFixed(0)}/100 fundamentals & earnings beats`);
          }

          const techWeight = 50 + ev.score * 7 + (ev.confidence - 50) * 0.4;
          const composite = Number(
            (fScore !== null ? techWeight * 0.52 + fScore * 0.48 : techWeight).toFixed(1)
          );

          const item: OpportunityRankingItem = {
            symbol: sym,
            name: f?.companyName || ev.name || meta?.Name || sym,
            sector: f?.sector || ev.sector || meta?.Sector || 'Unknown',
            price: Number(ev.price.toFixed(2)),
            changePct: meta?.ChangePct ?? null,
            signal: ev.signal,
            confidence: ev.confidence,
            grade: ev.grade,
            projectedMovePct: ev.probabilities?.projectedPricePct ?? null,
            riskReward: ev.riskReward ?? null,
            fundamentalScore: fScore !== null ? Number(fScore.toFixed(0)) : null,
            peRatio: pe !== null ? Number(pe.toFixed(1)) : null,
            revenueGrowthPct: revG !== null ? Number(revG.toFixed(1)) : null,
            rsi: Number(ev.rsi.toFixed(1)),
            relVol: Number((ev.relVol ?? 1).toFixed(2)),
            compositeScore: composite,
            categories,
            explanation:
              reasons.length > 0
                ? `Ranked on ${reasons.slice(0, 3).join(', ')}.`
                : `Balanced profile with ${ev.signal} technical signal and ${ev.confidence}% confidence.`,
          };
          return item;
        })
      );

      const items = settled
        .map((r) => (r.status === 'fulfilled' ? r.value : null))
        .filter((x): x is OpportunityRankingItem => x !== null)
        .sort((a, b) => b.compositeScore - a.compositeScore);

      return res.json({ items, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Opportunity ranking failed' });
    }
  });
}
