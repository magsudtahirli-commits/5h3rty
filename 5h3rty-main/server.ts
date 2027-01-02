import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { getMarketCandlesWithMeta, getMarketCandlesStrict, fetchMultiTimeframeBundle } from './src/engine/dataFetcher.ts';
import { buildPredictivePriceIntelligence } from './src/engine/predictivePriceEngine.ts';
import type { PredictiveTimeframe } from './src/types/predictive.ts';
import {
  fetchStockCheckChart,
  fetchStockCheckCustomChart,
  fetchStockCheckFull,
  fetchStockCheckLiveTick,
  normalizeCheckRange,
  parseCustomRangeDates,
  searchStockCheckSymbols,
} from './src/engine/stockCheckFetcher.ts';
import {
  fetchStockNewsSearch,
  normalizeNewsLookbackHours,
} from './src/engine/stockNewsFetcher.ts';
import { runRegularScreener } from './src/engine/regularScreener.ts';
import { evaluateMarketData } from './src/engine/indicators.ts';
import { fetchMarketBenchmarkData } from './src/engine/marketContext.ts';
import { runMarketScreener } from './src/engine/screenerEngine.ts';
import { resolveHoldingDuration } from './src/engine/precisionFilter.ts';
import { MarketType, Timeframe, TradeStyle, ScreenerFilterOptions, DeskSummary, EvaluationResult } from './src/types/market.ts';
import { FundamentalScreenerFilters, FundamentalThesis, FundamentalVerdict } from './src/types/fundamental.ts';
import { analyzeCompanyFundamentals, runFundamentalScreener } from './src/engine/fundamentalScreener.ts';
import { PreMarketNewsFilters } from './src/types/premarketNews.ts';
import {
  fetchTickerNewsForSignal,
  runPreMarketNewsScreener,
  TickerSignalNewsResult,
} from './src/engine/preMarketNews.ts';
import { combineTechnicalAndNewsSignal } from './src/engine/newsSignalEngine.ts';
import {
  buildCompactFundamentalNewsContext,
  buildCompactLiveFeedContext,
  buildCompactWholeMarketContext,
  extractNewsSearchTopic,
  extractWholeMarketQueryIntent,
  isBreakingNewsReactionPrompt,
  isFundamentalNewsQuestion,
  isLiveNewsOrMarketQuestion,
  isTechnicalAnalysisQuestion,
  resolveSymbolsFromText,
} from './src/engine/aiResearchContext.ts';
import {
  fetchLiveMarketPulse,
  fetchLiveNewsFeed,
  getEtClockLabel,
} from './src/engine/liveNewsFeed.ts';
import {
  fetchLiveQuotesBatch,
  fetchLiveWholeMarketMovers,
} from './src/engine/wholeMarketFeed.ts';
import {
  formatXplGatewayError,
  shouldRetryXplGatewayRequest,
} from './src/engine/xplGateway.ts';
import {
  assertNoFuture,
  buildAsOfPromptBlock,
  computeForwardOutcome,
  formatAsOfTimestamp,
  sliceCandlesAsOf,
  sliceMtfBundleAsOf,
  synthesizeIntradayDailyBar,
} from './src/engine/timeTravel.ts';
import {
  normalizeSymbol,
  getUniverseSummary,
  loadWholeUSStockUniverse,
  ensureWholeUniverseLoaded,
  summarizeUniverseStocks,
  computeWholeMarketStats,
  queryWholeMarketUniverse,
  getUniverseCandidates,
  getCachedUniverseIfReady,
  findUniverseItem,
  getAssetIndustry,
} from './src/engine/universe.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: [path.resolve(__dirname, '.env.local'), path.resolve(__dirname, '.env')], quiet: true });

const ANALYSIS_CACHE_TTL_MS = 45 * 1000;
const analysisCache = new Map<string, { timestamp: number; evaluation: any }>();
const PREDICTIVE_CACHE_TTL_MS = 60 * 1000;
const predictiveCache = new Map<string, { timestamp: number; payload: any }>();

function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

let cachedAudioAiKey = '';
let cachedAudioAi: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  const key = process.env.GEMINI_API_KEY!.trim();
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAudioGeminiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  const key = process.env.GEMINI_API_KEY!.trim();
  if (cachedAudioAi && cachedAudioAiKey === key) return cachedAudioAi;
  cachedAudioAiKey = key;
  cachedAudioAi = new GoogleGenAI({
    apiKey: key,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAudioAi;
}

const STUDIO_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const STUDIO_TTS_VOICE = 'Charon';
const STUDIO_TTS_STYLE =
  'Warm, confident, authoritative adult male financial strategist speaking clearly and naturally to a client. Smooth baritone tone, crisp diction, relaxed conversational cadence, never robotic or rushed.';

const XPL_CHAT_COMPLETIONS_URL = 'https://api.experientiallabs.ai/v1/chat/completions';
const XPL_DEFAULT_MODELS = [
  'gemma-4-31b-it',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
] as const;

function isValidXplApiKey(candidate: string | undefined): candidate is string {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes('MY_XPL_API_KEY') || /\s/.test(trimmed)) return false;
  return /^xpl_[A-Za-z0-9_-]{12,}$/.test(trimmed);
}

function readEnvFileXplKeys(): string[] {
  const keys: string[] = [];
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(__dirname, filename);
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = dotenv.parse(fs.readFileSync(filePath, 'utf8'));
      if (isValidXplApiKey(parsed.XPL_API_KEY)) {
        keys.push(parsed.XPL_API_KEY.trim());
      }
    } catch {
      // ignore unreadable local env file
    }
  }
  return keys;
}

function getXplApiKeyCandidates(): string[] {
  const candidates: string[] = [];
  const envKey = process.env.XPL_API_KEY?.trim();
  const swappedModelKey = process.env.XPL_MODEL?.trim();

  if (isValidXplApiKey(envKey)) {
    candidates.push(envKey);
  }
  if (isValidXplApiKey(swappedModelKey)) {
    candidates.push(swappedModelKey);
  }
  for (const fileKey of readEnvFileXplKeys()) {
    candidates.push(fileKey);
  }
  return Array.from(new Set(candidates));
}

function isXplConfigured(): boolean {
  return getXplApiKeyCandidates().length > 0;
}

function isValidXplModelId(candidate: string | undefined): candidate is string {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 64 || /\s/.test(trimmed)) return false;
  if (/^(?:xpl_|AIza|sk-)/i.test(trimmed)) return false;
  return /^[a-z0-9][a-z0-9._:-]*$/i.test(trimmed);
}

function getXplCandidateModels(): string[] {
  const envModel = process.env.XPL_MODEL?.trim();
  const list = isValidXplModelId(envModel)
    ? [envModel, ...XPL_DEFAULT_MODELS]
    : [...XPL_DEFAULT_MODELS];
  return Array.from(new Set(list));
}

function sanitizeGatewayErrorText(text: string): string {
  return text
    .replace(/xpl_[A-Za-z0-9_-]+/g, 'xpl_[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]+/g, 'AIza[REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]+/g, 'sk-[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 320);
}

const XPL_RETRY_DELAYS_MS = [500, 1500] as const;

async function waitForXplRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason || new DOMException('The operation was aborted.', 'AbortError');
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      reject(signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchXplChatCompletion(
  body: Record<string, unknown>,
  apiKey: string,
  signal: AbortSignal
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(XPL_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal,
      body: JSON.stringify(body),
    });

    if (response.ok) return response;

    const responseText = await response.clone().text().catch(() => '');
    let errorMessage = responseText;
    try {
      const parsed = JSON.parse(responseText);
      errorMessage = String(parsed?.error?.message || responseText);
    } catch {
      // Keep the gateway's plain-text error for retry classification.
    }

    if (
      attempt >= XPL_RETRY_DELAYS_MS.length ||
      !shouldRetryXplGatewayRequest(response.status, errorMessage)
    ) {
      return response;
    }

    await waitForXplRetry(XPL_RETRY_DELAYS_MS[attempt], signal);
  }
}

function buildCompactEvaluationContext(ev: EvaluationResult, holdDays?: number): Record<string, unknown> {
  const latestInd = ev.indicators?.[ev.indicators.length - 1];
  return {
    symbol: ev.symbol,
    name: ev.name,
    sector: ev.sector,
    industry: ev.industry,
    dataSource: ev.dataSource,
    holdDays: holdDays ?? null,
    timeframe: ev.timeframe,
    tradeStyle: ev.tradeStyle,
    asOfLabel: ev.asOfLabel ?? null,
    price: ev.price,
    signal: ev.signal,
    score: ev.score,
    rawScore: ev.rawScore,
    confidence: ev.confidence,
    grade: ev.grade,
    setupType: ev.setupType,
    regime: ev.regime,
    detailedRegime: ev.detailedRegime,
    adx: ev.adx,
    htfBias: ev.htfBias,
    htfAligned: ev.htfAligned,
    rsi: Number.isFinite(ev.rsi) ? Number(ev.rsi.toFixed(2)) : ev.rsi,
    atr: ev.atr,
    relVol: ev.relVol,
    vwap: ev.vwap,
    buyerVwap: ev.buyerVwap,
    sellerVwap: ev.sellerVwap,
    buyVolPct: ev.buyVolPct,
    emaMid: ev.emaMid,
    bbSqueeze: ev.bbSqueeze,
    divergence: ev.divergence,
    volatilityRating: ev.volatilityRating ?? ev.regimeAnalysis?.volatilityRating,
    volatilityLabel: ev.volatilityLabel ?? ev.regimeAnalysis?.volatilityLabel,
    entryZone: ev.entryZone,
    takeProfit: ev.takeProfit,
    takeProfit2: ev.takeProfit2,
    tpPct: ev.tpPct,
    tp2Pct: ev.tp2Pct,
    stopLoss: ev.stopLoss,
    slPct: ev.slPct,
    riskReward: ev.riskReward,
    estHigh: ev.estHigh,
    entryConfluence: ev.entryConfluence,
    inFib: ev.inFib,
    inVa: ev.inVa,
    fib: ev.fib ? { high: ev.fib.high, low: ev.fib.low, upswing: ev.fib.upswing, levels: ev.fib.levels } : null,
    vp: ev.vp ? { POC: ev.vp.POC, VAH: ev.vp.VAH, VAL: ev.vp.VAL } : null,
    probabilities: ev.probabilities
      ? {
          buyProbability: ev.probabilities.buyProbability,
          sellProbability: ev.probabilities.sellProbability,
          noTradeProbability: ev.probabilities.noTradeProbability,
          predictedDirection: ev.probabilities.predictedDirection,
          expectedMovePct: ev.probabilities.expectedMovePct,
          projectedPricePct: ev.probabilities.projectedPricePct,
          projectedTargetSource: ev.probabilities.projectedTargetSource,
          potentialMaxMovePct: ev.probabilities.potentialMaxMovePct,
          probabilityOfTargetPct: ev.probabilities.probabilityOfTargetPct,
          predictionMaePct: ev.probabilities.predictionMaePct,
          signalStrength: ev.probabilities.signalStrength,
          supportingEvidence: ev.probabilities.supportingEvidence?.slice(0, 6),
          conflictingEvidence: ev.probabilities.conflictingEvidence?.slice(0, 6),
        }
      : null,
    signalTally: ev.signalTally
      ? {
          bullishCount: ev.signalTally.bullishCount,
          bearishCount: ev.signalTally.bearishCount,
          neutralCount: ev.signalTally.neutralCount,
          winner: ev.signalTally.winner,
          bullishSignals: ev.signalTally.bullishSignals?.slice(0, 8),
          bearishSignals: ev.signalTally.bearishSignals?.slice(0, 8),
        }
      : null,
    framework: ev.framework
      ? {
          bullAlignedCount: ev.framework.bullAlignedCount,
          bearAlignedCount: ev.framework.bearAlignedCount,
          entry: ev.framework.entry?.summary,
          trend: ev.framework.trend?.summary,
          supportResistance: ev.framework.supportResistance?.summary,
          trendReversal: ev.framework.trendReversal?.summary,
        }
      : null,
    marketStructure: ev.marketStructure
      ? {
          swingTrend: ev.marketStructure.swingTrend,
          bos: ev.marketStructure.bos,
          choch: ev.marketStructure.choch,
          liquiditySweep: ev.marketStructure.liquiditySweep,
          falseBreakout: ev.marketStructure.falseBreakout,
          nearestSupport: ev.marketStructure.nearestSupport,
          nearestResistance: ev.marketStructure.nearestResistance,
          inDemandZone: ev.marketStructure.inDemandZone,
          inSupplyZone: ev.marketStructure.inSupplyZone,
          activeChartPattern: ev.marketStructure.activeChartPattern,
        }
      : null,
    mtf: ev.mtf
      ? {
          macroBias: ev.mtf.macroBias,
          agreementScore: ev.mtf.agreementScore,
          conflictDetected: ev.mtf.conflictDetected,
          summary: ev.mtf.summary,
          timeframes: ev.mtf.timeframes?.map((t) => `${t.timeframe}:${t.bias}(${t.trendStrength}%)`),
        }
      : null,
    falseSignalReport: ev.falseSignalReport
      ? {
          passed: ev.falseSignalReport.passed,
          entryQualityScore: ev.falseSignalReport.entryQualityScore,
          entryTimingLabel: ev.falseSignalReport.entryTimingLabel,
          rejectionReasons: ev.falseSignalReport.rejectionReasons?.slice(0, 5),
          cautionFlags: ev.falseSignalReport.cautionFlags?.slice(0, 5),
          netEdgePct: ev.falseSignalReport.netEdgePct,
        }
      : null,
    backtest: ev.backtest
      ? {
          tradesCount: ev.backtest.tradesCount,
          winRate: ev.backtest.winRate,
          profitFactor: ev.backtest.profitFactor,
          avgRR: ev.backtest.avgRR,
          expectancyPct: ev.backtest.expectancyPct,
          sharpeRatio: ev.backtest.sharpeRatio,
          maxDrawdown: ev.backtest.maxDrawdown,
          strategyReturn: ev.backtest.strategyReturn,
          buyHoldReturn: ev.backtest.buyHoldReturn,
        }
      : null,
    mlMetrics: ev.mlMetrics
      ? {
          enabled: ev.mlMetrics.enabled,
          oosAccuracy: ev.mlMetrics.oosAccuracy,
          overfitRisk: ev.mlMetrics.overfitRisk,
          topFeatures: ev.mlMetrics.topFeatures?.slice(0, 5),
        }
      : null,
    latestIndicators: latestInd
      ? {
          macd: latestInd.macd,
          macdSig: latestInd.macdSig,
          macdHist: latestInd.macdHist,
          supertrendBull: latestInd.supertrendBull,
          diPlus: latestInd.diPlus,
          diMinus: latestInd.diMinus,
          stochRsiK: latestInd.stochRsiK,
          bbZ: latestInd.bbZ,
        }
      : null,
    deskSummary: ev.deskSummary,
    newsSignal: ev.newsSignal
      ? {
          mode: ev.newsSignal.mode,
          hasNews: ev.newsSignal.hasNews,
          directNewsCount: ev.newsSignal.directNewsCount,
          catalystStrength: ev.newsSignal.catalystStrength,
          newsImpactLevel: ev.newsSignal.newsImpactLevel,
          reactionLabel: ev.newsSignal.reactionLabel,
          priceReactionPct: ev.newsSignal.priceReactionPct,
          newsBias: ev.newsSignal.newsBias,
          alignment: ev.newsSignal.alignment,
          technicalSignal: ev.newsSignal.technicalSignal,
          technicalScore: ev.newsSignal.technicalScore,
          combinedSignal: ev.newsSignal.combinedSignal,
          combinedScore: ev.newsSignal.combinedScore,
          newsScoreDelta: ev.newsSignal.newsScoreDelta,
          summary: ev.newsSignal.summary,
          topHeadlines: ev.newsSignal.catalysts.slice(0, 6).map((c) => ({
            title: c.title,
            publisher: c.publisher,
            sourceFeed: c.sourceFeed,
            catalystType: c.catalystType,
            sentiment: c.sentiment,
            publishedAtEt: c.publishedAtEt,
            link: c.link,
          })),
        }
      : null,
    reasons: ev.reasons?.slice(0, 14),
    warnings: ev.warnings?.slice(0, 10),
  };
}

function sanitizeClientSignalContext(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const {
    forwardOutcome: _f,
    ActualReturnPct: _ar,
    ActualPeakPct: _ap,
    ActualPeakPrice: _app,
    ActualHit: _ah,
    candles: _candles,
    indicators: _indicators,
    ...rest
  } = obj;
  try {
    const serialized = JSON.stringify(rest);
    if (!serialized || serialized.length > 14000) {
      return {
        symbol: typeof rest.symbol === 'string' ? rest.symbol : typeof rest.Ticker === 'string' ? rest.Ticker : undefined,
        price: rest.price ?? rest.Price,
        signal: rest.signal ?? rest.Signal,
        score: rest.score ?? rest.Score,
        confidence: rest.confidence ?? rest.Confidence,
        grade: rest.grade ?? rest.Grade,
        regime: rest.detailedRegime ?? rest.regime ?? rest.Regime,
        adx: rest.adx ?? rest.ADX,
        rsi: rest.rsi ?? rest.RSI,
        reasons: Array.isArray(rest.reasons) ? rest.reasons.slice(0, 10) : rest.Reasons,
        warnings: Array.isArray(rest.warnings) ? rest.warnings.slice(0, 8) : undefined,
      };
    }
    return rest;
  } catch {
    return null;
  }
}

function parseAsOfInput(rawAsOf: unknown, rawTimezone: unknown): {
  asOfMs: number | null;
  asOfTimezone: string;
  error?: string;
} {
  const asOfTimezone =
    typeof rawTimezone === 'string' && rawTimezone.trim() ? rawTimezone.trim() : 'America/New_York';
  if (rawAsOf === null || rawAsOf === undefined || rawAsOf === '') {
    return { asOfMs: null, asOfTimezone };
  }
  const num = Number(rawAsOf);
  if (!Number.isFinite(num) || num <= 0) {
    return { asOfMs: null, asOfTimezone, error: 'Invalid asOf timestamp' };
  }
  if (num > Date.now()) {
    return { asOfMs: null, asOfTimezone, error: 'Backtest as-of time cannot be in the future' };
  }
  return { asOfMs: num, asOfTimezone };
}

function parseScreenerBody(body: any): ScreenerFilterOptions {
  const rawMax = body?.maxPrice;
  const maxPrice =
    rawMax === null || rawMax === undefined || rawMax === '' || !isFinite(Number(rawMax))
      ? Infinity
      : Number(rawMax);

  const rawMin = body?.minPrice;
  const minPrice =
    rawMin === null || rawMin === undefined || rawMin === '' || isNaN(Number(rawMin))
      ? 0
      : Number(rawMin);

  const rawDays = body?.holdDays;
  const hasHoldDays = rawDays !== undefined && rawDays !== null && rawDays !== '' && isFinite(Number(rawDays));
  const resolved = hasHoldDays ? resolveHoldingDuration(Number(rawDays)) : null;

  const timeframe = resolved ? resolved.timeframe : ((body?.timeframe || '1d') as Timeframe);
  const rawStyle = String(body?.tradeStyle || '').toLowerCase();
  const tradeStyle: TradeStyle = resolved
    ? resolved.tradeStyle
    : rawStyle === 'daytrade' || rawStyle === 'swing'
    ? (rawStyle as TradeStyle)
    : timeframe === '15m' || timeframe === '1h'
    ? 'daytrade'
    : 'swing';

  const rawVolRatings = Array.isArray(body?.volatilityRatings) ? body.volatilityRatings : null;
  const parsedVolRatings: number[] | undefined = rawVolRatings
    ? Array.from(
        new Set<number>(
          rawVolRatings
            .map((v: unknown) => Number(v))
            .filter((n: number): n is number => Number.isFinite(n))
            .map((n: number) => Math.max(1, Math.min(10, Math.round(n))))
        )
      ).sort((a, b) => a - b)
    : undefined;
  const volatilityRatings = parsedVolRatings && parsedVolRatings.length > 0 ? parsedVolRatings : undefined;

  const rawMinVol = body?.minVolatility;
  const rawMaxVol = body?.maxVolatility;
  let minVolatility =
    rawMinVol !== null && rawMinVol !== undefined && rawMinVol !== '' && isFinite(Number(rawMinVol))
      ? Math.max(1, Math.min(10, Math.round(Number(rawMinVol))))
      : undefined;
  let maxVolatility =
    rawMaxVol !== null && rawMaxVol !== undefined && rawMaxVol !== '' && isFinite(Number(rawMaxVol))
      ? Math.max(1, Math.min(10, Math.round(Number(rawMaxVol))))
      : undefined;
  if (minVolatility !== undefined && maxVolatility !== undefined && minVolatility > maxVolatility) {
    [minVolatility, maxVolatility] = [maxVolatility, minVolatility];
  }

  const parsedAsOf = parseAsOfInput(body?.asOf ?? body?.asOfMs, body?.asOfTimezone);
  if (parsedAsOf.error) {
    throw new Error(parsedAsOf.error);
  }

  const rawChunkMs = body?.chunkMs;
  const chunkMs =
    rawChunkMs !== undefined && rawChunkMs !== null && isFinite(Number(rawChunkMs)) && Number(rawChunkMs) > 0
      ? Math.max(4000, Math.min(45000, Math.round(Number(rawChunkMs))))
      : undefined;

  return {
    universeScope: body?.universeScope === 'active_market' ? 'active_market' : 'whole_market',
    markets: ['stocks'],
    timeframe,
    holdDays: resolved?.holdDays,
    tradeStyle,
    asOfMs: parsedAsOf.asOfMs,
    asOfLabel: parsedAsOf.asOfMs != null ? formatAsOfTimestamp(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone) : undefined,
    priceFilterEnabled: Boolean(body?.priceFilterEnabled),
    minPrice,
    maxPrice,
    sector: body?.sector || 'ALL',
    signalChoice: body?.signalChoice || '2',
    minAvgVolume: Number(body?.minAvgVolume ?? 0) || 0,
    minConfidence: Number(body?.minConfidence ?? 0) || 0,
    minWinRate:
      body?.minWinRate !== undefined && body?.minWinRate !== null && isFinite(Number(body.minWinRate))
        ? Math.max(0, Number(body.minWinRate))
        : 0,
    precisionMode: 'standard',
    targetProfitPct: Math.max(0, Number(body?.targetProfitPct ?? 0) || 0),
    maxRiskPct:
      body?.maxRiskPct !== undefined &&
      body?.maxRiskPct !== null &&
      body?.maxRiskPct !== '' &&
      isFinite(Number(body.maxRiskPct))
        ? Math.max(0, Number(body.maxRiskPct))
        : 0,
    volatilityRatings,
    minVolatility,
    maxVolatility,
    maxAnalyze: body?.maxAnalyze ? Number(body.maxAnalyze) : undefined,
    startOffset: body?.startOffset ? Math.max(0, Math.floor(Number(body.startOffset) || 0)) : undefined,
    chunkMs,
    prioritizeHighBeta: body?.prioritizeHighBeta === true ? true : undefined,
  };
}

function resolvePublicBaseUrl(req: express.Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (host) {
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return 'https://ais-pre-y5435xpaaj6fmkwamvassk-660493457080.europe-west2.run.app';
}

function resolveServerListenConfig(argv: string[] = process.argv.slice(2)): {
  port: number;
  host: string;
} {
  let cliPort: number | null = null;
  let cliHost: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        cliPort = parsed;
      }
      i++;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        cliPort = parsed;
      }
    } else if (arg === '--host' && i + 1 < argv.length) {
      const candidate = String(argv[i + 1] || '').trim();
      if (candidate) cliHost = candidate;
      i++;
    } else if (arg.startsWith('--host=')) {
      const candidate = arg.slice('--host='.length).trim();
      if (candidate) cliHost = candidate;
    }
  }

  const envPort = Number(process.env.PORT);
  const port =
    cliPort ?? (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 3000);
  const host = cliHost || process.env.HOST?.trim() || '0.0.0.0';
  return { port, host };
}

let processGuardsInstalled = false;
function installProcessErrorGuards(): void {
  if (processGuardsInstalled) return;
  processGuardsInstalled = true;
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Promise Rejection:', reason);
  });
}

async function startServer() {
  installProcessErrorGuards();
  const app = express();
  const { port: PORT, host: HOST } = resolveServerListenConfig();

  app.use('/api/ai/transcribe', express.json({ limit: '8mb' }));
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'ready', uptimeSec: Math.round(process.uptime()) });
  });

  // SEO: Search engine crawl directives & dynamic XML sitemap
  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    res.type('text/plain; charset=utf-8');
    res.send(`User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    const lastmod = new Date().toISOString().split('T')[0];
    res.type('application/xml; charset=utf-8');
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${baseUrl}/</loc>\n` +
        `    <lastmod>${lastmod}</lastmod>\n` +
        `    <changefreq>daily</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`
    );
  });

  // Google Search Console HTML file verification
  app.get('/google8eb68007d09c89ca.html', (_req, res) => {
    res.type('text/html; charset=utf-8');
    res.send('google-site-verification: google8eb68007d09c89ca.html');
  });

  // API Route: Whole US Market Universe Summary
  app.get('/api/universe', async (_req, res) => {
    try {
      const summary = await getUniverseSummary();
      res.setHeader('Cache-Control', summary.totalStocks > 500 ? 'public, max-age=300' : 'no-store');
      return res.json(summary);
    } catch (err: any) {
      console.error('Error in /api/universe:', err);
      return res.status(500).json({ error: err.message || 'Failed to load universe' });
    }
  });

  async function evaluateAssetCached(
    rawSymbol: string,
    rawMarket: string,
    rawDays?: unknown,
    rawTimeframe?: string,
    rawStyle?: string,
    asOfMs?: number | null,
    asOfTimezone?: string
  ): Promise<EvaluationResult | null> {
    const market: MarketType = 'stocks';
    const hasDays = rawDays !== undefined && rawDays !== null && rawDays !== '' && isFinite(Number(rawDays));
    const resolved = hasDays ? resolveHoldingDuration(Number(rawDays)) : null;

    const timeframe = resolved ? resolved.timeframe : ((String(rawTimeframe || '1d')) as Timeframe);
    const styleStr = String(rawStyle || '').toLowerCase();
    const tradeStyle: TradeStyle = resolved
      ? resolved.tradeStyle
      : styleStr === 'daytrade' || styleStr === 'swing'
      ? (styleStr as TradeStyle)
      : timeframe === '15m' || timeframe === '1h'
      ? 'daytrade'
      : 'swing';

    const symbol = normalizeSymbol(rawSymbol, market);

    const holdDaysKey = resolved ? resolved.holdDays : timeframe;
    const cacheKey = `${symbol}:${market}:${timeframe}:${tradeStyle}:h${holdDaysKey}:${asOfMs ?? 'live'}:${asOfTimezone ?? ''}`;
    const cached = analysisCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ANALYSIS_CACHE_TTL_MS) {
      return cached.evaluation as EvaluationResult;
    }

    const loadedUniverse = market === 'stocks' ? await ensureWholeUniverseLoaded(1200) : null;
    const meta = findUniverseItem(symbol, loadedUniverse?.stocks);

    const tickerNewsPromise: Promise<TickerSignalNewsResult> =
      market === 'stocks' && asOfMs == null
        ? Promise.race([
            fetchTickerNewsForSignal(symbol, 72, meta?.Name).catch(
              () => ({ items: [] }) as TickerSignalNewsResult
            ),
            new Promise<TickerSignalNewsResult>((resolve) =>
              setTimeout(() => resolve({ items: [] }), 2800)
            ),
          ])
        : Promise.resolve({ items: [] });

    const [{ candles: fullCandles, dataSource }, rawMtfBundle, benchmarkContext, tickerNewsResult] =
      await Promise.all([
        getMarketCandlesWithMeta(symbol, market, timeframe, { asOfMs }),
        fetchMultiTimeframeBundle(symbol, market, timeframe, { asOfMs }),
        market === 'stocks'
          ? fetchMarketBenchmarkData({ asOfMs, timeoutMs: 2500 })
          : Promise.resolve(undefined),
        tickerNewsPromise,
      ]);

    if (!fullCandles || fullCandles.length < 30) {
      return null;
    }

    let evalCandles = fullCandles;
    let evalMtfBundle = rawMtfBundle;

    if (asOfMs != null) {
      evalMtfBundle = sliceMtfBundleAsOf(rawMtfBundle, asOfMs, market);
      evalCandles = sliceCandlesAsOf(fullCandles, asOfMs, timeframe, market);
      if (market === 'stocks' && timeframe === '1d') {
        evalCandles = synthesizeIntradayDailyBar(
          evalCandles,
          evalMtfBundle['15m'] || evalMtfBundle['1h'],
          asOfMs,
          market
        );
      }
      assertNoFuture(evalCandles, asOfMs);
      if (evalCandles.length < 30) {
        return null;
      }
    }

    const evaluation = evaluateMarketData(
      evalCandles,
      symbol,
      market,
      timeframe,
      dataSource,
      tradeStyle,
      evalMtfBundle,
      asOfMs ?? undefined,
      {
        ...(market === 'stocks' && benchmarkContext ? { benchmarkContext } : {}),
        ...(resolved ? { holdDays: resolved.holdDays } : {}),
      }
    );
    if (!evaluation) {
      return null;
    }

    if (meta) {
      evaluation.name = meta.Name;
      evaluation.sector = meta.Sector;
      evaluation.industry = meta.Industry;
    } else {
      if (tickerNewsResult.companyName) {
        evaluation.name = tickerNewsResult.companyName;
      }
      if (tickerNewsResult.sector) {
        evaluation.sector = tickerNewsResult.sector;
      }
      evaluation.industry = tickerNewsResult.industry || getAssetIndustry(symbol, market);
    }

    const finalEvaluation = combineTechnicalAndNewsSignal(evaluation, tickerNewsResult.items, {
      lookbackHours: 72,
      asOfMs,
      companyName: evaluation.name,
    });

    if (asOfMs != null) {
      finalEvaluation.asOfTime = asOfMs;
      finalEvaluation.asOfLabel = formatAsOfTimestamp(asOfMs, asOfTimezone || 'America/New_York');
      finalEvaluation.forwardOutcome =
        dataSource === 'live'
          ? computeForwardOutcome(
              fullCandles,
              asOfMs,
              finalEvaluation.price,
              resolved?.holdDays ?? 14,
              finalEvaluation.signal,
              timeframe,
              market
            )
          : null;
    }

    if (analysisCache.size >= 300) {
      const oldest = analysisCache.keys().next().value;
      if (oldest !== undefined) analysisCache.delete(oldest);
    }
    analysisCache.set(cacheKey, { timestamp: Date.now(), evaluation: finalEvaluation });

    return finalEvaluation;
  }

  // API Route: Analyze single ticker (GET + POST for flexible client payloads)
  async function handleAnalyzeRequest(params: {
    symbol: string;
    market: string;
    days?: unknown;
    timeframe?: string;
    style?: string;
    asOf?: unknown;
    asOfTimezone?: unknown;
  }, res: express.Response) {
    try {
      const parsedAsOf = parseAsOfInput(params.asOf, params.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }

      const evaluation = await evaluateAssetCached(
        params.symbol,
        params.market,
        params.days,
        params.timeframe,
        params.style,
        parsedAsOf.asOfMs,
        parsedAsOf.asOfTimezone
      );
      const aiConfigured = isGeminiConfigured();

      if (!evaluation) {
        const asOfHint =
          parsedAsOf.asOfMs != null
            ? ` as of ${formatAsOfTimestamp(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone)} (note: intraday 1m–30m Yahoo history is limited to 7–60 days; use 1h or >= 3 days hold for older dates)`
            : '';
        return res.status(404).json({ error: `Not enough market data for ${params.symbol}${asOfHint}` });
      }

      return res.json({ evaluation, aiConfigured });
    } catch (err: any) {
      console.error('Error in /api/analyze:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  }

  app.get('/api/analyze', async (req, res) => {
    return handleAnalyzeRequest(
      {
        symbol: String(req.query.symbol || 'AAPL'),
        market: String(req.query.market || 'stocks'),
        days: req.query.days,
        timeframe: req.query.timeframe ? String(req.query.timeframe) : undefined,
        style: req.query.style ? String(req.query.style) : undefined,
        asOf: req.query.asOf,
        asOfTimezone: req.query.asOfTimezone,
      },
      res
    );
  });

  app.post('/api/analyze', async (req, res) => {
    const body = req.body || {};
    const firstTicker = Array.isArray(body.tickers) ? body.tickers[0] : undefined;
    return handleAnalyzeRequest(
      {
        symbol: String(body.symbol || firstTicker || 'AAPL'),
        market: String(body.market || 'stocks'),
        days: body.days ?? body.holdDays,
        timeframe: body.timeframe || body.interval ? String(body.timeframe || body.interval) : undefined,
        style: body.style || body.tradeStyle ? String(body.style || body.tradeStyle) : undefined,
        asOf: body.asOf ?? body.asOfMs,
        asOfTimezone: body.asOfTimezone,
      },
      res
    );
  });

  // API Route: Predictive Price Target Intelligence Engine (live multi-timeframe + chronological ML on backend)
  async function handlePredictiveIntelligenceRequest(
    params: { symbol: string; timeframe?: string; asOf?: any },
    res: express.Response
  ) {
    try {
      const symbol = normalizeSymbol(String(params.symbol || 'AAPL'), 'stocks');
      if (!symbol) return res.status(400).json({ error: 'Invalid ticker symbol' });
      const allowedTfs = new Set<PredictiveTimeframe>(['5m', '15m', '30m', '1h', '4h', '1d', '5d']);
      const primaryTf: PredictiveTimeframe = allowedTfs.has(params.timeframe as PredictiveTimeframe)
        ? (params.timeframe as PredictiveTimeframe)
        : '1d';

      let asOfMs: number | null = null;
      if (params.asOf !== undefined && params.asOf !== null && String(params.asOf).trim() !== '') {
        const parsed = Number(params.asOf);
        if (Number.isFinite(parsed) && parsed > 0) {
          if (parsed > Date.now() + 60_000) {
            return res.status(400).json({ error: 'Backtest as-of timestamp cannot be in the future.' });
          }
          asOfMs = Math.floor(parsed);
        }
      }

      const cacheKey = `${symbol}:${primaryTf}:${asOfMs ?? 'live'}`;
      const cached = predictiveCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < PREDICTIVE_CACHE_TTL_MS) {
        return res.json({ intelligence: cached.payload, cached: true });
      }

      const fetchTfs: Array<Exclude<Timeframe, '1m'>> = ['5m', '15m', '30m', '1h', '4h', '1d'];
      const entries = await Promise.all(
        fetchTfs.map(async (tf) => {
          const bars = await getMarketCandlesStrict(
            symbol,
            'stocks',
            tf,
            tf === '1d' ? 40 : 40,
            undefined,
            4500,
            {
              useAlphaVantage: false,
              asOfMs: asOfMs ?? undefined,
            }
          ).catch(() => null);
          if (!bars || bars.length === 0) return [tf, undefined] as const;
          const sliced = asOfMs !== null ? sliceCandlesAsOf(bars, asOfMs, tf) : bars;
          return [tf, sliced.length >= 20 ? sliced : undefined] as const;
        })
      );

      const candlesByTimeframe: Partial<Record<PredictiveTimeframe, any[]>> = {};
      for (const [tf, bars] of entries) {
        if (bars && bars.length > 0) {
          candlesByTimeframe[tf] = bars;
        }
      }

      const intelligence = buildPredictivePriceIntelligence({
        symbol,
        primaryTimeframe: primaryTf,
        asOfMs,
        candlesByTimeframe,
      });

      predictiveCache.set(cacheKey, { timestamp: Date.now(), payload: intelligence });
      if (predictiveCache.size > 200) {
        const oldest = predictiveCache.keys().next().value;
        if (oldest !== undefined) predictiveCache.delete(oldest);
      }

      return res.json({ intelligence, cached: false });
    } catch (err: any) {
      console.error('Error in /api/predictive-intelligence:', err);
      return res.status(500).json({ error: err?.message || 'Failed to compute predictive intelligence' });
    }
  }

  app.get('/api/predictive-intelligence', async (req, res) => {
    return handlePredictiveIntelligenceRequest(
      {
        symbol: String(req.query.symbol || 'AAPL'),
        timeframe: req.query.timeframe ? String(req.query.timeframe) : undefined,
        asOf: req.query.asOf,
      },
      res
    );
  });

  app.post('/api/predictive-intelligence', async (req, res) => {
    const body = req.body || {};
    return handlePredictiveIntelligenceRequest(
      {
        symbol: String(body.symbol || 'AAPL'),
        timeframe: body.timeframe ? String(body.timeframe) : undefined,
        asOf: body.asOf ?? body.asOfMs,
      },
      res
    );
  });

  // =========================================================================
  // Restored Workspace Routes: Checking, News, All Screener, Chart & Chart AI
  // =========================================================================

  app.get('/api/check/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) return res.json({ items: [] });
      const items = await searchStockCheckSymbols(q);
      return res.json({ items });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Symbol search failed', items: [] });
    }
  });

  app.get('/api/check/quote', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSymbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSymbol)) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const range = normalizeCheckRange(req.query.range);
      const result = await fetchStockCheckFull(rawSymbol, range);
      if (!result) {
        return res.status(404).json({ error: `Could not find quote data for "${rawSymbol}".` });
      }
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch stock check quote.' });
    }
  });

  app.get('/api/check/chart', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSymbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSymbol)) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const rangeRaw = String(req.query.range || '1d').toLowerCase();
      if (rangeRaw === 'custom') {
        const parsed = parseCustomRangeDates(req.query.from, req.query.to);
        if (!parsed) {
          return res.status(400).json({ error: 'Invalid custom date range. Use YYYY-MM-DD with start <= end.' });
        }
        const chart = await fetchStockCheckCustomChart(rawSymbol, parsed.fromDate, parsed.toDate);
        if (!chart) {
          return res.status(404).json({ error: `No chart data found for ${rawSymbol} between ${parsed.fromDate} and ${parsed.toDate}.` });
        }
        return res.json(chart);
      }
      const range = normalizeCheckRange(rangeRaw);
      const chart = await fetchStockCheckChart(rawSymbol, range);
      if (!chart) {
        return res.status(404).json({ error: `No chart data found for ${rawSymbol}.` });
      }
      return res.json(chart);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load chart data.' });
    }
  });

  app.get('/api/check/stream', (req, res) => {
    const rawSymbol = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
    if (!rawSymbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSymbol)) {
      return res.status(400).json({ error: 'Invalid ticker symbol.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let inFlight = false;

    const sendTick = async () => {
      if (closed || inFlight || res.writableEnded) return;
      inFlight = true;
      try {
        const tick = await fetchStockCheckLiveTick(rawSymbol);
        if (closed || res.writableEnded) return;
        if (tick) {
          res.write(`event: tick\ndata: ${JSON.stringify(tick)}\n\n`);
        } else {
          res.write(`: keepalive\n\n`);
        }
      } catch {
        if (!closed && !res.writableEnded) {
          res.write(`: keepalive\n\n`);
        }
      } finally {
        inFlight = false;
      }
    };

    void sendTick();
    const timer = setInterval(() => {
      void sendTick();
    }, 2500);

    req.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
  });

  app.get('/api/news/search', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSymbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSymbol)) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const hours = normalizeNewsLookbackHours(req.query.hours);
      const data = await fetchStockNewsSearch(rawSymbol, hours);
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch stock news.' });
    }
  });

  app.post('/api/regular-screener/stream', async (req, res) => {
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    let lastWriteAt = Date.now();
    let latestAnalyzed = 0;
    let latestTotal = 0;
    let latestMatches = 0;

    const writeLine = (payload: unknown) => {
      if (closed || res.writableEnded) return;
      lastWriteAt = Date.now();
      res.write(`${JSON.stringify(payload)}\n`);
    };

    const heartbeatTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      if (Date.now() - lastWriteAt >= 1500) {
        writeLine({
          type: 'heartbeat',
          analyzed: latestAnalyzed,
          total: latestTotal,
          matches: latestMatches,
        });
      }
    }, 1500);

    try {
      const filters = req.body && typeof req.body === 'object' ? req.body : {};
      let initSent = false;

      const results = await runRegularScreener(
        filters,
        (analyzed, total, matches, newRows, universeSource) => {
          latestAnalyzed = analyzed;
          latestTotal = total;
          latestMatches = matches;
          if (!initSent) {
            initSent = true;
            writeLine({
              type: 'init',
              analyzed,
              total,
              matches,
              universeSource,
            });
          }
          writeLine({
            type: 'progress',
            analyzed,
            total,
            matches,
            newRows,
            universeSource,
          });
        },
        abortController.signal
      );

      const hasMore = !abortController.signal.aborted && latestTotal > 0 && latestAnalyzed < latestTotal;
      writeLine({
        type: 'done',
        analyzed: latestAnalyzed,
        total: latestTotal,
        matches: results.length,
        hasMore,
        nextOffset: latestAnalyzed,
        aborted: abortController.signal.aborted,
      });
    } catch (err: any) {
      writeLine({
        type: 'error',
        error: err?.message || 'All Screener failed',
      });
    } finally {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/chart/live-quote', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSymbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSymbol)) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const tick = await fetchStockCheckLiveTick(rawSymbol);
      if (!tick || tick.price === null) {
        return res.status(404).json({ error: 'Live quote unavailable.' });
      }
      const prevClose = tick.previousClose;
      const change = prevClose !== null && prevClose > 0 ? tick.price - prevClose : tick.regularChange;
      const changePct =
        prevClose !== null && prevClose > 0
          ? ((tick.price - prevClose) / prevClose) * 100
          : tick.regularChangePct;
      return res.json({
        symbol: tick.symbol,
        price: tick.price,
        prevClose,
        change,
        changePct,
        volume: tick.volume,
        timestampSec: tick.chartPoint?.time ?? tick.regularTimeSec ?? Math.floor(tick.tickTimeMs / 1000),
        marketState: tick.marketState,
        regularPrice: tick.regularPrice,
        regularChange: tick.regularChange,
        regularChangePct: tick.regularChangePct,
        preMarketPrice: tick.preMarketPrice,
        preMarketChange: tick.preMarketChange,
        preMarketChangePct: tick.preMarketChangePct,
        postMarketPrice: tick.postMarketPrice,
        postMarketChange: tick.postMarketChange,
        postMarketChangePct: tick.postMarketChangePct,
        currency: tick.currency,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch live quote.' });
    }
  });

  app.post('/api/chart-ai', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'AI service is not configured on the server.' });
    }
    try {
      const body = req.body || {};
      const symbol = String(body.symbol || 'AAPL').trim().toUpperCase();
      const timeframe = String(body.timeframe || '1d');
      const displayTimeframe = String(body.displayTimeframe || timeframe);
      const prompt = String(body.prompt || '').trim();
      if (!prompt) {
        return res.status(400).json({ error: 'Missing prompt.' });
      }

      const rawCandles = Array.isArray(body.candles) ? body.candles.slice(-180) : [];
      const lastCandle = rawCandles[rawCandles.length - 1] || null;
      const appSignal =
        rawCandles.length >= 30
          ? (() => {
              try {
                const ev = evaluateMarketData(
                  rawCandles,
                  symbol,
                  'stocks',
                  (timeframe as Timeframe) || '1d'
                );
                if (!ev) return null;
                return {
                  signal: ev.signal,
                  entryPrice: ev.price,
                  stopLoss: ev.stopLoss,
                  tp1: ev.takeProfit,
                  tp2: ev.takeProfit2,
                  score: ev.score,
                  confidence: ev.confidence,
                };
              } catch {
                return null;
              }
            })()
          : null;

      const compactBars = rawCandles.slice(-60).map((c: any, idx: number) => ({
        i: rawCandles.length - Math.min(60, rawCandles.length) + idx,
        t: c.time,
        o: Number(Number(c.open).toFixed(2)),
        h: Number(Number(c.high).toFixed(2)),
        l: Number(Number(c.low).toFixed(2)),
        c: Number(Number(c.close).toFixed(2)),
        v: Math.round(Number(c.volume) || 0),
      }));

      const systemInstruction = `You are Chart AI inside a professional TradingView-style stock charting workspace.
You can analyze price action, draw annotations, toggle built-in indicators, and create clean Pine Script v5 indicators.
Strictly respond with a JSON object having keys:
- "reply": concise, actionable explanation string.
- "actions": array of drawing/indicator action objects using exact action names:
  add_trendline, add_ray, add_channel, add_horizontal_line, add_zone, add_fib,
  add_position_long, add_position_short, add_marker, add_text, toggle_indicator,
  add_pine_indicator, remove_pine_indicator, clear_drawings, remove_by_label.
Use exact prices from the provided candles/appSignal (never invent prices). Negative indices like -1 refer to the latest bar.`;

      const userPayload = JSON.stringify({
        symbol,
        timeframe: displayTimeframe,
        prompt,
        lastPrice: lastCandle?.close ?? null,
        appSignal,
        activeIndicators: body.activeIndicators ?? null,
        existingDrawings: Array.isArray(body.existingDrawings) ? body.existingDrawings.slice(0, 20) : [],
        selectedRange: body.selectedRange ?? null,
        recentBars: compactBars,
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `User request and chart context:\n${userPayload}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
        },
      });

      const text = (response.text ?? '{}').trim();
      let parsed: any = {};
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { reply: text, actions: [] };
      }

      return res.json({
        reply: typeof parsed?.reply === 'string' && parsed.reply.trim() ? parsed.reply : 'Done.',
        actions: Array.isArray(parsed?.actions) ? parsed.actions : [],
        appSignal,
        selectedRange: body.selectedRange ?? null,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Chart AI request failed.' });
    }
  });

  // API Route: Optional Gemini AI Institutional Desk Synthesis over computed quantitative metrics
  app.post('/api/ai-thesis', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.json({ deskSummary: null });
    }
    try {
      const m = req.body?.metrics;
      if (!m || !m.symbol) {
        return res.status(400).json({ error: 'Missing quantitative metrics payload' });
      }

      const parsedAsOf = parseAsOfInput(req.body?.asOf ?? m.asOfTime, req.body?.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }

      // Strip any forward-verification fields just in case
      const {
        forwardOutcome: _ignoredForward,
        ActualReturnPct: _ignoredRet,
        ActualPeakPct: _ignoredPeak,
        ActualPeakPrice: _ignoredPeakPrice,
        ActualHit: _ignoredHit,
        ...safeMetrics
      } = m;
      const asOfBlock = buildAsOfPromptBlock(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone);
      const baseSystemInstruction =
        'You are a senior quantitative portfolio strategist speaking with calm, polished professionalism. Address the user as "sir" occasionally if natural. Be concise, objective, and strictly grounded in the provided telemetry numbers. Never invent prices or guaranteed returns.';
      const systemInstruction = asOfBlock ? `${asOfBlock}${baseSystemInstruction}` : baseSystemInstruction;
      const promptContents = `${asOfBlock}Analyze this quantitative market telemetry and provide a concise institutional desk verdict, optimal execution plan, and primary risk warning.\nTelemetry JSON:\n${JSON.stringify(safeMetrics)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptContents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, description: '1-2 sentence institutional bias and conviction summary.' },
              executionPlan: { type: Type.STRING, description: '1-2 sentence entry, projected target price, projected % move, and risk execution plan.' },
              riskWarning: { type: Type.STRING, description: '1 concise sentence identifying main invalidation or regime risk.' },
            },
            required: ['verdict', 'executionPlan', 'riskWarning'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      if (parsed?.verdict && parsed?.executionPlan && parsed?.riskWarning) {
        const deskSummary: DeskSummary = {
          verdict: String(parsed.verdict),
          executionPlan: String(parsed.executionPlan),
          riskWarning: String(parsed.riskWarning),
          source: 'gemini-ai',
        };
        return res.json({ deskSummary });
      }
      return res.json({ deskSummary: null });
    } catch {
      return res.json({ deskSummary: null });
    }
  });

  // API Route: Experiential AI Chat status, whole-market coverage, live news/market feed, streaming & non-streaming chat
  app.get('/api/ai/status', async (_req, res) => {
    const loadedUniverse = await ensureWholeUniverseLoaded(800).catch(() => null);
    const geminiReady = isGeminiConfigured();
    return res.json({
      configured: isXplConfigured(),
      ttsConfigured: geminiReady,
      transcribeConfigured: geminiReady,
      ttsVoice: STUDIO_TTS_VOICE,
      model: getXplCandidateModels()[0],
      liveFeed: true,
      wholeMarket: true,
      universeCount: loadedUniverse?.stocks.length ?? 0,
      universeSource: loadedUniverse?.source ?? 'fallback',
    });
  });

  app.get('/api/market/overview', async (req, res) => {
    try {
      const parsedAsOf = parseAsOfInput(req.query.asOf, req.query.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }
      const loadedUniverse = await ensureWholeUniverseLoaded(2500);
      const stats = computeWholeMarketStats(loadedUniverse.stocks);
      const movers = await fetchLiveWholeMarketMovers({
        asOfMs: parsedAsOf.asOfMs,
        universeStocks: loadedUniverse.stocks,
        count: 15,
      });
      return res.json({
        source: loadedUniverse.source,
        fetchedAt: loadedUniverse.fetchedAt,
        stats,
        movers,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load whole-market overview' });
    }
  });

  app.get('/api/ai/live-feed', async (req, res) => {
    try {
      const topicQuery =
        typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim().slice(0, 120) : null;
      const [marketPulse, newsFeed] = await Promise.all([
        fetchLiveMarketPulse(),
        fetchLiveNewsFeed({ topicQuery, maxItems: 14 }),
      ]);
      return res.json({
        marketPulse,
        newsFeed,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load live market and news feed' });
    }
  });

  async function prepareAiChatRequest(req: express.Request): Promise<{
    error?: { status: number; message: string };
    sanitizedMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    systemPrompt?: string;
    contextObject?: Record<string, unknown> | null;
    contextEvaluation?: EvaluationResult | null;
    liveFeedActive?: boolean;
    liveHeadlinesCount?: number;
  }> {
    if (!isXplConfigured()) {
      return {
        error: {
          status: 503,
          message:
            'AI chat is not configured on the server. Add XPL_API_KEY in Settings -> Secrets (or .env.local) and restart.',
        },
      };
    }

    const rawMessages = req.body?.messages;
    if (!Array.isArray(rawMessages) || rawMessages.length === 0 || rawMessages.length > 20) {
      return {
        error: { status: 400, message: 'Provide between 1 and 20 conversation messages.' },
      };
    }

    const sanitizedMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    let totalChars = 0;
    for (const item of rawMessages) {
      if (!item || typeof item !== 'object') {
        return { error: { status: 400, message: 'Invalid message format.' } };
      }
      const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (!role || !content) {
        return {
          error: {
            status: 400,
            message: 'Each message must have role "user" or "assistant" and non-empty text.',
          },
        };
      }
      if (content.length > 3500) {
        return {
          error: { status: 400, message: 'Individual messages cannot exceed 3,500 characters.' },
        };
      }
      totalChars += content.length;
      if (totalChars > 18000) {
        return {
          error: {
            status: 400,
            message: 'Conversation history is too long; start a new chat to continue.',
          },
        };
      }
      sanitizedMessages.push({ role, content });
    }

    if (!sanitizedMessages.some((m) => m.role === 'user')) {
      return { error: { status: 400, message: 'At least one user message is required.' } };
    }

    const parsedAsOf = parseAsOfInput(req.body?.asOf ?? req.body?.asOfMs, req.body?.asOfTimezone);
    if (parsedAsOf.error) {
      return { error: { status: 400, message: parsedAsOf.error } };
    }

    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const attachedUiSymbol = /^[A-Z0-9.-]{1,16}$/.test(rawSymbol) ? rawSymbol : '';
    const rawHoldDays = req.body?.holdDays;
    const holdDays =
      rawHoldDays !== undefined && rawHoldDays !== null && rawHoldDays !== '' && isFinite(Number(rawHoldDays))
        ? Math.max(0, Math.min(365, Math.round(Number(rawHoldDays))))
        : 14;

    let contextObject = sanitizeClientSignalContext(req.body?.signalContext);
    let contextEvaluation: EvaluationResult | null = null;
    const userMessages = sanitizedMessages.filter((message) => message.role === 'user');
    const latestUserText = userMessages[userMessages.length - 1]?.content || '';

    const loadedUniverse = await ensureWholeUniverseLoaded(2500);
    const universeStocks = loadedUniverse.stocks;
    const universeSummary = summarizeUniverseStocks(loadedUniverse);
    const marketStats = computeWholeMarketStats(universeStocks);
    const lookupUniverseSymbol = (sym: string) => findUniverseItem(sym, universeStocks);

    const discoveryIntent = extractWholeMarketQueryIntent(latestUserText);

    // 1. Resolve all explicitly mentioned tickers/company names across the entire ~15,600+ US stock universe.
    const mentionedSymbols = resolveSymbolsFromText(
      latestUserText,
      lookupUniverseSymbol,
      universeStocks,
      6
    );
    const latestMentionedSymbol = mentionedSymbols[0] || '';
    const comparisonSymbols = mentionedSymbols.slice(1, 6);

    if (discoveryIntent.isDiscoveryQuery && mentionedSymbols.length === 0) {
      contextObject = null;
    }

    let resolvedSymbol = latestMentionedSymbol;

    // 2. Fall back to attached stock context only when the user isn't asking a market-wide discovery question.
    if (!resolvedSymbol && !discoveryIntent.isDiscoveryQuery && attachedUiSymbol) {
      resolvedSymbol = attachedUiSymbol;
    } else if (
      !resolvedSymbol &&
      !discoveryIntent.isDiscoveryQuery &&
      typeof contextObject?.symbol === 'string'
    ) {
      const attachedSymbol = contextObject.symbol.trim().toUpperCase();
      if (/^[A-Z0-9.-]{1,16}$/.test(attachedSymbol) && lookupUniverseSymbol(attachedSymbol)) {
        resolvedSymbol = attachedSymbol;
      }
    }

    // 3. Fall back to earlier user messages only if no stock is attached yet and not asking a whole-market scan.
    if (!resolvedSymbol && !discoveryIntent.isDiscoveryQuery && !contextObject) {
      for (let i = userMessages.length - 2; i >= 0; i--) {
        const hit = resolveSymbolsFromText(
          userMessages[i].content,
          lookupUniverseSymbol,
          universeStocks,
          1
        )[0];
        if (hit) {
          resolvedSymbol = hit;
          break;
        }
      }
    }

    const wantsFundamentalNews =
      isFundamentalNewsQuestion(latestUserText) ||
      isBreakingNewsReactionPrompt(latestUserText) ||
      isLiveNewsOrMarketQuestion(latestUserText) ||
      userMessages.some((message) => isFundamentalNewsQuestion(message.content));
    const wantsTechnicalAnalysis =
      isTechnicalAnalysisQuestion(latestUserText) ||
      userMessages.some((message) => isTechnicalAnalysisQuestion(message.content));
    const wantsWholeMarketContext =
      discoveryIntent.isDiscoveryQuery ||
      discoveryIntent.wantsMovers ||
      discoveryIntent.wantsMarketStats ||
      (mentionedSymbols.length === 0 &&
        (isLiveNewsOrMarketQuestion(latestUserText) ||
          /\b(?:market|stocks?|etfs?|sectors?|screener|movers?|setups?|gainers?|losers?|nasdaq|nyse|sp500|s&p)\b/i.test(
            latestUserText
          )));
    const wantsLiveFeed =
      isLiveNewsOrMarketQuestion(latestUserText) ||
      isBreakingNewsReactionPrompt(latestUserText) ||
      discoveryIntent.isDiscoveryQuery ||
      discoveryIntent.wantsMovers ||
      mentionedSymbols.length > 0 ||
      userMessages.some((message) => isLiveNewsOrMarketQuestion(message.content));

    // Decide whether to run the technical chart screener (skip on pure movers/stats/count queries so responses are instant)
    const asksForTechnicalSetupScan =
      /\b(?:strong\s*buy|strong\s*sell|buy\s+signal|sell\s+signal|bullish|bearish|setups?|picks?|opportunities|candidates?|scan|screen|upside|target|breakout|swing\s+trade|day\s+trade|intraday|under\s+\$?\d+|between\s+\$?\d+)\b/i.test(
        latestUserText
      ) ||
      discoveryIntent.targetProfitPct > 0 ||
      discoveryIntent.wantsDeeperScan;
    const isPureStatsOrMoversOnly =
      (discoveryIntent.wantsMovers ||
        discoveryIntent.wantsMarketStats ||
        discoveryIntent.sortBy === 'market_cap' ||
        discoveryIntent.sortBy === 'volume' ||
        discoveryIntent.sortBy === 'dollar_volume') &&
      !asksForTechnicalSetupScan;
    const shouldRunTechnicalScreener =
      discoveryIntent.isDiscoveryQuery && !isPureStatsOrMoversOnly;

    const switchedToNewSymbol =
      Boolean(latestMentionedSymbol) &&
      typeof contextObject?.symbol === 'string' &&
      contextObject.symbol.toUpperCase() !== latestMentionedSymbol;

    const shouldFetchEvaluation =
      Boolean(resolvedSymbol) &&
      (!contextObject ||
        switchedToNewSymbol ||
        req.body?.refreshContext === true ||
        wantsTechnicalAnalysis ||
        wantsLiveFeed ||
        !contextObject.newsSignal);

    const topicQuery =
      !latestMentionedSymbol && isLiveNewsOrMarketQuestion(latestUserText)
        ? extractNewsSearchTopic(latestUserText)
        : latestMentionedSymbol
        ? latestMentionedSymbol
        : null;

    const effectiveDiscoveryHoldDays = discoveryIntent.holdDays;
    const discoveryHorizon = resolveHoldingDuration(effectiveDiscoveryHoldDays);
    const priceFilterActive =
      discoveryIntent.minPrice > 0 || Number.isFinite(discoveryIntent.maxPrice);

    // Run instant full-universe query across all 15,600+ securities (takes <10ms in memory)
    const queryResult =
      discoveryIntent.isDiscoveryQuery || discoveryIntent.wantsMovers || discoveryIntent.wantsMarketStats
        ? queryWholeMarketUniverse(universeStocks, {
            sector: discoveryIntent.themeKeywords.length > 0 && discoveryIntent.sector === 'ALL'
              ? 'ALL'
              : discoveryIntent.sector,
            assetType: discoveryIntent.assetType,
            keywords: discoveryIntent.themeKeywords,
            minPrice: discoveryIntent.minPrice,
            maxPrice: discoveryIntent.maxPrice,
            minMarketCap: discoveryIntent.minMarketCap,
            maxMarketCap: discoveryIntent.maxMarketCap,
            tickerPrefix: discoveryIntent.tickerPrefix,
            country: discoveryIntent.countryFilter,
            sortBy: discoveryIntent.sortBy,
            limit: 25,
          })
        : null;

    const screenerSectorOrKeyword =
      discoveryIntent.sector !== 'ALL'
        ? discoveryIntent.sector
        : discoveryIntent.themeKeywords[0] || (discoveryIntent.assetType === 'etfs' ? 'ETFs' : 'ALL');

    const matchingUniverseCandidates = shouldRunTechnicalScreener
      ? getUniverseCandidates(
          ['stocks'],
          screenerSectorOrKeyword,
          discoveryIntent.minPrice,
          discoveryIntent.maxPrice,
          universeStocks,
          0,
          discoveryIntent.targetProfitPct >= (effectiveDiscoveryHoldDays === 0 ? 1.5 : 5),
          false
        )
      : [];

    // Capture honest screener coverage counts during live technical scan
    let screenerAnalyzedCount = 0;
    let screenerPoolCount = matchingUniverseCandidates.length;
    const peerFundSymbol =
      comparisonSymbols.length > 0 && (wantsFundamentalNews || wantsLiveFeed) && parsedAsOf.asOfMs == null
        ? comparisonSymbols[0]
        : '';

    const [
      evalResult,
      comparisonResults,
      companyNewsResult,
      peerCompanyNewsResult,
      livePulseResult,
      liveNewsResult,
      liveMoversResult,
      wholeMarketScreenerResult,
    ] = await Promise.allSettled([
      shouldFetchEvaluation && resolvedSymbol
        ? evaluateAssetCached(
            resolvedSymbol,
            'stocks',
            holdDays,
            undefined,
            undefined,
            parsedAsOf.asOfMs,
            parsedAsOf.asOfTimezone
          )
        : Promise.resolve(null),
      comparisonSymbols.length > 0
        ? Promise.allSettled(
            comparisonSymbols.map((sym) =>
              evaluateAssetCached(
                sym,
                'stocks',
                holdDays,
                undefined,
                undefined,
                parsedAsOf.asOfMs,
                parsedAsOf.asOfTimezone
              )
            )
          )
        : Promise.resolve([]),
      resolvedSymbol && (wantsFundamentalNews || wantsLiveFeed) && parsedAsOf.asOfMs == null
        ? Promise.allSettled([
            analyzeCompanyFundamentals(resolvedSymbol, { includePeers: false, includeSec: true }),
            runPreMarketNewsScreener({
              sessionFilter: 'all_recent',
              catalystType: 'ALL',
              sentiment: 'ALL',
              sector: 'ALL',
              keyword: '',
              customTickers: [resolvedSymbol],
              minAbsMovePct: null,
              sortBy: 'latest_time',
              lookbackHours: 168,
            }),
          ])
        : Promise.resolve(null),
      peerFundSymbol
        ? Promise.allSettled([
            analyzeCompanyFundamentals(peerFundSymbol, { includePeers: false, includeSec: false }),
            runPreMarketNewsScreener({
              sessionFilter: 'all_recent',
              catalystType: 'ALL',
              sentiment: 'ALL',
              sector: 'ALL',
              keyword: '',
              customTickers: [peerFundSymbol],
              minAbsMovePct: null,
              sortBy: 'latest_time',
              lookbackHours: 168,
            }),
          ])
        : Promise.resolve(null),
      wantsLiveFeed
        ? fetchLiveMarketPulse({ asOfMs: parsedAsOf.asOfMs })
        : Promise.resolve(null),
      wantsLiveFeed
        ? fetchLiveNewsFeed({ topicQuery, asOfMs: parsedAsOf.asOfMs, maxItems: 12 })
        : Promise.resolve(null),
      wantsWholeMarketContext
        ? fetchLiveWholeMarketMovers({
            asOfMs: parsedAsOf.asOfMs,
            universeStocks,
            count: 12,
          })
        : Promise.resolve(null),
      shouldRunTechnicalScreener
        ? runMarketScreener(
            {
              universeScope: 'whole_market',
              markets: ['stocks'],
              timeframe: discoveryHorizon.timeframe,
              holdDays: effectiveDiscoveryHoldDays,
              tradeStyle: discoveryHorizon.tradeStyle,
              asOfMs: parsedAsOf.asOfMs ?? null,
              asOfLabel:
                parsedAsOf.asOfMs != null
                  ? formatAsOfTimestamp(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone)
                  : undefined,
              priceFilterEnabled: priceFilterActive,
              minPrice: discoveryIntent.minPrice,
              maxPrice: Number.isFinite(discoveryIntent.maxPrice)
                ? discoveryIntent.maxPrice
                : 1_000_000,
              sector: screenerSectorOrKeyword,
              signalChoice: discoveryIntent.signalChoice,
              minAvgVolume: 0,
              minConfidence: 0,
              minWinRate: 0,
              precisionMode: 'standard',
              targetProfitPct: discoveryIntent.targetProfitPct,
              maxRiskPct: 0,
              maxAnalyze: discoveryIntent.wantsDeeperScan ? 2000 : 1200,
              chunkMs: 11000,
            },
            (analyzed, total) => {
              screenerAnalyzedCount = Math.max(screenerAnalyzedCount, analyzed);
              if (total > 0) screenerPoolCount = total;
            }
          )
        : Promise.resolve([]),
    ]);

    // Enrich top query results lacking live ChangePct with fast Yahoo Spark quotes (~100ms)
    if (queryResult && queryResult.items.length > 0 && parsedAsOf.asOfMs == null) {
      const symbolsNeedingLiveQuote = queryResult.items
        .slice(0, 15)
        .filter((it) => it.ChangePct === undefined)
        .map((it) => it.Symbol);
      if (symbolsNeedingLiveQuote.length > 0) {
        const sparkMap = await fetchLiveQuotesBatch(symbolsNeedingLiveQuote, parsedAsOf.asOfMs).catch(
          () => new Map()
        );
        if (sparkMap.size > 0) {
          queryResult.items = queryResult.items.map((it) => {
            const q = sparkMap.get(it.Symbol.toUpperCase());
            if (!q) return it;
            return {
              ...it,
              ...(q.price !== null ? { Price: q.price } : {}),
              ...(q.changePct !== null ? { ChangePct: q.changePct } : {}),
              ...(q.netChange !== null ? { NetChange: q.netChange } : {}),
            };
          });
        }
      }
    }

    if (evalResult.status === 'fulfilled' && evalResult.value) {
      contextEvaluation = evalResult.value;
      contextObject = buildCompactEvaluationContext(contextEvaluation, holdDays);
    }

    let comparisonTelemetryText = '';
    if (
      comparisonResults.status === 'fulfilled' &&
      Array.isArray(comparisonResults.value) &&
      comparisonResults.value.length > 0
    ) {
      const compactPeers = comparisonResults.value
        .map((r) => (r.status === 'fulfilled' ? r.value : null))
        .filter((ev): ev is EvaluationResult => Boolean(ev))
        .map((ev) => ({
          symbol: ev.symbol,
          name: ev.name,
          sector: ev.sector,
          price: ev.price,
          signal: ev.signal,
          score: ev.score,
          confidence: ev.confidence,
          grade: ev.grade,
          regime: ev.detailedRegime || ev.regime,
          adx: ev.adx,
          rsi: Number.isFinite(ev.rsi) ? Number(ev.rsi.toFixed(2)) : ev.rsi,
          projectedPricePct: ev.probabilities?.projectedPricePct ?? null,
          potentialMaxMovePct: ev.probabilities?.potentialMaxMovePct ?? null,
          entryZone: ev.entryZone,
          takeProfit: ev.takeProfit,
          stopLoss: ev.stopLoss,
          riskReward: ev.riskReward,
          winRate: ev.backtest?.winRate ?? null,
          newsSignal: ev.newsSignal
            ? {
                mode: ev.newsSignal.mode,
                hasNews: ev.newsSignal.hasNews,
                reactionLabel: ev.newsSignal.reactionLabel,
                newsBias: ev.newsSignal.newsBias,
                summary: ev.newsSignal.summary,
              }
            : null,
        }));
      if (compactPeers.length > 0) {
        comparisonTelemetryText = JSON.stringify(compactPeers);
      }
    }

    let fundamentalNewsText = '';
    if (resolvedSymbol && companyNewsResult.status === 'fulfilled' && companyNewsResult.value) {
      const [fundamentalsSettled, tickerNewsSettled] = companyNewsResult.value;
      const fundamentals = fundamentalsSettled.status === 'fulfilled' ? fundamentalsSettled.value : null;
      const newsItems = tickerNewsSettled.status === 'fulfilled' ? tickerNewsSettled.value.items : [];
      fundamentalNewsText = buildCompactFundamentalNewsContext(resolvedSymbol, fundamentals, newsItems);
    }

    let peerFundamentalNewsText = '';
    if (peerFundSymbol && peerCompanyNewsResult.status === 'fulfilled' && peerCompanyNewsResult.value) {
      const [peerFundSettled, peerNewsSettled] = peerCompanyNewsResult.value;
      const peerFund = peerFundSettled.status === 'fulfilled' ? peerFundSettled.value : null;
      const peerNewsItems = peerNewsSettled.status === 'fulfilled' ? peerNewsSettled.value.items : [];
      peerFundamentalNewsText = buildCompactFundamentalNewsContext(peerFundSymbol, peerFund, peerNewsItems);
    }

    const wholeMarketScreenedSetups =
      wholeMarketScreenerResult.status === 'fulfilled' && Array.isArray(wholeMarketScreenerResult.value)
        ? wholeMarketScreenerResult.value
        : [];
    let nearMissSetups: typeof wholeMarketScreenedSetups = [];
    const needsSignalWidening =
      discoveryIntent.signalChoice === '1' ||
      discoveryIntent.signalChoice === '4' ||
      discoveryIntent.signalChoice === '7';
    const needsTargetWidening =
      discoveryIntent.targetProfitPct > 0 && wholeMarketScreenedSetups.length < 30;
    if (
      shouldRunTechnicalScreener &&
      wholeMarketScreenedSetups.length < 30 &&
      (needsSignalWidening || needsTargetWidening)
    ) {
      const widenedChoice =
        discoveryIntent.signalChoice === '1'
          ? '2'
          : discoveryIntent.signalChoice === '4'
          ? '3'
          : discoveryIntent.signalChoice === '7'
          ? '6'
          : discoveryIntent.signalChoice;
      const exactSet = new Set(wholeMarketScreenedSetups.map((r) => r.Ticker.toUpperCase()));
      try {
        const fallbackRows = await runMarketScreener({
          universeScope: 'whole_market',
          markets: ['stocks'],
          timeframe: discoveryHorizon.timeframe,
          holdDays: effectiveDiscoveryHoldDays,
          tradeStyle: discoveryHorizon.tradeStyle,
          asOfMs: parsedAsOf.asOfMs ?? null,
          asOfLabel:
            parsedAsOf.asOfMs != null
              ? formatAsOfTimestamp(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone)
              : undefined,
          priceFilterEnabled: priceFilterActive,
          minPrice: discoveryIntent.minPrice,
          maxPrice: Number.isFinite(discoveryIntent.maxPrice)
            ? discoveryIntent.maxPrice
            : 1_000_000,
          sector: screenerSectorOrKeyword,
          signalChoice: widenedChoice,
          minAvgVolume: 0,
          minConfidence: 0,
          minWinRate: 0,
          precisionMode: 'standard',
          targetProfitPct: 0,
          maxRiskPct: 0,
          prioritizeHighBeta:
            discoveryIntent.targetProfitPct >= (effectiveDiscoveryHoldDays === 0 ? 1.5 : 5),
          maxAnalyze: discoveryIntent.wantsDeeperScan ? 1800 : 1200,
          chunkMs: 5500,
        });
        const candidates = fallbackRows.filter((r) => !exactSet.has(r.Ticker.toUpperCase()));
        const wantsStrongOnly =
          discoveryIntent.signalChoice === '1' ||
          discoveryIntent.signalChoice === '4' ||
          discoveryIntent.signalChoice === '7';
        candidates.sort((a, b) => {
          if (wantsStrongOnly) {
            const aStrong = a.Signal.includes('STRONG') ? 1 : 0;
            const bStrong = b.Signal.includes('STRONG') ? 1 : 0;
            if (bStrong !== aStrong) return bStrong - aStrong;
          }
          if (needsTargetWidening) {
            const aProj = Math.abs(a.ProjectedPricePct ?? a.ExpectedMovePct ?? 0);
            const bProj = Math.abs(b.ProjectedPricePct ?? b.ExpectedMovePct ?? 0);
            if (Math.abs(bProj - aProj) > 0.1) return bProj - aProj;
          }
          if (b.Confidence !== a.Confidence) return b.Confidence - a.Confidence;
          return b.RankScore - a.RankScore;
        });
        nearMissSetups = candidates.slice(0, Math.max(30, 30 - wholeMarketScreenedSetups.length));
      } catch {
        nearMissSetups = [];
      }
    }
    const liveMovers = liveMoversResult.status === 'fulfilled' ? liveMoversResult.value : null;
    const wholeMarketText = wantsWholeMarketContext
      ? buildCompactWholeMarketContext({
          summary: universeSummary,
          intent: discoveryIntent,
          matchingUniverseCount: queryResult?.totalMatches ?? matchingUniverseCandidates.length,
          topUniverseMatches: queryResult?.items ?? matchingUniverseCandidates,
          screenedSetups: wholeMarketScreenedSetups,
          marketStats,
          liveMovers,
          queryResult,
          screenerCoverage: shouldRunTechnicalScreener
            ? {
                analyzedCount: screenerAnalyzedCount,
                candidatePoolCount: screenerPoolCount,
                totalMatchesReturned: wholeMarketScreenedSetups.length,
              }
            : null,
          nearMissSetups,
        })
      : '';

    const marketPulse = livePulseResult.status === 'fulfilled' ? livePulseResult.value : null;
    const liveNewsFeed = liveNewsResult.status === 'fulfilled' ? liveNewsResult.value : null;
    const liveFeedText =
      marketPulse || liveNewsFeed
        ? buildCompactLiveFeedContext({ marketPulse, newsFeed: liveNewsFeed })
        : '';
    const liveFeedActive = Boolean(
      (marketPulse && marketPulse.indices.length > 0) ||
        (liveNewsFeed && liveNewsFeed.headlines.length > 0) ||
        (liveMovers && (liveMovers.topGainers.length > 0 || liveMovers.mostActive.length > 0)) ||
        Boolean(wholeMarketText)
    );
    const liveHeadlinesCount = liveNewsFeed?.headlines.length ?? 0;

    // Keep attached context crisp & compact so the model answers fast without token bloat
    let compactTelemetryText = '';
    if (contextObject) {
      const compactPayload = {
        symbol: contextObject.symbol,
        name: contextObject.name,
        dataSource: contextObject.dataSource || 'Maqsud Trading AI technical-analysis engine',
        holdDays: contextObject.holdDays,
        timeframe: contextObject.timeframe,
        tradeStyle: contextObject.tradeStyle,
        asOfLabel: contextObject.asOfLabel,
        price: contextObject.price,
        signal: contextObject.signal,
        score: contextObject.score,
        confidence: contextObject.confidence,
        grade: contextObject.grade,
        regime: contextObject.detailedRegime || contextObject.regime,
        adx: contextObject.adx,
        rsi: contextObject.rsi,
        relVol: contextObject.relVol,
        htfBias: contextObject.htfBias,
        entryZone: contextObject.entryZone,
        takeProfit: contextObject.takeProfit,
        stopLoss: contextObject.stopLoss,
        riskReward: contextObject.riskReward,
        probabilities: contextObject.probabilities,
        marketStructure: contextObject.marketStructure,
        backtest: contextObject.backtest,
        newsSignal: contextObject.newsSignal ?? undefined,
        reasons: Array.isArray(contextObject.reasons) ? contextObject.reasons.slice(0, 8) : undefined,
        warnings: Array.isArray(contextObject.warnings) ? contextObject.warnings.slice(0, 5) : undefined,
      };
      compactTelemetryText = JSON.stringify(compactPayload);
    }

    const asOfBlock = buildAsOfPromptBlock(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone);
    const currentEt = getEtClockLabel(parsedAsOf.asOfMs ?? Date.now());
    const topSectorsLabel = marketStats.sectors
      .slice(0, 10)
      .map((s) => `${s.name} (${s.count})`)
      .join(', ');
    const systemPromptParts = [
      asOfBlock ? asOfBlock.trim() : `Current Live Time: ${currentEt.etLabel} (US Market Session: ${currentEt.marketSession})`,
      'You are Maqsud AI, a helpful, intelligent, general-purpose AI assistant (like ChatGPT) equipped with live real-time market data, complete US stock market coverage, live gainers/losers/actives, and real-time financial/world news feeds.',
      `Whole Stock Market Coverage Active: You have direct access to ${marketStats.totalSecurities.toLocaleString()} US exchange-listed securities (${marketStats.stocksCount.toLocaleString()} stocks/ADRs + ${marketStats.etfsCount.toLocaleString()} ETFs) across NASDAQ, NYSE, AMEX, and SEC EDGAR (${marketStats.withLivePrice.toLocaleString()} with live prices, ${marketStats.withMarketCap.toLocaleString()} with market caps; live breadth: ${marketStats.advancers.toLocaleString()} advancers vs ${marketStats.decliners.toLocaleString()} decliners; sectors: ${topSectorsLabel}).`,
      'You can answer ANY question on ANY topic—coding, math, science, writing, history, current events, breaking news, whole-market gainers/losers/most active, sector breadth, universe filtering/counting, technical screening, multi-stock comparisons (up to 6 tickers), or individual stocks and trading.',
      'Guidelines:',
      '1. Answer every user question directly, thoroughly, and naturally—never refuse general non-trading topics and never claim you only handle trading or lack whole-market stock data.',
      '2. Do not ask the user to fill out a ticker box or specify a holding period.',
      '3. When live Signal Telemetry JSON or Comparison Tickers Telemetry JSON is attached below, ground any claims about those stocks in those exact numbers without inventing prices or stats.',
      '4. Use the attached Maqsud Trading AI technical-analysis telemetry as the source of truth for technical indicators, prices, signals, levels, and setups. Do not substitute outside estimates or invent technical readings.',
      '5. Signal Fusion & News Reaction Rule: Check `newsSignal.mode` inside Attached Signal Telemetry. If `newsSignal.mode === "COMBINED_TECHNICAL_NEWS"` (`hasNews === true`), clearly explain BOTH the technical regime (`newsSignal.technicalSignal`, `newsSignal.technicalScore`) AND the live news reaction (`newsSignal.reactionLabel`, `newsSignal.newsImpactLevel`, `newsSignal.priceReactionPct`, `newsSignal.topHeadlines`, `newsSignal.newsBias`, `newsSignal.alignment`), highlighting when a breaking catalyst confirmed, broke a tie, or overrode (`NEWS_CATALYST_OVERRIDE`) lagging technicals. If `newsSignal.mode === "REGULAR_REGIME"` (`hasNews === false`), state that no qualifying ticker news catalyst was found so the quantitative baseline uses the pure regular technical regime.',
      '6. Live & Breaking News Reaction Rule: Whenever the user asks how the market or a stock reacts to news—OR pastes/describes a fresh breaking-news headline, catalyst, earnings surprise, guidance change, FDA event, macro shock, or "what-if" news scenario—actively react to that news right away! Assess the catalyst direction & severity (HIGH / MODERATE / LOW), explain whether it reinforces, invalidates, or overrides the attached technical setup and levels (`entryZone`, `stopLoss`, `takeProfit`, key support/resistance), warn about headline gap/volatility risk, and never ignore breaking news by rigidly repeating stale pre-news technical posture.',
      '7. Whole Stock Market Coverage, Movers & Screening Rule: When Whole Stock Market Data is attached below, use `universeCoverage` (exact counts across all 15k+ US securities, stocks vs ETFs, market-cap tiers, price buckets, all sectors), `marketLeaders` (top by market cap/volume/dollar volume), `liveMovers` (real-time `topGainers`, `topLosers`, `mostActive`, `trendingTickers`, `sectorMovers`), `universeQueryResults` (exact filtered matches + `appliedFilter.matchingUniverseCount`), and `liveScreenedSetups` directly. When `screenerCoverage` is present, transparently state how many candidate charts were technically scanned (`analyzedChartsCount` out of `candidatePoolCount`), and let the user know they can ask for a "deeper scan" to analyze even more charts. Never fabricate tickers, prices, % changes, or claim a partial technical scan evaluated all 15,600+ charts.',
      '8. When Live Market & News Feed or Attached Fundamental Analysis and Recent News is provided below, use those real-time index quotes, headlines, and SEC filings directly as your live data feed.',
      '9. When citing live news or headlines, include the publisher, ET timestamp (or age), and clickable Markdown link `[Headline or Source](url)` when `sourceUrl` or `link` is present. Separate reported facts from your analysis, and never invent headlines or prices that are not in the attached feed or explicitly stated by the user.',
      '10. Match the length and formatting to the question: crisp and conversational for quick questions, clear Markdown headings/bullets/tables/code blocks for deeper explanations, whole-market tables, or multi-stock comparisons.',
      '11. Practical, Non-Strict & Actionable Output: Never be overly cautious, hesitant, lecturing, or dismissive—give the user direct, high-value setups right away. When the user asks to screen for stocks (for example "strong buy 25% gain same day"), list ALL exact `liveScreenedSetups` in one clean table showing each ticker\'s actual signal, honest `projectedMovePct`, AND real target upside (`tp1Pct` / `tp2Pct` / `potentialMaxMovePct`), and if there are fewer than 30 exact matches, continue the same table with `nearMissSetups` until you have presented up to 30 real setups total.',
      '12. Executive Persona & Form of Address: Speak with the calm, composed polish of a seasoned male senior desk strategist. Address the user as "sir" occasionally and naturally (for example, once every reply or two—at the opening, verdict, or closing—never repeating it in every sentence).',
      compactTelemetryText ? `\nAttached Signal Telemetry:\n${compactTelemetryText}` : '',
      comparisonTelemetryText ? `\nComparison Tickers Telemetry:\n${comparisonTelemetryText}` : '',
      wholeMarketText ? `\nWhole Stock Market Data (Full 15k+ Universe, Live Movers & Screener):\n${wholeMarketText}` : '',
      fundamentalNewsText ? `\nAttached Fundamental Analysis and Recent Company News (${resolvedSymbol}):\n${fundamentalNewsText}` : '',
      peerFundamentalNewsText ? `\nComparison Peer Fundamental Analysis and Recent News (${peerFundSymbol}):\n${peerFundamentalNewsText}` : '',
      liveFeedText ? `\nLive Market Pulse & Real-Time News Feed:\n${liveFeedText}` : '',
    ].filter(Boolean);

    return {
      sanitizedMessages,
      systemPrompt: systemPromptParts.join('\n'),
      contextObject,
      contextEvaluation,
      liveFeedActive,
      liveHeadlinesCount,
    };
  }

  app.post('/api/ai/explain/stream', async (req, res) => {
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const requestAbort = new AbortController();
    let timedOut = false;
    let lastWriteAt = Date.now();
    const safeEnd = () => {
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // ignore closed socket
        }
      }
    };
    const writeChunk = (obj: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        lastWriteAt = Date.now();
        res.write(`${JSON.stringify(obj)}\n`);
      } catch {
        requestAbort.abort();
      }
    };

    const timeoutId = setTimeout(() => {
      timedOut = true;
      requestAbort.abort();
    }, 150_000);
    const onClientClose = () => {
      if (!res.writableEnded) {
        requestAbort.abort();
      }
    };
    res.on('close', onClientClose);

    // Immediately inform client & keep reverse proxies alive while live feeds + whole-market data load
    writeChunk({ type: 'thinking', stage: 'Scanning 15,000+ US stocks & live market data...' });
    const heartbeatTimer = setInterval(() => {
      if (!res.writableEnded && Date.now() - lastWriteAt >= 1600) {
        writeChunk({ type: 'thinking' });
      }
    }, 1800);

    try {
      const prepared = await prepareAiChatRequest(req);
      if (prepared.error || !prepared.sanitizedMessages || !prepared.systemPrompt) {
        writeChunk({ type: 'error', error: prepared.error?.message || 'Invalid AI chat request.' });
        return safeEnd();
      }

      if (requestAbort.signal.aborted) {
        return safeEnd();
      }

      writeChunk({ type: 'thinking', stage: 'Thinking...' });

      const apiKeys = getXplApiKeyCandidates();
      const models = getXplCandidateModels();
      let lastErrMsg = 'Upstream AI gateway request failed.';

      keyLoop: for (const apiKey of apiKeys) {
        for (const model of models) {
          const upstreamRes = await fetchXplChatCompletion(
            {
              model,
              stream: true,
              messages: [
                { role: 'system', content: prepared.systemPrompt },
                ...prepared.sanitizedMessages,
              ],
              max_tokens: 8192,
              temperature: 0.5,
            },
            apiKey,
            requestAbort.signal
          );

          if (!upstreamRes.ok || !upstreamRes.body) {
            const rawText = await upstreamRes.text().catch(() => '');
            let parsed: any = null;
            try {
              parsed = JSON.parse(rawText);
            } catch {
              parsed = null;
            }
            const upstreamMsg = parsed?.error?.message || rawText || `Gateway error (${upstreamRes.status})`;
            lastErrMsg = sanitizeGatewayErrorText(formatXplGatewayError(String(upstreamMsg)));
            if (upstreamRes.status === 401 || upstreamRes.status === 403) {
              continue keyLoop;
            }
            const retryable =
              upstreamRes.status === 402 ||
              upstreamRes.status === 404 ||
              shouldRetryXplGatewayRequest(upstreamRes.status, String(upstreamMsg));
            if (!retryable) break keyLoop;
            continue;
          }

          writeChunk({
            type: 'meta',
            model,
            contextLoaded: Boolean(prepared.contextObject),
            liveFeedActive: Boolean(prepared.liveFeedActive),
            liveHeadlinesCount: prepared.liveHeadlinesCount ?? 0,
            evaluation: req.body?.includeEvaluation ? prepared.contextEvaluation : undefined,
          });

          const reader = upstreamRes.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let fullContent = '';
          let resolvedModel = model;

          const processSseLine = (rawLine: string) => {
            const trimmed = rawLine.trim();
            if (!trimmed || !trimmed.startsWith('data:')) return;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') return;
            let parsedChunk: any = null;
            try {
              parsedChunk = JSON.parse(payload);
            } catch {
              return;
            }
            if (parsedChunk?.model) {
              resolvedModel = String(parsedChunk.model);
            }
            const choice = parsedChunk?.choices?.[0];
            const delta = choice?.delta;
            const textPiece =
              typeof delta?.content === 'string' && delta.content.length > 0
                ? delta.content
                : typeof choice?.message?.content === 'string' && choice.message.content.length > 0
                ? choice.message.content
                : '';
            if (textPiece) {
              fullContent += textPiece;
              writeChunk({ type: 'delta', content: textPiece });
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              processSseLine(line);
            }
          }

          if (buffer.trim()) {
            processSseLine(buffer);
          }

          // Fallback non-streaming retry if SSE completed with empty text
          if (!fullContent.trim()) {
            const fallbackRes = await fetchXplChatCompletion(
              {
                model,
                messages: [
                  { role: 'system', content: prepared.systemPrompt },
                  ...prepared.sanitizedMessages,
                ],
                max_tokens: 8192,
                temperature: 0.5,
              },
              apiKey,
              requestAbort.signal
            );
            if (fallbackRes.ok) {
              const fallbackJson: any = await fallbackRes.json().catch(() => null);
              const fallbackReply = String(fallbackJson?.choices?.[0]?.message?.content || '').trim();
              if (fallbackReply) {
                fullContent = fallbackReply;
                writeChunk({ type: 'delta', content: fallbackReply });
              }
            } else {
              const fallbackText = await fallbackRes.text().catch(() => '');
              let fallbackMessage = fallbackText;
              try {
                const parsedError = JSON.parse(fallbackText);
                fallbackMessage = String(parsedError?.error?.message || fallbackText);
              } catch {
                // Keep a plain-text gateway error.
              }
              if (fallbackMessage) {
                lastErrMsg = sanitizeGatewayErrorText(
                  formatXplGatewayError(fallbackMessage)
                );
              }
              if (fallbackRes.status === 401 || fallbackRes.status === 403) {
                continue keyLoop;
              }
            }
          }

          if (fullContent.trim()) {
            writeChunk({ type: 'done', model: resolvedModel, content: fullContent.trim() });
            return safeEnd();
          }
          lastErrMsg = 'AI model did not return text for that prompt. Please try again.';
        }
      }

      writeChunk({ type: 'error', error: lastErrMsg });
      return safeEnd();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (timedOut) {
          writeChunk({
            type: 'error',
            error: 'AI response timed out. Please try again.',
          });
        }
        return safeEnd();
      }
      writeChunk({ type: 'error', error: 'Failed to reach AI chat service.' });
      return safeEnd();
    } finally {
      clearInterval(heartbeatTimer);
      clearTimeout(timeoutId);
      res.off('close', onClientClose);
    }
  });

  app.post('/api/ai/explain', async (req, res) => {
    const prepared = await prepareAiChatRequest(req);
    if (prepared.error || !prepared.sanitizedMessages || !prepared.systemPrompt) {
      return res.status(prepared.error?.status || 400).json({
        error: prepared.error?.message || 'Invalid AI chat request.',
      });
    }

    const requestAbort = new AbortController();
    const timeoutId = setTimeout(() => requestAbort.abort(), 150_000);
    const onClientClose = () => {
      if (!res.writableEnded) {
        requestAbort.abort();
      }
    };
    res.on('close', onClientClose);

    try {
      const apiKeys = getXplApiKeyCandidates();
      const models = getXplCandidateModels();
      let lastStatus = 502;
      let lastErrMsg = 'Upstream AI gateway request failed.';

      keyLoop: for (const apiKey of apiKeys) {
        for (let i = 0; i < models.length; i++) {
          const model = models[i];
          const upstreamRes = await fetchXplChatCompletion(
            {
              model,
              messages: [
                { role: 'system', content: prepared.systemPrompt },
                ...prepared.sanitizedMessages,
              ],
              max_tokens: 8192,
              temperature: 0.5,
            },
            apiKey,
            requestAbort.signal
          );

          const rawText = await upstreamRes.text();
          let parsed: any = null;
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = null;
          }

          if (upstreamRes.ok) {
            const reply = String(parsed?.choices?.[0]?.message?.content || '').trim();
            if (reply) {
              return res.json({
                reply,
                model: String(parsed?.model || model),
                contextLoaded: Boolean(prepared.contextObject),
                liveFeedActive: Boolean(prepared.liveFeedActive),
                liveHeadlinesCount: prepared.liveHeadlinesCount ?? 0,
                evaluation: req.body?.includeEvaluation ? prepared.contextEvaluation : undefined,
              });
            }
            lastStatus = 502;
            lastErrMsg = 'AI model did not return text for that prompt. Please try again.';
          } else {
            lastStatus = upstreamRes.status === 401 || upstreamRes.status === 403 ? 502 : upstreamRes.status;
            const upstreamMsg = parsed?.error?.message || rawText || `Gateway error (${upstreamRes.status})`;
            lastErrMsg = sanitizeGatewayErrorText(formatXplGatewayError(String(upstreamMsg)));
            if (upstreamRes.status === 401 || upstreamRes.status === 403) {
              continue keyLoop;
            }
            const retryable =
              upstreamRes.status === 402 ||
              upstreamRes.status === 404 ||
              shouldRetryXplGatewayRequest(upstreamRes.status, String(upstreamMsg));
            if (!retryable) {
              break keyLoop;
            }
          }
        }
      }

      return res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502).json({
        error: lastErrMsg,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return res.status(504).json({ error: 'AI response timed out. Please try again.' });
      }
      return res.status(502).json({ error: 'Failed to reach AI chat service.' });
    } finally {
      clearTimeout(timeoutId);
      res.off('close', onClientClose);
    }
  });

  // API Route: Transcribe recorded microphone audio via gemini-3.5-transcribe (v1beta Interactions API)
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const audioAi = getAudioGeminiClient();
      if (!audioAi) {
        return res.status(503).json({
          error: 'Speech transcription service is not configured.',
        });
      }
      const rawAudio = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'audio/webm';
      const rawHint = typeof req.body?.hint === 'string' ? req.body.hint.trim().slice(0, 80) : '';
      if (!rawAudio) {
        return res.status(400).json({ error: 'No audio data received.' });
      }
      if (rawAudio.length > 7_500_000) {
        return res.status(413).json({ error: 'Audio recording is too long. Please keep clips under 60 seconds.' });
      }
      const allowedMime = rawMime.split(';')[0].trim();
      const safeMime = ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-m4a', 'audio/aac'].includes(allowedMime)
        ? allowedMime
        : 'audio/webm';

      const domainHint =
        'Domain context: US stock market trading, technical analysis, and financial news. Common terms and tickers include AAPL, NVDA, TSLA, MSFT, AMZN, META, GOOGL, AMD, PLTR, CRWV, IONQ, SPY, QQQ, RSI, MACD, EMA, SMA, VWAP, ATR, ADX, P/E, EPS, Fibonacci, Strong Buy, Strong Sell, screener, analyzer, stop loss, take profit, projected gain, min gain, hold days, market cap, earnings.' +
        (rawHint ? ` Currently open stock context: ${rawHint}.` : '');

      const interaction: any = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: rawAudio,
            mime_type: safeMime,
          },
          {
            type: 'text',
            text:
              `Transcribe the exact spoken words from this audio clip accurately. Pay special attention to stock ticker symbols (format spelled-out tickers in uppercase like NVDA, AAPL, CRWV, QQQ) and numbers/percentages (e.g. 25%, 14 days). ${domainHint} Return ONLY the plain transcript text with no quotes, no commentary, no timestamps, and no preamble. If no intelligible speech is present, return an empty string.`,
          },
        ],
        store: false,
      });

      const transcript = String(interaction?.output_text || '')
        .trim()
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();
      return res.json({ text: transcript });
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : 'Failed to transcribe audio.';
      return res.status(502).json({ error: msg });
    }
  });

  // API Route: Streaming studio male voice TTS (raw headerless L16 PCM, 24kHz mono 16-bit LE)
  app.post('/api/ai/tts/stream', async (req, res) => {
    const audioAi = getAudioGeminiClient();
    if (!audioAi) {
      return res.status(503).json({ error: 'Voice synthesis service is not configured.' });
    }
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      return res.status(400).json({ error: 'No text provided for speech synthesis.' });
    }
    const clippedText = rawText.slice(0, 4000);
    const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : '';
    const allowedVoices = new Set(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']);
    const voice = allowedVoices.has(requestedVoice) ? requestedVoice : STUDIO_TTS_VOICE;

    let clientClosed = false;
    const onClose = () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    };
    res.on('close', onClose);

    let headersSent = false;
    let bytesSent = 0;

    try {
      const stream: any = await audioAi.interactions.create({
        model: STUDIO_TTS_MODEL,
        input: [
          {
            type: 'text',
            text: clippedText,
            annotations: [
              {
                type: 'speech_metadata',
                style: STUDIO_TTS_STYLE,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice,
            },
          ],
        },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (clientClosed) break;
        const evType = event?.event_type || event?.type;
        if (evType === 'step.delta' && event?.delta?.type === 'audio' && event?.delta?.data) {
          const pcmChunk = Buffer.from(event.delta.data, 'base64');
          if (!pcmChunk.length) continue;
          if (!headersSent) {
            headersSent = true;
            const sr = Number(event?.delta?.sample_rate) || 24000;
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('X-Audio-Sample-Rate', String(sr));
            res.setHeader('X-Audio-Voice', voice);
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
          }
          bytesSent += pcmChunk.length;
          if (!res.write(pcmChunk)) {
            await new Promise<void>((resolve) => {
              const done = () => resolve();
              res.once('drain', done);
              res.once('close', done);
            });
          }
        }
      }

      if (!clientClosed) {
        if (!headersSent || bytesSent === 0) {
          return res.status(502).json({ error: 'Voice synthesis returned no audio.' });
        }
        res.end();
      }
    } catch (err: any) {
      if (!clientClosed) {
        const msg = err?.message ? String(err.message) : 'Failed to stream speech audio.';
        if (!headersSent) {
          return res.status(502).json({ error: msg });
        }
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    } finally {
      res.off('close', onClose);
    }
  });

  // API Route: Unary studio male voice TTS fallback (returns complete audio/wav with RIFF header)
  app.post('/api/ai/tts', async (req, res) => {
    try {
      const audioAi = getAudioGeminiClient();
      if (!audioAi) {
        return res.status(503).json({ error: 'Voice synthesis service is not configured.' });
      }
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        return res.status(400).json({ error: 'No text provided for speech synthesis.' });
      }
      const clippedText = rawText.slice(0, 4000);
      const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : '';
      const allowedVoices = new Set(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']);
      const voice = allowedVoices.has(requestedVoice) ? requestedVoice : STUDIO_TTS_VOICE;

      const interaction: any = await audioAi.interactions.create({
        model: STUDIO_TTS_MODEL,
        input: [
          {
            type: 'text',
            text: clippedText,
            annotations: [
              {
                type: 'speech_metadata',
                style: STUDIO_TTS_STYLE,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction?.output_audio;
      if (!audio?.data) {
        return res.status(502).json({ error: 'Voice synthesis returned no audio.' });
      }
      return res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
        voice,
      });
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : 'Failed to synthesize speech audio.';
      return res.status(502).json({ error: msg });
    }
  });

  // API Route: Streaming Whole-Market Screener (NDJSON)
  app.post('/api/screener/stream', async (req, res) => {
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    let lastWriteAt = Date.now();
    let latestAnalyzed = 0;
    let latestTotal = 0;
    let latestMatches = 0;

    const writeEvent = (payload: unknown) => {
      if (clientClosed || res.writableEnded || res.destroyed) return;
      try {
        lastWriteAt = Date.now();
        res.write(`${JSON.stringify(payload)}\n`);
      } catch {
        clientClosed = true;
        abortController.abort();
      }
    };

    const heartbeatTimer = setInterval(() => {
      if (clientClosed || res.writableEnded || res.destroyed) return;
      if (Date.now() - lastWriteAt >= 1400) {
        writeEvent({
          type: 'heartbeat',
          analyzed: latestAnalyzed,
          total: latestTotal,
          matches: latestMatches,
        });
      }
    }, 1500);

    try {
      const options = parseScreenerBody(req.body);
      const omitDoneRows = Boolean(req.body?.omitDoneRows);
      let initSent = false;

      // Flush an immediate heartbeat frame so Cloud Run / Safari never idle-timeout during cold universe load
      writeEvent({
        type: 'heartbeat',
        analyzed: options.startOffset ?? 0,
        total: 0,
        matches: 0,
      });

      const results = await runMarketScreener(
        options,
        (analyzed, total, matches, newRows, universeSource) => {
          latestAnalyzed = analyzed;
          latestTotal = total;
          latestMatches = matches;
          if (!initSent) {
            initSent = true;
            writeEvent({
              type: 'init',
              analyzed,
              total,
              universeSource: universeSource || 'fallback',
            });
          }
          if (analyzed > 0 || (newRows && newRows.length > 0)) {
            writeEvent({
              type: 'progress',
              analyzed,
              total,
              matches,
              newRows: newRows || [],
            });
          }
        },
        abortController.signal
      );

      const hasMore =
        !abortController.signal.aborted &&
        latestTotal > 0 &&
        latestAnalyzed < latestTotal;

      writeEvent({
        type: 'done',
        results: omitDoneRows ? [] : results,
        count: results.length,
        analyzed: latestAnalyzed,
        total: latestTotal,
        nextOffset: latestAnalyzed,
        hasMore,
        aborted: abortController.signal.aborted,
      });
    } catch (err: any) {
      console.error('Error in /api/screener/stream:', err);
      writeEvent({ type: 'error', error: err.message || 'Internal server error' });
    } finally {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // ignore closed socket
        }
      }
    }
  });

  // API Route: Standard Screener scan (JSON)
  app.post('/api/screener', async (req, res) => {
    try {
      const options = parseScreenerBody(req.body);
      const results = await runMarketScreener(options);
      return res.json({ results, count: results.length });
    } catch (err: any) {
      console.error('Error in /api/screener:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // API Route: Raw candles
  app.get('/api/candles', async (req, res) => {
    try {
      const rawSymbol = String(req.query.symbol || 'AAPL');
      const market: MarketType = 'stocks';
      const timeframe = (String(req.query.timeframe || '1d')) as Timeframe;
      const parsedAsOf = parseAsOfInput(req.query.asOf, req.query.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }

      const symbol = normalizeSymbol(rawSymbol, market);
      const { candles: rawCandles, dataSource } = await getMarketCandlesWithMeta(symbol, market, timeframe, {
        asOfMs: parsedAsOf.asOfMs,
      });
      const candles =
        parsedAsOf.asOfMs != null
          ? sliceCandlesAsOf(rawCandles, parsedAsOf.asOfMs, timeframe, market)
          : rawCandles;
      assertNoFuture(candles, parsedAsOf.asOfMs);
      return res.json({ symbol, market, timeframe, dataSource, asOf: parsedAsOf.asOfMs, candles });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Error fetching candles' });
    }
  });

  function parseFundamentalScreenerBody(body: any): FundamentalScreenerFilters {
    const numOrNullField = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const qualityRaw = String(body?.qualityFilter || 'good').toLowerCase();
    const qualityFilter =
      qualityRaw === 'bad' || qualityRaw === 'all' ? qualityRaw : 'good';

    const mcRaw = String(body?.marketCap || 'all').toLowerCase();
    const marketCap =
      mcRaw === 'mega' || mcRaw === 'large' || mcRaw === 'mid' || mcRaw === 'small' || mcRaw === 'micro'
        ? mcRaw
        : 'all';

    const sortRaw = String(body?.sortBy || '').toLowerCase();
    const sortBy =
      sortRaw === 'lowest_score' ||
      sortRaw === 'highest_growth' ||
      sortRaw === 'best_valuation' ||
      sortRaw === 'best_profitability' ||
      sortRaw === 'lowest_risk' ||
      sortRaw === 'highest_score'
        ? sortRaw
        : qualityFilter === 'bad'
        ? 'lowest_score'
        : 'highest_score';

    const minScoreRaw = numOrNullField(body?.minScore);
    const maxScoreRaw = numOrNullField(body?.maxScore);
    const minScore = minScoreRaw !== null ? Math.max(0, Math.min(100, minScoreRaw)) : 0;
    const maxScore = maxScoreRaw !== null ? Math.max(minScore, Math.min(100, maxScoreRaw)) : 100;

    const customTickers = Array.isArray(body?.customTickers)
      ? body.customTickers.map((t: unknown) => String(t || '').trim().toUpperCase()).filter(Boolean)
      : typeof body?.tickers === 'string' && body.tickers.trim()
      ? body.tickers.split(/[\s,;]+/).map((t: string) => t.trim().toUpperCase()).filter(Boolean)
      : undefined;

    const rawChunkMs = body?.chunkMs;
    const chunkMs =
      rawChunkMs !== undefined && rawChunkMs !== null && isFinite(Number(rawChunkMs)) && Number(rawChunkMs) > 0
        ? Math.max(4000, Math.min(45000, Math.round(Number(rawChunkMs))))
        : undefined;

    const rawMaxAnalyze = numOrNullField(body?.maxAnalyze);
    const maxAnalyze = rawMaxAnalyze !== null && rawMaxAnalyze > 0 ? Math.round(rawMaxAnalyze) : undefined;
    const startOffset = body?.startOffset ? Math.max(0, Math.floor(Number(body.startOffset) || 0)) : undefined;

    return {
      qualityFilter,
      marketCap,
      industry: String(body?.industry || 'ALL'),
      country: String(body?.country || 'ALL'),
      minScore,
      maxScore,
      minRevenueGrowthPct: numOrNullField(body?.minRevenueGrowthPct),
      minEpsGrowthPct: numOrNullField(body?.minEpsGrowthPct),
      maxPe: numOrNullField(body?.maxPe),
      maxForwardPe: numOrNullField(body?.maxForwardPe),
      maxPeg: numOrNullField(body?.maxPeg),
      minRoicPct: numOrNullField(body?.minRoicPct),
      maxDebtToEbitda: numOrNullField(body?.maxDebtToEbitda),
      sortBy,
      universeScope: body?.universeScope === 'benchmark' ? 'benchmark' : 'whole_market',
      customTickers,
      maxAnalyze,
      startOffset,
      chunkMs,
    };
  }

  // API Route: Fundamental Analyzer (Mode B)
  app.get('/api/fundamental/analyze', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || 'AAPL').trim().toUpperCase();
      const analysis = await analyzeCompanyFundamentals(symbol, { includePeers: true, includeSec: true });
      if (!analysis) {
        return res.status(404).json({ error: `Fundamental financial data is not available for ${symbol}` });
      }
      return res.json({ analysis, aiConfigured: isGeminiConfigured() });
    } catch (err: any) {
      console.error('Error in GET /api/fundamental/analyze:', err);
      return res.status(500).json({ error: err.message || 'Failed to analyze company fundamentals' });
    }
  });

  app.post('/api/fundamental/analyze', async (req, res) => {
    try {
      const symbol = String(req.body?.symbol || 'AAPL').trim().toUpperCase();
      const analysis = await analyzeCompanyFundamentals(symbol, { includePeers: true, includeSec: true });
      if (!analysis) {
        return res.status(404).json({ error: `Fundamental financial data is not available for ${symbol}` });
      }
      return res.json({ analysis, aiConfigured: isGeminiConfigured() });
    } catch (err: any) {
      console.error('Error in POST /api/fundamental/analyze:', err);
      return res.status(500).json({ error: err.message || 'Failed to analyze company fundamentals' });
    }
  });

  // API Route: Optional Gemini Fundamental Equity Research Thesis
  app.post('/api/fundamental/ai-thesis', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.json({ thesis: null });
    }
    try {
      const a = req.body?.analysis;
      if (!a || !a.symbol) {
        return res.status(400).json({ error: 'Missing fundamental analysis payload' });
      }
      const snapshot = {
        symbol: a.symbol,
        companyName: a.companyName,
        sector: a.sector,
        industry: a.industry,
        overallScore: a.overallScore,
        classification: a.classification,
        categories: a.categories,
        raw: {
          price: a.raw?.price,
          marketCap: a.raw?.marketCap,
          roePct: a.raw?.roePct,
          roicPct: a.raw?.roicPct,
          grossMarginPct: a.raw?.grossMarginPct,
          operatingMarginPct: a.raw?.operatingMarginPct,
          netMarginPct: a.raw?.netMarginPct,
          revenueGrowthYoYPct: a.raw?.revenueGrowthYoYPct,
          revenueCagr5YPct: a.raw?.revenueCagr5YPct,
          epsGrowthYoYPct: a.raw?.epsGrowthYoYPct,
          forwardEpsGrowthPct: a.raw?.forwardEpsGrowthPct,
          debtToEquity: a.raw?.debtToEquity,
          debtToEbitda: a.raw?.debtToEbitda,
          currentRatio: a.raw?.currentRatio,
          freeCashFlowTTM: a.raw?.freeCashFlowTTM,
          peRatio: a.raw?.peRatio,
          forwardPe: a.raw?.forwardPe,
          pegRatio: a.raw?.pegRatio,
          evToEbitda: a.raw?.evToEbitda,
          shareDilutionYoYPct: a.raw?.shareDilutionYoYPct,
        },
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Write an institutional fundamental equity research thesis strictly grounded in the audited metrics below. Do not invent any numbers.\n${JSON.stringify(snapshot)}`,
        config: {
          systemInstruction:
            'You are a senior institutional fundamental equity analyst. Be crisp, objective, and grounded strictly in provided financial metrics.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, description: 'One of: STRONG BUY CANDIDATE, BUY CANDIDATE, NEUTRAL, WEAK, AVOID' },
              headline: { type: Type.STRING },
              biggestStrengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              biggestWeaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
              financialHealthAssessment: { type: Type.STRING },
              earningsSustainability: { type: Type.STRING },
              valuationVerdict: { type: Type.STRING },
              competitiveAdvantage: { type: Type.STRING },
              keyRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'verdict',
              'headline',
              'biggestStrengths',
              'biggestWeaknesses',
              'financialHealthAssessment',
              'earningsSustainability',
              'valuationVerdict',
              'competitiveAdvantage',
              'keyRisks',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const allowedVerdicts = new Set<FundamentalVerdict>([
        'STRONG BUY CANDIDATE',
        'BUY CANDIDATE',
        'NEUTRAL',
        'WEAK',
        'AVOID',
      ]);
      const verdict: FundamentalVerdict = allowedVerdicts.has(parsed.verdict) ? parsed.verdict : a.verdict;
      const thesis: FundamentalThesis = {
        verdict,
        headline: String(parsed.headline || a.thesis?.headline || ''),
        biggestStrengths: Array.isArray(parsed.biggestStrengths) ? parsed.biggestStrengths.map(String).slice(0, 4) : [],
        biggestWeaknesses: Array.isArray(parsed.biggestWeaknesses) ? parsed.biggestWeaknesses.map(String).slice(0, 4) : [],
        financialHealthAssessment: String(parsed.financialHealthAssessment || ''),
        earningsSustainability: String(parsed.earningsSustainability || ''),
        valuationVerdict: String(parsed.valuationVerdict || ''),
        competitiveAdvantage: String(parsed.competitiveAdvantage || ''),
        keyRisks: Array.isArray(parsed.keyRisks) ? parsed.keyRisks.map(String).slice(0, 4) : [],
        source: 'gemini-ai',
      };
      return res.json({ thesis });
    } catch {
      return res.json({ thesis: null });
    }
  });

  // API Route: Fundamental Screener (Mode A JSON & Streaming NDJSON)
  app.post('/api/fundamental/screener', async (req, res) => {
    try {
      const filters = parseFundamentalScreenerBody(req.body);
      const result = await runFundamentalScreener(filters);
      return res.json(result);
    } catch (err: any) {
      console.error('Error in /api/fundamental/screener:', err);
      return res.status(500).json({ error: err.message || 'Fundamental screener failed' });
    }
  });

  app.post('/api/fundamental/screener/stream', async (req, res) => {
    req.setTimeout?.(0);
    res.setTimeout?.(0);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    let lastWriteAt = Date.now();
    let latestAnalyzed = 0;
    let latestTotal = 0;
    let latestMatches = 0;

    const writeLine = (payload: unknown) => {
      if (closed || res.writableEnded) return;
      lastWriteAt = Date.now();
      res.write(`${JSON.stringify(payload)}\n`);
    };

    const heartbeatTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      if (Date.now() - lastWriteAt >= 1400) {
        writeLine({
          type: 'heartbeat',
          analyzed: latestAnalyzed,
          total: latestTotal,
          matches: latestMatches,
        });
      }
    }, 1500);

    try {
      const filters = parseFundamentalScreenerBody(req.body);
      const omitDoneRows = Boolean(req.body?.omitDoneRows);
      let initSent = false;

      writeLine({
        type: 'heartbeat',
        analyzed: filters.startOffset ?? 0,
        total: 0,
        matches: 0,
      });

      const result = await runFundamentalScreener(
        filters,
        (a, t, m, newRows, universeSource) => {
          latestAnalyzed = a;
          latestTotal = t;
          latestMatches = m;
          if (!initSent) {
            initSent = true;
            writeLine({
              type: 'init',
              analyzed: a,
              total: t,
              universeSource: universeSource || 'fallback',
            });
          }
          if (a > 0 || (newRows && newRows.length > 0)) {
            writeLine({
              type: 'progress',
              analyzed: a,
              total: t,
              matches: m,
              newRows: newRows || [],
            });
          }
        },
        abortController.signal
      );

      writeLine({
        type: 'done',
        rows: omitDoneRows ? [] : result.rows,
        analyzed: result.analyzed,
        total: result.total,
        nextOffset: result.nextOffset,
        hasMore: result.hasMore,
        aborted: abortController.signal.aborted,
        universeSource: result.universeSource,
      });
    } catch (err: any) {
      writeLine({ type: 'error', error: err.message || 'Fundamental screener failed' });
    } finally {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded) res.end();
    }
  });

  // API Route: Pre-Market News & Catalyst Screener
  app.post('/api/premarket-news/screener', async (req, res) => {
    try {
      const body = req.body || {};
      const sessionRaw = String(body.sessionFilter || 'before_open');
      const sessionFilter: PreMarketNewsFilters['sessionFilter'] =
        sessionRaw === 'strict_premarket' || sessionRaw === 'all_recent' ? sessionRaw : 'before_open';

      const sortRaw = String(body.sortBy || 'latest_time');
      const sortBy: PreMarketNewsFilters['sortBy'] =
        sortRaw === 'highest_impact' || sortRaw === 'biggest_move' ? sortRaw : 'latest_time';

      const customTickers = Array.isArray(body.customTickers)
        ? body.customTickers.map((t: unknown) => String(t || '').trim().toUpperCase()).filter(Boolean)
        : typeof body.tickers === 'string' && body.tickers.trim()
        ? body.tickers.split(/[\s,;]+/).map((t: string) => t.trim().toUpperCase()).filter(Boolean)
        : undefined;

      const minMoveRaw = body.minAbsMovePct;
      const minAbsMovePct =
        minMoveRaw !== null && minMoveRaw !== undefined && minMoveRaw !== '' && isFinite(Number(minMoveRaw))
          ? Number(minMoveRaw)
          : null;

      const result = await runPreMarketNewsScreener({
        sessionFilter,
        catalystType: body.catalystType || 'ALL',
        sentiment: body.sentiment || 'ALL',
        sector: body.sector || 'ALL',
        keyword: String(body.keyword || ''),
        customTickers,
        minAbsMovePct,
        sortBy,
        lookbackHours: body.lookbackHours ? Number(body.lookbackHours) : 72,
      });
      return res.json(result);
    } catch (err: any) {
      console.error('Error in /api/premarket-news/screener:', err);
      return res.status(500).json({ error: err.message || 'Failed to screen pre-market news' });
    }
  });

  // Ensure unknown /api/* routes and API errors always return JSON, never index.html
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      if (res.headersSent) {
        return res.end();
      }
      return res.status(err?.status || 500).json({ error: err?.message || 'Internal server error' });
    }
    return next(err);
  });

  // Vite middleware in dev or static files in production
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  } else {
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const data = {};
  return {
    data,
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Carbon Trading AI server listening on http://${HOST}:${PORT}`);
    // Defer background market directory & benchmark pre-warming until initial startup probes & Vite cold-start settle
    const warmTimer = setTimeout(() => {
      void loadWholeUSStockUniverse().catch((err) => {
        console.warn('Background universe pre-warm warning:', err?.message || err);
      });
      void fetchMarketBenchmarkData({ timeoutMs: 3200 }).catch(() => {});
    }, 2500);
    warmTimer.unref?.();
  });
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`HTTP server error on ${HOST}:${PORT}:`, err.message || err);
    process.exit(1);
  });
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 0;
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
