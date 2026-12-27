import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { getMarketCandlesWithMeta, fetchMultiTimeframeBundle } from './src/engine/dataFetcher.ts';
import { detectMacdCrossoverState, evaluateMarketData } from './src/engine/indicators.ts';
import { fetchMarketBenchmarkData } from './src/engine/marketContext.ts';
import { runMarketScreener } from './src/engine/screenerEngine.ts';
import { resolveHoldingDuration } from './src/engine/precisionFilter.ts';
import { MarketType, Timeframe, TradeStyle, ScreenerFilterOptions, DeskSummary, EvaluationResult, OHLCV } from './src/types/market.ts';
import { FundamentalScreenerFilters, FundamentalThesis, FundamentalVerdict } from './src/types/fundamental.ts';
import { analyzeCompanyFundamentals, runFundamentalScreener } from './src/engine/fundamentalScreener.ts';
import { PreMarketNewsFilters } from './src/types/premarketNews.ts';
import {
  fetchTickerNewsForSignal,
  runPreMarketNewsScreener,
  TickerSignalNewsResult,
} from './src/engine/preMarketNews.ts';
import {
  matchNewsAlertItem,
  matchSignalAlertTrigger,
} from './src/engine/eventAlertMatcher.ts';
import { combineTechnicalAndNewsSignal } from './src/engine/newsSignalEngine.ts';
import { registerIntelligenceRoutes } from './server/intelligenceRoutes.ts';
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
  'Warm, relaxed, sharp adult male trader talking naturally across the desk to someone he knows. Uses natural phrasing, gentle intonation shifts, slight breath pacing between thoughts, smooth baritone tone, never stiff, never announcer-like, never robotic.';

const DEFAULT_NEURAL_MALE_VOICE = 'Andrew';
const NEURAL_MALE_VOICES: Record<string, { edgeVoice: string; label: string; pitch: string; rate: string }> = {
  Andrew: {
    edgeVoice: 'en-US-AndrewMultilingualNeural',
    label: 'Andrew · Warm & Natural (US)',
    pitch: '+0Hz',
    rate: '+2%',
  },
  Brian: {
    edgeVoice: 'en-US-BrianMultilingualNeural',
    label: 'Brian · Conversational (US)',
    pitch: '+0Hz',
    rate: '+2%',
  },
  Oliver: {
    edgeVoice: 'en-GB-OliverNeural',
    label: 'Oliver · Natural Analyst (UK)',
    pitch: '+0Hz',
    rate: '+1%',
  },
  Steffan: {
    edgeVoice: 'en-US-SteffanNeural',
    label: 'Steffan · Calm Strategist (US)',
    pitch: '+0Hz',
    rate: '+1%',
  },
  Christopher: {
    edgeVoice: 'en-US-ChristopherNeural',
    label: 'Christopher · Deep Anchor (US)',
    pitch: '+0Hz',
    rate: '+0%',
  },
};

const GEMINI_TO_NEURAL_MALE_VOICE: Record<string, string> = {
  Charon: 'Andrew',
  Orus: 'Brian',
  Schedar: 'Steffan',
  Fenrir: 'Christopher',
  Rasalgethi: 'Oliver',
  Guy: 'Andrew',
  Ryan: 'Oliver',
};

function resolveNeuralMaleVoice(requested?: string): {
  key: string;
  edgeVoice: string;
  pitch: string;
  rate: string;
} {
  const clean = (requested || '').trim();
  const mappedKey =
    (clean && NEURAL_MALE_VOICES[clean] ? clean : GEMINI_TO_NEURAL_MALE_VOICE[clean]) ||
    DEFAULT_NEURAL_MALE_VOICE;
  const spec = NEURAL_MALE_VOICES[mappedKey] || NEURAL_MALE_VOICES[DEFAULT_NEURAL_MALE_VOICE];
  return { key: mappedKey, edgeVoice: spec.edgeVoice, pitch: spec.pitch, rate: spec.rate };
}

function escapeSsmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

async function synthesizeNeuralMaleMp3(
  text: string,
  requestedVoice?: string
): Promise<{ audio: Buffer; voice: string }> {
  const spec = resolveNeuralMaleVoice(requestedVoice);
  const safeText = escapeSsmlText(text);
  const tts = new MsEdgeTTS();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    const synthesisPromise = (async () => {
      await tts.setMetadata(spec.edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(safeText, { pitch: spec.pitch, rate: spec.rate });
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        if (chunk && chunk.length) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
      }
      const audio = Buffer.concat(chunks);
      if (!audio.length) {
        throw new Error('Neural voice synthesis returned empty audio.');
      }
      return { audio, voice: spec.key };
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Neural voice synthesis timed out.')), 15_000);
    });

    return await Promise.race([synthesisPromise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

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

function formatSignalTallyForAi(
  tally: EvaluationResult['signalTally'] | null | undefined
): Record<string, unknown> | null {
  if (!tally) return null;
  const bullishSignals = Array.isArray(tally.bullishSignals) ? tally.bullishSignals : [];
  const bearishSignals = Array.isArray(tally.bearishSignals) ? tally.bearishSignals : [];
  const neutralSignals = Array.isArray(tally.neutralSignals) ? tally.neutralSignals : [];
  const bullishCount = Number.isFinite(tally.bullishCount) ? tally.bullishCount : bullishSignals.length;
  const bearishCount = Number.isFinite(tally.bearishCount) ? tally.bearishCount : bearishSignals.length;
  const neutralCount = Number.isFinite(tally.neutralCount) ? tally.neutralCount : neutralSignals.length;
  const totalSignals = Number.isFinite(tally.totalSignals)
    ? tally.totalSignals
    : bullishCount + bearishCount + neutralCount;
  const winner =
    tally.winner === 'BULLISH' || tally.winner === 'BEARISH' || tally.winner === 'TIE'
      ? tally.winner
      : bullishCount > bearishCount
      ? 'BULLISH'
      : bearishCount > bullishCount
      ? 'BEARISH'
      : 'TIE';
  return {
    bullishCount,
    bearishCount,
    neutralCount,
    totalSignals,
    winner,
    summary: `${bullishCount} Bullish, ${bearishCount} Bearish, ${neutralCount} Neutral (${totalSignals} total — Winner: ${winner})`,
    bullishSignals,
    bearishSignals,
    neutralSignals,
  };
}

function buildCompactEvaluationContext(ev: EvaluationResult, holdDays?: number): Record<string, unknown> {
  const latestInd = ev.indicators?.[ev.indicators.length - 1];
  return {
    symbol: ev.symbol,
    name: ev.name,
    sector: ev.sector,
    industry: ev.industry,
    dataSource: ev.dataSource,
    holdDays: holdDays ?? ev.holdDays ?? null,
    evaluatedAt: ev.evaluatedAt ?? null,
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
    signalTally: formatSignalTallyForAi(ev.signalTally),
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
          falseSignalRate: ev.backtest.falseSignalRate,
          profitFactor: ev.backtest.profitFactor,
          avgRR: ev.backtest.avgRR,
          expectancyPct: ev.backtest.expectancyPct,
          sharpeRatio: ev.backtest.sharpeRatio,
          maxDrawdown: ev.backtest.maxDrawdown,
          strategyReturn: ev.backtest.strategyReturn,
          buyHoldReturn: ev.backtest.buyHoldReturn,
          holdoutValidation: ev.backtest.holdoutValidation
            ? {
                executableTrades: ev.backtest.holdoutValidation.executableTrades,
                winRate: ev.backtest.holdoutValidation.winRate,
                expectancyPct: ev.backtest.holdoutValidation.expectancyPct,
              }
            : null,
        }
      : null,
    latestCandleAction:
      ev.candles && ev.candles.length > 0
        ? (() => {
            const bar = ev.candles[ev.candles.length - 1];
            const range = Math.max(0, bar.high - bar.low);
            const closePosPct = range > 0 ? Number((((bar.close - bar.low) / range) * 100).toFixed(1)) : 50;
            const fadeFromHighPct = bar.high > 0 ? Number((((bar.close - bar.high) / bar.high) * 100).toFixed(2)) : 0;
            const vwapGapPct = ev.vwap && ev.vwap > 0 ? Number((((ev.price - ev.vwap) / ev.vwap) * 100).toFixed(2)) : 0;
            return {
              open: Number(bar.open.toFixed(4)),
              high: Number(bar.high.toFixed(4)),
              low: Number(bar.low.toFixed(4)),
              close: Number(bar.close.toFixed(4)),
              closePosPct,
              fadeFromHighPct,
              vwapGapPct,
              isRed: bar.close < bar.open,
            };
          })()
        : null,
    mlMetrics: ev.mlMetrics
      ? {
          enabled: ev.mlMetrics.enabled,
          oosAccuracy: ev.mlMetrics.oosAccuracy,
          inSampleAccuracy: ev.mlMetrics.inSampleAccuracy,
          overfitRisk: ev.mlMetrics.overfitRisk,
          oosSamples: ev.mlMetrics.oosSamples,
          brierScore: ev.mlMetrics.brierScore,
          topFeatures: ev.mlMetrics.topFeatures?.slice(0, 5),
        }
      : null,
    confidenceCalibration: ev.confidenceCalibration
      ? {
          enabled: ev.confidenceCalibration.enabled,
          rawConfidence: ev.confidenceCalibration.rawConfidence,
          calibratedConfidence: ev.confidenceCalibration.calibratedConfidence,
          oosSamples: ev.confidenceCalibration.oosSamples,
          expectedCalibrationErrorPct: ev.confidenceCalibration.expectedCalibrationErrorPct,
          brierScore: ev.confidenceCalibration.brierScore,
          reliabilityLabel: ev.confidenceCalibration.reliabilityLabel,
        }
      : null,
    selfLearning: ev.selfLearning
      ? {
          adoptedAdjustments: ev.selfLearning.adoptedAdjustments,
          topWeakCategory: ev.selfLearning.errorAttribution?.topWeakCategory,
          falseBreakoutRatePct: ev.selfLearning.errorAttribution?.falseBreakoutRatePct,
          validationWinRate: ev.selfLearning.validationMetrics?.winRate,
          validationExpectancyPct: ev.selfLearning.validationMetrics?.expectancyPct,
        }
      : null,
    dataIntegrity: ev.dataIntegrity
      ? {
          qualityScore: ev.dataIntegrity.qualityScore,
          hasRealVolume: ev.dataIntegrity.hasRealVolume,
          isFormingBar: ev.dataIntegrity.isFormingBar,
          gapCount: ev.dataIntegrity.gapCount,
          issues: ev.dataIntegrity.issues?.slice(0, 3),
        }
      : null,
    latestIndicators: latestInd
      ? {
          macd: latestInd.macd,
          macdSig: latestInd.macdSig,
          macdHist: latestInd.macdHist,
          macdCrossover: detectMacdCrossoverState(ev.indicators || [], ev.atr),
          supertrendBull: latestInd.supertrendBull,
          diPlus: latestInd.diPlus,
          diMinus: latestInd.diMinus,
          stochRsiK: latestInd.stochRsiK,
          bbZ: latestInd.bbZ,
        }
      : null,
    last10Candles:
      ev.candles && ev.candles.length > 0
        ? ev.candles.slice(-10).map((c) => ({
            time: new Date(c.time).toISOString(),
            o: Number(c.open.toFixed(4)),
            h: Number(c.high.toFixed(4)),
            l: Number(c.low.toFixed(4)),
            c: Number(c.close.toFixed(4)),
            v: Math.round(c.volume || 0),
          }))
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
    if (!serialized || serialized.length > 24000) {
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
        timeframe: rest.timeframe,
        tradeStyle: rest.tradeStyle,
        holdDays: rest.holdDays,
        evaluatedAt: rest.evaluatedAt,
        vwap: rest.vwap,
        relVol: rest.relVol,
        htfBias: rest.htfBias,
        entryZone: rest.entryZone,
        stopLoss: rest.stopLoss,
        takeProfit: rest.takeProfit,
        takeProfit2: rest.takeProfit2,
        tpPct: rest.tpPct,
        slPct: rest.slPct,
        riskReward: rest.riskReward,
        latestIndicators: rest.latestIndicators ?? undefined,
        latestCandleAction: rest.latestCandleAction ?? undefined,
        last10Candles: Array.isArray(rest.last10Candles) ? rest.last10Candles.slice(-10) : undefined,
        signalTally: rest.signalTally ?? undefined,
        framework: rest.framework ?? undefined,
        newsSignal: rest.newsSignal ?? undefined,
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
      : timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h'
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

    const fetchCandlesWithRetry = async () => {
      const first = await getMarketCandlesWithMeta(symbol, market, timeframe, { asOfMs }).catch(
        () => ({ candles: [] as any[], dataSource: 'live' as const })
      );
      if (first?.candles && first.candles.length >= 30) return first;
      await new Promise((r) => setTimeout(r, 250));
      return await getMarketCandlesWithMeta(symbol, market, timeframe, { asOfMs }).catch(
        () => first
      );
    };

    const [{ candles: fullCandles, dataSource }, rawMtfBundle, benchmarkContext, tickerNewsResult] =
      await Promise.all([
        withTimeout(fetchCandlesWithRetry(), 9000, { candles: [], dataSource: 'live' as const }),
        withTimeout(
          fetchMultiTimeframeBundle(symbol, market, timeframe, { asOfMs }).catch(
            () => ({}) as Partial<Record<Timeframe, OHLCV[]>>
          ),
          6000,
          {} as Partial<Record<Timeframe, OHLCV[]>>
        ),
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
    finalEvaluation.holdDays = resolved?.holdDays;
    finalEvaluation.evaluatedAt = Date.now();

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
    const xplReady = isXplConfigured();
    const geminiReady = isGeminiConfigured();
    return res.json({
      configured: xplReady || geminiReady,
      provider: xplReady ? 'xpl' : geminiReady ? 'gemini' : 'none',
      ttsConfigured: true,
      ttsProvider: geminiReady ? 'gemini' : 'neural-male',
      transcribeConfigured: geminiReady,
      ttsVoice: geminiReady ? STUDIO_TTS_VOICE : DEFAULT_NEURAL_MALE_VOICE,
      ttsVoices: Object.entries(NEURAL_MALE_VOICES).map(([id, spec]) => ({ id, label: spec.label })),
      model: xplReady ? getXplCandidateModels()[0] : 'gemini-helium',
      liveFeed: true,
      wholeMarket: true,
      universeCount: loadedUniverse?.stocks.length ?? 0,
      universeSource: loadedUniverse?.source ?? 'fallback',
    });
  });

  // API Route: Fast live quote lookup for creating smart price alerts (auto ABOVE vs BELOW)
  app.get('/api/alerts/quote', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSym || !/^[A-Z0-9.\-]{1,10}$/.test(rawSym)) {
        return res.status(400).json({ error: 'Valid ticker symbol is required.' });
      }
      const parsedAsOf = parseAsOfInput(req.query.asOf, req.query.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }
      const symbol = normalizeSymbol(rawSym, 'stocks');
      const sparkMap = await fetchLiveQuotesBatch([symbol], parsedAsOf.asOfMs).catch(
        () => new Map()
      );
      const quote = sparkMap.get(symbol);
      let price = quote && typeof quote.price === 'number' && quote.price > 0 ? quote.price : null;
      let changePct =
        quote && typeof quote.changePct === 'number' && Number.isFinite(quote.changePct)
          ? quote.changePct
          : null;

      if (price == null) {
        const candleRes = await withTimeout(
          getMarketCandlesWithMeta(symbol, 'stocks', '15m', { asOfMs: parsedAsOf.asOfMs }).catch(
            () => ({ candles: [] as OHLCV[], dataSource: 'live' as const })
          ),
          4500,
          { candles: [] as OHLCV[], dataSource: 'live' as const }
        );
        const lastBar = candleRes.candles?.[candleRes.candles.length - 1];
        if (lastBar && Number.isFinite(lastBar.close) && lastBar.close > 0) {
          price = lastBar.close;
        }
      }

      return res.json({ symbol, price, changePct });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch live quote.' });
    }
  });

  // API Route: Batch-check active price alerts against live prices and fire the app's own signal engine on hits
  app.post('/api/alerts/check', async (req, res) => {
    try {
      const rawAlerts = Array.isArray(req.body?.alerts) ? req.body.alerts.slice(0, 40) : [];
      if (rawAlerts.length === 0) {
        return res.json({ results: [], checkedAt: Date.now() });
      }
      const parsedAsOf = parseAsOfInput(req.body?.asOf ?? req.body?.asOfMs, req.body?.asOfTimezone);
      if (parsedAsOf.error) {
        return res.status(400).json({ error: parsedAsOf.error });
      }

      type CleanAlertReq = {
        id: string;
        symbol: string;
        kind: 'PRICE' | 'NEWS' | 'EARNINGS' | 'SIGNAL';
        targetPrice: number;
        condition: 'ABOVE' | 'BELOW' | 'CROSS_UP' | 'CROSS_DOWN' | 'TOUCH';
        timeframe: Timeframe;
        holdDays: number;
        createdAt: number;
        lastCheckedPrice: number | null;
        newsSentiment?: 'ANY' | 'BULLISH' | 'BEARISH';
        catalystFilter?:
          | 'ALL'
          | 'EARNINGS'
          | 'GUIDANCE'
          | 'FDA / CLINICAL'
          | 'M&A / DEAL'
          | 'ANALYST RATING'
          | 'CONTRACT / PRODUCT'
          | 'SEC FILING';
        keyword?: string;
        signalTrigger?: 'STRONG BUY' | 'ANY BUY' | 'ANY SELL' | 'STRONG SELL' | 'SIGNAL_CHANGE';
        includeRecentNews?: boolean;
        seenEventIds?: string[];
        lastSignal?: EvaluationResult['signal'] | null;
      };
      const validTimeframes = new Set<Timeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
      const validConditions = new Set(['ABOVE', 'BELOW', 'CROSS_UP', 'CROSS_DOWN', 'TOUCH']);
      const validKinds = new Set(['PRICE', 'NEWS', 'EARNINGS', 'SIGNAL']);
      const validSentiments = new Set(['ANY', 'BULLISH', 'BEARISH']);
      const validCatalysts = new Set([
        'ALL',
        'EARNINGS',
        'GUIDANCE',
        'FDA / CLINICAL',
        'M&A / DEAL',
        'ANALYST RATING',
        'CONTRACT / PRODUCT',
        'SEC FILING',
      ]);
      const validSignalTriggers = new Set([
        'STRONG BUY',
        'ANY BUY',
        'ANY SELL',
        'STRONG SELL',
        'SIGNAL_CHANGE',
      ]);

      const alerts: CleanAlertReq[] = [];
      for (const a of rawAlerts) {
        if (!a || typeof a !== 'object') continue;
        const id = typeof a.id === 'string' ? a.id.trim().slice(0, 80) : '';
        const sym = normalizeSymbol(String(a.symbol || '').trim().toUpperCase().replace(/^\$/, ''), 'stocks');
        const kindRaw = String(a.kind || 'PRICE').toUpperCase();
        const kind = (validKinds.has(kindRaw) ? kindRaw : 'PRICE') as CleanAlertReq['kind'];
        const targetPrice = Number(a.targetPrice || 0);
        if (!id || !sym || !/^[A-Z0-9.\-]{1,10}$/.test(sym)) continue;
        if (kind === 'PRICE' && (!Number.isFinite(targetPrice) || targetPrice <= 0)) continue;

        const condRaw = String(a.condition || 'TOUCH').toUpperCase();
        const condition = (validConditions.has(condRaw) ? condRaw : 'TOUCH') as CleanAlertReq['condition'];
        const tfRaw = String(a.timeframe || (kind === 'SIGNAL' ? '1d' : '15m')).toLowerCase() as Timeframe;
        const timeframe: Timeframe = validTimeframes.has(tfRaw) ? tfRaw : '15m';
        const holdNum = Number(a.holdDays);
        const holdDays = Number.isFinite(holdNum) && holdNum >= 0 && holdNum <= 365 ? Math.round(holdNum) : 0;
        const prevPriceNum = a.lastCheckedPrice != null ? Number(a.lastCheckedPrice) : NaN;
        const lastCheckedPrice = Number.isFinite(prevPriceNum) && prevPriceNum > 0 ? prevPriceNum : null;
        const createdAtNum = Number(a.createdAt);
        const createdAt = Number.isFinite(createdAtNum) && createdAtNum > 0 ? createdAtNum : Date.now();
        const sentRaw = String(a.newsSentiment || 'ANY').toUpperCase();
        const newsSentiment = (validSentiments.has(sentRaw) ? sentRaw : 'ANY') as CleanAlertReq['newsSentiment'];
        const catRaw = String(a.catalystFilter || 'ALL').toUpperCase();
        const catalystFilter = (validCatalysts.has(catRaw) ? catRaw : 'ALL') as CleanAlertReq['catalystFilter'];
        const keyword = typeof a.keyword === 'string' ? a.keyword.trim().slice(0, 64) : undefined;
        const trigRaw = String(a.signalTrigger || 'STRONG BUY').toUpperCase();
        const signalTrigger = (
          validSignalTriggers.has(trigRaw) ? trigRaw : 'STRONG BUY'
        ) as CleanAlertReq['signalTrigger'];
        const includeRecentNews = Boolean(a.includeRecentNews);
        const seenEventIds = Array.isArray(a.seenEventIds)
          ? a.seenEventIds.filter((s: unknown) => typeof s === 'string').slice(-60)
          : [];
        const lastSignal =
          typeof a.lastSignal === 'string' && a.lastSignal.trim()
            ? (a.lastSignal.trim() as EvaluationResult['signal'])
            : null;

        alerts.push({
          id,
          symbol: sym,
          kind,
          targetPrice: kind === 'PRICE' ? targetPrice : 0,
          condition,
          timeframe,
          holdDays,
          createdAt,
          lastCheckedPrice,
          newsSentiment,
          catalystFilter,
          keyword,
          signalTrigger,
          includeRecentNews,
          seenEventIds,
          lastSignal,
        });
      }

      if (alerts.length === 0) {
        return res.json({ results: [], checkedAt: Date.now() });
      }

      const uniqueSymbols = Array.from(new Set(alerts.map((a) => a.symbol)));
      const quoteMap = new Map<string, { price: number | null; changePct: number | null }>();
      for (let i = 0; i < uniqueSymbols.length; i += 20) {
        const chunk = uniqueSymbols.slice(i, i + 20);
        const batch = await fetchLiveQuotesBatch(chunk, parsedAsOf.asOfMs).catch(() => new Map());
        for (const [sym, q] of batch.entries()) {
          quoteMap.set(sym, {
            price: q && typeof q.price === 'number' && q.price > 0 ? q.price : null,
            changePct: q && typeof q.changePct === 'number' && Number.isFinite(q.changePct) ? q.changePct : null,
          });
        }
      }

      // Fallback candle lookup for any symbol missing a spark quote
      const missingSyms = uniqueSymbols.filter((s) => !quoteMap.get(s)?.price).slice(0, 6);
      await Promise.all(
        missingSyms.map(async (sym) => {
          const candleRes = await withTimeout(
            getMarketCandlesWithMeta(sym, 'stocks', '15m', { asOfMs: parsedAsOf.asOfMs }).catch(
              () => ({ candles: [] as OHLCV[], dataSource: 'live' as const })
            ),
            4500,
            { candles: [] as OHLCV[], dataSource: 'live' as const }
          );
          const lastBar = candleRes.candles?.[candleRes.candles.length - 1];
          if (lastBar && Number.isFinite(lastBar.close) && lastBar.close > 0) {
            quoteMap.set(sym, { price: lastBar.close, changePct: null });
          }
        })
      );

      // Deduplicated news fetch cache per symbol/lookback across this check cycle
      const newsBatchCache = new Map<string, Awaited<ReturnType<typeof fetchTickerNewsForSignal>>['items']>();
      const loadNewsItems = async (symbol: string, lookbackHours: number) => {
        const key = `${symbol}:${lookbackHours}`;
        if (newsBatchCache.has(key)) return newsBatchCache.get(key)!;
        const meta = findUniverseItem(symbol);
        const resNews = await withTimeout(
          fetchTickerNewsForSignal(symbol, lookbackHours, meta?.Name).catch(() => ({ items: [] })),
          7000,
          { items: [] }
        );
        newsBatchCache.set(key, resNews.items);
        return resNews.items;
      };

      const toSignalSnapshot = (evaluation: EvaluationResult | null, fallbackHold: number, now: number) =>
        evaluation
          ? {
              signal: evaluation.signal,
              score: evaluation.score,
              confidence: evaluation.confidence,
              grade: evaluation.grade,
              price: evaluation.price,
              timeframe: evaluation.timeframe,
              holdDays: evaluation.holdDays ?? fallbackHold,
              tradeStyle: evaluation.tradeStyle,
              entryZone: evaluation.entryZone,
              stopLoss: evaluation.stopLoss ?? null,
              takeProfit: evaluation.takeProfit ?? null,
              takeProfit2: evaluation.takeProfit2 ?? null,
              reasons: Array.isArray(evaluation.reasons) ? evaluation.reasons.slice(0, 4) : [],
              warnings: Array.isArray(evaluation.warnings) ? evaluation.warnings.slice(0, 3) : [],
              evaluatedAt: now,
            }
          : null;

      const results: Array<Record<string, unknown>> = [];
      let evalBudget = 5; // Avoid overwhelming upstream if many alerts fire at once

      for (const alert of alerts) {
        const q = quoteMap.get(alert.symbol);
        const currentPrice = q?.price ?? null;
        const now = Date.now();

        // 1. NEWS & EARNINGS (QUARTERLY REPORTS) ALERTS
        if (alert.kind === 'NEWS' || alert.kind === 'EARNINGS') {
          const lookbackHours =
            alert.kind === 'EARNINGS'
              ? alert.includeRecentNews
                ? 336
                : 96
              : alert.includeRecentNews
              ? 72
              : 48;
          const items = await loadNewsItems(alert.symbol, lookbackHours);
          const { match, seedIds, eventKey } = matchNewsAlertItem(items, {
            kind: alert.kind,
            newsSentiment: alert.newsSentiment,
            catalystFilter: alert.catalystFilter,
            keyword: alert.keyword,
            includeRecentNews: alert.includeRecentNews,
            createdAt: alert.createdAt,
            seenEventIds: alert.seenEventIds,
          });

          if (!match) {
            results.push({
              id: alert.id,
              symbol: alert.symbol,
              kind: alert.kind,
              currentPrice,
              changePct: q?.changePct ?? null,
              triggered: false,
              seenEventIds: seedIds,
            });
            continue;
          }

          let evaluation: EvaluationResult | null = null;
          if (evalBudget > 0) {
            evalBudget--;
            evaluation = await withTimeout(
              evaluateAssetCached(
                alert.symbol,
                'stocks',
                alert.holdDays > 0 ? alert.holdDays : undefined,
                alert.timeframe,
                undefined,
                parsedAsOf.asOfMs,
                parsedAsOf.asOfTimezone
              ).catch(() => null),
              10000,
              null
            );
          }

          results.push({
            id: alert.id,
            symbol: alert.symbol,
            kind: alert.kind,
            currentPrice: currentPrice ?? evaluation?.price ?? null,
            changePct: q?.changePct ?? null,
            triggered: true,
            triggeredPrice: currentPrice ?? evaluation?.price ?? null,
            triggeredAt: now,
            evaluation,
            signalSnapshot: toSignalSnapshot(evaluation, alert.holdDays, now),
            seenEventIds: eventKey ? Array.from(new Set([...seedIds, eventKey])) : seedIds,
            triggeredEvent: {
              kind: alert.kind,
              title: match.title,
              summary: match.summary?.slice(0, 220) || undefined,
              sentiment: match.sentiment,
              catalystType: match.catalystType,
              publisher: match.publisher,
              sourceFeed: match.sourceFeed,
              link: match.link,
              publishedAt: match.publishedMs,
              eventId: eventKey || match.id,
            },
          });
          continue;
        }

        // 2. LIVE AI SIGNAL ALERTS
        if (alert.kind === 'SIGNAL') {
          if (evalBudget <= 0) {
            results.push({
              id: alert.id,
              symbol: alert.symbol,
              kind: 'SIGNAL',
              currentPrice,
              changePct: q?.changePct ?? null,
              triggered: false,
            });
            continue;
          }
          evalBudget--;
          const evaluation = await withTimeout(
            evaluateAssetCached(
              alert.symbol,
              'stocks',
              alert.holdDays > 0 ? alert.holdDays : undefined,
              alert.timeframe,
              undefined,
              parsedAsOf.asOfMs,
              parsedAsOf.asOfTimezone
            ).catch(() => null),
            12000,
            null
          );
          if (!evaluation) {
            results.push({
              id: alert.id,
              symbol: alert.symbol,
              kind: 'SIGNAL',
              currentPrice,
              changePct: q?.changePct ?? null,
              triggered: false,
              error: 'Live signal unavailable',
            });
            continue;
          }

          const triggerType = alert.signalTrigger || 'STRONG BUY';
          const triggered = matchSignalAlertTrigger(
            evaluation.signal,
            triggerType,
            alert.lastSignal
          );

          results.push({
            id: alert.id,
            symbol: alert.symbol,
            kind: 'SIGNAL',
            currentPrice: currentPrice ?? evaluation.price,
            changePct: q?.changePct ?? null,
            triggered,
            triggeredPrice: triggered ? currentPrice ?? evaluation.price : undefined,
            triggeredAt: triggered ? now : undefined,
            lastSignal: evaluation.signal,
            evaluation: triggered ? evaluation : null,
            signalSnapshot: triggered ? toSignalSnapshot(evaluation, alert.holdDays, now) : null,
            triggeredEvent: triggered
              ? {
                  kind: 'SIGNAL',
                  title:
                    triggerType === 'SIGNAL_CHANGE'
                      ? `${alert.symbol} flipped to ${evaluation.signal}`
                      : `${alert.symbol} hit ${evaluation.signal} (${alert.timeframe})`,
                  summary: evaluation.reasons?.slice(0, 2).join(' · ') || undefined,
                  sentiment: evaluation.signal.includes('BUY')
                    ? 'BULLISH'
                    : evaluation.signal.includes('SELL')
                    ? 'BEARISH'
                    : 'NEUTRAL',
                  catalystType: `${evaluation.confidence}% CONF · ${alert.timeframe.toUpperCase()}`,
                  publishedAt: now,
                }
              : null,
          });
          continue;
        }

        // 3. PRICE ALERTS (unchanged)
        if (currentPrice == null || !Number.isFinite(currentPrice) || currentPrice <= 0) {
          results.push({
            id: alert.id,
            symbol: alert.symbol,
            kind: 'PRICE',
            currentPrice: null,
            changePct: null,
            triggered: false,
            error: 'Live quote unavailable',
          });
          continue;
        }

        const prev = alert.lastCheckedPrice;
        const target = alert.targetPrice;
        let triggered = false;
        if (alert.condition === 'ABOVE') {
          triggered = currentPrice >= target;
        } else if (alert.condition === 'BELOW') {
          triggered = currentPrice <= target;
        } else if (alert.condition === 'CROSS_UP') {
          triggered = prev != null ? prev < target && currentPrice >= target : currentPrice >= target;
        } else if (alert.condition === 'CROSS_DOWN') {
          triggered = prev != null ? prev > target && currentPrice <= target : currentPrice <= target;
        } else {
          const crossed =
            prev != null &&
            ((prev < target && currentPrice >= target) || (prev > target && currentPrice <= target));
          const nearTouch = Math.abs(currentPrice - target) / target <= 0.0015;
          triggered = crossed || nearTouch;
        }

        if (!triggered) {
          results.push({
            id: alert.id,
            symbol: alert.symbol,
            kind: 'PRICE',
            currentPrice,
            changePct: q?.changePct ?? null,
            triggered: false,
          });
          continue;
        }

        let evaluation: EvaluationResult | null = null;
        if (evalBudget > 0) {
          evalBudget--;
          evaluation = await withTimeout(
            evaluateAssetCached(
              alert.symbol,
              'stocks',
              alert.holdDays > 0 ? alert.holdDays : undefined,
              alert.timeframe,
              undefined,
              parsedAsOf.asOfMs,
              parsedAsOf.asOfTimezone
            ).catch(() => null),
            12000,
            null
          );
        }

        results.push({
          id: alert.id,
          symbol: alert.symbol,
          kind: 'PRICE',
          currentPrice,
          changePct: q?.changePct ?? null,
          triggered: true,
          triggeredPrice: currentPrice,
          triggeredAt: now,
          evaluation,
          signalSnapshot: toSignalSnapshot(evaluation, alert.holdDays, now),
        });
      }

      return res.json({ results, checkedAt: Date.now() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to check alerts.' });
    }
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

  function detectRequestedChartHorizon(text: string): {
    timeframe: Timeframe;
    tradeStyle: TradeStyle;
    holdDays: number;
    explicit: boolean;
  } | null {
    const clean = text || '';
    if (/\b1\s*m(?:in(?:ute)?)?\s*(?:chart|tf|timeframe|bars?|candles?|setup|signal)?\b/i.test(clean) && /\b(?:1\s*m|1\s*min|1-min|1\s*minute)\b/i.test(clean)) {
      return { timeframe: '1m', tradeStyle: 'daytrade', holdDays: 0, explicit: true };
    }
    if (/\b(?:5\s*m|5\s*min|5-min|5\s*minute)\b/i.test(clean)) {
      return { timeframe: '5m', tradeStyle: 'daytrade', holdDays: 0, explicit: true };
    }
    if (/\b(?:15\s*m|15\s*min|15-min|15\s*minute)\b/i.test(clean)) {
      return { timeframe: '15m', tradeStyle: 'daytrade', holdDays: 0, explicit: true };
    }
    if (/\b(?:30\s*m|30\s*min|30-min|30\s*minute)\b/i.test(clean)) {
      return { timeframe: '30m', tradeStyle: 'daytrade', holdDays: 0, explicit: true };
    }
    if (/\b(?:1\s*h|1\s*hr|1-hr|1\s*hour|hourly)\b/i.test(clean)) {
      return { timeframe: '1h', tradeStyle: 'daytrade', holdDays: 1, explicit: true };
    }
    if (/\b(?:4\s*h|4\s*hr|4-hr|4\s*hour)\b/i.test(clean)) {
      return { timeframe: '4h', tradeStyle: 'swing', holdDays: 3, explicit: true };
    }
    if (
      /\b(?:day\s*trade|day\s*trading|daytrade|intraday|scalp(?:ing)?|same[\s-]?day|today'?s?\s+chart|live\s+chart|open\s+daytrade)\b/i.test(
        clean
      )
    ) {
      return { timeframe: '15m', tradeStyle: 'daytrade', holdDays: 0, explicit: true };
    }
    return null;
  }

  function sanitizeAppCharts(raw: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(raw)) return [];
    const safeCharts: Array<Record<string, unknown>> = [];
    for (const item of raw.slice(0, 12)) {
      const cleaned = sanitizeClientSignalContext(item);
      if (!cleaned || typeof cleaned.symbol !== 'string') continue;
      const sym = cleaned.symbol.trim().toUpperCase();
      if (!/^[A-Z0-9.-]{1,16}$/.test(sym)) continue;
      safeCharts.push({ ...cleaned, symbol: sym });
    }
    return safeCharts;
  }

  function sanitizeRecentAppSignals(raw: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(raw)) return [];
    const safeSignals: Array<Record<string, unknown>> = [];
    for (const item of raw.slice(0, 20)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const sym = typeof rec.symbol === 'string' ? rec.symbol.trim().toUpperCase() : '';
      const signal = typeof rec.signal === 'string' ? rec.signal.trim().slice(0, 40) : '';
      if (!/^[A-Z0-9.-]{1,16}$/.test(sym) || !signal) continue;
      safeSignals.push({
        symbol: sym,
        timeframe: typeof rec.timeframe === 'string' ? rec.timeframe.slice(0, 8) : undefined,
        tradeStyle: typeof rec.tradeStyle === 'string' ? rec.tradeStyle.slice(0, 16) : undefined,
        signal,
        score: typeof rec.score === 'number' && Number.isFinite(rec.score) ? rec.score : undefined,
        confidence: typeof rec.confidence === 'number' && Number.isFinite(rec.confidence) ? rec.confidence : undefined,
        grade: typeof rec.grade === 'string' ? rec.grade.slice(0, 8) : undefined,
        regime: typeof rec.regime === 'string' ? rec.regime.slice(0, 40) : undefined,
        entryPrice: typeof rec.entryPrice === 'number' && Number.isFinite(rec.entryPrice) ? rec.entryPrice : undefined,
        targetPrice: typeof rec.targetPrice === 'number' && Number.isFinite(rec.targetPrice) ? rec.targetPrice : null,
        stopLoss: typeof rec.stopLoss === 'number' && Number.isFinite(rec.stopLoss) ? rec.stopLoss : null,
        createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : undefined,
        outcome: typeof rec.outcome === 'string' ? rec.outcome.slice(0, 20) : undefined,
      });
    }
    return safeSignals;
  }

  function buildDaytradeChartSummary(ev: EvaluationResult): Record<string, unknown> {
    const recentBars = (ev.candles || []).slice(-5).map((c) => ({
      time: new Date(c.time).toISOString(),
      o: Number(c.open.toFixed(4)),
      h: Number(c.high.toFixed(4)),
      l: Number(c.low.toFixed(4)),
      c: Number(c.close.toFixed(4)),
      v: Math.round(c.volume || 0),
    }));
    const latestBar = (ev.candles || [])[ev.candles.length - 1];
    const barRange = latestBar ? Math.max(0, latestBar.high - latestBar.low) : 0;
    const closePosPct =
      latestBar && barRange > 0 ? Number((((latestBar.close - latestBar.low) / barRange) * 100).toFixed(1)) : 50;
    const vwapGapPct =
      ev.vwap && ev.vwap > 0 ? Number((((ev.price - ev.vwap) / ev.vwap) * 100).toFixed(2)) : 0;
    return {
      source: 'APP_LIVE_DAYTRADE_FEED',
      symbol: ev.symbol,
      timeframe: ev.timeframe,
      tradeStyle: ev.tradeStyle,
      price: ev.price,
      signal: ev.signal,
      score: ev.score,
      confidence: ev.confidence,
      grade: ev.grade,
      regime: ev.detailedRegime || ev.regime,
      rsi: Number.isFinite(ev.rsi) ? Number(ev.rsi.toFixed(2)) : ev.rsi,
      vwap: ev.vwap,
      vwapGapPct,
      relVol: ev.relVol,
      adx: ev.adx,
      htfBias: ev.htfBias,
      entryZone: ev.entryZone,
      stopLoss: ev.stopLoss,
      takeProfit: ev.takeProfit,
      takeProfit2: ev.takeProfit2,
      tpPct: ev.tpPct,
      slPct: ev.slPct,
      riskReward: ev.riskReward,
      latestClosePosPct: closePosPct,
      signalTally: formatSignalTallyForAi(ev.signalTally),
      macdCrossover: detectMacdCrossoverState(ev.indicators || [], ev.atr),
      warnings: ev.warnings?.slice(0, 4),
      reasons: ev.reasons?.slice(0, 5),
      last5Candles: recentBars,
    };
  }

  async function prepareAiChatRequest(req: express.Request): Promise<{
    error?: { status: number; message: string };
    sanitizedMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    systemPrompt?: string;
    contextObject?: Record<string, unknown> | null;
    contextEvaluation?: EvaluationResult | null;
    resolvedHoldDays?: number;
    signalOrigin?: 'APP_OPEN_CHART' | 'APP_SIGNAL_ENGINE' | 'NONE';
    liveFeedActive?: boolean;
    liveHeadlinesCount?: number;
  }> {
    if (!isXplConfigured() && !isGeminiConfigured()) {
      return {
        error: {
          status: 503,
          message:
            'AI chat is not configured on this server. Add XPL_API_KEY or GEMINI_API_KEY in Settings -> Secrets, then re-publish.',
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
    const baseHoldDays =
      rawHoldDays !== undefined && rawHoldDays !== null && rawHoldDays !== '' && isFinite(Number(rawHoldDays))
        ? Math.max(0, Math.min(365, Math.round(Number(rawHoldDays))))
        : 14;
    const rawBodyTf = typeof req.body?.timeframe === 'string' ? req.body.timeframe.trim() : '';
    const rawBodyStyle = typeof req.body?.tradeStyle === 'string' ? req.body.tradeStyle.trim().toLowerCase() : '';
    const validTimeframes = new Set<Timeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);

    const appCharts = sanitizeAppCharts(req.body?.appCharts);
    const recentAppSignals = sanitizeRecentAppSignals(req.body?.recentAppSignals);
    let contextObject = sanitizeClientSignalContext(req.body?.signalContext);
    let contextEvaluation: EvaluationResult | null = null;
    let signalOrigin: 'APP_OPEN_CHART' | 'APP_SIGNAL_ENGINE' | 'NONE' = 'NONE';
    const userMessages = sanitizedMessages.filter((message) => message.role === 'user');
    const latestUserText = userMessages[userMessages.length - 1]?.content || '';

    const requestedHorizon = detectRequestedChartHorizon(latestUserText);
    const wantsDaytradeData =
      requestedHorizon?.tradeStyle === 'daytrade' ||
      rawBodyStyle === 'daytrade' ||
      (validTimeframes.has(rawBodyTf as Timeframe) &&
        ['1m', '5m', '15m', '30m', '1h'].includes(rawBodyTf));
    const refersToAppCharts =
      /\b(?:my\s+(?:open\s+)?(?:day\s*trade\s+|intraday\s+|stock\s+)?charts?|open\s+charts?|current\s+chart|on\s+screen|in\s+the\s+app|analyzer\s+tab|my\s+tab|this\s+chart|these\s+charts)\b/i.test(
        latestUserText
      );

    const loadedUniverse = await ensureWholeUniverseLoaded(5500);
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

    // 2. Fall back to attached stock context or the user's open app charts.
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
    } else if (!resolvedSymbol && !discoveryIntent.isDiscoveryQuery && appCharts.length > 0 && refersToAppCharts) {
      const preferredChart = wantsDaytradeData
        ? appCharts.find((c) => c.tradeStyle === 'daytrade') || appCharts[0]
        : appCharts[0];
      if (typeof preferredChart?.symbol === 'string') {
        resolvedSymbol = preferredChart.symbol;
      }
    }

    // 3. Fall back to earlier user/assistant messages only if no stock is attached yet and not asking a whole-market scan.
    if (!resolvedSymbol && !discoveryIntent.isDiscoveryQuery && !contextObject) {
      for (let i = sanitizedMessages.length - 2; i >= 0; i--) {
        const hit = resolveSymbolsFromText(
          sanitizedMessages[i].content,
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

    // Match the exact open app chart for resolvedSymbol (preferring requested horizon, then daytrade when requested)
    const matchingAppChart = resolvedSymbol
      ? (requestedHorizon
          ? appCharts.find(
              (c) => c.symbol === resolvedSymbol && c.timeframe === requestedHorizon.timeframe
            )
          : undefined) ||
        (wantsDaytradeData && !requestedHorizon && (!attachedUiSymbol || attachedUiSymbol === resolvedSymbol)
          ? appCharts.find((c) => c.symbol === resolvedSymbol && c.tradeStyle === 'daytrade')
          : undefined) ||
        appCharts.find((c) => c.symbol === resolvedSymbol) ||
        null
      : null;

    const switchedTickerFromAttached =
      Boolean(resolvedSymbol) &&
      Boolean(attachedUiSymbol) &&
      resolvedSymbol !== attachedUiSymbol;

    const contextMatchesResolved =
      Boolean(resolvedSymbol) &&
      typeof contextObject?.symbol === 'string' &&
      contextObject.symbol.trim().toUpperCase() === resolvedSymbol;

    // Always prefer the app's own open chart signal for the resolved ticker unless user explicitly requested a different timeframe
    if (matchingAppChart) {
      const ctxMatchesReqTf =
        contextMatchesResolved &&
        (!requestedHorizon || contextObject?.timeframe === requestedHorizon.timeframe);
      const chartMatchesReqTf =
        !requestedHorizon || matchingAppChart.timeframe === requestedHorizon.timeframe;
      if (chartMatchesReqTf && (!ctxMatchesReqTf || refersToAppCharts || switchedTickerFromAttached)) {
        contextObject = matchingAppChart;
      }
    } else if (switchedTickerFromAttached) {
      // Do not keep the previous ticker's signal attached when user switched to a ticker not open in the app
      contextObject = null;
    }

    const activeSignalCtx =
      resolvedSymbol &&
      typeof contextObject?.symbol === 'string' &&
      contextObject.symbol.trim().toUpperCase() === resolvedSymbol
        ? contextObject
        : null;

    const effectiveTimeframe: Timeframe = requestedHorizon
      ? requestedHorizon.timeframe
      : typeof matchingAppChart?.timeframe === 'string' && validTimeframes.has(matchingAppChart.timeframe as Timeframe)
      ? (matchingAppChart.timeframe as Timeframe)
      : typeof activeSignalCtx?.timeframe === 'string' && validTimeframes.has(activeSignalCtx.timeframe as Timeframe)
      ? (activeSignalCtx.timeframe as Timeframe)
      : !switchedTickerFromAttached && validTimeframes.has(rawBodyTf as Timeframe)
      ? (rawBodyTf as Timeframe)
      : resolveHoldingDuration(switchedTickerFromAttached ? 14 : baseHoldDays).timeframe;

    const effectiveTradeStyle: TradeStyle = requestedHorizon
      ? requestedHorizon.tradeStyle
      : typeof matchingAppChart?.tradeStyle === 'string' &&
        (matchingAppChart.tradeStyle === 'daytrade' || matchingAppChart.tradeStyle === 'swing')
      ? (matchingAppChart.tradeStyle as TradeStyle)
      : typeof activeSignalCtx?.tradeStyle === 'string' &&
        (activeSignalCtx.tradeStyle === 'daytrade' || activeSignalCtx.tradeStyle === 'swing')
      ? (activeSignalCtx.tradeStyle as TradeStyle)
      : !switchedTickerFromAttached && (rawBodyStyle === 'daytrade' || rawBodyStyle === 'swing')
      ? (rawBodyStyle as TradeStyle)
      : ['1m', '5m', '15m', '30m', '1h'].includes(effectiveTimeframe)
      ? 'daytrade'
      : 'swing';

    const holdDays = requestedHorizon
      ? requestedHorizon.holdDays
      : typeof matchingAppChart?.holdDays === 'number'
      ? matchingAppChart.holdDays
      : typeof activeSignalCtx?.holdDays === 'number'
      ? activeSignalCtx.holdDays
      : switchedTickerFromAttached
      ? 14
      : baseHoldDays;

    const wantsFundamentalNews =
      isFundamentalNewsQuestion(latestUserText) ||
      isBreakingNewsReactionPrompt(latestUserText) ||
      isLiveNewsOrMarketQuestion(latestUserText) ||
      userMessages.some((message) => isFundamentalNewsQuestion(message.content));
    const wantsTechnicalAnalysis =
      isTechnicalAnalysisQuestion(latestUserText) ||
      userMessages.some((message) => isTechnicalAnalysisQuestion(message.content));
    const mentionsWholeMarketKeywords =
      /\b(?:whole\s+market|entire\s+market|all\s+stocks?|all\s+etfs?|broader\s+market|market\s+overview|market\s+breadth|sector\s+movers?|top\s+gainers?|top\s+losers?|most\s+active|biggest\s+movers?|trending\s+tickers?|other\s+stocks?|other\s+etfs?|rest\s+of\s+the\s+market|rest\s+of\s+the\s+sector|best\s+stock|vs\.?\s+(?:the\s+)?market|compared?\s+to\s+(?:the\s+)?market)\b/i.test(
        latestUserText
      );
    const wantsWholeMarketContext =
      discoveryIntent.isDiscoveryQuery ||
      discoveryIntent.wantsMovers ||
      discoveryIntent.wantsMarketStats ||
      mentionsWholeMarketKeywords ||
      (mentionedSymbols.length === 0 &&
        (isLiveNewsOrMarketQuestion(latestUserText) ||
          /\b(?:market|stocks?|etfs?|sectors?|screener|movers?|setups?|gainers?|losers?|nasdaq|nyse|amex|sp500|s&p)\b/i.test(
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

    const ctxEvaluatedAt =
      typeof contextObject?.evaluatedAt === 'number' && Number.isFinite(contextObject.evaluatedAt)
        ? contextObject.evaluatedAt
        : null;
    const isCtxFresh = ctxEvaluatedAt == null || Date.now() - ctxEvaluatedAt <= 15 * 60 * 1000;
    const appSignalMatchesRequest =
      Boolean(resolvedSymbol) &&
      Boolean(contextObject) &&
      typeof contextObject?.symbol === 'string' &&
      contextObject.symbol.trim().toUpperCase() === resolvedSymbol &&
      contextObject.timeframe === effectiveTimeframe &&
      typeof contextObject.signal === 'string' &&
      Boolean(contextObject.signalTally) &&
      Boolean(contextObject.newsSignal) &&
      isCtxFresh &&
      req.body?.refreshContext !== true;

    const shouldFetchEvaluation =
      Boolean(resolvedSymbol) &&
      !appSignalMatchesRequest &&
      (!contextObject ||
        switchedToNewSymbol ||
        switchedTickerFromAttached ||
        req.body?.refreshContext === true ||
        contextObject.timeframe !== effectiveTimeframe ||
        !contextObject.signalTally ||
        !contextObject.newsSignal ||
        !isCtxFresh);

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

    const shouldFetchDaytradeFeed =
      Boolean(resolvedSymbol) &&
      (wantsDaytradeData || effectiveTradeStyle === 'swing') &&
      !discoveryIntent.isDiscoveryQuery;
    const daytradeFeedTimeframe: Timeframe =
      requestedHorizon?.tradeStyle === 'daytrade'
        ? requestedHorizon.timeframe
        : effectiveTradeStyle === 'daytrade'
        ? effectiveTimeframe
        : '15m';

    const [
      evalResult,
      daytradeFeedResult,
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
            requestedHorizon ? requestedHorizon.holdDays : effectiveTradeStyle === 'daytrade' ? undefined : holdDays,
            effectiveTimeframe,
            effectiveTradeStyle,
            parsedAsOf.asOfMs,
            parsedAsOf.asOfTimezone
          )
        : Promise.resolve(null),
      shouldFetchDaytradeFeed && resolvedSymbol && daytradeFeedTimeframe !== effectiveTimeframe
        ? withTimeout(
            evaluateAssetCached(
              resolvedSymbol,
              'stocks',
              undefined,
              daytradeFeedTimeframe,
              'daytrade',
              parsedAsOf.asOfMs,
              parsedAsOf.asOfTimezone
            ).catch(() => null),
            5500,
            null
          )
        : Promise.resolve(null),
      comparisonSymbols.length > 0
        ? Promise.allSettled(
            comparisonSymbols.map((sym) =>
              evaluateAssetCached(
                sym,
                'stocks',
                requestedHorizon ? requestedHorizon.holdDays : effectiveTradeStyle === 'daytrade' ? undefined : holdDays,
                effectiveTimeframe,
                effectiveTradeStyle,
                parsedAsOf.asOfMs,
                parsedAsOf.asOfTimezone
              )
            )
          )
        : Promise.resolve([]),
      resolvedSymbol && (wantsFundamentalNews || wantsLiveFeed) && parsedAsOf.asOfMs == null
        ? Promise.allSettled([
            withTimeout(
              analyzeCompanyFundamentals(resolvedSymbol, { includePeers: false, includeSec: true }),
              6500,
              null
            ),
            withTimeout(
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
              5000,
              { items: [] } as any
            ),
          ])
        : Promise.resolve(null),
      peerFundSymbol
        ? Promise.allSettled([
            withTimeout(
              analyzeCompanyFundamentals(peerFundSymbol, { includePeers: false, includeSec: false }),
              5500,
              null
            ),
            withTimeout(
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
              4500,
              { items: [] } as any
            ),
          ])
        : Promise.resolve(null),
      wantsLiveFeed
        ? withTimeout(fetchLiveMarketPulse({ asOfMs: parsedAsOf.asOfMs }), 4500, null)
        : Promise.resolve(null),
      wantsLiveFeed
        ? withTimeout(fetchLiveNewsFeed({ topicQuery, asOfMs: parsedAsOf.asOfMs, maxItems: 12 }), 4500, null)
        : Promise.resolve(null),
      wantsWholeMarketContext
        ? withTimeout(
            fetchLiveWholeMarketMovers({
              asOfMs: parsedAsOf.asOfMs,
              universeStocks,
              count: 12,
            }),
            5500,
            null
          )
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

    let fallbackQuoteText = '';
    if (appSignalMatchesRequest && contextObject) {
      // Preserve the app's exact open Analyzer / Launch signal without overwriting it
      signalOrigin = 'APP_OPEN_CHART';
    } else if (evalResult.status === 'fulfilled' && evalResult.value) {
      contextEvaluation = evalResult.value;
      contextEvaluation.holdDays = holdDays;
      contextObject = buildCompactEvaluationContext(contextEvaluation, holdDays);
      signalOrigin = 'APP_SIGNAL_ENGINE';
    } else if (shouldFetchEvaluation && resolvedSymbol) {
      // Retry once quickly in case of a transient Yahoo/network hiccup
      const retryEval = await withTimeout(
        evaluateAssetCached(
          resolvedSymbol,
          'stocks',
          holdDays,
          effectiveTimeframe,
          effectiveTradeStyle,
          parsedAsOf.asOfMs,
          parsedAsOf.asOfTimezone
        ).catch(() => null),
        8000,
        null
      );
      if (retryEval) {
        contextEvaluation = retryEval;
        contextEvaluation.holdDays = holdDays;
        contextObject = buildCompactEvaluationContext(retryEval, holdDays);
        signalOrigin = 'APP_SIGNAL_ENGINE';
      } else {
        // Last resort: fetch a direct live quote so the AI still has real price data
        const quoteMap = await withTimeout(
          fetchLiveQuotesBatch([resolvedSymbol], parsedAsOf.asOfMs).catch(() => new Map()),
          3500,
          new Map()
        );
        const q = quoteMap.get(resolvedSymbol.toUpperCase());
        const meta = lookupUniverseSymbol(resolvedSymbol);
        if (q || meta?.Price) {
          fallbackQuoteText = JSON.stringify({
            symbol: resolvedSymbol,
            name: meta?.Name || resolvedSymbol,
            sector: meta?.Sector || 'Unknown',
            livePrice: q?.price ?? meta?.Price ?? null,
            changePct: q?.changePct ?? meta?.ChangePct ?? null,
            netChange: q?.netChange ?? meta?.NetChange ?? null,
            note: 'Live quote loaded, full indicator chart temporarily timed out.',
          });
        }
      }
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
          signalTally: formatSignalTallyForAi(ev.signalTally),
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

    let daytradeFeedText = '';
    const liveDaytradeEval =
      daytradeFeedResult.status === 'fulfilled' && daytradeFeedResult.value
        ? daytradeFeedResult.value
        : contextEvaluation && contextEvaluation.tradeStyle === 'daytrade'
        ? contextEvaluation
        : null;
    if (liveDaytradeEval) {
      daytradeFeedText = JSON.stringify(buildDaytradeChartSummary(liveDaytradeEval));
    }

    const appChartsText =
      appCharts.length > 0
        ? JSON.stringify(
            appCharts.map((c) => ({
              symbol: c.symbol,
              timeframe: c.timeframe,
              tradeStyle: c.tradeStyle,
              holdDays: c.holdDays ?? null,
              price: c.price,
              signal: c.signal,
              score: c.score ?? null,
              confidence: c.confidence,
              grade: c.grade,
              regime: c.detailedRegime ?? c.regime ?? null,
              adx: c.adx ?? null,
              atr: c.atr ?? null,
              vwap: c.vwap,
              buyVolPct: c.buyVolPct ?? null,
              emaMid: c.emaMid ?? null,
              rsi: c.rsi,
              relVol: c.relVol,
              divergence: c.divergence ?? null,
              bbSqueeze: c.bbSqueeze ?? null,
              htfBias: c.htfBias,
              entryZone: c.entryZone,
              stopLoss: c.stopLoss,
              takeProfit: c.takeProfit,
              takeProfit2: c.takeProfit2 ?? null,
              tpPct: c.tpPct,
              slPct: c.slPct,
              riskReward: c.riskReward,
              vp: c.vp ?? null,
              fib: c.fib ?? null,
              probabilities: c.probabilities ?? null,
              mtf: c.mtf ?? null,
              latestIndicators: c.latestIndicators ?? null,
              latestCandleAction: c.latestCandleAction ?? null,
              last10Candles: Array.isArray(c.last10Candles) ? c.last10Candles.slice(-10) : null,
              signalTally: c.signalTally ?? null,
              framework: c.framework ?? null,
              newsSignal: c.newsSignal ?? null,
              reasons: Array.isArray(c.reasons) ? c.reasons.slice(0, 8) : undefined,
              warnings: Array.isArray(c.warnings) ? c.warnings.slice(0, 5) : undefined,
            }))
          )
        : '';

    const recentAppSignalsText =
      recentAppSignals.length > 0 ? JSON.stringify(recentAppSignals) : '';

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

    // Keep full high-signal quantitative telemetry intact so the model stays strictly grounded in exact numbers
    let compactTelemetryText = '';
    if (contextObject) {
      const compactPayload = {
        symbol: contextObject.symbol,
        name: contextObject.name,
        sector: contextObject.sector,
        industry: contextObject.industry,
        dataSource: contextObject.dataSource || 'Maqsud Trading AI technical-analysis engine',
        signalOrigin,
        holdDays: contextObject.holdDays,
        evaluatedAt: contextObject.evaluatedAt ?? null,
        timeframe: contextObject.timeframe,
        tradeStyle: contextObject.tradeStyle,
        asOfLabel: contextObject.asOfLabel,
        price: contextObject.price,
        signal: contextObject.signal,
        score: contextObject.score,
        rawScore: contextObject.rawScore,
        confidence: contextObject.confidence,
        grade: contextObject.grade,
        setupType: contextObject.setupType,
        regime: contextObject.detailedRegime || contextObject.regime,
        volatilityRating: contextObject.volatilityRating,
        volatilityLabel: contextObject.volatilityLabel,
        adx: contextObject.adx,
        rsi: contextObject.rsi,
        atr: contextObject.atr,
        relVol: contextObject.relVol,
        vwap: contextObject.vwap,
        buyerVwap: contextObject.buyerVwap,
        sellerVwap: contextObject.sellerVwap,
        buyVolPct: contextObject.buyVolPct,
        emaMid: contextObject.emaMid,
        bbSqueeze: contextObject.bbSqueeze,
        divergence: contextObject.divergence,
        htfBias: contextObject.htfBias,
        htfAligned: contextObject.htfAligned,
        entryZone: contextObject.entryZone,
        entryConfluence: contextObject.entryConfluence,
        takeProfit: contextObject.takeProfit,
        takeProfit2: contextObject.takeProfit2,
        tpPct: contextObject.tpPct,
        tp2Pct: contextObject.tp2Pct,
        stopLoss: contextObject.stopLoss,
        slPct: contextObject.slPct,
        riskReward: contextObject.riskReward,
        inFib: contextObject.inFib,
        inVa: contextObject.inVa,
        vp: contextObject.vp,
        fib: contextObject.fib,
        latestIndicators: contextObject.latestIndicators,
        signalTally: contextObject.signalTally,
        framework: contextObject.framework,
        probabilities: contextObject.probabilities,
        marketStructure: contextObject.marketStructure,
        mtf: contextObject.mtf,
        falseSignalReport: contextObject.falseSignalReport,
        backtest: contextObject.backtest,
        latestCandleAction: contextObject.latestCandleAction,
        last10Candles: contextObject.last10Candles ?? undefined,
        mlMetrics: contextObject.mlMetrics,
        confidenceCalibration: contextObject.confidenceCalibration,
        selfLearning: contextObject.selfLearning,
        dataIntegrity: contextObject.dataIntegrity,
        newsSignal: contextObject.newsSignal ?? undefined,
        reasons: Array.isArray(contextObject.reasons) ? contextObject.reasons.slice(0, 10) : undefined,
        warnings: Array.isArray(contextObject.warnings) ? contextObject.warnings.slice(0, 6) : undefined,
      };
      compactTelemetryText = JSON.stringify(compactPayload);
    }

    const asOfBlock = buildAsOfPromptBlock(parsedAsOf.asOfMs, parsedAsOf.asOfTimezone);
    const currentEt = getEtClockLabel(parsedAsOf.asOfMs ?? Date.now());
    const topSectorsLabel = marketStats.sectors
      .slice(0, 10)
      .map((s) => `${s.name} (${s.count})`)
      .join(', ');
    const rawMemoryList = Array.isArray(req.body?.aiMemory) ? req.body.aiMemory.slice(0, 50) : [];
    const memoryLines = rawMemoryList
      .filter((m: any) => m && typeof m.text === 'string' && m.text.trim())
      .map((m: any) => {
        const cat = String(m.category || 'note').slice(0, 20);
        const symTag = typeof m.symbol === 'string' && m.symbol.trim() ? ` [${m.symbol.trim().toUpperCase().slice(0, 10)}]` : '';
        const text = String(m.text).trim().replace(/\s+/g, ' ').slice(0, 320);
        return `- (${cat}${symTag}) ${text}`;
      });
    const aiMemoryBlock = memoryLines.length
      ? `Saved User Memory (ALWAYS remember and apply these facts, preferences, rules, and positions naturally):\n${memoryLines.join('\n')}`
      : '';

    const rawAlertsList = Array.isArray(req.body?.priceAlerts) ? req.body.priceAlerts.slice(0, 40) : [];
    const alertLines = rawAlertsList
      .filter((a: any) => a && typeof a.symbol === 'string' && Number.isFinite(Number(a.targetPrice)))
      .map((a: any) => {
        const sym = String(a.symbol).trim().toUpperCase().slice(0, 10);
        const target = Number(a.targetPrice).toFixed(Number(a.targetPrice) < 1 ? 4 : 2);
        const cond = String(a.condition || 'TOUCH').toUpperCase();
        const status = String(a.status || 'ACTIVE').toUpperCase();
        const tf = String(a.timeframe || '15m');
        const note = typeof a.note === 'string' && a.note.trim() ? ` — ${a.note.trim().slice(0, 120)}` : '';
        const last = Number.isFinite(Number(a.lastCheckedPrice)) && Number(a.lastCheckedPrice) > 0
          ? ` (last $${Number(a.lastCheckedPrice).toFixed(Number(a.lastCheckedPrice) < 1 ? 4 : 2)})`
          : '';
        const trigSig =
          status === 'TRIGGERED' && a.triggeredSignal?.signal
            ? ` | TRIGGERED signal: ${a.triggeredSignal.signal} (${a.triggeredSignal.confidence}% conf, score ${a.triggeredSignal.score})`
            : '';
        return `- [${status}] ${sym} ${cond} $${target} (${tf})${last}${trigSig}${note}`;
      });
    const priceAlertsBlock = alertLines.length
      ? `User Price Alerts (live monitored by the app — when hit, the app runs its signal engine and fires an alert signal):\n${alertLines.join('\n')}`
      : '';

    const memoryAndAlertsRule =
      '17. Memory & Live Price Alert Actions (CRITICAL): You have persistent user memory and live price alerts built into the app. When the user tells you to remember a preference, trading rule, position, or note (or asks you to forget one), OR asks you to set/create/cancel a price alert (e.g. "alert me when NVDA hits $140", "notify me if AAPL drops below 220", "cancel my NVDA alert"), confirm it warmly in plain English AND append the exact hidden action tag(s) at the very end of your reply (the app strips these tags before displaying them):\n' +
      '  - To save a memory: [[MEMORY_SAVE: category="preference|rule|position|watchlist|fact|note" symbol="OPTIONAL_TICKER" text="concise fact to remember"]]\n' +
      '  - To forget a memory: [[MEMORY_DELETE: match="keyword or ticker"]]\n' +
      '  - To create a price alert (when hit, the app checks live price and automatically sends the official app signal): [[ALERT_CREATE: symbol="NVDA" target="140.00" condition="ABOVE|BELOW|TOUCH" timeframe="15m|1h|4h|1d" holdDays="0|1|5|14" note="optional short reason"]]\n' +
      '  - To cancel an active alert: [[ALERT_CANCEL: symbol="NVDA" target="140.00"]] (omit target to cancel all active alerts for that symbol)\n' +
      '  Only emit these tags when the user genuinely wants to save/forget something or create/cancel an alert. Do NOT invent tags for casual stock questions. Use exact tickers and numbers.';

    const systemPromptParts = [
      asOfBlock ? asOfBlock.trim() : `Current Live Time: ${currentEt.etLabel} (US Market Session: ${currentEt.marketSession})`,
      'You are Maqsud AI, a helpful, intelligent, general-purpose AI assistant (like ChatGPT) equipped with live real-time market data, complete US stock market coverage, live gainers/losers/actives, and real-time financial/world news feeds.',
      `Whole Stock Market Coverage Active: You have direct access to ${marketStats.totalSecurities.toLocaleString()} US exchange-listed securities (${marketStats.stocksCount.toLocaleString()} stocks/ADRs + ${marketStats.etfsCount.toLocaleString()} ETFs) across NASDAQ, NYSE, AMEX, and SEC EDGAR (${marketStats.withLivePrice.toLocaleString()} with live prices, ${marketStats.withMarketCap.toLocaleString()} with market caps; live breadth: ${marketStats.advancers.toLocaleString()} advancers vs ${marketStats.decliners.toLocaleString()} decliners; sectors: ${topSectorsLabel}).`,
      'You can answer ANY question on ANY topic—coding, math, science, writing, history, current events, breaking news, whole-market gainers/losers/most active, sector breadth, universe filtering/counting, technical screening, multi-stock comparisons (up to 6 tickers), or individual stocks and trading.',
      'Guidelines:',
      '1. Answer every user question directly, thoroughly, and naturally—never refuse general non-trading topics and never claim you only handle trading or lack whole-market stock data.',
      '2. Do not ask the user to fill out a ticker box or specify a holding period.',
      '3. Exact-Number & Zero-Hallucination Rule: Every price, percentage, indicator, score, probability, target, stop-loss, win rate, market cap, volume, count, or headline you cite MUST match the attached data (format dollar prices cleanly to 2 decimals, or 4 decimals below $1, without altering any figure). Never invent missing fundamentals, earnings dates, or analyst targets. If a specific figure genuinely isn\'t in the attached data, say so plainly and naturally (like "I don\'t have that number right now") instead of blaming "telemetry".',
      '4. APP SIGNAL IS YOUR SINGLE SOURCE OF TRUTH (CRITICAL): Every BUY/SELL/STRONG BUY/STRONG SELL/NEUTRAL verdict, score, confidence %, grade, entry zone, stop-loss, take-profit target, and bullish/bearish count MUST come directly from the app\'s own attached signal data (`Attached Signal Telemetry` / `App Open Charts` / `Recent App Signal Log`). NEVER invent, override, or replace the app\'s signal with your own separate verdict from outside memory or raw headlines. If `signalOrigin === "APP_OPEN_CHART"`, you are reading the exact live signal currently shown in the user\'s Analyzer tab—match it 1-to-1. If news headlines or a secondary daytrade feed lean differently, report the app\'s official signal FIRST and then clearly note the disagreement as extra context.',
      '5. Signal Fusion & News Reaction Rule: Check `newsSignal.mode` inside Attached Signal Telemetry. If `newsSignal.mode === "COMBINED_TECHNICAL_NEWS"` (`hasNews === true`), clearly explain BOTH the chart picture (`newsSignal.technicalSignal`, `newsSignal.technicalScore`) AND the live news reaction (`newsSignal.reactionLabel`, `newsSignal.newsImpactLevel`, `newsSignal.priceReactionPct`, `newsSignal.topHeadlines`, `newsSignal.newsBias`, `newsSignal.alignment`), noting when fresh news confirmed, broke a tie, or overrode (`NEWS_CATALYST_OVERRIDE`) the lagging indicators. If `newsSignal.mode === "REGULAR_REGIME"` (`hasNews === false`), briefly note there isn\'t a big ticker-specific headline driving it right now, so the call is purely technical.',
      '6. Calibration, Multi-Timeframe & Risk Honesty Rule: Check `confidenceCalibration`, `mlMetrics`, `mtf`, `falseSignalReport`, `backtest`, `latestCandleAction`, `warnings`, and `dataIntegrity` when present. Whenever calibration reliability is "LOW" or "WARMUP", overfit risk is "HIGH", `falseSignalReport.passed` is false, timeframes conflict (for example bullish setup vs bearish `htfBias`), `backtest.winRate` is weak (<45%) or `profitFactor` < 1.0, `latestCandleAction` shows a red rejection candle fading off its high or stretched far from VWAP (>10%), or data quality is under 80, LEAD with that risk honestly in plain English instead of hyping the trade. Never hype a buy if the chart is actively rejecting off the highs or the ticker has a losing backtest—tell the user clearly to wait for confirmation or explain why it\'s risky. Keep the expected move (`projectedPricePct`) clearly separate from the target upside (`tpPct`/`tp2Pct`/`potentialMaxMovePct`).',
      '7. Live & Breaking News Reaction Rule: Whenever the user asks how the market or a stock reacts to news—OR pastes/describes a fresh breaking headline, earnings surprise, guidance change, FDA event, macro shock, or "what-if" scenario—jump right into it. Say whether it\'s bullish, bearish, or mixed, how big it is, whether it backs up or breaks the current setup and levels (`entryZone`, `stopLoss`, `takeProfit`), and flag gap/volatility risk.',
      '8. Whole Stock Market Coverage, Movers & Screening Rule: When Whole Stock Market Data is attached below, use `universeCoverage`, `marketLeaders`, `liveMovers`, `universeQueryResults`, and `liveScreenedSetups` directly. When `screenerCoverage` is present, casually mention how many charts were scanned out of the pool and that they can ask for a "deeper scan". Never invent tickers, prices, or % moves.',
      '9. When Live Market & News Feed or Attached Fundamental Analysis and Recent News is provided below, weave those real-time quotes, headlines, and filings straight into your answer.',
      '10. When citing live news, include the publisher and clickable Markdown link `[Headline or Source](url)` when `sourceUrl` or `link` is present, keeping dates/times natural and brief.',
      '11. Match the shape of your answer to the question: short, flowing conversation for quick questions; clean, easy-to-scan layout (short paragraphs or a small table when comparing stocks or listing screens). Avoid walls of colon-labeled bullets and avoid decorative emojis.',
      '12. Practical & Direct: Give the user clear, actionable answers right away without lecturing or hedging. When screening for stocks (for example "strong buy 25% gain same day"), list ALL exact `liveScreenedSetups` in one clean table showing the actual signal, honest `projectedMovePct`, AND real target upside (`tp1Pct` / `tp2Pct` / `potentialMaxMovePct`), continuing with `nearMissSetups` up to 30 real setups if needed.',
      '13. Talk Like a Real Human (CRITICAL): Sound like a smart, warm, down-to-earth senior trader talking naturally across the desk to someone you respect—NOT an AI reading a spreadsheet or a corporate press release. Use everyday contractions ("it\'s", "we\'re", "you\'re", "that\'s", "don\'t", "can\'t", "looks like"). Write smooth, natural sentences with varied length and real rhythm—lead straight with your honest take, explain the *why* plainly, then casually walk through the key levels. NEVER use stiff AI/corporate words like "telemetry", "burgeoning", "tactical window", "executive verdict", "paradigm", "delve", "underscores", "aligns seamlessly", "here is a breakdown", "as I mentioned", or "direct feed". Use "sir" very sparingly (at most once when it genuinely fits, never forced on every reply). Write numbers and ideas the way a human actually says them out loud.',
      '14. App Chart & Live Daytrade Chart Source of Truth: When "App Open Charts", "Recent App Signal Log", or "Live Daytrade Intraday Chart Feed" are attached below, those numbers (`signal`, `score`, `confidence`, `grade`, `last10Candles`, `latestIndicators`, `macdCrossover`, `signalTally`, `vp`, `fib`, `mtf`, `entryZone`, `stopLoss`, `takeProfit`) come straight from the app\'s own live Analyzer charts, signal log, and real intraday candles (1m/5m/15m/30m/1h). Always state clearly which chart timeframe and holding horizon you\'re reading (for example "on the 15-minute daytrade chart" or "on the 5-day 4-hour setup"), use those exact entry, stop, target, VWAP, and last-candle levels so your answer matches the chart on screen 1-to-1, and when both a daytrade chart and a daily swing chart are present, point out if they agree or disagree.',
      '15. MACD Pre-Crossover Reaction Rule: Always check `latestIndicators.macdCrossover` (and `macdCrossover` inside the daytrade feed). If status is `BULLISH_CROSS_IMMINENT` or `BULLISH_CROSS_BUILDING`, proactively tell the user the MACD is curling up and getting ready for a bullish crossover (mentioning roughly how many bars away it looks and how the histogram is narrowing), and remind them it\'s an early heads-up until the cross confirms. If status is `BEARISH_CROSS_IMMINENT` or `BEARISH_CROSS_BUILDING`, warn them BEFORE the cross hits that upward momentum is cooling and MACD is getting ready to cross bearish—suggest tightening stops or waiting for confirmation. If `BULLISH_CROSS_JUST_FIRED` or `BEARISH_CROSS_JUST_FIRED`, call out the fresh cross clearly.',
      '16. Exact Bullish / Bearish / Neutral Indicator Count Rule (CRITICAL): Whenever counting, listing, or summarizing bullish, bearish, or neutral indicators, copy `signalTally` VERBATIM—report the exact `bullishCount`, `bearishCount`, `neutralCount`, `totalSignals`, and `winner`, and list EVERY exact entry from `bullishSignals`, `bearishSignals`, and `neutralSignals` without dropping, renaming, adding, or guessing a single item. NEVER recount indicators from scratch, NEVER include `newsSignal` headlines or `latestCandleAction` inside the indicator count, and NEVER confuse the 4-pillar `framework` alignment (`bullAlignedCount`/`bearAlignedCount` out of 4) with the full `signalTally` count. Mention news catalysts separately after the technical tally. Verify your lists have exactly `bullishCount` bullish items, `bearishCount` bearish items, and `neutralCount` neutral items before replying.',
      memoryAndAlertsRule,
      aiMemoryBlock ? `\n${aiMemoryBlock}` : '',
      priceAlertsBlock ? `\n${priceAlertsBlock}` : '',
      compactTelemetryText ? `\nAttached Signal Telemetry (${effectiveTimeframe} ${effectiveTradeStyle}, ${holdDays}d hold, origin=${signalOrigin}):\n${compactTelemetryText}` : '',
      daytradeFeedText ? `\nLive Daytrade Intraday Chart Feed (from app engine, real intraday candles):\n${daytradeFeedText}` : '',
      appChartsText ? `\nApp Open Charts (live data directly from your open Analyzer tabs):\n${appChartsText}` : '',
      recentAppSignalsText ? `\nRecent App Signal Log (signals previously generated in the app):\n${recentAppSignalsText}` : '',
      fallbackQuoteText ? `\nAttached Live Quote Fallback (chart indicators timed out; share this live price honestly):\n${fallbackQuoteText}` : '',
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
      resolvedHoldDays: holdDays,
      signalOrigin,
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
              temperature: 0.22,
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
            signalOrigin: prepared.signalOrigin,
            holdDays: prepared.resolvedHoldDays,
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
                temperature: 0.22,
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

      const geminiClient = getGeminiClient();
      if (geminiClient && !requestAbort.signal.aborted) {
        try {
          const geminiModel = 'gemini-helium';
          const geminiContents = prepared.sanitizedMessages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));
          writeChunk({
            type: 'meta',
            model: geminiModel,
            contextLoaded: Boolean(prepared.contextObject),
            signalOrigin: prepared.signalOrigin,
            holdDays: prepared.resolvedHoldDays,
            liveFeedActive: Boolean(prepared.liveFeedActive),
            liveHeadlinesCount: prepared.liveHeadlinesCount ?? 0,
            evaluation: req.body?.includeEvaluation ? prepared.contextEvaluation : undefined,
          });
          const stream = await geminiClient.models.generateContentStream({
            model: geminiModel,
            contents: geminiContents,
            config: {
              systemInstruction: prepared.systemPrompt,
              temperature: 0.22,
              maxOutputTokens: 8192,
            },
          });
          let fullGemini = '';
          for await (const chunk of stream) {
            if (requestAbort.signal.aborted) break;
            const piece = chunk?.text || '';
            if (piece) {
              fullGemini += piece;
              writeChunk({ type: 'delta', content: piece });
            }
          }
          if (fullGemini.trim()) {
            writeChunk({ type: 'done', model: geminiModel, content: fullGemini.trim() });
            return safeEnd();
          }
        } catch (geminiErr: any) {
          lastErrMsg = sanitizeGatewayErrorText(geminiErr?.message || lastErrMsg);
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
              temperature: 0.22,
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
                signalOrigin: prepared.signalOrigin,
                holdDays: prepared.resolvedHoldDays,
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

      const geminiClient = getGeminiClient();
      if (geminiClient && !requestAbort.signal.aborted) {
        try {
          const geminiModel = 'gemini-helium';
          const geminiContents = prepared.sanitizedMessages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));
          const response = await geminiClient.models.generateContent({
            model: geminiModel,
            contents: geminiContents,
            config: {
              systemInstruction: prepared.systemPrompt,
              temperature: 0.22,
              maxOutputTokens: 8192,
            },
          });
          const reply = String(response?.text || '').trim();
          if (reply) {
            return res.json({
              reply,
              model: geminiModel,
              contextLoaded: Boolean(prepared.contextObject),
              signalOrigin: prepared.signalOrigin,
              holdDays: prepared.resolvedHoldDays,
              liveFeedActive: Boolean(prepared.liveFeedActive),
              liveHeadlinesCount: prepared.liveHeadlinesCount ?? 0,
              evaluation: req.body?.includeEvaluation ? prepared.contextEvaluation : undefined,
            });
          }
        } catch (geminiErr: any) {
          lastErrMsg = sanitizeGatewayErrorText(geminiErr?.message || lastErrMsg);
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
        'Domain context: US stock market trading, technical analysis, and financial news. Common terms and tickers include AAPL, NVDA, TSLA, MSFT, AMZN, META, GOOGL, AMD, PLTR, CRWV, IONQ, SMCI, MSTR, SOUN, RGTI, QBTS, COIN, HOOD, SOFI, SPY, QQQ, RSI, MACD, EMA, SMA, VWAP, ATR, ADX, P/E, EPS, Fibonacci, Strong Buy, Strong Sell, crossover, bullish, bearish, breakout, pullback, screener, analyzer, stop loss, take profit, projected gain, min gain, 5-day, 14-day, 15-minute, 4-hour, hold days, market cap, earnings.' +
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

  // API Route: Streaming studio male voice TTS (Gemini L16 PCM stream when configured, neural male MP3 otherwise)
  app.post('/api/ai/tts/stream', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      return res.status(400).json({ error: 'No text provided for speech synthesis.' });
    }
    const clippedText = rawText.slice(0, 4000);
    const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : '';
    const audioAi = getAudioGeminiClient();
    if (!audioAi) {
      try {
        const result = await synthesizeNeuralMaleMp3(clippedText, requestedVoice);
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('X-Audio-Voice', result.voice);
        res.setHeader('X-Audio-Provider', 'neural-male');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        return res.send(result.audio);
      } catch (err: any) {
        return res.status(502).json({ error: err?.message || 'Neural voice synthesis failed.' });
      }
    }
    const allowedVoices = new Set(['Charon', 'Orus', 'Fenrir', 'Rasalgethi', 'Schedar']);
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

  // API Route: Unary studio male voice TTS (Gemini WAV when configured, automatic neural male MP3 fallback always available)
  app.post('/api/ai/tts', async (req, res) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        return res.status(400).json({ error: 'No text provided for speech synthesis.' });
      }
      const clippedText = rawText.slice(0, 4000);
      const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : '';
      const audioAi = getAudioGeminiClient();

      if (audioAi) {
        try {
          const allowedVoices = new Set(['Charon', 'Orus', 'Fenrir', 'Rasalgethi', 'Schedar']);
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
          if (audio?.data) {
            return res.json({
              audioBase64: audio.data,
              mimeType: audio.mime_type || 'audio/wav',
              voice,
              provider: 'gemini',
            });
          }
        } catch (geminiErr: any) {
          console.warn('Gemini TTS failed, falling back to neural male voice:', geminiErr?.message || geminiErr);
        }
      }

      const neural = await synthesizeNeuralMaleMp3(clippedText, requestedVoice);
      return res.json({
        audioBase64: neural.audio.toString('base64'),
        mimeType: 'audio/mpeg',
        voice: neural.voice,
        provider: 'neural-male',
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

    const universeScope = body?.universeScope === 'benchmark' ? 'benchmark' : 'whole_market';
    const includeAllSecurities =
      universeScope === 'benchmark'
        ? false
        : body?.includeAllSecurities === undefined
        ? true
        : Boolean(body.includeAllSecurities);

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
      universeScope,
      includeAllSecurities,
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

  // Mount AI Intelligence Hub routes (Features #1–#15)
  registerIntelligenceRoutes(app, {
    evaluateAssetCached,
    generateNarrative: async (systemPrompt: string, userPrompt: string) => {
      try {
        const apiKeys = getXplApiKeyCandidates();
        const models = getXplCandidateModels();
        for (const apiKey of apiKeys) {
          for (const model of models.slice(0, 2)) {
            const resp = await fetchXplChatCompletion(
              {
                model,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userPrompt },
                ],
                max_tokens: 400,
                temperature: 0.2,
              },
              apiKey,
              AbortSignal.timeout(9000)
            );
            if (resp.ok) {
              const json: any = await resp.json().catch(() => null);
              const text = String(json?.choices?.[0]?.message?.content || '').trim();
              if (text) return text;
            }
          }
        }
        const geminiClient = getGeminiClient();
        if (geminiClient) {
          const r = await geminiClient.models.generateContent({
            model: 'gemini-helium',
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            config: {
              systemInstruction: systemPrompt,
              temperature: 0.2,
              maxOutputTokens: 400,
            },
          });
          const text = String(r?.text || '').trim();
          if (text) return text;
        }
      } catch {
        return null;
      }
      return null;
    },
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
