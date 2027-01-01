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
import { runRegularScreener } from './src/engine/regularScreener.ts';
import { sanitizeCustomFilters } from './src/engine/customFilterEngine.ts';
import { PreMarketNewsFilters } from './src/types/premarketNews.ts';
import {
  fetchTickerNewsForSignal,
  runPreMarketNewsScreener,
  TickerSignalNewsResult,
} from './src/engine/preMarketNews.ts';
import {
  fetchStockNewsSearch,
  normalizeNewsLookbackHours,
} from './src/engine/stockNewsFetcher.ts';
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
  KeyHealthPool,
  classifyKeyCooldownMs,
  collectEnvApiKeys,
  extractErrorStatusAndMessage,
  isAccountOrAuthKeyError,
  isModelOnlyLockError,
  isRateLimitOrQuotaError,
} from './src/engine/apiKeyFailover.ts';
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
import {
  buildPineValidationCandles,
  checkIndicatorMatchesRequest,
  PINE_ENGINE_SPEC_PROMPT,
  validatePineScript,
} from './src/engine/pineScriptValidator.ts';
import { extractPineScriptsFromMarkdown } from './src/engine/pineIndicatorStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: [path.resolve(__dirname, '.env.local'), path.resolve(__dirname, '.env')], quiet: true });

const ANALYSIS_CACHE_TTL_MS = 45 * 1000;
const analysisCache = new Map<string, { timestamp: number; evaluation: any }>();

const GEMINI_KEY_NAME_PATTERN = /^GEMINI_(?:BACKUP_)?API_KEY(?:S|_\d+)?$/i;
const geminiKeyHealth = new KeyHealthPool();

function isValidGeminiApiKey(candidate: string | undefined): candidate is string {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  return Boolean(trimmed && trimmed !== 'MY_GEMINI_API_KEY' && !/\s/.test(trimmed));
}

function readEnvFileGeminiKeys(): string[] {
  const keys: string[] = [];
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(__dirname, filename);
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = dotenv.parse(fs.readFileSync(filePath, 'utf8'));
      keys.push(...collectEnvApiKeys(parsed, GEMINI_KEY_NAME_PATTERN, isValidGeminiApiKey));
    } catch {
      // ignore unreadable local env file
    }
  }
  return keys;
}

function getGeminiApiKeyCandidates(): string[] {
  const envKeys = collectEnvApiKeys(process.env, GEMINI_KEY_NAME_PATTERN, isValidGeminiApiKey);
  const fileKeys = readEnvFileGeminiKeys();
  const deduped = Array.from(new Set([...envKeys, ...fileKeys]));
  return geminiKeyHealth.orderKeys(deduped);
}

function isGeminiConfigured(): boolean {
  return getGeminiApiKeyCandidates().length > 0;
}

function createGeminiClient(apiKey: string, apiVersion?: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const cachedAudioAiClients = new Map<string, GoogleGenAI>();

function getGeminiClients(): Array<{ apiKey: string; client: GoogleGenAI }> {
  return getGeminiApiKeyCandidates().map((apiKey) => ({
    apiKey,
    client: createGeminiClient(apiKey),
  }));
}

function getAudioGeminiClients(): Array<{ apiKey: string; client: GoogleGenAI }> {
  return getGeminiApiKeyCandidates().map((apiKey) => {
    let client = cachedAudioAiClients.get(apiKey);
    if (!client) {
      client = createGeminiClient(apiKey, 'v1beta');
      cachedAudioAiClients.set(apiKey, client);
    }
    return { apiKey, client };
  });
}

function recordGeminiKeyError(apiKey: string, err: unknown): void {
  const { status, message } = extractErrorStatusAndMessage(err);
  const cooldownMs = classifyKeyCooldownMs(status, message);
  if (cooldownMs > 0) {
    geminiKeyHealth.markFailed(apiKey, cooldownMs);
  }
}

function makeAttemptAbortSignal(parentSignal: AbortSignal, timeoutMs: number): AbortSignal {
  if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)]);
  }
  return parentSignal;
}

function extractJsonObjectText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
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

const XPL_KEY_NAME_PATTERN = /^XPL_(?:BACKUP_)?API_KEY(?:S|_\d+)?$/i;
const xplKeyHealth = new KeyHealthPool();

// In-memory cache of per-key locked models so we skip them in 0ms without affecting other keys
const xplLockedModels = new Map<string, number>();
const XPL_LOCKED_MODEL_TTL_MS = 10 * 60 * 1000;

function xplLockCacheKey(apiKey: string, model: string): string {
  return `${apiKey.slice(-10)}:${model}`;
}

function isXplModelLockedError(msg: string): boolean {
  return isModelOnlyLockError(msg);
}

function isXplModelCachedLocked(apiKey: string, model: string): boolean {
  const k = xplLockCacheKey(apiKey, model);
  const ts = xplLockedModels.get(k);
  if (!ts) return false;
  if (Date.now() - ts > XPL_LOCKED_MODEL_TTL_MS) {
    xplLockedModels.delete(k);
    return false;
  }
  return true;
}

function recordXplKeyFailure(apiKey: string, status: number, message: string): boolean {
  const cooldownMs = classifyKeyCooldownMs(status, message);
  if (cooldownMs > 0) {
    xplKeyHealth.markFailed(apiKey, cooldownMs);
    return true;
  }
  return false;
}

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
      keys.push(...collectEnvApiKeys(parsed, XPL_KEY_NAME_PATTERN, isValidXplApiKey));
    } catch {
      // ignore unreadable local env file
    }
  }
  return keys;
}

function getXplApiKeyCandidates(): string[] {
  const envKeys = collectEnvApiKeys(
    process.env,
    XPL_KEY_NAME_PATTERN,
    isValidXplApiKey,
    [process.env.XPL_MODEL]
  );
  const fileKeys = readEnvFileXplKeys();
  const deduped = Array.from(new Set([...envKeys, ...fileKeys]));
  return xplKeyHealth.orderKeys(deduped);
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

const XPL_RETRY_DELAYS_MS = [300, 900] as const;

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
  signal: AbortSignal,
  options?: { allowRateLimitRetry?: boolean }
): Promise<Response> {
  const allowRateLimitRetry = options?.allowRateLimitRetry ?? true;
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

    if (isAccountOrAuthKeyError(response.status, errorMessage)) {
      return response;
    }

    if (!allowRateLimitRetry && isRateLimitOrQuotaError(response.status, errorMessage)) {
      return response;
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
    const geminiClients = getGeminiClients();
    if (geminiClients.length === 0) {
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

      for (const { apiKey, client: ai } of geminiClients) {
        try {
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
            geminiKeyHealth.markSucceeded(apiKey);
            const deskSummary: DeskSummary = {
              verdict: String(parsed.verdict),
              executionPlan: String(parsed.executionPlan),
              riskWarning: String(parsed.riskWarning),
              source: 'gemini-ai',
            };
            return res.json({ deskSummary });
          }
        } catch (err) {
          recordGeminiKeyError(apiKey, err);
        }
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
      '  - When the user asks you to generate, create, write, or build a custom indicator (or Pine Script): ALWAYS return concise, valid Pine Script v5 inside a fenced ```pine code block. The app compiles and verifies your script automatically before saving it to My Indicators so the user can toggle it right on their chart.\n' +
      PINE_ENGINE_SPEC_PROMPT.split('\n').map((line) => `    ${line}`).join('\n') + '\n' +
      '  Only emit memory/alert tags when the user genuinely wants to save/forget something or create/cancel an alert. Do NOT invent tags for casual stock questions. Use exact tickers and numbers.';

    const rawCustomIndicators: any[] = Array.isArray(req.body?.customIndicators)
      ? req.body.customIndicators.slice(-8)
      : [];
    const userMentionsIndicators = /\b(pine|indicator|script|my\s+indicator|oscillator|overlay|plot|plotshape|barcolor|hline|ema|sma|hma|alma|rsi|macd|vwap|bollinger|keltner|donchian|adx|dmi|mfi|stoch|supertrend|sar|modify|tweak|update|change|add\s+to\s+my)\b/i.test(
      sanitizedMessages[sanitizedMessages.length - 1]?.content || ''
    );
    const customIndicatorsBlock =
      rawCustomIndicators.length > 0 && userMentionsIndicators
        ? `User's Saved Custom Pine Indicators (if the user asks to edit, tweak, fix, or add to one of these, start from its exact code and keep its exact title):\n${rawCustomIndicators
            .map(
              (ci) =>
                `- "${String(ci?.title || 'Indicator').slice(0, 60)}" (overlay=${Boolean(ci?.overlay)}, visible=${Boolean(ci?.visible)})\n\`\`\`pine\n${String(ci?.code || '').slice(0, 3000)}\n\`\`\``
            )
            .join('\n')}`
        : '';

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
      customIndicatorsBlock ? `\n${customIndicatorsBlock}` : '',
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

  function extractRawPineFromRepair(rawText: string): string {
    const trimmed = String(rawText || '').trim();
    const fenceMatch = trimmed.match(/```(?:pine|pinescript|pine-script)?\s*\n([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) return fenceMatch[1].trim();
    return trimmed.replace(/^`+|`+$/g, '').trim();
  }

  async function requestPineScriptRepair(
    brokenCode: string,
    errorMsg: string,
    userRequest: string
  ): Promise<string | null> {
    const systemInstruction =
      'You are an expert Pine Script v5 compiler-repair engineer. Fix the broken indicator so it compiles with zero errors and matches the user intent. Output ONLY the raw corrected Pine Script v5 code with no markdown fences and no explanation.\n' +
      PINE_ENGINE_SPEC_PROMPT;
    const repairPrompt = [
      userRequest ? `Original user request: ${userRequest.slice(0, 400)}` : '',
      `Compiler error to fix: ${errorMsg}`,
      'Broken Pine Script:',
      brokenCode,
      'Return ONLY the corrected, complete Pine Script v5 code starting with //@version=5.',
    ].filter(Boolean).join('\n\n');

    // Primary: Gemini keys
    const geminiClients = getGeminiClients();
    for (const { apiKey: geminiApiKey, client: ai } of geminiClients) {
      try {
        const res = await ai.models.generateContent({
          model: 'gemini-helium',
          contents: [{ role: 'user', parts: [{ text: repairPrompt }] }],
          config: {
            systemInstruction,
            temperature: 0.08,
            maxOutputTokens: 2048,
          },
        });
        const text = extractRawPineFromRepair(String(res?.text || ''));
        if (text && /\b(plot|hline|plotshape)\s*\(/i.test(text)) {
          geminiKeyHealth.markSucceeded(geminiApiKey);
          return text;
        }
      } catch (err) {
        recordGeminiKeyError(geminiApiKey, err);
      }
    }

    // Failover: XPL keys/models
    const xplKeys = getXplApiKeyCandidates();
    const xplModels = getXplCandidateModels();
    for (let keyIdx = 0; keyIdx < xplKeys.length; keyIdx++) {
      const apiKey = xplKeys[keyIdx];
      const hasAlternateKey = keyIdx < xplKeys.length - 1;
      for (const model of xplModels) {
        if (isXplModelCachedLocked(apiKey, model)) continue;
        try {
          const upstreamRes = await fetchXplChatCompletion(
            {
              model,
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: repairPrompt },
              ],
              max_tokens: 2048,
              temperature: 0.08,
            },
            apiKey,
            AbortSignal.timeout(model.startsWith('gemma-') ? 35_000 : 18_000),
            { allowRateLimitRetry: !hasAlternateKey }
          );
          if (!upstreamRes.ok) {
            const rawErr = await upstreamRes.text().catch(() => '');
            if (isAccountOrAuthKeyError(upstreamRes.status, rawErr)) {
              recordXplKeyFailure(apiKey, upstreamRes.status, rawErr);
              break;
            }
            if (isXplModelLockedError(rawErr)) {
              xplLockedModels.set(xplLockCacheKey(apiKey, model), Date.now());
            }
            continue;
          }
          const envelope: any = await upstreamRes.json().catch(() => null);
          const text = extractRawPineFromRepair(String(envelope?.choices?.[0]?.message?.content || ''));
          if (text && /\b(plot|hline|plotshape)\s*\(/i.test(text)) {
            xplKeyHealth.markSucceeded(apiKey);
            return text;
          }
        } catch {
          continue;
        }
      }
    }

    return null;
  }

  async function verifyAndRepairPineScript(
    rawCode: string,
    options: {
      candles?: OHLCV[];
      userRequest?: string;
      fallbackTitle?: string;
      fallbackOverlay?: boolean;
    } = {}
  ): Promise<{
    ok: boolean;
    code: string;
    title: string;
    overlay: boolean;
    error?: string;
    repaired: boolean;
  }> {
    let check = validatePineScript(
      rawCode,
      options.candles,
      options.fallbackTitle || 'AI Indicator',
      options.fallbackOverlay
    );
    const getIssueMessage = (val: typeof check): string | null => {
      if (!val.ok) return val.error || 'Compilation error.';
      const reqIssues = checkIndicatorMatchesRequest(val.result, val.normalizedCode, options.userRequest || '');
      return reqIssues.length > 0 ? `Requirement mismatch: ${reqIssues.join(' ')}` : null;
    };

    let lastIssue = getIssueMessage(check);
    if (!lastIssue) {
      return {
        ok: true,
        code: check.normalizedCode,
        title: check.result.title,
        overlay: check.result.overlay,
        repaired: false,
      };
    }

    let currentCode = check.normalizedCode;
    let bestCompiled = check.ok ? check : null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const candidate = await requestPineScriptRepair(currentCode, lastIssue, options.userRequest || '');
      if (!candidate) break;
      const recheck = validatePineScript(
        candidate,
        options.candles,
        options.fallbackTitle || check.result.title || 'AI Indicator',
        options.fallbackOverlay
      );
      if (recheck.ok) bestCompiled = recheck;
      const nextIssue = getIssueMessage(recheck);
      if (!nextIssue) {
        return {
          ok: true,
          code: recheck.normalizedCode,
          title: recheck.result.title,
          overlay: recheck.result.overlay,
          repaired: true,
        };
      }
      currentCode = recheck.normalizedCode;
      lastIssue = nextIssue;
      check = recheck;
    }

    if (bestCompiled) {
      return {
        ok: true,
        code: bestCompiled.normalizedCode,
        title: bestCompiled.result.title,
        overlay: bestCompiled.result.overlay,
        repaired: true,
      };
    }

    return {
      ok: false,
      code: currentCode,
      title: check.result.title || options.fallbackTitle || 'AI Indicator',
      overlay: check.result.overlay,
      error: lastIssue,
      repaired: false,
    };
  }

  async function verifyAndRepairPineBlocksInMarkdown(
    markdown: string,
    userRequest = ''
  ): Promise<string> {
    if (!markdown || !markdown.includes('```')) return markdown;
    const blocks = extractPineScriptsFromMarkdown(markdown);
    if (blocks.length === 0) return markdown;

    let updated = markdown;
    for (const block of blocks) {
      const verified = await verifyAndRepairPineScript(block.code, {
        userRequest,
        fallbackTitle: block.title,
        fallbackOverlay: block.overlay,
      });
      if (verified.code !== block.code) {
        updated = updated.replace(block.code, verified.code);
      }
    }
    return updated;
  }

  async function verifyAndRepairChartActions(
    rawActions: any[],
    rawReply: string,
    candles: OHLCV[],
    userPrompt: string
  ): Promise<{ actions: any[]; reply: string }> {
    const actions = Array.isArray(rawActions) ? [...rawActions] : [];
    let reply = String(rawReply || 'Done.');
    let hadPineAction = false;

    for (let i = 0; i < actions.length; i++) {
      const act = actions[i];
      if (!act || act.action !== 'add_pine_indicator' || !act.pineScript) continue;
      hadPineAction = true;
      const verified = await verifyAndRepairPineScript(String(act.pineScript), {
        candles,
        userRequest: userPrompt,
        fallbackTitle: act.title || act.label || 'AI Indicator',
        fallbackOverlay: typeof act.overlay === 'boolean' ? act.overlay : undefined,
      });
      actions[i] = {
        ...act,
        pineScript: verified.code,
        title: verified.title,
        overlay: verified.overlay,
        pineVerified: verified.ok,
        ...(verified.error ? { pineError: verified.error } : {}),
      };
    }

    if (!hadPineAction && reply.includes('```')) {
      const extracted = extractPineScriptsFromMarkdown(reply);
      for (const block of extracted) {
        const verified = await verifyAndRepairPineScript(block.code, {
          candles,
          userRequest: userPrompt,
          fallbackTitle: block.title,
          fallbackOverlay: block.overlay,
        });
        if (verified.code !== block.code) {
          reply = reply.replace(block.code, verified.code);
        }
        actions.push({
          action: 'add_pine_indicator',
          title: verified.title,
          overlay: verified.overlay,
          pineScript: verified.code,
          pineVerified: verified.ok,
          ...(verified.error ? { pineError: verified.error } : {}),
        });
      }
    }

    return { actions, reply };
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

      keyLoop: for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
        const apiKey = apiKeys[keyIdx];
        const hasAlternateKey = keyIdx < apiKeys.length - 1;
        if (requestAbort.signal.aborted) break;
        for (const model of models) {
          if (requestAbort.signal.aborted) break keyLoop;
          if (isXplModelCachedLocked(apiKey, model)) continue;
          const perModelTimeoutMs = model.startsWith('gemma-') ? 55_000 : 22_000;
          const attemptSignal = makeAttemptAbortSignal(requestAbort.signal, perModelTimeoutMs);
          let upstreamRes: Response;
          try {
            upstreamRes = await fetchXplChatCompletion(
              {
                model,
                stream: true,
                messages: [
                  { role: 'system', content: prepared.systemPrompt },
                  ...prepared.sanitizedMessages,
                ],
                max_tokens: 4096,
                temperature: 0.22,
              },
              apiKey,
              attemptSignal,
              { allowRateLimitRetry: !hasAlternateKey }
            );
          } catch (attemptErr: any) {
            if (requestAbort.signal.aborted) break keyLoop;
            lastErrMsg = sanitizeGatewayErrorText(
              attemptErr?.message || 'Upstream AI gateway request failed.'
            );
            continue;
          }

          if (!upstreamRes.ok || !upstreamRes.body) {
            const rawText = await upstreamRes.text().catch(() => '');
            let parsed: any = null;
            try {
              parsed = JSON.parse(rawText);
            } catch {
              parsed = null;
            }
            const upstreamMsg = String(
              parsed?.error?.message || rawText || `Gateway error (${upstreamRes.status})`
            );
            lastErrMsg = sanitizeGatewayErrorText(formatXplGatewayError(upstreamMsg));
            if (isAccountOrAuthKeyError(upstreamRes.status, upstreamMsg)) {
              recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
              continue keyLoop;
            }
            if (isRateLimitOrQuotaError(upstreamRes.status, upstreamMsg)) {
              recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
              if (hasAlternateKey) continue keyLoop;
              continue;
            }
            if (isXplModelLockedError(upstreamMsg)) {
              xplLockedModels.set(xplLockCacheKey(apiKey, model), Date.now());
              continue;
            }
            const retryable =
              upstreamRes.status === 404 ||
              shouldRetryXplGatewayRequest(upstreamRes.status, upstreamMsg);
            if (!retryable) continue keyLoop;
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

          try {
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
          } catch (streamErr: any) {
            if (requestAbort.signal.aborted) break keyLoop;
            lastErrMsg = sanitizeGatewayErrorText(
              streamErr?.message || 'AI stream interrupted. Trying backup key.'
            );
          }

          if (buffer.trim()) {
            processSseLine(buffer);
          }

          // Fallback non-streaming retry if SSE completed with empty text
          if (!fullContent.trim() && !requestAbort.signal.aborted) {
            try {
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
                  makeAttemptAbortSignal(requestAbort.signal, 45_000),
                  { allowRateLimitRetry: !hasAlternateKey }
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
                if (isAccountOrAuthKeyError(fallbackRes.status, fallbackMessage)) {
                  recordXplKeyFailure(apiKey, fallbackRes.status, fallbackMessage);
                  continue keyLoop;
                }
                if (isRateLimitOrQuotaError(fallbackRes.status, fallbackMessage)) {
                  recordXplKeyFailure(apiKey, fallbackRes.status, fallbackMessage);
                  if (hasAlternateKey) continue keyLoop;
                }
              }
            } catch (fallbackErr: any) {
              if (requestAbort.signal.aborted) break keyLoop;
              lastErrMsg = sanitizeGatewayErrorText(
                fallbackErr?.message || 'AI fallback request failed.'
              );
              continue keyLoop;
            }
          }

          if (fullContent.trim()) {
            xplKeyHealth.markSucceeded(apiKey);
            const lastUserMsg = [...prepared.sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
            const verifiedContent = await verifyAndRepairPineBlocksInMarkdown(fullContent.trim(), lastUserMsg);
            writeChunk({ type: 'done', model: resolvedModel, content: verifiedContent });
            return safeEnd();
          }
          lastErrMsg = 'AI model did not return text for that prompt. Please try again.';
        }
      }

      const geminiClients = getGeminiClients();
      for (const { apiKey: geminiApiKey, client: geminiClient } of geminiClients) {
        if (requestAbort.signal.aborted) break;
        try {
          const geminiModel = 'gemini-helium';
          const geminiContents = prepared.sanitizedMessages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));
          const stream = await geminiClient.models.generateContentStream({
            model: geminiModel,
            contents: geminiContents,
            config: {
              systemInstruction: prepared.systemPrompt,
              temperature: 0.22,
              maxOutputTokens: 8192,
            },
          });
          let emittedMeta = false;
          let fullGemini = '';
          for await (const chunk of stream) {
            if (requestAbort.signal.aborted) break;
            const piece = chunk?.text || '';
            if (piece) {
              if (!emittedMeta) {
                emittedMeta = true;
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
              }
              fullGemini += piece;
              writeChunk({ type: 'delta', content: piece });
            }
          }
          if (fullGemini.trim()) {
            geminiKeyHealth.markSucceeded(geminiApiKey);
            const lastUserMsg = [...prepared.sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
            const verifiedContent = await verifyAndRepairPineBlocksInMarkdown(fullGemini.trim(), lastUserMsg);
            writeChunk({ type: 'done', model: geminiModel, content: verifiedContent });
            return safeEnd();
          }
        } catch (geminiErr: any) {
          recordGeminiKeyError(geminiApiKey, geminiErr);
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

      keyLoop: for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
        const apiKey = apiKeys[keyIdx];
        const hasAlternateKey = keyIdx < apiKeys.length - 1;
        if (requestAbort.signal.aborted) break;
        for (let i = 0; i < models.length; i++) {
          if (requestAbort.signal.aborted) break keyLoop;
          const model = models[i];
          if (isXplModelCachedLocked(apiKey, model)) continue;
          let upstreamRes: Response;
          try {
            const perModelTimeoutMs = model.startsWith('gemma-') ? 50_000 : 22_000;
            upstreamRes = await fetchXplChatCompletion(
              {
                model,
                messages: [
                  { role: 'system', content: prepared.systemPrompt },
                  ...prepared.sanitizedMessages,
                ],
                max_tokens: 4096,
                temperature: 0.22,
              },
              apiKey,
              makeAttemptAbortSignal(requestAbort.signal, perModelTimeoutMs),
              { allowRateLimitRetry: !hasAlternateKey }
            );
          } catch (attemptErr: any) {
            if (requestAbort.signal.aborted) break keyLoop;
            lastStatus = 502;
            const msg = String(attemptErr?.message || '');
            lastErrMsg = /timeout|aborted/i.test(msg)
              ? 'AI took too long to respond. Please try again.'
              : sanitizeGatewayErrorText(msg || 'Upstream AI gateway request failed.');
            continue;
          }

          const rawText = await upstreamRes.text().catch(() => '');
          let parsed: any = null;
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = null;
          }

          if (upstreamRes.ok) {
            const reply = String(parsed?.choices?.[0]?.message?.content || '').trim();
            if (reply) {
              xplKeyHealth.markSucceeded(apiKey);
              const lastUserMsg = [...prepared.sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
              const verifiedReply = await verifyAndRepairPineBlocksInMarkdown(reply, lastUserMsg);
              return res.json({
                reply: verifiedReply,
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
            const upstreamMsg = String(
              parsed?.error?.message || rawText || `Gateway error (${upstreamRes.status})`
            );
            lastErrMsg = sanitizeGatewayErrorText(formatXplGatewayError(upstreamMsg));
            if (isAccountOrAuthKeyError(upstreamRes.status, upstreamMsg)) {
              recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
              lastStatus = 502;
              continue keyLoop;
            }
            if (isRateLimitOrQuotaError(upstreamRes.status, upstreamMsg)) {
              recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
              lastStatus = upstreamRes.status;
              if (hasAlternateKey) continue keyLoop;
              continue;
            }
            if (isXplModelLockedError(upstreamMsg)) {
              xplLockedModels.set(xplLockCacheKey(apiKey, model), Date.now());
              lastStatus = 502;
              continue;
            }
            lastStatus = upstreamRes.status;
            const retryable =
              upstreamRes.status === 404 ||
              shouldRetryXplGatewayRequest(upstreamRes.status, upstreamMsg);
            if (!retryable) {
              continue;
            }
          }
        }
      }

      const geminiClients = getGeminiClients();
      for (const { apiKey: geminiApiKey, client: geminiClient } of geminiClients) {
        if (requestAbort.signal.aborted) break;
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
            geminiKeyHealth.markSucceeded(geminiApiKey);
            const lastUserMsg = [...prepared.sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
            const verifiedReply = await verifyAndRepairPineBlocksInMarkdown(reply, lastUserMsg);
            return res.json({
              reply: verifiedReply,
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
          recordGeminiKeyError(geminiApiKey, geminiErr);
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
      const audioClients = getAudioGeminiClients();
      if (audioClients.length === 0) {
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

      let lastErrMsg = 'Failed to transcribe audio.';
      for (const { apiKey, client: audioAi } of audioClients) {
        try {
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

          geminiKeyHealth.markSucceeded(apiKey);
          const transcript = String(interaction?.output_text || '')
            .trim()
            .replace(/^["'`]+|["'`]+$/g, '')
            .trim();
          return res.json({ text: transcript });
        } catch (err: any) {
          recordGeminiKeyError(apiKey, err);
          lastErrMsg = sanitizeGatewayErrorText(err?.message ? String(err.message) : lastErrMsg);
        }
      }
      return res.status(502).json({ error: lastErrMsg });
    } catch (err: any) {
      const msg = sanitizeGatewayErrorText(err?.message ? String(err.message) : 'Failed to transcribe audio.');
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
    const audioClients = getAudioGeminiClients();
    const allowedVoices = new Set(['Charon', 'Orus', 'Fenrir', 'Rasalgethi', 'Schedar']);
    const voice = allowedVoices.has(requestedVoice) ? requestedVoice : STUDIO_TTS_VOICE;

    const sendNeuralFallback = async () => {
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
    };

    if (audioClients.length === 0) {
      return sendNeuralFallback();
    }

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
      for (const { apiKey, client: audioAi } of audioClients) {
        if (clientClosed) break;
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

          if (clientClosed) return;
          if (headersSent && bytesSent > 0) {
            geminiKeyHealth.markSucceeded(apiKey);
            res.end();
            return;
          }
          // Empty audio stream before sending headers: try next API key
        } catch (err: any) {
          recordGeminiKeyError(apiKey, err);
          if (headersSent) {
            if (!clientClosed) {
              try {
                res.end();
              } catch {
                // ignore
              }
            }
            return;
          }
          // Headers not sent yet — automatically fail over to next key
        }
      }

      if (!clientClosed && !headersSent) {
        await sendNeuralFallback();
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
      const audioClients = getAudioGeminiClients();
      const allowedVoices = new Set(['Charon', 'Orus', 'Fenrir', 'Rasalgethi', 'Schedar']);
      const voice = allowedVoices.has(requestedVoice) ? requestedVoice : STUDIO_TTS_VOICE;

      for (const { apiKey, client: audioAi } of audioClients) {
        try {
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
            geminiKeyHealth.markSucceeded(apiKey);
            return res.json({
              audioBase64: audio.data,
              mimeType: audio.mime_type || 'audio/wav',
              voice,
              provider: 'gemini',
            });
          }
        } catch (geminiErr: any) {
          recordGeminiKeyError(apiKey, geminiErr);
          console.warn('Gemini TTS key failed, trying next key/fallback:', sanitizeGatewayErrorText(String(geminiErr?.message || geminiErr)));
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
      const msg = sanitizeGatewayErrorText(err?.message ? String(err.message) : 'Failed to synthesize speech audio.');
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
        bypassCache: req.query.fresh === '1',
        includePrePost: req.query.ext === '1' && timeframe !== '1d',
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

  interface ChartLiveQuotePayload {
    symbol: string;
    price: number | null;
    prevClose: number | null;
    change: number | null;
    changePct: number | null;
    volume: number | null;
    timestampSec: number;
    marketState: string | null;
    regularStartSec: number | null;
    regularEndSec: number | null;
    preStartSec: number | null;
    preEndSec: number | null;
    postStartSec: number | null;
    postEndSec: number | null;
    regularPrice: number | null;
    regularChange: number | null;
    regularChangePct: number | null;
    preMarketPrice: number | null;
    preMarketChange: number | null;
    preMarketChangePct: number | null;
    postMarketPrice: number | null;
    postMarketChange: number | null;
    postMarketChangePct: number | null;
    companyName: string | null;
    exchange: string | null;
    currency: string | null;
  }

  // Short-lived cache for fast live chart quote polling (prevents upstream throttling while staying real-time)
  const chartLiveQuoteCache = new Map<string, { fetchedAt: number; payload: ChartLiveQuotePayload }>();

  const nyClockFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });

  function classifyUsMarketSession(unixSec: number): 'PRE' | 'REG' | 'POST' {
    const parts = nyClockFmt.formatToParts(new Date(unixSec * 1000));
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    const mins = (hh % 24) * 60 + mm;
    if (mins >= 240 && mins < 570) return 'PRE';
    if (mins >= 570 && mins < 960) return 'REG';
    return 'POST';
  }

  async function fetchChartLiveQuotePayload(symbol: string): Promise<ChartLiveQuotePayload> {
    const nowMs = Date.now();
    const cached = chartLiveQuoteCache.get(symbol);
    if (cached && nowMs - cached.fetchedAt < 500) {
      return cached.payload;
    }

    let price: number | null = null;
    let regularPrice: number | null = null;
    let prevClose: number | null = null;
    let volume: number | null = null;
    let timestampSec = Math.floor(nowMs / 1000);
    let marketState: string | null = null;
    let regularStartSec: number | null = null;
    let regularEndSec: number | null = null;
    let preStartSec: number | null = null;
    let preEndSec: number | null = null;
    let postStartSec: number | null = null;
    let postEndSec: number | null = null;
    let preMarketPrice: number | null = null;
    let postMarketPrice: number | null = null;
    let companyName: string | null = null;
    let exchange: string | null = null;
    let currency: string | null = null;

    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        symbol
      )}?range=1d&interval=1m&includePrePost=true`;
      const yRes = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3000),
      });
      if (yRes.ok) {
        const yJson: any = await yRes.json();
        const result = yJson?.chart?.result?.[0];
        const meta = result?.meta;
        if (meta && typeof meta === 'object') {
          const p = Number(meta.regularMarketPrice);
          if (Number.isFinite(p) && p > 0) {
            price = p;
            regularPrice = p;
          }
          const pc = Number(meta.chartPreviousClose ?? meta.previousClose);
          if (Number.isFinite(pc) && pc > 0) prevClose = pc;
          const v = Number(meta.regularMarketVolume);
          if (Number.isFinite(v) && v >= 0) volume = v;
          const ts = Number(meta.regularMarketTime);
          if (Number.isFinite(ts) && ts > 0) timestampSec = Math.floor(ts);
          const rawName = meta.longName || meta.shortName;
          if (typeof rawName === 'string' && rawName.trim()) {
            companyName = rawName.trim().slice(0, 60);
          }
          const rawEx = meta.fullExchangeName || meta.exchangeName;
          if (typeof rawEx === 'string' && rawEx.trim()) {
            const upper = rawEx.trim().toUpperCase();
            exchange = upper.includes('NASDAQ')
              ? 'NASDAQ'
              : upper.includes('NYSE')
              ? 'NYSE'
              : upper.includes('AMEX') || upper.includes('ARCA')
              ? 'NYSE ARCA'
              : rawEx.trim().slice(0, 16);
          }
          if (typeof meta.currency === 'string' && meta.currency.trim()) {
            currency = meta.currency.trim().toUpperCase().slice(0, 8);
          }

          const regPeriod = meta.currentTradingPeriod?.regular;
          const prePeriod = meta.currentTradingPeriod?.pre;
          const postPeriod = meta.currentTradingPeriod?.post;
          if (regPeriod && Number.isFinite(Number(regPeriod.start)) && Number.isFinite(Number(regPeriod.end))) {
            regularStartSec = Math.floor(Number(regPeriod.start));
            regularEndSec = Math.floor(Number(regPeriod.end));
          }
          if (prePeriod && Number.isFinite(Number(prePeriod.start)) && Number.isFinite(Number(prePeriod.end))) {
            preStartSec = Math.floor(Number(prePeriod.start));
            preEndSec = Math.floor(Number(prePeriod.end));
          }
          if (postPeriod && Number.isFinite(Number(postPeriod.start)) && Number.isFinite(Number(postPeriod.end))) {
            postStartSec = Math.floor(Number(postPeriod.start));
            postEndSec = Math.floor(Number(postPeriod.end));
          }

          const nowSec = Math.floor(nowMs / 1000);
          if (regularStartSec !== null && regularEndSec !== null && nowSec >= regularStartSec && nowSec < regularEndSec) {
            marketState = 'REGULAR';
          } else if (preStartSec !== null && preEndSec !== null && nowSec >= preStartSec && nowSec < preEndSec) {
            marketState = 'PRE';
          } else if (postStartSec !== null && postEndSec !== null && nowSec >= postStartSec && nowSec < postEndSec) {
            marketState = 'POST';
          } else if (typeof meta.marketState === 'string') {
            marketState = meta.marketState.toUpperCase();
          } else {
            marketState = 'CLOSED';
          }

          // Extract latest pre-market & post-market prints directly from Yahoo 1m extended-hours bars
          const closes: unknown[] = Array.isArray(result?.indicators?.quote?.[0]?.close)
            ? result.indicators.quote[0].close
            : [];
          const times: unknown[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
          let latestPreTs = 0;
          let latestPostTs = 0;
          for (let i = Math.min(closes.length, times.length) - 1; i >= 0; i--) {
            const c = Number(closes[i]);
            const t = Number(times[i]);
            if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(t)) continue;
            const sec = Math.floor(t);
            if (postMarketPrice === null && postStartSec !== null && postEndSec !== null && sec >= postStartSec && sec <= postEndSec) {
              postMarketPrice = c;
              latestPostTs = sec;
            } else if (preMarketPrice === null && preStartSec !== null && preEndSec !== null && sec >= preStartSec && sec < preEndSec) {
              preMarketPrice = c;
              latestPreTs = sec;
            }
            if (postMarketPrice !== null && preMarketPrice !== null) break;
          }

          if (meta.preMarketPrice !== undefined && Number.isFinite(Number(meta.preMarketPrice)) && Number(meta.preMarketPrice) > 0 && preMarketPrice === null) {
            preMarketPrice = Number(meta.preMarketPrice);
          }
          if (meta.postMarketPrice !== undefined && Number.isFinite(Number(meta.postMarketPrice)) && Number(meta.postMarketPrice) > 0 && postMarketPrice === null) {
            postMarketPrice = Number(meta.postMarketPrice);
          }

          // Reflect the active extended-hours print on the live line while preserving regularPrice separately
          if (marketState === 'POST' && postMarketPrice !== null) {
            price = postMarketPrice;
            if (latestPostTs > timestampSec) timestampSec = latestPostTs;
          } else if (marketState === 'PRE' && preMarketPrice !== null) {
            price = preMarketPrice;
            if (latestPreTs > timestampSec) timestampSec = latestPreTs;
          } else if ((marketState === 'CLOSED' || marketState === 'POSTPOST') && postMarketPrice !== null) {
            price = postMarketPrice;
            if (latestPostTs > timestampSec) timestampSec = latestPostTs;
          }
        }
      }
    } catch {
      // Fallback below
    }

    if (price === null) {
      const sparkMap = await fetchLiveQuotesBatch([symbol], null).catch(() => new Map());
      const q = sparkMap.get(symbol);
      if (q && typeof q.price === 'number' && q.price > 0) {
        price = q.price;
        regularPrice = q.price;
        if (typeof q.netChange === 'number' && Number.isFinite(q.netChange)) {
          prevClose = q.price - q.netChange;
        }
      }
    }

    const diffFrom = (val: number | null, base: number | null) => ({
      change: val !== null && base !== null && base > 0 ? Number((val - base).toFixed(4)) : null,
      changePct: val !== null && base !== null && base > 0 ? Number((((val - base) / base) * 100).toFixed(2)) : null,
    });

    const regularDiff = diffFrom(regularPrice, prevClose);
    const preDiff = diffFrom(preMarketPrice, prevClose);
    const postDiff = diffFrom(postMarketPrice, regularPrice ?? prevClose);
    const liveDiff = diffFrom(price, prevClose);

    const payload: ChartLiveQuotePayload = {
      symbol,
      price,
      prevClose,
      change: liveDiff.change,
      changePct: liveDiff.changePct,
      volume,
      timestampSec,
      marketState,
      regularStartSec,
      regularEndSec,
      preStartSec,
      preEndSec,
      postStartSec,
      postEndSec,
      regularPrice,
      regularChange: regularDiff.change,
      regularChangePct: regularDiff.changePct,
      preMarketPrice,
      preMarketChange: preDiff.change,
      preMarketChangePct: preDiff.changePct,
      postMarketPrice,
      postMarketChange: postDiff.change,
      postMarketChangePct: postDiff.changePct,
      companyName,
      exchange,
      currency,
    };
    chartLiveQuoteCache.set(symbol, { fetchedAt: nowMs, payload });
    if (chartLiveQuoteCache.size > 200) {
      const oldest = chartLiveQuoteCache.keys().next().value;
      if (oldest !== undefined) chartLiveQuoteCache.delete(oldest);
    }
    return payload;
  }

  // API Route: Real-time quote tick for TradingView chart live price line, candle updates, session breakdown & countdown
  app.get('/api/chart/live-quote', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSym || !/^[A-Z0-9.\-]{1,12}$/.test(rawSym)) {
        return res.status(400).json({ error: 'Valid ticker symbol is required.' });
      }
      const symbol = normalizeSymbol(rawSym, 'stocks');
      const payload = await fetchChartLiveQuotePayload(symbol);
      return res.json(payload);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Error fetching live quote' });
    }
  });

  // API Route: Yahoo Finance-style Stock Checking lookup
  app.get('/api/check/quote', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSym || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSym)) {
        return res.status(400).json({ error: 'Please enter a valid ticker symbol (e.g. AAPL, NVDA, SPY, ^GSPC).' });
      }
      const range = normalizeCheckRange(req.query.range);
      const data = await fetchStockCheckFull(rawSym, range);
      if (!data) {
        return res.status(404).json({ error: `No market quote found for "${rawSym}". Check the ticker symbol and try again.` });
      }
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load stock quote.' });
    }
  });

  // API Route: Fast range-switch chart series for Checking tab (including custom from/to dates)
  app.get('/api/check/chart', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSym || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSym)) {
        return res.status(400).json({ error: 'Valid ticker symbol is required.' });
      }
      const rawRange = String(req.query.range || '').toLowerCase();
      if (rawRange === 'custom' || (req.query.from && req.query.to)) {
        const parsedDates = parseCustomRangeDates(req.query.from, req.query.to);
        if (!parsedDates) {
          return res.status(400).json({ error: 'Enter a valid start and end date (YYYY-MM-DD, start before end).' });
        }
        const chart = await fetchStockCheckCustomChart(rawSym, parsedDates.fromDate, parsedDates.toDate);
        if (!chart) {
          return res.status(404).json({ error: `No chart data found for "${rawSym}" between ${parsedDates.fromDate} and ${parsedDates.toDate}.` });
        }
        return res.json(chart);
      }
      const range = normalizeCheckRange(req.query.range);
      const chart = await fetchStockCheckChart(rawSym, range);
      if (!chart) {
        return res.status(404).json({ error: `Chart data unavailable for "${rawSym}".` });
      }
      return res.json(chart);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load chart range.' });
    }
  });

  // API Route: Live symbol & company autocomplete for Checking tab
  app.get('/api/check/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 64);
      if (!q) return res.json({ items: [] });
      const items = await searchStockCheckSymbols(q);
      return res.json({ items });
    } catch {
      return res.json({ items: [] });
    }
  });

  // API Route: Real-time SSE live price feed with movements for Checking tab
  app.get('/api/check/stream', async (req, res) => {
    const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
    if (!rawSym || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSym)) {
      return res.status(400).json({ error: 'Valid ticker symbol is required.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let inFlight = false;

    const sendEvent = (eventName: string, payload: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const pushTick = async () => {
      if (closed || inFlight) return;
      inFlight = true;
      try {
        const tick = await fetchStockCheckLiveTick(rawSym);
        if (tick) {
          sendEvent('tick', tick);
        }
      } catch {
        // transient upstream errors are retried on the next cycle
      } finally {
        inFlight = false;
      }
    };

    // Push immediate first tick on connect, then stream updates every 2.5s
    void pushTick();
    const tickTimer = setInterval(() => {
      void pushTick();
    }, 2500);
    const keepAliveTimer = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(tickTimer);
      clearInterval(keepAliveTimer);
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  // API Route: Multi-source stock news search for News tab
  app.get('/api/news/search', async (req, res) => {
    try {
      const rawSym = String(req.query.symbol || '').trim().toUpperCase().replace(/^\$/, '');
      if (!rawSym || !/^[A-Z0-9.\-^=]{1,16}$/.test(rawSym)) {
        return res.status(400).json({ error: 'Please enter a valid stock ticker symbol (e.g. AAPL, NVDA, TSLA).' });
      }
      const hours = normalizeNewsLookbackHours(req.query.hours);
      const data = await fetchStockNewsSearch(rawSym, hours);
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load stock news.' });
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
    const geminiClients = getGeminiClients();
    if (geminiClients.length === 0) {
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

      let parsed: any = null;
      for (const { apiKey, client: ai } of geminiClients) {
        try {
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
          const candidate = JSON.parse((response.text ?? '{}').trim());
          if (candidate && Object.keys(candidate).length > 0) {
            geminiKeyHealth.markSucceeded(apiKey);
            parsed = candidate;
            break;
          }
        } catch (err) {
          recordGeminiKeyError(apiKey, err);
        }
      }

      if (!parsed) {
        return res.json({ thesis: null });
      }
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

  // API Route: Streaming Unified Regular Screener (Fundamental + Technical, NDJSON)
  app.post('/api/regular-screener/stream', async (req, res) => {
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
      const body = req.body || {};
      const numOrNull = (v: unknown): number | null => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      const customTickers = Array.isArray(body.customTickers)
        ? body.customTickers.map((t: unknown) => String(t || '').trim().toUpperCase()).filter(Boolean)
        : typeof body.tickers === 'string' && body.tickers.trim()
        ? body.tickers.split(/[\s,;]+/).map((t: string) => t.trim().toUpperCase()).filter(Boolean)
        : undefined;

      const filters = {
        ...body,
        customTickers,
        minPrice: numOrNull(body.minPrice),
        maxPrice: numOrNull(body.maxPrice),
        minAvgVolume: numOrNull(body.minAvgVolume),
        minRelVol: numOrNull(body.minRelVol),
        minChange1dPct: numOrNull(body.minChange1dPct),
        maxChange1dPct: numOrNull(body.maxChange1dPct),
        minFundScore: numOrNull(body.minFundScore),
        maxFundScore: numOrNull(body.maxFundScore),
        minPe: numOrNull(body.minPe),
        maxPe: numOrNull(body.maxPe),
        maxForwardPe: numOrNull(body.maxForwardPe),
        maxPeg: numOrNull(body.maxPeg),
        maxPs: numOrNull(body.maxPs),
        maxPb: numOrNull(body.maxPb),
        minDividendYieldPct: numOrNull(body.minDividendYieldPct),
        minRevenueGrowthPct: numOrNull(body.minRevenueGrowthPct),
        minEpsGrowthPct: numOrNull(body.minEpsGrowthPct),
        minGrossMarginPct: numOrNull(body.minGrossMarginPct),
        minOperatingMarginPct: numOrNull(body.minOperatingMarginPct),
        minProfitMarginPct: numOrNull(body.minProfitMarginPct),
        minRoePct: numOrNull(body.minRoePct),
        minRoicPct: numOrNull(body.minRoicPct),
        maxDebtToEquity: numOrNull(body.maxDebtToEquity),
        maxDebtToEbitda: numOrNull(body.maxDebtToEbitda),
        minCurrentRatio: numOrNull(body.minCurrentRatio),
        minRsi: numOrNull(body.minRsi),
        maxRsi: numOrNull(body.maxRsi),
        minAdx: numOrNull(body.minAdx),
        maxAdx: numOrNull(body.maxAdx),
        maxDist52wHighPct: numOrNull(body.maxDist52wHighPct),
        maxDist52wLowPct: numOrNull(body.maxDist52wLowPct),
        minVolatilityRating: numOrNull(body.minVolatilityRating),
        maxVolatilityRating: numOrNull(body.maxVolatilityRating),
        minDollarVolume: numOrNull(body.minDollarVolume),
        minChange5dPct: numOrNull(body.minChange5dPct),
        maxChange5dPct: numOrNull(body.maxChange5dPct),
        minChange21dPct: numOrNull(body.minChange21dPct),
        minChange63dPct: numOrNull(body.minChange63dPct),
        minChange252dPct: numOrNull(body.minChange252dPct),
        maxEvToEbitda: numOrNull(body.maxEvToEbitda),
        maxEvToFcf: numOrNull(body.maxEvToFcf),
        minFcfYieldPct: numOrNull(body.minFcfYieldPct),
        minEarningsYieldPct: numOrNull(body.minEarningsYieldPct),
        minAnalystUpsidePct: numOrNull(body.minAnalystUpsidePct),
        minRevenueCagr5YPct: numOrNull(body.minRevenueCagr5YPct),
        minEpsCagr5YPct: numOrNull(body.minEpsCagr5YPct),
        minForwardEpsGrowthPct: numOrNull(body.minForwardEpsGrowthPct),
        minFcfGrowthYoYPct: numOrNull(body.minFcfGrowthYoYPct),
        minEarningsSurprisePct: numOrNull(body.minEarningsSurprisePct),
        minEbitdaMarginPct: numOrNull(body.minEbitdaMarginPct),
        minFcfMarginPct: numOrNull(body.minFcfMarginPct),
        minRoaPct: numOrNull(body.minRoaPct),
        minQuickRatio: numOrNull(body.minQuickRatio),
        minInterestCoverage: numOrNull(body.minInterestCoverage),
        minInsiderOwnPct: numOrNull(body.minInsiderOwnPct),
        minInstOwnPct: numOrNull(body.minInstOwnPct),
        maxShareDilutionPct: numOrNull(body.maxShareDilutionPct),
        minRsi7: numOrNull(body.minRsi7),
        maxRsi7: numOrNull(body.maxRsi7),
        minStochK: numOrNull(body.minStochK),
        maxStochK: numOrNull(body.maxStochK),
        minStochRsiK: numOrNull(body.minStochRsiK),
        maxStochRsiK: numOrNull(body.maxStochRsiK),
        minCci: numOrNull(body.minCci),
        maxCci: numOrNull(body.maxCci),
        minWilliamsR: numOrNull(body.minWilliamsR),
        maxWilliamsR: numOrNull(body.maxWilliamsR),
        minMfi: numOrNull(body.minMfi),
        maxMfi: numOrNull(body.maxMfi),
        minUo: numOrNull(body.minUo),
        maxUo: numOrNull(body.maxUo),
        minCmo: numOrNull(body.minCmo),
        maxCmo: numOrNull(body.maxCmo),
        minRoc10: numOrNull(body.minRoc10),
        maxRoc10: numOrNull(body.maxRoc10),
        minAroonOsc: numOrNull(body.minAroonOsc),
        maxAroonOsc: numOrNull(body.maxAroonOsc),
        minCmf: numOrNull(body.minCmf),
        maxCmf: numOrNull(body.maxCmf),
        minAtrPct: numOrNull(body.minAtrPct),
        maxAtrPct: numOrNull(body.maxAtrPct),
        minHistVol: numOrNull(body.minHistVol),
        maxHistVol: numOrNull(body.maxHistVol),
        maxBbWidthPct: numOrNull(body.maxBbWidthPct),
        customFilters: sanitizeCustomFilters(body.customFilters),
        maxAnalyze: numOrNull(body.maxAnalyze) ?? undefined,
        startOffset: numOrNull(body.startOffset) ?? undefined,
        chunkMs: numOrNull(body.chunkMs) ?? undefined,
      };

      let initSent = false;
      writeEvent({ type: 'heartbeat', analyzed: filters.startOffset ?? 0, total: 0, matches: 0 });

      const results = await runRegularScreener(
        filters,
        (analyzed, total, matches, newRows, universeSource) => {
          latestAnalyzed = analyzed;
          latestTotal = total;
          latestMatches = matches;
          if (!initSent) {
            initSent = true;
            writeEvent({ type: 'init', analyzed, total, universeSource });
          }
          if (analyzed > 0 || (newRows && newRows.length > 0)) {
            writeEvent({ type: 'progress', analyzed, total, matches, newRows: newRows || [] });
          }
        },
        abortController.signal
      );

      const hasMore =
        !abortController.signal.aborted && latestTotal > 0 && latestAnalyzed < latestTotal;
      writeEvent({
        type: 'done',
        count: results.length,
        analyzed: latestAnalyzed,
        total: latestTotal,
        nextOffset: latestAnalyzed,
        hasMore,
        aborted: abortController.signal.aborted,
      });
    } catch (err: any) {
      console.error('Error in /api/regular-screener/stream:', err);
      writeEvent({ type: 'error', error: err.message || 'Regular screener failed' });
    } finally {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
  });

  // API Route: TradingView Chart AI Drawing Assistant (Gemini Interactions API)
  app.post('/api/chart-ai', async (req, res) => {
    try {
      const geminiClients = getGeminiClients();
      const xplKeys = getXplApiKeyCandidates();
      if (geminiClients.length === 0 && xplKeys.length === 0) {
        return res.status(503).json({
          error: 'Chart AI is not configured on this server. Add GEMINI_API_KEY or XPL_API_KEY in Settings > Secrets.',
        });
      }

      const body = req.body || {};
      const symbol = String(body.symbol || 'AAPL').trim().toUpperCase().slice(0, 16);
      const timeframe = String(body.timeframe || '1d').slice(0, 8);
      const prompt = String(body.prompt || '').trim();
      if (!prompt) {
        return res.status(400).json({ error: 'Prompt is required.' });
      }

      const rawRange =
        body.selectedRange &&
        typeof body.selectedRange === 'object' &&
        Number.isFinite(Number(body.selectedRange.fromTime)) &&
        Number.isFinite(Number(body.selectedRange.toTime))
          ? {
              fromTime: Math.min(Number(body.selectedRange.fromTime), Number(body.selectedRange.toTime)),
              toTime: Math.max(Number(body.selectedRange.fromTime), Number(body.selectedRange.toTime)),
              fromLabel:
                typeof body.selectedRange.fromLabel === 'string'
                  ? body.selectedRange.fromLabel.slice(0, 48)
                  : undefined,
              toLabel:
                typeof body.selectedRange.toLabel === 'string'
                  ? body.selectedRange.toLabel.slice(0, 48)
                  : undefined,
            }
          : null;

      const rawCandles = Array.isArray(body.candles) ? body.candles : [];
      const maxBars = rawRange ? 250 : 160;
      const candles: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }> = rawCandles
        .slice(-maxBars)
        .filter(
          (c: any) =>
            c &&
            Number.isFinite(Number(c.open)) &&
            Number.isFinite(Number(c.high)) &&
            Number.isFinite(Number(c.low)) &&
            Number.isFinite(Number(c.close))
        )
        .map((c: any) => ({
          t: Number(c.time),
          o: Number(Number(c.open).toFixed(4)),
          h: Number(Number(c.high).toFixed(4)),
          l: Number(Number(c.low).toFixed(4)),
          c: Number(Number(c.close).toFixed(4)),
          v: Math.round(Number(c.volume) || 0),
        }));

      if (candles.length < 5) {
        return res.status(400).json({ error: 'Not enough candle data loaded to draw on this chart.' });
      }

      const toSec = (t: number) => (t > 1e12 ? Math.floor(t / 1000) : Math.floor(t));
      const fmtBarDate = (t: number) => new Date(toSec(t) * 1000).toISOString().slice(0, 16).replace('T', ' ');
      const selectedRangeMeta = rawRange
        ? {
            fromTime: toSec(candles[0].t),
            toTime: toSec(candles[candles.length - 1].t),
            barCount: candles.length,
            fromLabel: rawRange.fromLabel || fmtBarDate(candles[0].t),
            toLabel: rawRange.toLabel || fmtBarDate(candles[candles.length - 1].t),
          }
        : null;

      // Compute compact swing highs/lows so Gemini picks exact bar indices & prices cleanly
      const swingHighs: Array<{ idx: number; date: string; price: number }> = [];
      const swingLows: Array<{ idx: number; date: string; price: number }> = [];
      const win = Math.max(2, Math.min(5, Math.floor(candles.length / 22)));
      for (let i = win; i < candles.length - win; i++) {
        let isHigh = true;
        let isLow = true;
        for (let j = i - win; j <= i + win; j++) {
          if (j === i) continue;
          if (candles[j].h >= candles[i].h) isHigh = false;
          if (candles[j].l <= candles[i].l) isLow = false;
        }
        const date = new Date(toSec(candles[i].t) * 1000).toISOString().slice(0, 16);
        if (isHigh) swingHighs.push({ idx: i, date, price: candles[i].h });
        if (isLow) swingLows.push({ idx: i, date, price: candles[i].l });
      }

      const first = candles[0];
      const last = candles[candles.length - 1];
      let rangeHigh = -Infinity;
      let rangeHighIdx = 0;
      let rangeLow = Infinity;
      let rangeLowIdx = 0;
      let totalVol = 0;
      for (let i = 0; i < candles.length; i++) {
        if (candles[i].h > rangeHigh) {
          rangeHigh = candles[i].h;
          rangeHighIdx = i;
        }
        if (candles[i].l < rangeLow) {
          rangeLow = candles[i].l;
          rangeLowIdx = i;
        }
        totalVol += candles[i].v;
      }
      const rangeChange = last.c - first.o;
      const rangeChangePct = first.o > 0 ? (rangeChange / first.o) * 100 : 0;
      const avgVol = candles.length > 0 ? Math.round(totalVol / candles.length) : 0;

      const isIntradayTf = timeframe !== '1d';
      const sessionRanges: Record<'PRE' | 'REG' | 'POST', { count: number; high: number; low: number; lastClose: number | null }> = {
        PRE: { count: 0, high: -Infinity, low: Infinity, lastClose: null },
        REG: { count: 0, high: -Infinity, low: Infinity, lastClose: null },
        POST: { count: 0, high: -Infinity, low: Infinity, lastClose: null },
      };

      // Choose bar indices to display: when a range is selected, span evenly from start (idx 0) to end so the AI sees the entire selected window!
      const barIndices: number[] = [];
      if (selectedRangeMeta && candles.length > 42) {
        const targetCount = 42;
        const step = (candles.length - 1) / (targetCount - 1);
        const picked = new Set<number>([0, rangeHighIdx, rangeLowIdx, candles.length - 1]);
        for (let k = 0; k < targetCount; k++) picked.add(Math.round(k * step));
        barIndices.push(...Array.from(picked).sort((a, b) => a - b));
      } else {
        const startIdx = selectedRangeMeta ? 0 : Math.max(0, candles.length - 30);
        for (let i = startIdx; i < candles.length; i++) barIndices.push(i);
      }

      if (isIntradayTf) {
        const scanStart = selectedRangeMeta ? 0 : Math.max(0, candles.length - 30);
        for (let i = scanStart; i < candles.length; i++) {
          const c = candles[i];
          const sess = classifyUsMarketSession(toSec(c.t));
          const bucket = sessionRanges[sess];
          bucket.count += 1;
          if (c.h > bucket.high) bucket.high = c.h;
          if (c.l < bucket.low) bucket.low = c.l;
          bucket.lastClose = c.c;
        }
      }

      const compactBars = barIndices
        .map((globalIdx) => {
          const c = candles[globalIdx];
          const sec = toSec(c.t);
          const sess = isIntradayTf ? classifyUsMarketSession(sec) : null;
          const d = new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ');
          return `${globalIdx}|${d}${sess ? `[${sess}]` : ''}|O:${c.o} H:${c.h} L:${c.l} C:${c.c} V:${c.v}`;
        })
        .join('\n');

      const selectedRangeSummary = selectedRangeMeta
        ? [
            `USER-SELECTED FOCUS RANGE (STRICT SCOPE): ${selectedRangeMeta.fromLabel} -> ${selectedRangeMeta.toLabel} (${selectedRangeMeta.barCount} bars, indices 0 to ${candles.length - 1})`,
            `Start Bar [0]: ${fmtBarDate(first.t)} Open ${first.o} Close ${first.c}`,
            `End Bar [${candles.length - 1}]: ${fmtBarDate(last.t)} Open ${last.o} Close ${last.c}`,
            `Range Move: ${rangeChange >= 0 ? '+' : ''}${rangeChange.toFixed(2)} (${rangeChangePct >= 0 ? '+' : ''}${rangeChangePct.toFixed(2)}%)`,
            `Range High: ${rangeHigh} at idx ${rangeHighIdx} (${fmtBarDate(candles[rangeHighIdx].t)}) | Range Low: ${rangeLow} at idx ${rangeLowIdx} (${fmtBarDate(candles[rangeLowIdx].t)})`,
            `Avg Volume in Range: ${avgVol.toLocaleString()}`,
          ].join('\n')
        : '';

      // Run session quote & authoritative app signal lookup in parallel (reuse fresh client snapshot for 0ms wait)
      const clientSession =
        body.sessionContext &&
        typeof body.sessionContext === 'object' &&
        Number.isFinite(Number(body.sessionContext.timestampSec)) &&
        Math.floor(Date.now() / 1000) - Number(body.sessionContext.timestampSec) < 90
          ? (body.sessionContext as ChartLiveQuotePayload)
          : null;

      const validChartTfs = new Set<Timeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
      const evalTf: Timeframe = validChartTfs.has(timeframe as Timeframe) ? (timeframe as Timeframe) : '1d';
      const evalStyle: TradeStyle = ['1m', '5m', '15m', '30m', '1h'].includes(evalTf) ? 'daytrade' : 'swing';

      const [fetchedSession, appEval] = await Promise.all([
        clientSession
          ? Promise.resolve(clientSession)
          : withTimeout(fetchChartLiveQuotePayload(symbol).catch(() => null), 1500, null),
        withTimeout(
          evaluateAssetCached(symbol, 'stocks', undefined, evalTf, evalStyle, null, undefined).catch(() => null),
          6000,
          null
        ),
      ]);

      const sessionSnapshot: ChartLiveQuotePayload | null =
        fetchedSession || (body.sessionContext && typeof body.sessionContext === 'object' ? (body.sessionContext as ChartLiveQuotePayload) : null);
      const fmtDelta = (chg: number | null | undefined, pct: number | null | undefined) => {
        if (typeof chg !== 'number' || typeof pct !== 'number') return 'n/a';
        const sign = chg >= 0 ? '+' : '';
        return `${sign}${chg.toFixed(2)} (${sign}${pct.toFixed(2)}%)`;
      };
      const sessionBreakdownText = sessionSnapshot
        ? [
            `Market State: ${sessionSnapshot.marketState || 'UNKNOWN'}`,
            sessionSnapshot.prevClose != null ? `Prev Close: $${sessionSnapshot.prevClose.toFixed(2)}` : null,
            sessionSnapshot.regularPrice != null
              ? `Regular Session (09:30-16:00 ET): $${sessionSnapshot.regularPrice.toFixed(2)} | vs Prev Close: ${fmtDelta(sessionSnapshot.regularChange, sessionSnapshot.regularChangePct)}`
              : null,
            sessionSnapshot.preMarketPrice != null
              ? `Pre-Market (04:00-09:30 ET): $${sessionSnapshot.preMarketPrice.toFixed(2)} | vs Prev Close: ${fmtDelta(sessionSnapshot.preMarketChange, sessionSnapshot.preMarketChangePct)}`
              : null,
            sessionSnapshot.postMarketPrice != null
              ? `Post-Market (16:00-20:00 ET): $${sessionSnapshot.postMarketPrice.toFixed(2)} | vs Regular Close: ${fmtDelta(sessionSnapshot.postMarketChange, sessionSnapshot.postMarketChangePct)}`
              : null,
            isIntradayTf && sessionRanges.PRE.count > 0
              ? `Chart Pre-Market Bars Range: Low $${sessionRanges.PRE.low.toFixed(2)} - High $${sessionRanges.PRE.high.toFixed(2)} (${sessionRanges.PRE.count} bars)`
              : null,
            isIntradayTf && sessionRanges.REG.count > 0
              ? `Chart Regular Bars Range: Low $${sessionRanges.REG.low.toFixed(2)} - High $${sessionRanges.REG.high.toFixed(2)} (${sessionRanges.REG.count} bars)`
              : null,
            isIntradayTf && sessionRanges.POST.count > 0
              ? `Chart Post-Market Bars Range: Low $${sessionRanges.POST.low.toFixed(2)} - High $${sessionRanges.POST.high.toFixed(2)} (${sessionRanges.POST.count} bars)`
              : null,
          ]
            .filter(Boolean)
            .join('\n')
        : '';

      const existingDrawings = Array.isArray(body.existingDrawings) ? body.existingDrawings : [];
      const activeIndicators = body.activeIndicators && typeof body.activeIndicators === 'object' ? body.activeIndicators : {};
      const history = Array.isArray(body.history)
        ? body.history.slice(-6).map((h: any) => `${h.role === 'user' ? 'User' : 'AI'}: ${String(h.content || '').slice(0, 220)}`).join('\n')
        : '';

      let appSignalJson = '';
      try {
        if (appEval) {
          const leanAppEval = {
            signal: appEval.signal,
            score: appEval.score,
            grade: appEval.grade,
            confidence: appEval.confidence,
            setupType: appEval.setupType,
            regime: appEval.regime,
            htfBias: appEval.htfBias,
            price: appEval.price,
            entryZone: appEval.entryZone,
            stopLoss: appEval.stopLoss,
            takeProfit: appEval.takeProfit,
            takeProfit2: appEval.takeProfit2,
            riskReward: appEval.riskReward,
            rsi: Number.isFinite(appEval.rsi) ? Number(appEval.rsi.toFixed(1)) : appEval.rsi,
            atr: appEval.atr,
            vwap: appEval.vwap,
            relVol: appEval.relVol,
            nearestSupport: appEval.marketStructure?.nearestSupport ?? null,
            nearestResistance: appEval.marketStructure?.nearestResistance ?? null,
            pattern: appEval.marketStructure?.activeChartPattern ?? null,
            poc: appEval.vp?.POC ?? null,
            vah: appEval.vp?.VAH ?? null,
            val: appEval.vp?.VAL ?? null,
            fibHigh: appEval.fib?.high ?? null,
            fibLow: appEval.fib?.low ?? null,
            buyProb: appEval.probabilities?.buyProbability ?? null,
            sellProb: appEval.probabilities?.sellProbability ?? null,
            noTradeProb: appEval.probabilities?.noTradeProbability ?? null,
          };
          appSignalJson = JSON.stringify(leanAppEval);
        } else if (
          body.signalContext &&
          typeof body.signalContext === 'object' &&
          String(body.signalContext.symbol || '').toUpperCase() === symbol
        ) {
          const sanitizedCtx = sanitizeClientSignalContext(body.signalContext);
          if (sanitizedCtx) appSignalJson = JSON.stringify(sanitizedCtx);
        }
      } catch {
        // Proceed with candle data if evaluation formatting fails
      }

      const roundSignalPrice = (v: number): number =>
        Number(v.toFixed(Math.abs(v) >= 1 ? 2 : 4));

      const appDirection: 'long' | 'short' | 'neutral' = appEval
        ? String(appEval.signal || '').toUpperCase().includes('BUY')
          ? 'long'
          : String(appEval.signal || '').toUpperCase().includes('SELL')
          ? 'short'
          : 'neutral'
        : 'neutral';

      const appEntryPrice = appEval
        ? appEval.entryZone &&
          Number.isFinite(appEval.entryZone.low) &&
          Number.isFinite(appEval.entryZone.high) &&
          appEval.entryZone.low > 0 &&
          appEval.entryZone.high > 0
          ? roundSignalPrice((appEval.entryZone.low + appEval.entryZone.high) / 2)
          : Number.isFinite(appEval.price) && appEval.price > 0
          ? roundSignalPrice(appEval.price)
          : last.c
        : last.c;

      const appSignalSummary = appEval
        ? {
            signal: appEval.signal,
            confidence: appEval.confidence,
            grade: appEval.grade,
            score: appEval.score,
            direction: appDirection,
            entryPrice: appEntryPrice,
            entryZone: appEval.entryZone ?? null,
            stopLoss:
              typeof appEval.stopLoss === 'number' && Number.isFinite(appEval.stopLoss) && appEval.stopLoss > 0
                ? roundSignalPrice(appEval.stopLoss)
                : null,
            takeProfit:
              typeof appEval.takeProfit === 'number' && Number.isFinite(appEval.takeProfit) && appEval.takeProfit > 0
                ? roundSignalPrice(appEval.takeProfit)
                : null,
            takeProfit2:
              typeof appEval.takeProfit2 === 'number' && Number.isFinite(appEval.takeProfit2) && appEval.takeProfit2 > 0
                ? roundSignalPrice(appEval.takeProfit2)
                : null,
            riskReward:
              typeof appEval.riskReward === 'number' && Number.isFinite(appEval.riskReward)
                ? Number(appEval.riskReward.toFixed(2))
                : null,
            timeframe: appEval.timeframe,
            setupType: appEval.setupType,
          }
        : null;

      const hasExplicitCustomPriceOverride = (text: string): boolean => {
        if (/\b(custom|my own|manual)\b/i.test(text)) return true;
        return /\b(?:entry|enter|sl|stop\s*loss|stop|tp|take\s*profit|target)\s*(?:at|@|:|=)?\s*\$?\d+(?:\.\d+)?/i.test(text);
      };

      const isValidLevelsForDirection = (
        dir: 'long' | 'short',
        entry: number,
        sl: number | null,
        tp: number | null
      ): sl is number => {
        if (sl === null || tp === null || entry <= 0) return false;
        return dir === 'long' ? sl < entry && entry < tp : tp < entry && entry < sl;
      };

      const enforceAppSignalOnChartActions = (rawActions: any[]): any[] => {
        const list = Array.isArray(rawActions) ? rawActions.map((a) => ({ ...a })) : [];
        if (!appSignalSummary) return list;

        const customPrices = hasExplicitCustomPriceOverride(prompt);
        const appLabel = `${appSignalSummary.signal} · ${appSignalSummary.confidence}% (${appSignalSummary.grade})`;
        const validAppLong = isValidLevelsForDirection(
          'long',
          appSignalSummary.entryPrice,
          appSignalSummary.stopLoss,
          appSignalSummary.takeProfit
        );
        const validAppShort = isValidLevelsForDirection(
          'short',
          appSignalSummary.entryPrice,
          appSignalSummary.stopLoss,
          appSignalSummary.takeProfit
        );

        let hasPositionAction = false;
        let hasTp2Line = false;

        for (const a of list) {
          if (a.action === 'add_horizontal_line' && /tp\s*2|max target/i.test(String(a.label || a.text || ''))) {
            hasTp2Line = true;
          }
          if (a.action === 'add_position_long' || a.action === 'add_position_short') {
            hasPositionAction = true;
            if (!customPrices) {
              const targetDir: 'long' | 'short' =
                appSignalSummary.direction === 'long'
                  ? 'long'
                  : appSignalSummary.direction === 'short'
                  ? 'short'
                  : a.action === 'add_position_long'
                  ? 'long'
                  : 'short';
              a.action = targetDir === 'long' ? 'add_position_long' : 'add_position_short';
              a.entryPrice = appSignalSummary.entryPrice;
              if (targetDir === 'long' && validAppLong) {
                a.stopLoss = appSignalSummary.stopLoss;
                a.takeProfit = appSignalSummary.takeProfit;
              } else if (targetDir === 'short' && validAppShort) {
                a.stopLoss = appSignalSummary.stopLoss;
                a.takeProfit = appSignalSummary.takeProfit;
              }
              a.entryIndex = Number.isFinite(a.entryIndex) ? a.entryIndex : Math.max(0, candles.length - 1);
              a.endIndex =
                Number.isFinite(a.endIndex) && Number(a.endIndex) > Number(a.entryIndex) + 4
                  ? a.endIndex
                  : candles.length + 14;
              a.label = appLabel;
            }
            continue;
          }
          if (
            a.action === 'add_marker' &&
            !customPrices &&
            /\b(signal|buy|sell|hold|wait|entry|setup|app|long|short)\b/i.test(String(a.text || a.label || ''))
          ) {
            const isBuy = appSignalSummary.direction === 'long';
            const isSell = appSignalSummary.direction === 'short';
            a.text = `${appSignalSummary.signal} ${appSignalSummary.confidence}%`;
            a.color = isBuy ? '#089981' : isSell ? '#F23645' : '#F59E0B';
            a.markerPosition = isBuy ? 'belowBar' : 'aboveBar';
            a.markerShape = isBuy ? 'arrowUp' : isSell ? 'arrowDown' : 'circle';
          }
        }

        const asksForPositionOrSetup =
          /\b(position|setup|trade|signal|tp|sl|stop\s*loss|take\s*profit|target|entry|long|short|app\s+signal)\b/i.test(prompt);
        const asksForTp2 = /\b(tp\s*2|second target|max target|targets|full setup)\b/i.test(prompt);

        if (!customPrices && asksForPositionOrSetup && !hasPositionAction) {
          if (appSignalSummary.direction === 'long' && validAppLong) {
            list.push({
              action: 'add_position_long',
              entryIndex: Math.max(0, candles.length - 1),
              endIndex: candles.length + 14,
              entryPrice: appSignalSummary.entryPrice,
              stopLoss: appSignalSummary.stopLoss,
              takeProfit: appSignalSummary.takeProfit,
              label: appLabel,
            });
          } else if (appSignalSummary.direction === 'short' && validAppShort) {
            list.push({
              action: 'add_position_short',
              entryIndex: Math.max(0, candles.length - 1),
              endIndex: candles.length + 14,
              entryPrice: appSignalSummary.entryPrice,
              stopLoss: appSignalSummary.stopLoss,
              takeProfit: appSignalSummary.takeProfit,
              label: appLabel,
            });
          }
        }

        if (!customPrices && asksForTp2 && appSignalSummary.takeProfit2 && !hasTp2Line) {
          list.push({
            action: 'add_horizontal_line',
            price: appSignalSummary.takeProfit2,
            label: `TP2 (App) $${appSignalSummary.takeProfit2.toFixed(2)}`,
            color: '#06B6D4',
            lineStyle: 'dashed',
          });
        }

        return list;
      };

      const wantsPineGuide = /\b(pine|indicator|script|oscillator|ema|sma|wma|rma|vwma|hma|alma|keltner|donchian|stoch|cci|obv|atr|bollinger|bb|vwap|supertrend|sar|mfi|adx|dmi|wpr|cmo|tsi|pivot|rsi|macd|barcolor|cross|moving average|custom|generate|create|build|make|modify|tweak|update|edit)\b/i.test(prompt);
      const pineGuideSection = wantsPineGuide
        ? `- For add_pine_indicator: Whenever the user asks to generate, create, build, make, add, modify, tweak, or update a custom indicator, ALWAYS emit action "add_pine_indicator" with "title", "overlay" (true for price-scale, false for oscillator), and accurate, compilable Pine Script v5 in "pineScript" that matches EVERY requested parameter, condition, signal, threshold, color, candle coloring, and plot style. If they ask to modify one of the Custom Pine Indicators listed below, start from its exact existing code and keep its exact title so it updates in place:\n${PINE_ENGINE_SPEC_PROMPT}`
        : `- For add_pine_indicator (only if user asks for a custom indicator): provide title, overlay boolean, and concise valid Pine Script v5 following the supported ta.*/input.*/plot/hline/plotshape/barcolor functions (no if/else blocks, loops, user functions, request.security, or line/label objects).`;

      const rangeRule = selectedRangeMeta
        ? `- STRICT RANGE FOCUS: The user highlighted a specific chart window (${selectedRangeMeta.fromLabel} to ${selectedRangeMeta.toLabel}, ${selectedRangeMeta.barCount} bars, indices 0 to ${candles.length - 1}). Base your analysis, price levels, trendlines, Fibs, zones, markers, and answers strictly on the candles inside this selected window! Reference the window's dates, move %, high, and low. Only draw at indices 0..${candles.length - 1}.`
        : '';

      const systemInstruction = `You are a fast, precise TradingView charting assistant. Reply in 1-2 crisp sentences and return exact chart drawing actions.

RULES:
- Ground prices & verdict strictly in ${selectedRangeMeta ? 'the USER-SELECTED FOCUS RANGE candles' : '"App Official Signal" (when provided) and real candles'} (${rangeLow}-${rangeHigh}, last ${last.c}). Indices: 0 to ${candles.length - 1}.
${rangeRule ? `${rangeRule}\n` : ''}- Extended hours: intraday bars carry [PRE]/[REG]/[POST]. When session breakdown is provided, state the exact $/pct difference between Regular, Pre-Market, and Post-Market if asked or notable.
- Positions & Signal: ALWAYS take position direction (add_position_long for BUY/STRONG BUY, add_position_short for SELL/STRONG SELL), signal label, entryPrice (midpoint of app entryZone), stopLoss, and takeProfit DIRECTLY from App Official Signal unless the user explicitly specifies custom numeric prices.
- Lines/shapes: add_trendline/add_ray/add_channel (t1Index<t2Index, p1Price, p2Price, optional offsetPrice), add_horizontal_line (price, label, color), add_zone, add_fib, add_marker (markerPosition aboveBar|belowBar, markerShape arrowUp|arrowDown|circle|square, short text), add_text.
- Indicators: toggle_indicator (volume|ema9|ema20|ema50|ema200|sma20|sma50|sma200|bb|vwap|supertrend|rsi|macd, enabled true/false).
${pineGuideSection}
- Cleanup: remove_pine_indicator, clear_drawings, remove_by_label. Keep output compact (1-5 actions).`;

      const displayTf = String(body.displayTimeframe || timeframe).slice(0, 12);
      const customIndicators = Array.isArray(body.customIndicators) ? body.customIndicators.slice(0, 20) : [];
      const userPrompt = `Symbol: ${symbol} | Timeframe: ${displayTf} (base ${timeframe}) | ${selectedRangeMeta ? 'Selected Window End Close' : 'Latest Close'}: ${last.c} | ${selectedRangeMeta ? 'Selected Range' : 'Visible Range'}: ${rangeLow} - ${rangeHigh}
${selectedRangeSummary ? `${selectedRangeSummary}\n` : ''}${!selectedRangeMeta && sessionBreakdownText ? `Market Sessions & Extended Hours Breakdown:\n${sessionBreakdownText}\n` : ''}${appSignalJson ? `${selectedRangeMeta ? 'App Official Signal (current live symbol reference — ONLY use for position/signal requests; base chart analysis on the selected range candles above)' : 'App Official Signal & Technical Data (Authoritative Engine)'}:\n${appSignalJson}\n` : ''}Active Indicators: ${JSON.stringify(activeIndicators)}
Custom Pine Indicators: ${JSON.stringify(customIndicators)}
Existing Drawings: ${JSON.stringify(existingDrawings.slice(0, 20))}
Key Swing Highs (index, date, price): ${JSON.stringify(swingHighs.slice(-12))}
Key Swing Lows (index, date, price): ${JSON.stringify(swingLows.slice(-12))}
${history ? `Recent chat:\n${history}\n` : ''}
${selectedRangeMeta ? `OHLCV bars inside selected range (${barIndices.length} bars spanning idx 0..${candles.length - 1}, idx|date|OHLCV):` : 'Recent OHLCV bars (idx|date|OHLCV):'}
${compactBars}

User request: ${prompt}`;

      const chartActionSchema = {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          actions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                action: {
                  type: 'string',
                  enum: [
                    'add_trendline',
                    'add_ray',
                    'add_channel',
                    'add_horizontal_line',
                    'add_zone',
                    'add_fib',
                    'add_position_long',
                    'add_position_short',
                    'add_marker',
                    'add_text',
                    'toggle_indicator',
                    'add_pine_indicator',
                    'remove_pine_indicator',
                    'clear_drawings',
                    'remove_by_label',
                  ],
                },
                label: { type: 'string' },
                text: { type: 'string' },
                title: { type: 'string' },
                pineScript: { type: 'string' },
                overlay: { type: 'boolean' },
                color: { type: 'string' },
                lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'] },
                lineWidth: { type: 'number' },
                extendRight: { type: 'boolean' },
                price: { type: 'number' },
                t1Index: { type: 'number' },
                p1Price: { type: 'number' },
                t2Index: { type: 'number' },
                p2Price: { type: 'number' },
                offsetPrice: { type: 'number' },
                entryIndex: { type: 'number' },
                endIndex: { type: 'number' },
                entryPrice: { type: 'number' },
                stopLoss: { type: 'number' },
                takeProfit: { type: 'number' },
                markerPosition: { type: 'string', enum: ['aboveBar', 'belowBar', 'inBar'] },
                markerShape: { type: 'string', enum: ['arrowUp', 'arrowDown', 'circle', 'square'] },
                indicator: {
                  type: 'string',
                  enum: [
                    'volume',
                    'ema9',
                    'ema20',
                    'ema50',
                    'ema200',
                    'sma20',
                    'sma50',
                    'sma200',
                    'bb',
                    'vwap',
                    'supertrend',
                    'rsi',
                    'macd',
                  ],
                },
                enabled: { type: 'boolean' },
              },
              required: ['action'],
            },
          },
        },
        required: ['reply', 'actions'],
      };

      let lastErrMsg = 'Chart AI request failed.';
      let lastStatus = 502;

      // Primary: try every configured Gemini key
      for (const { apiKey: geminiApiKey, client: ai } of geminiClients) {
        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-helium',
            system_instruction: systemInstruction,
            input: userPrompt,
            store: false,
            generation_config: {
              thinking_level: wantsPineGuide ? 'medium' : 'low',
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: chartActionSchema,
            },
          });

          const rawText = interaction.output_text?.trim() || '';
          if (!rawText) {
            lastErrMsg = 'Chart AI returned an empty response.';
            continue;
          }
          const parsed: { reply?: string; actions?: any[] } = JSON.parse(extractJsonObjectText(rawText));
          geminiKeyHealth.markSucceeded(geminiApiKey);
          const validationOhlcv: OHLCV[] = candles.length >= 60
            ? candles.map((b) => ({ time: toSec(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v || 0 }))
            : buildPineValidationCandles(260);
          const checkedChart = await verifyAndRepairChartActions(
            enforceAppSignalOnChartActions(Array.isArray(parsed.actions) ? parsed.actions : []),
            String(parsed.reply || 'Done.'),
            validationOhlcv,
            prompt
          );
          return res.json({
            reply: checkedChart.reply,
            actions: checkedChart.actions,
            model: 'gemini-helium',
            appSignal: appSignalSummary,
            selectedRange: selectedRangeMeta,
          });
        } catch (geminiErr: any) {
          recordGeminiKeyError(geminiApiKey, geminiErr);
          lastStatus =
            typeof geminiErr?.status === 'number' && geminiErr.status >= 400 && geminiErr.status < 600
              ? geminiErr.status
              : 502;
          lastErrMsg = sanitizeGatewayErrorText(geminiErr?.message || lastErrMsg);
        }
      }

      // Failover: try every configured XPL key + unlocked model with compact JSON output
      const xplModels = getXplCandidateModels();
      const jsonInstruction = `${systemInstruction}\n\nRespond with ONLY valid JSON (no markdown): {"reply":string,"actions":[{"action":"add_trendline|add_ray|add_channel|add_horizontal_line|add_zone|add_fib|add_position_long|add_position_short|add_marker|add_text|toggle_indicator|add_pine_indicator|remove_pine_indicator|clear_drawings|remove_by_label","label"?:string,"text"?:string,"title"?:string,"pineScript"?:string,"overlay"?:boolean,"color"?:string,"lineStyle"?:"solid|dashed|dotted","price"?:number,"t1Index"?:number,"p1Price"?:number,"t2Index"?:number,"p2Price"?:number,"offsetPrice"?:number,"entryIndex"?:number,"endIndex"?:number,"entryPrice"?:number,"stopLoss"?:number,"takeProfit"?:number,"markerPosition"?:"aboveBar|belowBar","markerShape"?:"arrowUp|arrowDown|circle|square","indicator"?:string,"enabled"?:boolean}]}`;
      xplKeyLoop: for (let keyIdx = 0; keyIdx < xplKeys.length; keyIdx++) {
        const apiKey = xplKeys[keyIdx];
        const hasAlternateKey = keyIdx < xplKeys.length - 1;
        for (const model of xplModels) {
          if (isXplModelCachedLocked(apiKey, model)) continue;
          try {
            const perModelTimeoutMs = model.startsWith('gemma-') ? 50_000 : 20_000;
            const basePayload: Record<string, unknown> = {
              model,
              messages: [
                { role: 'system', content: jsonInstruction },
                { role: 'user', content: userPrompt },
              ],
              // Omit constrained json_object on gemma-* so it responds dramatically faster without decoding stalls
              ...(model.startsWith('gemma-') ? {} : { response_format: { type: 'json_object' } }),
              max_tokens: 4096,
              temperature: 0.15,
            };
            const payloadBody: Record<string, unknown> = model.startsWith('gemma-')
              ? { ...basePayload, reasoning_effort: 'low' }
              : basePayload;
            let upstreamRes = await fetchXplChatCompletion(
              payloadBody,
              apiKey,
              AbortSignal.timeout(perModelTimeoutMs),
              { allowRateLimitRetry: !hasAlternateKey }
            );
            if (!upstreamRes.ok && upstreamRes.status === 400 && model.startsWith('gemma-')) {
              upstreamRes = await fetchXplChatCompletion(
                basePayload,
                apiKey,
                AbortSignal.timeout(perModelTimeoutMs),
                { allowRateLimitRetry: !hasAlternateKey }
              );
            }
            const rawText = await upstreamRes.text().catch(() => '');
            let envelope: any = null;
            try {
              envelope = JSON.parse(rawText);
            } catch {
              envelope = null;
            }
            if (!upstreamRes.ok) {
              const upstreamMsg = String(
                envelope?.error?.message || rawText || `Gateway error (${upstreamRes.status})`
              );
              lastErrMsg = sanitizeGatewayErrorText(formatXplGatewayError(upstreamMsg));
              if (isAccountOrAuthKeyError(upstreamRes.status, upstreamMsg)) {
                recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
                lastStatus = 502;
                continue xplKeyLoop;
              }
              if (isRateLimitOrQuotaError(upstreamRes.status, upstreamMsg)) {
                recordXplKeyFailure(apiKey, upstreamRes.status, upstreamMsg);
                lastStatus = upstreamRes.status;
                if (hasAlternateKey) continue xplKeyLoop;
                continue;
              }
              if (isXplModelLockedError(upstreamMsg)) {
                xplLockedModels.set(xplLockCacheKey(apiKey, model), Date.now());
                lastStatus = 502;
                continue;
              }
              lastStatus = upstreamRes.status;
              continue;
            }
            const content = String(envelope?.choices?.[0]?.message?.content || '').trim();
            if (!content) {
              lastErrMsg = 'Chart AI returned an empty response.';
              continue;
            }
            xplKeyHealth.markSucceeded(apiKey);
            try {
              const parsed: { reply?: string; actions?: any[] } = JSON.parse(extractJsonObjectText(content));
              const validationOhlcv: OHLCV[] = candles.length >= 60
                ? candles.map((b) => ({ time: toSec(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v || 0 }))
                : buildPineValidationCandles(260);
              const checkedChart = await verifyAndRepairChartActions(
                enforceAppSignalOnChartActions(Array.isArray(parsed.actions) ? parsed.actions : []),
                String(parsed.reply || 'Done.'),
                validationOhlcv,
                prompt
              );
              return res.json({
                reply: checkedChart.reply,
                actions: checkedChart.actions,
                model: String(envelope?.model || model),
                appSignal: appSignalSummary,
                selectedRange: selectedRangeMeta,
              });
            } catch {
              // Keep non-JSON text response cleanly instead of throwing away a completed answer
              const validationOhlcv: OHLCV[] = candles.length >= 60
                ? candles.map((b) => ({ time: toSec(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v || 0 }))
                : buildPineValidationCandles(260);
              const checkedChart = await verifyAndRepairChartActions(
                enforceAppSignalOnChartActions([]),
                content.slice(0, 1200),
                validationOhlcv,
                prompt
              );
              return res.json({
                reply: checkedChart.reply,
                actions: checkedChart.actions,
                model: String(envelope?.model || model),
                appSignal: appSignalSummary,
                selectedRange: selectedRangeMeta,
              });
            }
          } catch (xplErr: any) {
            lastStatus = 502;
            const msg = String(xplErr?.message || '');
            lastErrMsg = /timeout|aborted/i.test(msg)
              ? 'Chart AI took too long to respond. Please try again.'
              : sanitizeGatewayErrorText(msg || lastErrMsg);
            continue;
          }
        }
      }

      return res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502).json({
        error: lastErrMsg,
      });
    } catch (err: any) {
      console.error('Error in /api/chart-ai:', err);
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({ error: sanitizeGatewayErrorText(err?.message || 'Chart AI request failed.') });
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
      const apiKeys = getXplApiKeyCandidates();
      const models = getXplCandidateModels();
      xplLoop: for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
        const apiKey = apiKeys[keyIdx];
        const hasAlternateKey = keyIdx < apiKeys.length - 1;
        for (const model of models.slice(0, 2)) {
          if (isXplModelCachedLocked(apiKey, model)) continue;
          try {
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
              AbortSignal.timeout(9000),
              { allowRateLimitRetry: !hasAlternateKey }
            );
            if (resp.ok) {
              const json: any = await resp.json().catch(() => null);
              const text = String(json?.choices?.[0]?.message?.content || '').trim();
              if (text) {
                xplKeyHealth.markSucceeded(apiKey);
                return text;
              }
            } else {
              const errText = await resp.text().catch(() => '');
              if (isAccountOrAuthKeyError(resp.status, errText)) {
                recordXplKeyFailure(apiKey, resp.status, errText);
                continue xplLoop;
              }
              if (isRateLimitOrQuotaError(resp.status, errText)) {
                recordXplKeyFailure(apiKey, resp.status, errText);
                if (hasAlternateKey) continue xplLoop;
              }
              if (isXplModelLockedError(errText)) {
                xplLockedModels.set(xplLockCacheKey(apiKey, model), Date.now());
              }
            }
          } catch {
            continue xplLoop;
          }
        }
      }
      for (const { apiKey: geminiApiKey, client: geminiClient } of getGeminiClients()) {
        try {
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
          if (text) {
            geminiKeyHealth.markSucceeded(geminiApiKey);
            return text;
          }
        } catch (err) {
          recordGeminiKeyError(geminiApiKey, err);
        }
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
