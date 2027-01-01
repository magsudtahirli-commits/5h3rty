import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AiChatMessage,
  AiLaunchRequest,
  EvaluationResult,
} from '../types/market';
import { detectMacdCrossoverState, formatPrice } from '../engine/indicators';
import { resolveHoldingDuration } from '../engine/precisionFilter';
import { computeProjectedMove } from '../engine/orderExecution';
import { normalizeSymbol } from '../engine/universe';
import { safeReadJsonResponse } from '../engine/streamUtils';
import { asOfPayload, getAsOfMs } from '../engine/timeTravel';
import { loadTrackedSignals } from '../engine/intelligenceStore';
import {
  AI_MEMORY_UPDATED_EVENT,
  PRICE_ALERTS_UPDATED_EVENT,
  addAiMemory,
  addPriceAlert,
  cancelPriceAlertByMatch,
  deleteAiMemoryByMatch,
  formatAlertConditionLabel,
  loadAiMemories,
  loadPriceAlerts,
} from '../engine/aiMemoryStore';
import {
  extractAiActions,
  parseFallbackUserCommand,
  stripStreamingActionTags,
} from '../engine/aiMemoryParser';
import {
  extractPineScriptsFromMarkdown,
  loadPineIndicators,
  upsertPineIndicator,
} from '../engine/pineIndicatorStore';
import { validatePineScript } from '../engine/pineScriptValidator';
import { AiActionBadge, PriceAlertCondition, PriceAlertItem } from '../types/aiMemory';
import { useTimeTravel } from './TimeTravelPanel';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Brain,
  CandlestickChart,
  Check,
  Copy,
  MessageSquarePlus,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface AiExplainerViewProps {
  initialSymbol?: string;
  initialHoldDays?: number;
  availableEvaluations: EvaluationResult[];
  launchRequest?: AiLaunchRequest | null;
  onOpenAnalyzer?: (symbol: string, holdDays: number) => void;
  onOpenChart?: (symbol: string) => void;
  onEvaluationLoaded?: (ev: EvaluationResult, holdDays: number) => void;
  onUpdateTabMeta?: (title: string, symbol?: string, holdDays?: number) => void;
}

function buildCompactClientContext(ev: EvaluationResult, holdDays: number): Record<string, unknown> {
  const latestInd = ev.indicators?.[ev.indicators.length - 1];
  const resolvedHoldDays =
    typeof ev.holdDays === 'number' && Number.isFinite(ev.holdDays) ? ev.holdDays : holdDays;
  return {
    symbol: ev.symbol,
    name: ev.name,
    sector: ev.sector,
    industry: ev.industry,
    dataSource: ev.dataSource,
    holdDays: resolvedHoldDays,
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
    volatilityRating: ev.volatilityRating ?? ev.regimeAnalysis?.volatilityRating,
    volatilityLabel: ev.volatilityLabel ?? ev.regimeAnalysis?.volatilityLabel,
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
    divergence: ev.divergence,
    bbSqueeze: ev.bbSqueeze,
    entryZone: ev.entryZone,
    entryConfluence: ev.entryConfluence,
    takeProfit: ev.takeProfit,
    takeProfit2: ev.takeProfit2,
    tpPct: ev.tpPct,
    tp2Pct: ev.tp2Pct,
    stopLoss: ev.stopLoss,
    slPct: ev.slPct,
    riskReward: ev.riskReward,
    inFib: ev.inFib,
    inVa: ev.inVa,
    vp: ev.vp ? { POC: ev.vp.POC, VAH: ev.vp.VAH, VAL: ev.vp.VAL } : null,
    fib: ev.fib ? { high: ev.fib.high, low: ev.fib.low, upswing: ev.fib.upswing, levels: ev.fib.levels } : null,
    probabilities: ev.probabilities
      ? {
          buyProbability: ev.probabilities.buyProbability,
          sellProbability: ev.probabilities.sellProbability,
          noTradeProbability: ev.probabilities.noTradeProbability,
          predictedDirection: ev.probabilities.predictedDirection,
          expectedMovePct: ev.probabilities.expectedMovePct,
          projectedPricePct: ev.probabilities.projectedPricePct,
          potentialMaxMovePct: ev.probabilities.potentialMaxMovePct,
          supportingEvidence: ev.probabilities.supportingEvidence?.slice(0, 5),
          conflictingEvidence: ev.probabilities.conflictingEvidence?.slice(0, 5),
        }
      : null,
    marketStructure: ev.marketStructure
      ? {
          swingTrend: ev.marketStructure.swingTrend,
          bos: ev.marketStructure.bos,
          choch: ev.marketStructure.choch,
          nearestSupport: ev.marketStructure.nearestSupport,
          nearestResistance: ev.marketStructure.nearestResistance,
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
        }
      : null,
    mlMetrics: ev.mlMetrics
      ? {
          enabled: ev.mlMetrics.enabled,
          oosAccuracy: ev.mlMetrics.oosAccuracy,
          inSampleAccuracy: ev.mlMetrics.inSampleAccuracy,
          overfitRisk: ev.mlMetrics.overfitRisk,
          oosSamples: ev.mlMetrics.oosSamples,
          brierScore: ev.mlMetrics.brierScore,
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
    deskSummary: ev.deskSummary,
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
    signalTally: ev.signalTally
      ? {
          bullishCount: ev.signalTally.bullishCount,
          bearishCount: ev.signalTally.bearishCount,
          neutralCount: ev.signalTally.neutralCount,
          totalSignals:
            ev.signalTally.totalSignals ??
            ev.signalTally.bullishCount + ev.signalTally.bearishCount + ev.signalTally.neutralCount,
          winner: ev.signalTally.winner,
          bullishSignals: ev.signalTally.bullishSignals ?? [],
          bearishSignals: ev.signalTally.bearishSignals ?? [],
          neutralSignals: ev.signalTally.neutralSignals ?? [],
        }
      : null,
    framework: ev.framework
      ? {
          bullAlignedCount: ev.framework.bullAlignedCount,
          bearAlignedCount: ev.framework.bearAlignedCount,
        }
      : null,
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
          topHeadlines: ev.newsSignal.catalysts.slice(0, 5).map((c) => ({
            title: c.title,
            publisher: c.publisher,
            catalystType: c.catalystType,
            sentiment: c.sentiment,
            publishedAtEt: c.publishedAtEt,
            link: c.link,
          })),
        }
      : null,
    reasons: ev.reasons?.slice(0, 8),
    warnings: ev.warnings?.slice(0, 5),
  };
}

function isSafeHttpLink(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokens = text.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('[') && token.endsWith(')')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        const safeUrl = isSafeHttpLink(linkMatch[2]);
        if (safeUrl) {
          return (
            <a
              key={idx}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-cyan-300 hover:text-cyan-200 underline underline-offset-2 decoration-cyan-500/50 break-words"
            >
              {linkMatch[1]}
            </a>
          );
        }
      }
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 mx-0.5 rounded bg-[#131722] border border-[#2A2E39] text-cyan-300 font-mono text-[11px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

const MarkdownContent: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|/.test(lines[i + 1])
    ) {
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto rounded border border-[#2A2E39] my-2">
          <table className="w-full text-left text-[11px] font-mono divide-y divide-[#2A2E39]">
            <thead className="bg-[#181C27] text-slate-300">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2A2E39] bg-[#181C27]">
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-slate-300 tabular-nums">
                      {renderInlineMarkdown(r[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      blocks.push(
        <div
          key={`h-${i}`}
          className={`font-semibold tracking-tight ${
            level <= 2 ? 'text-[13.5px] text-cyan-300 mt-3 mb-1' : 'text-[12.5px] mt-2 mb-0.5 text-slate-100'
          }`}
        >
          {renderInlineMarkdown(text)}
        </div>
      );
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-[#2A2E39] my-2.5" />);
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, '').trim());
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1 text-slate-200 my-1.5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1 text-slate-200 my-1.5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|[-*]\s+|\d+\.\s+|\||---+$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed text-slate-200 my-1.5">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="text-[13px] space-y-1">{blocks}</div>;
};

// Browser-native speech keeps playback local when server studio TTS is unavailable.
// Strictly score recognizable professional English male voices and exclude female/novelty voices
// (notably Chrome's "Google US English" and Windows "Zira", which are female).
const FEMALE_VOICE_RE =
  /\b(female|woman|girl|samantha|victoria|karen|moira|tessa|fiona|veena|allison|ava|susan|kate|serena|martha|ellen|nicky|nikki|melina|milena|zira|hazel|heera|aria|jenny|michelle|nancy|sara|sarah|emma|olivia|sonia|libby|maisie|clara|ana|ashley|amber|cora|elizabeth|molly|natasha|neerja|claire|emily|charlotte|chloe|sophia|isabella|mia|amelia|harper|evelyn|abigail|ella|grace|lily|zoey|hannah|natalie|leah|savannah|audrey|lucy|anna|catherine|jessica|jennifer|linda|patricia|barbara|margaret|dorothy|lisa|betty|helen|sandra|donna|carol|ruth|sharon|laura|kimberly|deborah|stephanie|rebecca|kathy|melissa|amanda|brenda|pamela|nicole|katherine|christine|debra|rachel|carolyn|janet|maria|heather|diane|julie|joyce|kelly|christina|joan|lauren|judith|megan|cheryl|andrea|jacqueline|gloria|teresa|ann|madison|frances|kathryn|janice|jean|alice|judy|denise|beverly|marilyn|danielle|brittany|diana|rose|alexis|kayla|lori|flo|sandy|shelley|grandma|paulina|joana|luciana|monica|amelie|aurelie|carmit|damayanti|ioana|kanya|kyoko|lekha|mariska|mei-jia|nora|satu|sinji|ting-ting|yuna|zosia|angelica|google\s+us\s+english|google\s+uk\s+english\s+female)\b/i;

const NOVELTY_VOICE_RE =
  /\b(zarvox|trinoids|whisper|bells|boing|bubbles|cellos|deranged|good\s+news|bad\s+news|hysterical|organ|pipe\s+organ|wobble|superstar|jester|albert|junior|bahh|bad|novelty)\b/i;

const STUDIO_MALE_NAMES_RE =
  /\b(andrew|brian|christopher|guy|eric|roger|steffan|davis|ryan|thomas|liam|connor|william|prabhat|mitchell|wayne|luke|jason|tony|brandon|jacob|daniel|oliver|arthur|aaron|evan|nathan|gordon|lee|jamie|malcolm|david|mark|george|james)\b/i;

const CLASSIC_MALE_NAMES_RE =
  /\b(male|man|google\s+uk\s+english\s+male|paul|richard|robert|michael|john|charles|joseph|kevin|edward|benjamin|matthew|mathew|noah|owen|lucas|henry|jack|harry|fred|ralph|reed|rocko|eddy|rishi|sean|ian|adam|peter|stephen|steven|anthony|martin|simon|nick|nicholas|chris|sam|ben|matt|dan|alex|tom|bob|bill|joe|steve|tim|phil|greg|jeff|scott|keith|bruce|carl|craig|derek|douglas|frank|gary|gerald|glenn|howard|jeremy|jesse|jonathan|joshua|justin|kenneth|larry|lawrence|patrick|philip|raymond|ronald|russell|samuel|terry|timothy|todd|trevor|tyler|victor|walter|wesley|zachary|grandpa)\b/i;

const NATURAL_QUALITY_RE = /\b(natural|neural|online|enhanced|premium|studio|wavenet)\b/i;

type SelectedMaleVoice = {
  voice: SpeechSynthesisVoice;
  isConfirmedMale: boolean;
  isLikelyFemale: boolean;
};

const selectProfessionalMaleVoice = (voices: SpeechSynthesisVoice[]): SelectedMaleVoice | null => {
  if (!voices.length) return null;

  let best: (SelectedMaleVoice & { score: number }) | null = null;

  for (const voice of voices) {
    const name = voice.name || '';
    const lang = voice.lang || '';
    const isEnglish = /^en(-|_)/i.test(lang);
    const isUsOrGb = /^en[-_](us|gb)/i.test(lang);
    const isNovelty = NOVELTY_VOICE_RE.test(name);
    const isExplicitFemale = FEMALE_VOICE_RE.test(name);
    const isExplicitMaleLabel = /\bmale\b/i.test(name) && !/\bfemale\b/i.test(name);
    const isGoogleUkMale = /google\s+uk\s+english\s+male/i.test(name);
    const isStudioMale = !isExplicitFemale && STUDIO_MALE_NAMES_RE.test(name);
    const isClassicMale = !isExplicitFemale && CLASSIC_MALE_NAMES_RE.test(name);
    const isNatural = NATURAL_QUALITY_RE.test(name);
    const isConfirmedMale = isExplicitMaleLabel || isGoogleUkMale || isStudioMale || isClassicMale;

    let score = 0;
    if (isEnglish) score += 50;
    if (isUsOrGb) score += 10;
    if (/^en[-_]us/i.test(lang)) score += 4;
    if (isNovelty) score -= 500;
    if (isExplicitFemale) score -= 1000;
    if (isGoogleUkMale) score += 120;
    if (isExplicitMaleLabel) score += 90;
    if (isStudioMale) score += isNatural ? 130 : 95;
    else if (isClassicMale) score += isNatural ? 105 : 75;
    if (!isExplicitFemale && isNatural) score += 25;
    if (voice.localService && !isExplicitFemale) score += 4;
    if (voice.default && !isExplicitFemale) score += 2;

    if (!best || score > best.score) {
      best = {
        voice,
        isConfirmedMale,
        isLikelyFemale: isExplicitFemale,
        score,
      };
    }
  }

  return best
    ? {
        voice: best.voice,
        isConfirmedMale: best.isConfirmedMale,
        isLikelyFemale: best.isLikelyFemale,
      }
    : null;
};

const MALE_VOICE_STORAGE_KEY = 'maqsud_ai_male_voice_v2';
const MALE_VOICE_OPTIONS = [
  { id: 'Andrew', label: 'Andrew (Most Human · US)' },
  { id: 'Brian', label: 'Brian (Conversational · US)' },
  { id: 'Oliver', label: 'Oliver (Analyst · UK)' },
  { id: 'Steffan', label: 'Steffan (Calm · US)' },
  { id: 'Christopher', label: 'Christopher (Deep Anchor · US)' },
] as const;

const convertMarkdownTablesForSpeech = (text: string): string => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|/.test(lines[i + 1])
    ) {
      const parseCells = (line: string) =>
        line
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(trimmed).map((h) => h.replace(/[*_`]+/g, '').trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseCells(lines[i]));
        i++;
      }

      const maxSpokenRows = Math.min(rows.length, 6);
      for (let r = 0; r < maxSpokenRows; r++) {
        const row = rows[r];
        const parts: string[] = [];
        for (let c = 0; c < Math.min(headers.length, row.length); c++) {
          const val = (row[c] || '').trim();
          const hdr = (headers[c] || '').trim();
          if (!val || val === '-' || val === '—' || /^n\/?a$/i.test(val)) continue;
          if (c === 0) {
            parts.push(val);
          } else if (/price/i.test(hdr)) {
            parts.push(`at ${val}`);
          } else if (/signal|rating|call|verdict/i.test(hdr)) {
            parts.push(`rated ${val}`);
          } else if (/conf/i.test(hdr)) {
            parts.push(`${val} confidence`);
          } else if (/target|tp/i.test(hdr)) {
            parts.push(`target ${val}`);
          } else if (/stop|sl/i.test(hdr)) {
            parts.push(`stop ${val}`);
          } else if (/proj|expected|move/i.test(hdr)) {
            parts.push(`${val} move`);
          } else if (hdr) {
            parts.push(`${hdr} ${val}`);
          } else {
            parts.push(val);
          }
        }
        if (parts.length > 0) {
          out.push(`${parts.join(', ')}.`);
        }
      }
      if (rows.length > maxSpokenRows) {
        out.push(`Plus ${rows.length - maxSpokenRows} more in the table.`);
      }
      continue;
    }

    out.push(lines[i]);
    i++;
  }

  return out.join('\n');
};

const cleanSpeechText = (text: string): string => {
  const withoutTables = convertMarkdownTablesForSpeech(text);
  const withNaturalLines = withoutTables
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/gm, ' ')
    // Headings end with a clean period so they don't blur into the next line
    .replace(/^#{1,6}\s*(.+?)\s*$/gm, (_m, heading: string) => {
      const cleanH = heading
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
        .trim()
        .replace(/[:;]+$/, '');
      if (!cleanH) return ' ';
      return /[.!?]$/.test(cleanH) ? `${cleanH} ` : `${cleanH}. `;
    })
    // Convert "Label: Value" bullets into natural spoken sentences
    .replace(/^\s*(?:[-*+•]|\d+\.)\s+\*\*([^*:]+):?\*\*\s*:?\s*(.+?)\s*$/gm, (_m, label: string, val: string) => {
      const cleanL = label.trim().replace(/[:;]+$/, '');
      const cleanV = val.trim().replace(/[:;]+$/, '');
      if (!cleanV) return `${cleanL}. `;
      const verb = /^(?:is|are|was|were|looks|shows|sits|trades|means|could|should|will|has|have)\b/i.test(cleanV)
        ? ' '
        : ' is ';
      const sentence = `${cleanL}${verb}${cleanV}`;
      return /[.!?]$/.test(sentence) ? `${sentence} ` : `${sentence}. `;
    })
    .replace(/^\s*(?:[-*+•]|\d+\.)\s+(.+?)\s*$/gm, (_m, item: string) => {
      const cleanI = item.trim().replace(/[:;]+$/, '');
      if (!cleanI) return ' ';
      return /[.!?]$/.test(cleanI) ? `${cleanI} ` : `${cleanI}. `;
    });

  return withNaturalLines
    .replace(/\r?\n+/g, ' ')
    // Remove duplicate corporate suffixes + parenthetical ticker right after company name
    .replace(/\b(?:Inc|Corp|Corporation|Ltd|LLC|PLC|Holdings|Group|Company)\.?\s*\(([A-Z]{1,5}(?:[.-][A-Z])?)\)/g, '')
    .replace(/\s*\(\s*reported by\s+([^,)]+),\s*\d{4}-\d{2}-\d{2}\s+(\d{1,2}:\d{2})\s*ET\s*\)/gi, ', according to $1 at $2 Eastern')
    .replace(/\b\d{4}-\d{2}-\d{2}\s+(\d{1,2}:\d{2})\s*ET\b/gi, '$1 Eastern')
    .replace(/\b(\d{1,2}:\d{2})\s*ET\b/g, '$1 Eastern')
    // Natural phrases for parenthetical grades/metadata
    .replace(/\(\s*Grade\s*:\s*([A-F])\s*\+\s*\)/gi, ', graded $1 plus,')
    .replace(/\(\s*Grade\s*:\s*([A-F])\s*-\s*\)/gi, ', graded $1 minus,')
    .replace(/\(\s*Grade\s*:\s*([A-F])\s*\)/gi, ', graded $1,')
    .replace(/\b([A-F])\+/g, '$1 plus')
    .replace(/\b([A-F])-(?=\s|$|[.,;)])/g, '$1 minus')
    // Natural numeric ranges, scores, approximate signs, and comparisons
    .replace(/(\$?\d+(?:\.\d+)?%?)\s*(?:–|—|-|to)\s*(\$?\d+(?:\.\d+)?%?)/gi, '$1 to $2')
    .replace(/\b(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\b/g, '$1 out of $2')
    .replace(/~\s*(\$?\d+(?:\.\d+)?%?)/g, 'about $1')
    .replace(/\s*[·•|]+\s*/g, ', ')
    .replace(/\s*—\s*|\s*--\s*/g, ', ')
    .replace(/\s*;\s*/g, '. ')
    .replace(/(?<!\d):(?!\d)\s*/g, ', ')
    .replace(/\.{2,}|…/g, '. ')
    // Soften robotic/jargon phrasing into everyday speech
    .replace(/\btelemetry\b/gi, 'live data')
    .replace(/\bSTRONG BUY\b/g, 'Strong Buy')
    .replace(/\bSTRONG SELL\b/g, 'Strong Sell')
    .replace(/\bBUY \/ BULLISH BIAS\b/gi, 'Bullish Buy')
    .replace(/\bSELL \/ BEARISH BIAS\b/gi, 'Bearish Sell')
    .replace(/\bNEUTRAL \/ WAIT\b/gi, 'Neutral, wait')
    .replace(/\bBULLISH\b/g, 'bullish')
    .replace(/\bBEARISH\b/g, 'bearish')
    .replace(/\bHIGH-impact\b/gi, 'high-impact')
    .replace(/\bMODERATE-impact\b/gi, 'moderate-impact')
    .replace(/\bLOW-impact\b/gi, 'low-impact')
    .replace(/\bR\s*:\s*R\b/gi, 'risk to reward')
    .replace(/\bP\s*\/\s*E\b/gi, 'P to E ratio')
    .replace(/\bEV\s*\/\s*EBITDA\b/gi, 'E V to EBITDA')
    .replace(/\bD\s*\/\s*E\b/gi, 'debt to equity')
    .replace(/\bFCF\b/g, 'free cash flow')
    .replace(/\bYoY\b/gi, 'year over year')
    .replace(/\bQoQ\b/gi, 'quarter over quarter')
    .replace(/\bMTF\b/g, 'multi-timeframe')
    .replace(/\bHTF\b/g, 'higher-timeframe')
    .replace(/\bOOS\b/g, 'out of sample')
    .replace(/\bBOS\b/g, 'break of structure')
    .replace(/\bCHoCH\b/g, 'change of character')
    .replace(/\bPOC\b/g, 'point of control')
    .replace(/\bVAH\b/g, 'value area high')
    .replace(/\bVAL\b/g, 'value area low')
    .replace(/\bTP2\b/gi, 'second target')
    .replace(/\bTP1\b/gi, 'first target')
    .replace(/\bTP\b/g, 'target')
    .replace(/\bSL\b/g, 'stop loss')
    .replace(/\bATR\b/g, 'average true range')
    .replace(/\bVWAP\b/gi, 'vee-wap')
    .replace(/\bMACD\b/gi, 'mack-D')
    .replace(/\bRelVol\b/gi, 'relative volume')
    .replace(/\bConf\s*,?\s*/gi, 'confidence ')
    .replace(/\bProj\s*,?\s*/gi, 'projected move ')
    .replace(/\bMkt\s+Cap\b/gi, 'market cap')
    .replace(/\bEMA\s*(\d+)\b/gi, 'E M A $1')
    .replace(/\bSMA\s*(\d+)\b/gi, 'S M A $1')
    .replace(/\bvs\.?\b/gi, 'versus')
    .replace(/\be\.g\.,?\b/gi, 'for example,')
    .replace(/\bi\.e\.,?\b/gi, 'that is,')
    .replace(/\betc\.?\b/gi, 'and so on')
    .replace(/\bw\/\b/gi, 'with')
    .replace(/\b(\d+)\s*d\b/gi, '$1 day')
    .replace(/\(\s*\+\s*(\d+(?:\.\d+)?)\s*%\s*\)/g, ', up $1 percent,')
    .replace(/\(\s*-\s*(\d+(?:\.\d+)?)\s*%\s*\)/g, ', down $1 percent,')
    .replace(/\+\s*\$\s*(\d+(?:\.\d+)?)/g, 'up $$1')
    .replace(/(^|\s)-\s*\$\s*(\d+(?:\.\d+)?)/g, '$1down $$2')
    .replace(/\+\s*(\d+(?:\.\d+)?)\s*%/g, 'up $1 percent')
    .replace(/(^|\s)-\s*(\d+(?:\.\d+)?)\s*%/g, '$1down $2 percent')
    .replace(/(\d+(?:\.\d+)?)\s*:\s*1\b/g, '$1 to 1')
    .replace(/(\d+(?:\.\d+)?)\s*x\b/gi, '$1 times')
    .replace(/±\s*(\d+(?:\.\d+)?)\s*%/g, 'plus or minus $1 percent')
    .replace(/≥|>=\s*/g, 'at least ')
    .replace(/≤|<=\s*/g, 'at most ')
    .replace(/\s*>\s*/g, ' above ')
    .replace(/\s*<\s*/g, ' below ')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/[*_~]+/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s*\.\s*\.+/g, '. ')
    .replace(/\s*,\s*\./g, '.')
    .replace(/\s*\.\s*,/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
};

const MAX_SINGLE_TTS_CHARS = 3600;

const splitCleanedForTts = (cleaned: string): string[] => {
  if (!cleaned) return [];
  if (cleaned.length <= MAX_SINGLE_TTS_CHARS) return [cleaned];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < cleaned.length) {
    const remaining = cleaned.slice(cursor);
    if (remaining.length <= MAX_SINGLE_TTS_CHARS) {
      chunks.push(remaining.trim());
      break;
    }
    const window = remaining.slice(0, MAX_SINGLE_TTS_CHARS);
    let cut = -1;
    const sentenceRegex = /[.!?]["')]?\s+/g;
    let m: RegExpExecArray | null;
    while ((m = sentenceRegex.exec(window)) !== null) {
      cut = m.index + m[0].length;
    }
    if (cut < 400) {
      const spaceIdx = window.lastIndexOf(' ');
      cut = spaceIdx >= 400 ? spaceIdx + 1 : MAX_SINGLE_TTS_CHARS;
    }
    const part = remaining.slice(0, cut).trim();
    if (part) chunks.push(part);
    cursor += cut;
  }
  return chunks;
};

// Trim leading/trailing dead air and collapse overly long internal silence runs
// inside decoded TTS AudioBuffers while keeping crisp natural breaths.
const compactAudioBufferPauses = (ctx: AudioContext, buffer: AudioBuffer): AudioBuffer => {
  const { sampleRate, numberOfChannels, length } = buffer;
  if (length <= 0 || numberOfChannels <= 0) return buffer;

  const frameSize = Math.max(1, Math.round(sampleRate * 0.01)); // 10ms frames
  const frameCount = Math.ceil(length / frameSize);
  const threshold = 0.012; // ~-38 dB
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numberOfChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const isSilentFrame = new Uint8Array(frameCount);
  let firstVoiced = -1;
  let lastVoiced = -1;
  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    const end = Math.min(length, start + frameSize);
    let peak = 0;
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const data = channels[ch];
      for (let i = start; i < end; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) {
          peak = v;
          if (peak >= threshold) break;
        }
      }
      if (peak >= threshold) break;
    }
    if (peak < threshold) {
      isSilentFrame[f] = 1;
    } else {
      if (firstVoiced === -1) firstVoiced = f;
      lastVoiced = f;
    }
  }

  if (firstVoiced === -1) return buffer;

  const leadKeepFrames = 1; // ~10ms lead-in
  const tailKeepFrames = 3; // ~30ms natural tail
  const trimStartFrame = Math.max(0, firstVoiced - leadKeepFrames);
  const trimEndFrame = Math.min(frameCount, lastVoiced + 1 + tailKeepFrames);

  const maxPauseFrames = 22; // compress any internal pause longer than 220ms
  const keepHalfFrames = 7; // leave 70ms + 70ms = 140ms natural breath
  const fadeSamples = Math.max(1, Math.round(sampleRate * 0.008)); // 8ms splice fade

  const keepRanges: Array<{ start: number; end: number; fadeIn: boolean; fadeOut: boolean }> = [];
  let changed = trimStartFrame > 0 || trimEndFrame < frameCount;
  let rangeStart = trimStartFrame * frameSize;
  let rangeFadeIn = false;
  let f = trimStartFrame;

  while (f < trimEndFrame) {
    if (isSilentFrame[f]) {
      const runStart = f;
      while (f < trimEndFrame && isSilentFrame[f]) f++;
      const runLen = f - runStart;
      if (runLen > maxPauseFrames) {
        changed = true;
        const leftCut = Math.min(length, (runStart + keepHalfFrames) * frameSize);
        const rightResume = Math.min(length, (f - keepHalfFrames) * frameSize);
        if (leftCut > rangeStart) {
          keepRanges.push({
            start: rangeStart,
            end: leftCut,
            fadeIn: rangeFadeIn,
            fadeOut: true,
          });
        }
        rangeStart = rightResume;
        rangeFadeIn = true;
      }
    } else {
      f++;
    }
  }

  const finalEnd = Math.min(length, trimEndFrame * frameSize);
  if (finalEnd > rangeStart) {
    keepRanges.push({
      start: rangeStart,
      end: finalEnd,
      fadeIn: rangeFadeIn,
      fadeOut: false,
    });
  }

  if (!changed) return buffer;

  let totalSamples = 0;
  for (const r of keepRanges) totalSamples += Math.max(0, r.end - r.start);
  if (totalSamples <= 0 || totalSamples >= length) return buffer;

  const out = ctx.createBuffer(numberOfChannels, totalSamples, sampleRate);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const src = channels[ch];
    const dst = out.getChannelData(ch);
    let offset = 0;
    for (const r of keepRanges) {
      const segLen = r.end - r.start;
      if (segLen <= 0) continue;
      dst.set(src.subarray(r.start, r.end), offset);
      if (r.fadeIn) {
        const n = Math.min(fadeSamples, segLen);
        for (let i = 0; i < n; i++) {
          dst[offset + i] *= i / n;
        }
      }
      if (r.fadeOut) {
        const n = Math.min(fadeSamples, segLen);
        for (let i = 0; i < n; i++) {
          dst[offset + segLen - 1 - i] *= i / n;
        }
      }
      offset += segLen;
    }
  }
  return out;
};

type FetchedTtsAudio = {
  audioBase64: string;
  mimeType: string;
};

type QueuedTtsItem = {
  text: string;
  sessionId: number;
  prefetch?: Promise<FetchedTtsAudio | null>;
  abortCtrl?: AbortController;
};

const extractReadySpeechSegments = (
  fullText: string,
  consumedLength: number,
  isFinal: boolean,
  isFirstSegment: boolean
): { segments: string[]; nextConsumed: number } => {
  const remaining = fullText.slice(consumedLength);
  if (!remaining) return { segments: [], nextConsumed: consumedLength };

  if (isFinal) {
    const cleaned = cleanSpeechText(remaining);
    return {
      segments: splitCleanedForTts(cleaned),
      nextConsumed: fullText.length,
    };
  }

  const segments: string[] = [];
  let cursor = 0;

  while (cursor < remaining.length) {
    const slice = remaining.slice(cursor);
    const first = isFirstSegment && segments.length === 0;
    const minChars = first ? 90 : 180;
    const targetMax = first ? 320 : 460;

    if (slice.length < minChars) break;

    let cut = -1;

    // Keep full sentences together so neural intonation flows naturally without tiny choppy clips.
    const searchLimit = Math.min(slice.length, targetMax);
    const candidateWindow = slice.slice(0, searchLimit);

    if (first) {
      const sentenceRegex = /[.!?]["')]?(?:\s+|\n+)/g;
      let match: RegExpExecArray | null;
      while ((match = sentenceRegex.exec(candidateWindow)) !== null) {
        const end = match.index + match[0].length;
        if (end >= 90) {
          cut = end;
          break;
        }
      }
    } else {
      const sentenceRegex = /[.!?]["')]?(?:\s+|\n+)/g;
      let lastSentenceEnd = -1;
      let m: RegExpExecArray | null;
      while ((m = sentenceRegex.exec(candidateWindow)) !== null) {
        lastSentenceEnd = m.index + m[0].length;
      }
      if (lastSentenceEnd >= 140) {
        cut = lastSentenceEnd;
      } else {
        const lastNl = candidateWindow.lastIndexOf('\n');
        if (lastNl >= 180) {
          cut = lastNl + 1;
        }
      }
    }

    // Hard wrap very long unbroken text so speech never stalls waiting for punctuation
    if (cut === -1 && slice.length >= targetMax) {
      const spaceIdx = candidateWindow.lastIndexOf(' ');
      cut = spaceIdx >= minChars ? spaceIdx + 1 : targetMax;
    }

    if (cut === -1) break;

    const rawPart = slice.slice(0, cut);
    cursor += cut;
    const cleaned = cleanSpeechText(rawPart);
    if (cleaned) {
      segments.push(cleaned);
    }
  }

  return {
    segments,
    nextConsumed: consumedLength + cursor,
  };
};

// Reuse a granted MediaStream across voice turns and view remounts so browsers do not re-prompt.
let persistentMicStream: MediaStream | null = null;

const getReusableMicStream = (): MediaStream | null => {
  if (!persistentMicStream) return null;
  const liveTracks = persistentMicStream
    .getAudioTracks()
    .filter((track) => track.readyState === 'live');
  if (liveTracks.length === 0) {
    persistentMicStream = null;
    return null;
  }
  return persistentMicStream;
};

const TRADING_KEYWORDS_RE =
  /\b(AAPL|NVDA|TSLA|MSFT|AMZN|META|GOOGL|AMD|PLTR|IONQ|CRWV|SMCI|MSTR|SOUN|RGTI|QBTS|COIN|HOOD|SOFI|SPY|QQQ|RSI|MACD|VWAP|EMA|SMA|ADX|ATR|BUY|SELL|STOP|TARGET|CHART|SCREENER|BREAKOUT|CROSSOVER|BULLISH|BEARISH|EARNINGS|NEWS|GAIN|PERCENT|DAY|HOUR|MINUTE)\b/i;

function pickBestRecognitionAlternative(res: any): string {
  if (!res || !res.length) return '';
  let best = String(res[0]?.transcript || '');
  let bestScore = TRADING_KEYWORDS_RE.test(best) ? 1 : 0;
  for (let i = 1; i < Math.min(res.length, 3); i++) {
    const alt = String(res[i]?.transcript || '');
    if (!alt.trim()) continue;
    const score = TRADING_KEYWORDS_RE.test(alt) ? 1 : 0;
    if (score > bestScore) {
      best = alt;
      bestScore = score;
    }
  }
  return best;
}

function normalizeSpokenTradingTerms(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  const replacements: Array<[RegExp, string]> = [
    [/\b(?:i\s+on\s+cue|eye\s+on\s+queue|eye\s+on\s+cue|ion\s+q|i\s+on\s+q)\b/gi, 'IONQ'],
    [/\b(?:in\s+video|n\s+video|n\s+v\s+d\s+a|envidia)\b/gi, 'NVDA'],
    [/\b(?:core\s+weave|c\s+r\s+w\s+v)\b/gi, 'CRWV'],
    [/\b(?:palette\s+tier|palin\s+tier|p\s+l\s+t\s+r)\b/gi, 'PLTR'],
    [/\b(?:sound\s+hound|s\s+o\s+u\s+n)\b/gi, 'SOUN'],
    [/\b(?:q\s+q\s+q|triple\s+q)\b/gi, 'QQQ'],
    [/\b(?:s\s+p\s+y|spyder)\b/gi, 'SPY'],
    [/\b(?:a\s+a\s+p\s+l)\b/gi, 'AAPL'],
    [/\b(?:m\s+s\s+f\s+t)\b/gi, 'MSFT'],
    [/\b(?:t\s+s\s+l\s+a)\b/gi, 'TSLA'],
    [/\b(?:a\s+m\s+z\s+n)\b/gi, 'AMZN'],
    [/\b(?:a\s+m\s+d)\b/gi, 'AMD'],
    [/\b(?:s\s+m\s+c\s+i)\b/gi, 'SMCI'],
    [/\b(?:m\s+s\s+t\s+r)\b/gi, 'MSTR'],
    [/\b(?:r\s+g\s+t\s+i)\b/gi, 'RGTI'],
    [/\b(?:q\s+b\s+t\s+s)\b/gi, 'QBTS'],
    [/\b(?:mac\s*d|make\s*d|mock\s*d|mac\s+dee|m\s+a\s+c\s+d)\b/gi, 'MACD'],
    [/\b(?:v\s*wap|view\s+app|v\s*app|v\s+w\s+a\s+p)\b/gi, 'VWAP'],
    [/\b(?:r\s+s\s+i)\b/gi, 'RSI'],
    [/\b(?:a\s+d\s+x)\b/gi, 'ADX'],
    [/\b(?:a\s+t\s+r)\b/gi, 'ATR'],
    [/\b(?:e\s+m\s+a)\b/gi, 'EMA'],
    [/\b(?:s\s+m\s+a)\b/gi, 'SMA'],
    [/\bstrong\s+by\b/gi, 'strong buy'],
    [/\bstop\s+(?:lose|lost)\b/gi, 'stop loss'],
    [/\bcross\s+over\b/gi, 'crossover'],
    [/\bfive\s+day\b/gi, '5 day'],
    [/\bfourteen\s+day\b/gi, '14 day'],
    [/\bfour\s+hour\b/gi, '4 hour'],
    [/\bfifteen\s+minute\b/gi, '15 minute'],
    [/\bfive\s+minute\b/gi, '5 minute'],
  ];

  for (const [pattern, target] of replacements) {
    text = text.replace(pattern, target);
  }

  // Collapse accidental repeated leading phrase from restart overlap (e.g. "stop check AAPL stop check AAPL")
  text = text.replace(/\b(\S+(?:\s+\S+){0,3})\s+\1\b/gi, '$1');
  return text.replace(/\s+/g, ' ').trim();
}

// Module-level single-speaker lock so multiple mounted AI tabs can never talk over each other.
let activeGlobalTtsStop: (() => void) | null = null;

export const AiExplainerView: React.FC<AiExplainerViewProps> = ({
  initialSymbol,
  initialHoldDays,
  availableEvaluations,
  launchRequest,
  onOpenAnalyzer,
  onOpenChart,
  onEvaluationLoaded,
  onUpdateTabMeta,
}) => {
  const [attachedEvaluation, setAttachedEvaluation] = useState<EvaluationResult | null>(() => {
    if (!initialSymbol) return null;
    const clean = initialSymbol.trim().toUpperCase();
    return availableEvaluations.find((e) => e.symbol === clean) || null;
  });
  const [attachedHoldDays, setAttachedHoldDays] = useState<number>(initialHoldDays ?? 14);
  const [loadingContext, setLoadingContext] = useState(false);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [thinkingPhase, setThinkingPhase] = useState<boolean>(false);
  const [thinkingStage, setThinkingStage] = useState<string>('Thinking...');
  const [promptInput, setPromptInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState<boolean>(false);
  const [liveVoiceMode, setLiveVoiceMode] = useState<boolean>(false);
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    configured: boolean;
    ttsConfigured?: boolean;
    ttsProvider?: 'gemini' | 'neural-male';
    ttsVoice?: string;
    model: string;
    liveFeed: boolean;
    wholeMarket?: boolean;
    universeCount?: number;
  } | null>(null);
  const [selectedMaleVoice, setSelectedMaleVoice] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(MALE_VOICE_STORAGE_KEY);
      if (saved && MALE_VOICE_OPTIONS.some((opt) => opt.id === saved)) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'Andrew';
  });

  const [memoryCount, setMemoryCount] = useState<number>(() => loadAiMemories().length);
  const [activeAlertCount, setActiveAlertCount] = useState<number>(
    () => loadPriceAlerts().filter((a) => a.status === 'ACTIVE').length
  );

  useEffect(() => {
    const syncMem = () => setMemoryCount(loadAiMemories().length);
    const syncAlerts = () =>
      setActiveAlertCount(loadPriceAlerts().filter((a) => a.status === 'ACTIVE').length);
    const onAlertFired = (e: Event) => {
      const alert = (e as CustomEvent<PriceAlertItem>).detail;
      if (!alert || !alert.symbol) return;
      const sig = alert.triggeredSignal;
      const hitPrice = formatPrice(alert.triggeredPrice ?? alert.targetPrice);
      const targetStr = formatPrice(alert.targetPrice);
      const summary = sig
        ? `**Price Alert Triggered: ${alert.symbol} hit ${hitPrice}** (target ${targetStr})\n\nThe app signal engine just ran on the **${sig.timeframe}** chart and generated **${sig.signal}** (${sig.confidence}% confidence, score ${sig.score}, Grade ${sig.grade}).\n\n` +
          [
            sig.entryZone ? `- **Entry zone:** ${sig.entryZone}` : null,
            sig.stopLoss != null ? `- **Stop-loss:** ${formatPrice(sig.stopLoss)}` : null,
            sig.takeProfit != null ? `- **Take-profit:** ${formatPrice(sig.takeProfit)}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        : `**Price Alert Triggered: ${alert.symbol} hit ${hitPrice}** (target ${targetStr}). Open the chart or ask me to check the latest setup.`;

      setMessages((prev) => [
        ...prev,
        {
          id: `alert-${alert.id}-${Date.now()}`,
          role: 'assistant',
          content: summary,
          timestamp: Date.now(),
          actions: [
            {
              id: `badge-hit-${alert.id}`,
              kind: 'alert_created',
              label: `${alert.symbol} hit ${hitPrice}${sig ? ` · ${sig.signal}` : ''}`,
              symbol: alert.symbol,
            },
          ],
        },
      ]);
    };
    window.addEventListener(AI_MEMORY_UPDATED_EVENT, syncMem);
    window.addEventListener(PRICE_ALERTS_UPDATED_EVENT, syncAlerts);
    window.addEventListener('maqsud:alert-signal-fired', onAlertFired);
    return () => {
      window.removeEventListener(AI_MEMORY_UPDATED_EVENT, syncMem);
      window.removeEventListener(PRICE_ALERTS_UPDATED_EVENT, syncAlerts);
      window.removeEventListener('maqsud:alert-signal-fired', onAlertFired);
    };
  }, []);

  const timeTravel = useTimeTravel();
  const activeAsOfMs = getAsOfMs(timeTravel);
  const activeAsOfTz = timeTravel.timezone;

  const chatAbortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef<boolean>(false);
  const ttsConfiguredRef = useRef<boolean>(true);
  const ttsProviderRef = useRef<'gemini' | 'neural-male'>('neural-male');
  const selectedMaleVoiceRef = useRef<string>(selectedMaleVoice);
  selectedMaleVoiceRef.current = selectedMaleVoice;
  const ttsAudioCtxRef = useRef<AudioContext | null>(null);
  const ttsHtmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsHtmlAudioResolveRef = useRef<(() => void) | null>(null);
  const ttsQueueRef = useRef<QueuedTtsItem[]>([]);
  const ttsPumpSessionRef = useRef<number | null>(null);
  const ttsSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsPrefetchAbortsRef = useRef<Set<AbortController>>(new Set());
  const ttsSessionIdRef = useRef<number>(0);
  const ttsNextPlayTimeRef = useRef<number>(0);
  const ttsPcmSilentSamplesRef = useRef<number>(0);
  const ttsActiveMessageIdRef = useRef<string | null>(null);
  const speechVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speechResolveRef = useRef<(() => void) | null>(null);
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitResolveRef = useRef<(() => void) | null>(null);
  const contextAbortRef = useRef<AbortController | null>(null);
  const lastLaunchNonceRef = useRef<number>(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const recRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recRestartCountRef = useRef<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const isMeterActiveRef = useRef<boolean>(false);
  const audioChunksRef = useRef<Blob[]>([]);
  const sendMessageRef = useRef<((q: string, opts?: { interrupt?: boolean }) => Promise<void>) | null>(null);
  const voiceTranscriptRef = useRef<string>('');
  const voiceCommittedRef = useRef<string>('');
  const voiceInterimRef = useRef<string>('');
  const bargeInPrefixRef = useRef<string>('');
  const transcribeConfiguredRef = useRef<boolean>(true);
  const voiceBaseInputRef = useRef<string>('');
  const heardAudioRef = useRef<boolean>(false);
  const speechAboveSinceRef = useRef<number>(0);
  const lastSoundAtRef = useRef<number>(0);
  const maxListenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldTranscribeOnStopRef = useRef<boolean>(true);
  const hasFinalizedVoiceRef = useRef<boolean>(false);
  const finishWithTranscriptRef = useRef<((rawSpoken: string) => void) | null>(null);
  const liveVoiceModeRef = useRef<boolean>(false);
  const liveVoiceResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listeningRef = useRef<boolean>(false);
  const transcribingRef = useRef<boolean>(false);
  const startListeningTurnRef = useRef<
    ((opts?: { fromAutoResume?: boolean; fromBargeIn?: boolean; initialTranscript?: string }) => Promise<void>) | null
  >(null);
  const bargeInCtxRef = useRef<AudioContext | null>(null);
  const bargeInRafRef = useRef<number | null>(null);
  const bargeInActiveRef = useRef<boolean>(false);
  const bargeInAboveSinceRef = useRef<number>(0);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    listeningRef.current = listening;
  }, [listening]);

  useEffect(() => {
    transcribingRef.current = transcribing;
  }, [transcribing]);

  useEffect(() => {
    liveVoiceModeRef.current = liveVoiceMode;
  }, [liveVoiceMode]);

  const clearLiveVoiceResumeTimer = useCallback(() => {
    if (liveVoiceResumeTimerRef.current) {
      clearTimeout(liveVoiceResumeTimerRef.current);
      liveVoiceResumeTimerRef.current = null;
    }
  }, []);

  const stopBargeInMonitor = useCallback(() => {
    bargeInActiveRef.current = false;
    bargeInAboveSinceRef.current = 0;
    if (bargeInRafRef.current !== null) {
      cancelAnimationFrame(bargeInRafRef.current);
      bargeInRafRef.current = null;
    }
    if (bargeInCtxRef.current) {
      void bargeInCtxRef.current.close().catch(() => {});
      bargeInCtxRef.current = null;
    }
  }, []);

  const scheduleLiveVoiceResume = useCallback(
    (delayMs = 380) => {
      if (!liveVoiceModeRef.current) return;
      clearLiveVoiceResumeTimer();
      liveVoiceResumeTimerRef.current = setTimeout(() => {
        liveVoiceResumeTimerRef.current = null;
        if (!liveVoiceModeRef.current) return;
        if (
          sendingRef.current ||
          listeningRef.current ||
          transcribingRef.current ||
          ttsSourcesRef.current.size > 0 ||
          ttsQueueRef.current.length > 0 ||
          ttsPumpSessionRef.current !== null ||
          Boolean(speechUtteranceRef.current) ||
          Boolean(ttsHtmlAudioRef.current)
        ) {
          return;
        }
        void startListeningTurnRef.current?.({ fromAutoResume: true });
      }, delayMs);
    },
    [clearLiveVoiceResumeTimer]
  );

  const unlockTtsAudio = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ttsAudioCtxRef.current || ttsAudioCtxRef.current.state === 'closed') {
      try {
        ttsAudioCtxRef.current = new AudioCtx({ sampleRate: 24000 });
      } catch {
        ttsAudioCtxRef.current = new AudioCtx();
      }
      ttsNextPlayTimeRef.current = 0;
    }
    const ctx = ttsAudioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }, []);

  const stopSpeaking = useCallback(() => {
    ttsSessionIdRef.current += 1;
    ttsPumpSessionRef.current = null;
    ttsQueueRef.current = [];
    if (waitTimerRef.current) {
      clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
    if (waitResolveRef.current) {
      const resolveWait = waitResolveRef.current;
      waitResolveRef.current = null;
      resolveWait();
    }
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    for (const ctrl of ttsPrefetchAbortsRef.current) {
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    }
    ttsPrefetchAbortsRef.current.clear();
    for (const src of ttsSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore already-stopped sources
      }
    }
    ttsSourcesRef.current.clear();
    if (ttsHtmlAudioRef.current) {
      try {
        ttsHtmlAudioRef.current.onended = null;
        ttsHtmlAudioRef.current.onerror = null;
        ttsHtmlAudioRef.current.pause();
        ttsHtmlAudioRef.current.src = '';
      } catch {
        // ignore
      }
      ttsHtmlAudioRef.current = null;
    }
    if (ttsHtmlAudioResolveRef.current) {
      const resolveAudio = ttsHtmlAudioResolveRef.current;
      ttsHtmlAudioResolveRef.current = null;
      resolveAudio();
    }
    ttsNextPlayTimeRef.current = 0;
    ttsPcmSilentSamplesRef.current = 0;
    ttsActiveMessageIdRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    speechUtteranceRef.current = null;
    if (speechResolveRef.current) {
      const resolveSpeech = speechResolveRef.current;
      speechResolveRef.current = null;
      resolveSpeech();
    }
    setSpeakingId(null);
  }, []);

  const claimGlobalSpeaker = useCallback(() => {
    if (activeGlobalTtsStop && activeGlobalTtsStop !== stopSpeaking) {
      activeGlobalTtsStop();
    }
    activeGlobalTtsStop = stopSpeaking;
  }, [stopSpeaking]);

  useEffect(() => {
    return () => {
      if (activeGlobalTtsStop === stopSpeaking) {
        activeGlobalTtsStop = null;
      }
    };
  }, [stopSpeaking]);

  const waitForActiveWebAudioEnd = useCallback(async (sessionId: number) => {
    const ctx = ttsAudioCtxRef.current;
    if (!ctx) return;
    const remainingMs = Math.ceil((ttsNextPlayTimeRef.current - ctx.currentTime) * 1000);
    if (remainingMs <= 20) return;
    await new Promise<void>((resolve) => {
      if (sessionId !== ttsSessionIdRef.current) {
        resolve();
        return;
      }
      waitResolveRef.current = resolve;
      waitTimerRef.current = setTimeout(() => {
        waitTimerRef.current = null;
        if (waitResolveRef.current === resolve) {
          waitResolveRef.current = null;
        }
        resolve();
      }, remainingMs);
    });
  }, []);

  const playBrowserSpeechFallback = useCallback((textToSpeak: string, sessionId: number): Promise<void> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve();
    if (sessionId !== ttsSessionIdRef.current) return Promise.resolve();

    const synth = window.speechSynthesis;
    try {
      synth.cancel();
    } catch {
      // ignore
    }

    return new Promise<void>((resolve) => {
      if (sessionId !== ttsSessionIdRef.current) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (speechResolveRef.current === done) {
          speechResolveRef.current = null;
        }
        if (speechUtteranceRef.current === utterance) {
          speechUtteranceRef.current = null;
        }
        if (
          sessionId === ttsSessionIdRef.current &&
          ttsSourcesRef.current.size === 0 &&
          ttsQueueRef.current.length === 0 &&
          ttsPumpSessionRef.current !== sessionId
        ) {
          setSpeakingId(null);
          scheduleLiveVoiceResume(380);
        }
        resolve();
      };

      const utterance = new SpeechSynthesisUtterance(textToSpeak);
      const liveVoices = synth.getVoices();
      const selected = selectProfessionalMaleVoice(liveVoices) || (
        speechVoiceRef.current
          ? selectProfessionalMaleVoice([speechVoiceRef.current])
          : null
      );
      if (selected) {
        speechVoiceRef.current = selected.voice;
        utterance.voice = selected.voice;
        utterance.lang = selected.voice.lang || 'en-US';
      } else {
        utterance.lang = 'en-US';
      }
      // Composed, slightly deeper baritone tuning for a calm professional male delivery.
      // Lower pitch further only when the browser exposes no confirmed male voice.
      if (selected?.isConfirmedMale) {
        utterance.pitch = 0.93;
        utterance.rate = 0.98;
      } else if (selected?.isLikelyFemale) {
        utterance.pitch = 0.72;
        utterance.rate = 0.96;
      } else {
        utterance.pitch = 0.84;
        utterance.rate = 0.97;
      }
      utterance.volume = 1;
      utterance.onstart = () => {
        if (sessionId === ttsSessionIdRef.current && ttsActiveMessageIdRef.current) {
          setSpeakingId(ttsActiveMessageIdRef.current);
        }
      };
      utterance.onend = done;
      utterance.onerror = done;
      speechUtteranceRef.current = utterance;
      speechResolveRef.current = done;
      if (synth.paused) {
        synth.resume();
      }
      synth.speak(utterance);
    });
  }, [scheduleLiveVoiceResume]);

  const schedulePcmSamples = useCallback(
    (ctx: AudioContext, pcmBytes: Uint8Array, sampleRate: number, sessionId: number) => {
      if (sessionId !== ttsSessionIdRef.current) return;
      const sampleCount = Math.floor(pcmBytes.byteLength / 2);
      if (sampleCount <= 0) return;

      const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);
      // Cap overly long silence runs in streamed PCM chunks to 160ms
      const maxSilentSamples = Math.round(sampleRate * 0.16);
      const silenceThresh = 390; // ~0.012 * 32768
      const kept = new Float32Array(sampleCount);
      let keptLen = 0;
      let silentRun = ttsPcmSilentSamplesRef.current;

      for (let i = 0; i < sampleCount; i++) {
        const raw = view.getInt16(i * 2, true);
        if (Math.abs(raw) < silenceThresh) {
          silentRun++;
          if (silentRun <= maxSilentSamples) {
            kept[keptLen++] = raw / 32768;
          }
        } else {
          silentRun = 0;
          kept[keptLen++] = raw / 32768;
        }
      }
      ttsPcmSilentSamplesRef.current = silentRun;
      if (keptLen <= 0) return;

      const buffer = ctx.createBuffer(1, keptLen, sampleRate);
      buffer.getChannelData(0).set(kept.subarray(0, keptLen));

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.01, ttsNextPlayTimeRef.current);
      ttsNextPlayTimeRef.current = startAt + buffer.duration;
      ttsSourcesRef.current.add(source);

      if (ttsActiveMessageIdRef.current) {
        setSpeakingId(ttsActiveMessageIdRef.current);
      }

      source.onended = () => {
        ttsSourcesRef.current.delete(source);
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        if (
          sessionId === ttsSessionIdRef.current &&
          ttsSourcesRef.current.size === 0 &&
          ttsQueueRef.current.length === 0 &&
          ttsPumpSessionRef.current !== sessionId
        ) {
          ttsNextPlayTimeRef.current = 0;
          ttsPcmSilentSamplesRef.current = 0;
          setSpeakingId(null);
          scheduleLiveVoiceResume(380);
        }
      };

      source.start(startAt);
    },
    [scheduleLiveVoiceResume]
  );

  const fetchUnaryTtsAudio = useCallback(
    async (text: string, voice: string, abortCtrl: AbortController): Promise<FetchedTtsAudio | null> => {
      try {
        const resp = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortCtrl.signal,
          body: JSON.stringify({ text, voice }),
        });
        if (!resp.ok) return null;
        const data = await resp.json().catch(() => null);
        const audioBase64 = typeof data?.audioBase64 === 'string' ? data.audioBase64 : '';
        const mimeType = typeof data?.mimeType === 'string' ? data.mimeType : 'audio/mpeg';
        if (!audioBase64) return null;
        return { audioBase64, mimeType };
      } catch {
        return null;
      } finally {
        ttsPrefetchAbortsRef.current.delete(abortCtrl);
      }
    },
    []
  );

  const ensureQueuePrefetched = useCallback(
    (sessionId: number) => {
      if (ttsProviderRef.current === 'gemini') return;
      const chosenVoice = selectedMaleVoiceRef.current || 'Andrew';
      const maxAhead = Math.min(2, ttsQueueRef.current.length);
      for (let i = 0; i < maxAhead; i++) {
        const item = ttsQueueRef.current[i];
        if (!item || item.sessionId !== sessionId || item.prefetch) continue;
        const ctrl = new AbortController();
        item.abortCtrl = ctrl;
        ttsPrefetchAbortsRef.current.add(ctrl);
        item.prefetch = fetchUnaryTtsAudio(item.text, chosenVoice, ctrl);
      }
    },
    [fetchUnaryTtsAudio]
  );

  const playSegmentViaStreamOrFallback = useCallback(
    async (item: QueuedTtsItem) => {
      const { text, sessionId } = item;
      if (sessionId !== ttsSessionIdRef.current) return;

      const ctx = unlockTtsAudio();
      const chosenVoice = selectedMaleVoiceRef.current || 'Andrew';
      let playedAnyAudio = false;

      // 1. Primary when Gemini studio TTS is configured: low-latency raw L16 PCM stream
      if (ctx && ttsConfiguredRef.current && ttsProviderRef.current === 'gemini') {
        const abortCtrl = new AbortController();
        ttsAbortRef.current = abortCtrl;
        try {
          const resp = await fetch('/api/ai/tts/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: abortCtrl.signal,
            body: JSON.stringify({ text, voice: chosenVoice }),
          });

          if (resp.ok && resp.body && resp.headers.get('content-type')?.includes('application/octet-stream')) {
            const sampleRate = Number(resp.headers.get('x-audio-sample-rate')) || 24000;
            const reader = resp.body.getReader();
            let carryByte: number | null = null;

            while (sessionId === ttsSessionIdRef.current) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value || value.byteLength === 0) continue;

              let chunk: Uint8Array;
              if (carryByte !== null) {
                chunk = new Uint8Array(value.byteLength + 1);
                chunk[0] = carryByte;
                chunk.set(value, 1);
                carryByte = null;
              } else {
                chunk = value;
              }

              if (chunk.byteLength % 2 === 1) {
                carryByte = chunk[chunk.byteLength - 1];
                chunk = chunk.subarray(0, chunk.byteLength - 1);
              }

              if (chunk.byteLength >= 2) {
                playedAnyAudio = true;
                schedulePcmSamples(ctx, chunk, sampleRate, sessionId);
              }
            }
          }
        } catch (err: any) {
          if (err?.name === 'AbortError' || sessionId !== ttsSessionIdRef.current) return;
        } finally {
          if (ttsAbortRef.current === abortCtrl) {
            ttsAbortRef.current = null;
          }
        }
      }

      if (playedAnyAudio || sessionId !== ttsSessionIdRef.current) return;

      // 2. Built-in studio neural male voice MP3 from /api/ai/tts (prefetched in parallel)
      let unaryAbort: AbortController | null = null;
      try {
        // Keep the next queued segments synthesizing in parallel before awaiting this one
        ensureQueuePrefetched(sessionId);

        let fetched: FetchedTtsAudio | null = null;
        if (item.prefetch) {
          fetched = await item.prefetch;
        } else {
          unaryAbort = new AbortController();
          ttsAbortRef.current = unaryAbort;
          fetched = await fetchUnaryTtsAudio(text, chosenVoice, unaryAbort);
        }

        if (sessionId !== ttsSessionIdRef.current) return;

        const b64 = fetched?.audioBase64 || '';
        const mime = fetched?.mimeType || 'audio/mpeg';
        if (b64) {
          // Try Web Audio API first for silence-trimmed, gapless queuing
          if (ctx) {
            try {
              if (ctx.state === 'suspended') {
                await ctx.resume().catch(() => {});
              }
              const binary = window.atob(b64);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
              }
              const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
              if (sessionId !== ttsSessionIdRef.current) return;
              // Ensure no browser fallback voice or HTMLAudio clip is overlapping this Web Audio source
              if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
              const audioBuffer = compactAudioBufferPauses(ctx, decoded);
              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(ctx.destination);
              const hasQueuedAhead = ttsNextPlayTimeRef.current > ctx.currentTime + 0.01;
              const breathGap = hasQueuedAhead ? 0.09 : 0; // ~130ms total with trimmed tail/lead-in
              const startAt = Math.max(ctx.currentTime + 0.01, ttsNextPlayTimeRef.current + breathGap);
              ttsNextPlayTimeRef.current = startAt + audioBuffer.duration;
              ttsSourcesRef.current.add(source);
              if (ttsActiveMessageIdRef.current) {
                setSpeakingId(ttsActiveMessageIdRef.current);
              }
              source.onended = () => {
                ttsSourcesRef.current.delete(source);
                try {
                  source.disconnect();
                } catch {
                  // ignore
                }
                if (
                  sessionId === ttsSessionIdRef.current &&
                  ttsSourcesRef.current.size === 0 &&
                  ttsQueueRef.current.length === 0 &&
                  ttsPumpSessionRef.current !== sessionId
                ) {
                  ttsNextPlayTimeRef.current = 0;
                  setSpeakingId(null);
                  scheduleLiveVoiceResume(380);
                }
              };
              source.start(startAt);
              playedAnyAudio = true;
            } catch {
              // Fall through to HTMLAudioElement playback below
            }
          }

          if (!playedAnyAudio && sessionId === ttsSessionIdRef.current) {
            // Wait for any previously scheduled Web Audio segment to finish before using HTMLAudioElement
            await waitForActiveWebAudioEnd(sessionId);
            if (sessionId !== ttsSessionIdRef.current) return;
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
              window.speechSynthesis.cancel();
            }
            // Prefetch next segments before waiting for HTMLAudioElement playback to finish
            ensureQueuePrefetched(sessionId);
            await new Promise<void>((resolve) => {
              let settled = false;
              const audioEl = new Audio(`data:${mime};base64,${b64}`);
              const finish = () => {
                if (settled) return;
                settled = true;
                if (ttsHtmlAudioResolveRef.current === finish) {
                  ttsHtmlAudioResolveRef.current = null;
                }
                if (ttsHtmlAudioRef.current === audioEl) {
                  ttsHtmlAudioRef.current = null;
                }
                if (
                  sessionId === ttsSessionIdRef.current &&
                  ttsSourcesRef.current.size === 0 &&
                  ttsQueueRef.current.length === 0 &&
                  ttsPumpSessionRef.current !== sessionId
                ) {
                  setSpeakingId(null);
                  scheduleLiveVoiceResume(380);
                }
                resolve();
              };
              try {
                ttsHtmlAudioRef.current = audioEl;
                ttsHtmlAudioResolveRef.current = finish;
                if (ttsActiveMessageIdRef.current) {
                  setSpeakingId(ttsActiveMessageIdRef.current);
                }
                audioEl.onended = finish;
                audioEl.onerror = finish;
                void audioEl.play().catch(finish);
              } catch {
                finish();
              }
            });
            playedAnyAudio = true;
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || sessionId !== ttsSessionIdRef.current) return;
      } finally {
        if (unaryAbort && ttsAbortRef.current === unaryAbort) {
          ttsAbortRef.current = null;
        }
      }

      if (playedAnyAudio || sessionId !== ttsSessionIdRef.current) return;

      // 3. Final fallback: wait for any active Web Audio to finish, then await browser male voice
      await waitForActiveWebAudioEnd(sessionId);
      if (sessionId !== ttsSessionIdRef.current) return;
      await playBrowserSpeechFallback(text, sessionId);
    },
    [
      ensureQueuePrefetched,
      fetchUnaryTtsAudio,
      playBrowserSpeechFallback,
      scheduleLiveVoiceResume,
      schedulePcmSamples,
      unlockTtsAudio,
      waitForActiveWebAudioEnd,
    ]
  );

  const pumpTtsQueue = useCallback(async (sessionId: number) => {
    if (sessionId !== ttsSessionIdRef.current) return;
    if (ttsPumpSessionRef.current === sessionId) return;
    ttsPumpSessionRef.current = sessionId;
    try {
      while (ttsQueueRef.current.length > 0 && sessionId === ttsSessionIdRef.current) {
        const next = ttsQueueRef.current.shift();
        if (!next || next.sessionId !== sessionId) continue;
        ensureQueuePrefetched(sessionId);
        await playSegmentViaStreamOrFallback(next);
      }
    } finally {
      if (ttsPumpSessionRef.current === sessionId) {
        ttsPumpSessionRef.current = null;
      }
      if (
        sessionId === ttsSessionIdRef.current &&
        ttsSourcesRef.current.size === 0 &&
        ttsQueueRef.current.length === 0 &&
        !speechUtteranceRef.current &&
        !ttsHtmlAudioRef.current
      ) {
        ttsNextPlayTimeRef.current = 0;
        ttsPcmSilentSamplesRef.current = 0;
        setSpeakingId(null);
        scheduleLiveVoiceResume(380);
      }
    }
  }, [ensureQueuePrefetched, playSegmentViaStreamOrFallback, scheduleLiveVoiceResume]);

  const enqueueSpeechSegments = useCallback(
    (segments: string[], sessionId: number) => {
      if (!segments.length || sessionId !== ttsSessionIdRef.current) return;
      for (const seg of segments) {
        const trimmed = seg.trim();
        if (trimmed) {
          ttsQueueRef.current.push({ text: trimmed, sessionId });
        }
      }
      ensureQueuePrefetched(sessionId);
      if (ttsActiveMessageIdRef.current) {
        setSpeakingId(ttsActiveMessageIdRef.current);
      }
      void pumpTtsQueue(sessionId);
    },
    [ensureQueuePrefetched, pumpTtsQueue]
  );

  const speakAssistantMessage = useCallback(
    (rawText: string, messageId: string) => {
      const textToSpeak = cleanSpeechText(rawText);
      if (!textToSpeak) return;
      claimGlobalSpeaker();
      stopSpeaking();
      unlockTtsAudio();
      const sessionId = ttsSessionIdRef.current;
      ttsActiveMessageIdRef.current = messageId;

      // Send completed replies in one continuous clip (up to 3600 chars) so there are zero mid-reply pauses
      const chunks = splitCleanedForTts(textToSpeak);
      enqueueSpeechSegments(chunks.length ? chunks : [textToSpeak], sessionId);
    },
    [claimGlobalSpeaker, enqueueSpeechSegments, stopSpeaking, unlockTtsAudio]
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const loadVoices = () => {
      speechVoiceRef.current = selectProfessionalMaleVoice(synth.getVoices())?.voice || null;
    };
    loadVoices();
    synth.addEventListener?.('voiceschanged', loadVoices);
    const warmup = window.setTimeout(loadVoices, 250);
    return () => {
      window.clearTimeout(warmup);
      synth.removeEventListener?.('voiceschanged', loadVoices);
      synth.cancel();
    };
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
      if (ttsAudioCtxRef.current && ttsAudioCtxRef.current.state !== 'closed') {
        void ttsAudioCtxRef.current.close().catch(() => {});
        ttsAudioCtxRef.current = null;
      }
    };
  }, [stopSpeaking]);

  const cleanupAudioHardware = useCallback(() => {
    isMeterActiveRef.current = false;
    if (recRestartTimerRef.current) {
      clearTimeout(recRestartTimerRef.current);
      recRestartTimerRef.current = null;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (maxListenTimerRef.current) {
      clearTimeout(maxListenTimerRef.current);
      maxListenTimerRef.current = null;
    }
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    // Keep the granted MediaStream alive so subsequent clicks never re-prompt.
    // Only mute tracks when hands-free Live Voice Call is NOT active, so the barge-in monitor
    // can immediately hear the user interrupt while the AI is thinking or speaking.
    if (mediaStreamRef.current && !liveVoiceModeRef.current) {
      for (const track of mediaStreamRef.current.getAudioTracks()) {
        try {
          track.enabled = false;
        } catch {
          // ignore
        }
      }
    }
    setMicLevel(0);
  }, []);

  const stopListening = useCallback(
    (discardAudio = false) => {
      shouldTranscribeOnStopRef.current = !discardAudio;
      if (recRestartTimerRef.current) {
        clearTimeout(recRestartTimerRef.current);
        recRestartTimerRef.current = null;
      }
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.onresult = null;
          rec.onspeechend = null;
          rec.onerror = null;
          rec.onend = null;
          rec.stop();
        } catch {
          // ignore stop errors
        }
      }
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          mediaRecorderRef.current = null;
          cleanupAudioHardware();
          setListening(false);
          if (!discardAudio && !hasFinalizedVoiceRef.current) {
            const srText = [voiceCommittedRef.current, voiceTranscriptRef.current, voiceInterimRef.current]
              .filter(Boolean)
              .join(' ')
              .trim();
            voiceCommittedRef.current = '';
            voiceTranscriptRef.current = '';
            voiceInterimRef.current = '';
            if (srText) {
              hasFinalizedVoiceRef.current = true;
              finishWithTranscriptRef.current?.(srText);
            }
          }
        }
      } else {
        mediaRecorderRef.current = null;
        cleanupAudioHardware();
        setListening(false);
        if (!discardAudio && !hasFinalizedVoiceRef.current) {
          const srText = [voiceCommittedRef.current, voiceTranscriptRef.current, voiceInterimRef.current]
            .filter(Boolean)
            .join(' ')
            .trim();
          voiceCommittedRef.current = '';
          voiceTranscriptRef.current = '';
          voiceInterimRef.current = '';
          if (srText) {
            hasFinalizedVoiceRef.current = true;
            finishWithTranscriptRef.current?.(srText);
          }
        }
      }
    },
    [cleanupAudioHardware]
  );

  const finishWithTranscript = useCallback(
    (rawSpoken: string) => {
      const cleaned = normalizeSpokenTradingTerms(rawSpoken);
      if (!cleaned) {
        if (liveVoiceModeRef.current) {
          setVoiceNotice(null);
          scheduleLiveVoiceResume(260);
        } else {
          setVoiceNotice('No speech heard. Speak closer to your mic and try again.');
        }
        return;
      }
      const merged = liveVoiceModeRef.current
        ? cleaned
        : `${voiceBaseInputRef.current}${cleaned}`.trim();
      setPromptInput(merged);
      setVoiceNotice(null);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
      }
      if (merged) {
        unlockTtsAudio();
        if (sendingRef.current) {
          chatAbortRef.current?.abort();
        }
        void sendMessageRef.current?.(merged, { interrupt: true });
      }
    },
    [scheduleLiveVoiceResume, unlockTtsAudio]
  );

  useEffect(() => {
    finishWithTranscriptRef.current = finishWithTranscript;
  }, [finishWithTranscript]);

  const transcribeAudioBlob = useCallback(
    async (blob: Blob, mimeType: string, fallbackText = '') => {
      if (!blob || blob.size < 400) {
        if (fallbackText) {
          finishWithTranscript(fallbackText);
        } else if (liveVoiceModeRef.current) {
          setVoiceNotice(null);
          scheduleLiveVoiceResume(260);
        } else {
          setVoiceNotice('No speech heard. Tap the mic, speak clearly, then tap Done.');
        }
        return;
      }
      setTranscribing(true);
      setVoiceNotice(null);
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const res = typeof reader.result === 'string' ? reader.result : '';
            const commaIdx = res.indexOf(',');
            resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
          };
          reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
          reader.readAsDataURL(blob);
        });
        const resp = await fetch('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: base64,
            mimeType,
            hint: attachedEvaluation?.symbol || '',
          }),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok) {
          if (resp.status === 503) {
            transcribeConfiguredRef.current = false;
          }
          if (fallbackText) {
            finishWithTranscript(fallbackText);
          } else {
            setVoiceNotice(data?.error || 'Could not transcribe voice audio.');
          }
          return;
        }
        const text = typeof data?.text === 'string' ? data.text.trim() : '';
        const combinedFallback =
          bargeInPrefixRef.current && text && !text.toLowerCase().startsWith(bargeInPrefixRef.current.toLowerCase().slice(0, 6))
            ? `${bargeInPrefixRef.current} ${text}`.trim()
            : text;
        bargeInPrefixRef.current = '';
        finishWithTranscript(combinedFallback || fallbackText);
      } catch {
        if (fallbackText) {
          finishWithTranscript(fallbackText);
        } else {
          setVoiceNotice('Voice transcription failed. Check your connection and try again.');
        }
      } finally {
        setTranscribing(false);
      }
    },
    [attachedEvaluation?.symbol, finishWithTranscript, scheduleLiveVoiceResume]
  );

  const toggleVoiceInput = useCallback(
    async (opts?: { fromAutoResume?: boolean; fromBargeIn?: boolean; initialTranscript?: string }) => {
      const isAutoResume = Boolean(opts?.fromAutoResume);
      const isBargeIn = Boolean(opts?.fromBargeIn);
      const initialSpoken = typeof opts?.initialTranscript === 'string' ? opts.initialTranscript.trim() : '';
      // Always stop AI voice output first so the microphone never hears itself.
      if (!isAutoResume || isBargeIn) {
        stopBargeInMonitor();
        stopSpeaking();
        unlockTtsAudio();
      } else if (
        !liveVoiceModeRef.current ||
        sendingRef.current ||
        listeningRef.current ||
        transcribingRef.current ||
        ttsSourcesRef.current.size > 0 ||
        ttsQueueRef.current.length > 0 ||
        Boolean(speechUtteranceRef.current) ||
        Boolean(ttsHtmlAudioRef.current)
      ) {
        return;
      }

      if (listeningRef.current && !isAutoResume && !isBargeIn) {
        stopListening(false);
        return;
      }
      if (transcribingRef.current) {
        if (!isAutoResume && !isBargeIn) {
          setVoiceNotice('Still finishing your previous voice clip — one moment.');
        }
        return;
      }
      if (sendingRef.current && (!isAutoResume || isBargeIn)) {
        chatAbortRef.current?.abort();
        sendingRef.current = false;
        setSending(false);
        setThinkingPhase(false);
      }
    if (typeof window === 'undefined') return;

    setVoiceNotice(null);
    voiceBaseInputRef.current = liveVoiceModeRef.current
      ? ''
      : promptInput.trim()
      ? `${promptInput.trim()} `
      : '';
    // Preserve any opening word captured during hands-free barge-in so it is never dropped
    bargeInPrefixRef.current = isBargeIn ? initialSpoken : '';
    voiceCommittedRef.current = isBargeIn ? initialSpoken : '';
    voiceTranscriptRef.current = '';
    voiceInterimRef.current = '';
    if (isBargeIn && initialSpoken) {
      setPromptInput(initialSpoken);
    }
    audioChunksRef.current = [];
    heardAudioRef.current = Boolean(isBargeIn && initialSpoken);
    speechAboveSinceRef.current = 0;
    recRestartCountRef.current = 0;
    hasFinalizedVoiceRef.current = false;
    shouldTranscribeOnStopRef.current = true;

    let stream: MediaStream | null = getReusableMicStream();
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        try {
          track.enabled = true;
        } catch {
          // ignore
        }
      }
    } else {
      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          const candidate = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          if (candidate.getAudioTracks().length > 0) {
            stream = candidate;
            persistentMicStream = candidate;
            for (const track of candidate.getAudioTracks()) {
              track.onended = () => {
                if (persistentMicStream === candidate) {
                  persistentMicStream = null;
                }
              };
            }
          } else {
            candidate.getTracks().forEach((t) => t.stop());
          }
        }
      } catch (err: any) {
        const name = String(err?.name || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setLiveVoiceMode(false);
          liveVoiceModeRef.current = false;
          setVoiceNotice(
            'Microphone access is blocked by your browser. Click the site icon in your address bar and set Microphone to Allow so it stops asking.'
          );
          return;
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setLiveVoiceMode(false);
          liveVoiceModeRef.current = false;
          setVoiceNotice('No microphone detected on this device.');
          return;
        }
        // Fall back to SpeechRecognition only if getUserMedia threw another error
      }
    }

    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!stream && !SpeechRec) {
      setVoiceNotice('Microphone listening is not supported in this browser.');
      return;
    }

    setListening(true);

    // 1. Live Web Audio level monitor + noise-resistant silence detection
    if (stream) {
      mediaStreamRef.current = stream;
      isMeterActiveRef.current = true;
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioCtxRef.current = audioCtx;
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.4;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.fftSize);
          const startedAt = Date.now();
          let noiseFloor = 0.015;
          let floorSamples = 0;
          lastSoundAtRef.current = startedAt;

          const tick = () => {
            if (!isMeterActiveRef.current || !mediaStreamRef.current) return;
            if (audioCtx.state === 'suspended') {
              void audioCtx.resume().catch(() => {});
            }
            analyser.getByteTimeDomainData(dataArray);
            let sumSq = 0;
            for (let i = 0; i < dataArray.length; i++) {
              const sample = (dataArray[i] - 128) / 128;
              sumSq += sample * sample;
            }
            const rms = Math.sqrt(sumSq / Math.max(dataArray.length, 1));
            const norm = Math.min(1, rms / 0.14);
            setMicLevel(norm);

            const now = Date.now();
            if (now - startedAt < 350 && !heardAudioRef.current) {
              floorSamples += 1;
              noiseFloor = noiseFloor + (rms - noiseFloor) / floorSamples;
            }
            const speechThreshold = Math.max(0.032, Math.min(0.12, noiseFloor * 2.8 + 0.018));
            if (rms > speechThreshold) {
              if (!speechAboveSinceRef.current) {
                speechAboveSinceRef.current = now;
              }
              // Require ~180ms of sustained speech so brief clicks/coughs do not trip auto-stop.
              if (now - speechAboveSinceRef.current >= 180) {
                heardAudioRef.current = true;
              }
              lastSoundAtRef.current = now;
            } else {
              speechAboveSinceRef.current = 0;
            }
            // Auto-stop and send after a natural pause once real speech has been detected
            const silenceCutoffMs = liveVoiceModeRef.current ? 1650 : 1900;
            if (
              heardAudioRef.current &&
              now - startedAt > 950 &&
              now - lastSoundAtRef.current > silenceCutoffMs
            ) {
              stopListening(false);
              return;
            }
            levelRafRef.current = requestAnimationFrame(tick);
          };
          levelRafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Non-fatal: continue recording without level meter
      }

      // 2. Reliable MediaRecorder capture for server-side gemini-3.5-transcribe fallback
      if (typeof MediaRecorder !== 'undefined') {
        try {
          const candidateMimes = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg;codecs=opus',
            'audio/ogg',
          ];
          const chosenMime = candidateMimes.find(
            (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)
          );
          const recorder = chosenMime
            ? new MediaRecorder(stream, { mimeType: chosenMime, audioBitsPerSecond: 128000 })
            : new MediaRecorder(stream, { audioBitsPerSecond: 128000 });
          const finalMime = recorder.mimeType || chosenMime || 'audio/webm';

          recorder.ondataavailable = (evt) => {
            if (evt.data && evt.data.size > 0) {
              audioChunksRef.current.push(evt.data);
            }
          };

          recorder.onstop = () => {
            const chunks = audioChunksRef.current.slice();
            audioChunksRef.current = [];
            const shouldProcess = shouldTranscribeOnStopRef.current;
            mediaRecorderRef.current = null;
            cleanupAudioHardware();
            setListening(false);

            if (!shouldProcess || hasFinalizedVoiceRef.current) return;

            const srText = [voiceCommittedRef.current, voiceTranscriptRef.current, voiceInterimRef.current]
              .filter(Boolean)
              .join(' ')
              .trim();
            voiceCommittedRef.current = '';
            voiceTranscriptRef.current = '';
            voiceInterimRef.current = '';

            const blob = new Blob(chunks, { type: finalMime });
            // Prefer high-accuracy Gemini 3.5 Transcribe on the recorded audio whenever configured,
            // falling back cleanly to the complete normalized browser transcript if unavailable.
            if (blob.size >= 400 && transcribeConfiguredRef.current) {
              hasFinalizedVoiceRef.current = true;
              void transcribeAudioBlob(blob, finalMime, srText);
              return;
            }

            if (srText) {
              bargeInPrefixRef.current = '';
              hasFinalizedVoiceRef.current = true;
              finishWithTranscript(srText);
              return;
            }

            if (blob.size >= 400) {
              hasFinalizedVoiceRef.current = true;
              void transcribeAudioBlob(blob, finalMime, '');
            } else if (liveVoiceModeRef.current) {
              setVoiceNotice(null);
              scheduleLiveVoiceResume(260);
            } else {
              setVoiceNotice('No speech heard. Tap the mic, speak clearly, and pause to send.');
            }
          };

          mediaRecorderRef.current = recorder;
          recorder.start(250);
          maxListenTimerRef.current = setTimeout(() => {
            stopListening(false);
          }, 45_000);
        } catch {
          // If MediaRecorder fails, still let SpeechRecognition handle live transcription
        }
      }
    }

    // 3. Parallel Web SpeechRecognition with automatic restart so mid-sentence pauses never drop listening
    if (SpeechRec) {
      const startRecognitionInstance = () => {
        if (!shouldTranscribeOnStopRef.current || hasFinalizedVoiceRef.current) return;
        try {
          const rec = new SpeechRec();
          rec.lang = 'en-US';
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 3;

          rec.onresult = (event: any) => {
            let finalSeg = '';
            let interimSeg = '';
            for (let i = 0; i < event.results.length; i++) {
              const res = event.results[i];
              const text = pickBestRecognitionAlternative(res);
              if (res.isFinal) finalSeg += text + ' ';
              else interimSeg += text;
            }
            voiceTranscriptRef.current = finalSeg.trim();
            voiceInterimRef.current = interimSeg.trim();
            const fullSpoken = [voiceCommittedRef.current, voiceTranscriptRef.current, voiceInterimRef.current]
              .filter(Boolean)
              .join(' ')
              .trim();
            const combined = `${voiceBaseInputRef.current}${fullSpoken}`.trimStart();
            setPromptInput(combined);
            if (textareaRef.current) {
              textareaRef.current.style.height = 'auto';
              textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 140)}px`;
            }
            if (fullSpoken) {
              heardAudioRef.current = true;
              lastSoundAtRef.current = Date.now();
              if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
              const srSilenceMs = liveVoiceModeRef.current ? 1650 : 1900;
              silenceTimerRef.current = setTimeout(() => {
                silenceTimerRef.current = null;
                if (shouldTranscribeOnStopRef.current && heardAudioRef.current) {
                  stopListening(false);
                }
              }, srSilenceMs);
            }
          };

          rec.onspeechend = () => {
            const hasWords = Boolean(
              voiceCommittedRef.current.trim() ||
                voiceTranscriptRef.current.trim() ||
                voiceInterimRef.current.trim()
            );
            if (!shouldTranscribeOnStopRef.current || !hasWords) return;
            if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
            const endPauseMs = liveVoiceModeRef.current ? 1600 : 1850;
            silenceTimerRef.current = setTimeout(() => {
              silenceTimerRef.current = null;
              if (shouldTranscribeOnStopRef.current && heardAudioRef.current) {
                stopListening(false);
              }
            }, endPauseMs);
          };

          rec.onerror = (evt: any) => {
            const code = String(evt?.error || '');
            // Keep MediaRecorder running so gemini-3.5-transcribe still captures the question.
            if (code === 'not-allowed' || code === 'service-not-allowed') {
              recRestartCountRef.current = 99;
            }
            recognitionRef.current = null;
          };

          rec.onend = () => {
            recognitionRef.current = null;
            // Commit any finalized/interim text before Chrome restarts SpeechRecognition
            // so mid-sentence pauses NEVER erase the first half of the user's question.
            const pendingSeg = [voiceTranscriptRef.current, voiceInterimRef.current]
              .filter(Boolean)
              .join(' ')
              .trim();
            if (pendingSeg) {
              voiceCommittedRef.current = [voiceCommittedRef.current, pendingSeg]
                .filter(Boolean)
                .join(' ')
                .trim();
              voiceTranscriptRef.current = '';
              voiceInterimRef.current = '';
            }

            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
              // Chrome ends SpeechRecognition early after brief pauses — restart transparently.
              if (
                shouldTranscribeOnStopRef.current &&
                !hasFinalizedVoiceRef.current &&
                recRestartCountRef.current < 8
              ) {
                recRestartCountRef.current += 1;
                if (recRestartTimerRef.current) clearTimeout(recRestartTimerRef.current);
                recRestartTimerRef.current = setTimeout(() => {
                  recRestartTimerRef.current = null;
                  if (
                    mediaRecorderRef.current &&
                    mediaRecorderRef.current.state !== 'inactive' &&
                    shouldTranscribeOnStopRef.current &&
                    !hasFinalizedVoiceRef.current
                  ) {
                    startRecognitionInstance();
                  }
                }, 90);
              }
              return;
            }

            const srText = voiceCommittedRef.current.trim();
            voiceCommittedRef.current = '';
            voiceTranscriptRef.current = '';
            voiceInterimRef.current = '';
            cleanupAudioHardware();
            setListening(false);
            if (shouldTranscribeOnStopRef.current && srText && !hasFinalizedVoiceRef.current) {
              bargeInPrefixRef.current = '';
              hasFinalizedVoiceRef.current = true;
              finishWithTranscript(srText);
            } else if (shouldTranscribeOnStopRef.current && liveVoiceModeRef.current && !hasFinalizedVoiceRef.current) {
              scheduleLiveVoiceResume(260);
            }
          };

          recognitionRef.current = rec;
          rec.start();
        } catch {
          recognitionRef.current = null;
        }
      };

      startRecognitionInstance();
    }
  }, [
    cleanupAudioHardware,
    finishWithTranscript,
    promptInput,
    scheduleLiveVoiceResume,
    stopBargeInMonitor,
    stopListening,
    stopSpeaking,
    transcribeAudioBlob,
    unlockTtsAudio,
  ]);

  useEffect(() => {
    startListeningTurnRef.current = toggleVoiceInput;
  }, [toggleVoiceInput]);

  // Keep barge-in monitor continuously active across thinking -> speaking transitions
  // without tearing down the AudioContext or resetting the calibration window.
  const shouldBargeInMonitor =
    liveVoiceMode && (Boolean(speakingId) || sending) && !listening && !transcribing;

  // Hands-free voice barge-in: while Live Voice is active and the AI is speaking or thinking,
  // monitor the already-granted echo-cancelled mic (Web Audio voice band + optional SpeechRecognition)
  // for human speech and immediately stop the AI to listen without pressing any button.
  useEffect(() => {
    if (!shouldBargeInMonitor) {
      stopBargeInMonitor();
      return;
    }

    const stream = getReusableMicStream();
    if (!stream || typeof window === 'undefined') return;

    stopBargeInMonitor();
    for (const track of stream.getAudioTracks()) {
      try {
        track.enabled = true;
      } catch {
        // ignore
      }
    }

    let cancelled = false;
    let triggered = false;
    let bargeRec: any = null;

    const triggerInterrupt = (initialTranscript?: string) => {
      if (cancelled || triggered || !liveVoiceModeRef.current) return;
      if (listeningRef.current || transcribingRef.current) return;
      triggered = true;
      if (bargeRec) {
        try {
          bargeRec.onresult = null;
          bargeRec.onerror = null;
          bargeRec.onend = null;
          bargeRec.stop();
        } catch {
          // ignore
        }
        bargeRec = null;
      }
      stopBargeInMonitor();
      clearLiveVoiceResumeTimer();
      // Cut off the AI response and audio playback immediately
      chatAbortRef.current?.abort();
      sendingRef.current = false;
      setSending(false);
      setThinkingPhase(false);
      stopSpeaking();
      void startListeningTurnRef.current?.({
        fromAutoResume: true,
        fromBargeIn: true,
        initialTranscript,
      });
    };

    // Fast word-level interrupt via browser SpeechRecognition when available (works even with soft speech)
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (event: any) => {
          if (cancelled || triggered || !liveVoiceModeRef.current) return;
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const txt = String(event.results[i]?.[0]?.transcript || '').trim();
            if (txt.length >= 2) {
              triggerInterrupt(txt);
              return;
            }
          }
        };
        rec.onerror = () => {
          // Web Audio monitor remains active as primary fallback
        };
        rec.onend = () => {
          bargeRec = null;
        };
        bargeRec = rec;
        rec.start();
      } catch {
        bargeRec = null;
      }
    }

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      try {
        const ctx = new AudioCtx();
        bargeInCtxRef.current = ctx;
        bargeInActiveRef.current = true;
        bargeInAboveSinceRef.current = 0;

        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.35;
        source.connect(analyser);

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const sampleRate = ctx.sampleRate || 48000;
        const binHz = sampleRate / analyser.fftSize;
        const voiceBinStart = Math.max(1, Math.floor(250 / binHz));
        const voiceBinEnd = Math.min(freqData.length - 1, Math.ceil(3400 / binHz));

        const startedAt = Date.now();
        let bleedFloor = 0.009;
        let baselineSamples = 0;

        const tick = () => {
          if (
            cancelled ||
            triggered ||
            !bargeInActiveRef.current ||
            !liveVoiceModeRef.current ||
            listeningRef.current ||
            transcribingRef.current
          ) {
            return;
          }
          // Ensure mic track stays enabled throughout the AI speaking turn
          for (const track of stream.getAudioTracks()) {
            if (!track.enabled) {
              try {
                track.enabled = true;
              } catch {
                // ignore
              }
            }
          }
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }

          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const sample = (timeData[i] - 128) / 128;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / Math.max(timeData.length, 1));

          analyser.getByteFrequencyData(freqData);
          let voiceSum = 0;
          let voiceCount = 0;
          for (let b = voiceBinStart; b <= voiceBinEnd; b++) {
            voiceSum += freqData[b];
            voiceCount += 1;
          }
          const voiceBandAvg = voiceCount > 0 ? voiceSum / voiceCount : 0;

          const now = Date.now();
          const elapsed = now - startedAt;

          // Brief 220ms guard only to skip click/pop transients when the call button turns over
          if (elapsed < 220) {
            bargeInAboveSinceRef.current = 0;
            bargeInRafRef.current = requestAnimationFrame(tick);
            return;
          }

          // Smoothly track quiet room / echo-cancelled bleed without letting early speech poison the floor
          if (elapsed < 550 && rms < 0.045) {
            baselineSamples += 1;
            bleedFloor = bleedFloor + (rms - bleedFloor) / Math.min(baselineSamples + 1, 12);
          }

          // Tuned for normal speaking volume on echo-cancelled laptop/phone mics
          const interruptThreshold = Math.max(0.028, Math.min(0.11, bleedFloor * 2.1 + 0.016));
          const isHumanVoiceEnergy = rms > interruptThreshold && voiceBandAvg > 16;

          if (isHumanVoiceEnergy) {
            if (!bargeInAboveSinceRef.current) {
              bargeInAboveSinceRef.current = now;
            } else if (now - bargeInAboveSinceRef.current >= 150) {
              triggerInterrupt();
              return;
            }
          } else {
            // Gently adapt floor to room noise without spiking on loud bursts
            if (rms < interruptThreshold) {
              bleedFloor = bleedFloor * 0.96 + Math.min(rms, 0.04) * 0.04;
            }
            bargeInAboveSinceRef.current = 0;
          }

          bargeInRafRef.current = requestAnimationFrame(tick);
        };

        bargeInRafRef.current = requestAnimationFrame(tick);
      } catch {
        stopBargeInMonitor();
      }
    }

    return () => {
      cancelled = true;
      if (bargeRec) {
        try {
          bargeRec.onresult = null;
          bargeRec.onerror = null;
          bargeRec.onend = null;
          bargeRec.stop();
        } catch {
          // ignore
        }
        bargeRec = null;
      }
      stopBargeInMonitor();
    };
  }, [
    clearLiveVoiceResumeTimer,
    shouldBargeInMonitor,
    stopBargeInMonitor,
    stopSpeaking,
  ]);

  const stopLiveVoiceMode = useCallback(() => {
    liveVoiceModeRef.current = false;
    setLiveVoiceMode(false);
    clearLiveVoiceResumeTimer();
    stopBargeInMonitor();
    stopListening(true);
    stopSpeaking();
  }, [clearLiveVoiceResumeTimer, stopBargeInMonitor, stopListening, stopSpeaking]);

  const toggleLiveVoiceMode = useCallback(async () => {
    if (liveVoiceModeRef.current) {
      stopLiveVoiceMode();
      return;
    }
    clearLiveVoiceResumeTimer();
    stopBargeInMonitor();
    stopSpeaking();
    unlockTtsAudio();
    setVoiceNotice(null);
    liveVoiceModeRef.current = true;
    setLiveVoiceMode(true);
    await toggleVoiceInput({ fromAutoResume: false });
  }, [
    clearLiveVoiceResumeTimer,
    stopBargeInMonitor,
    stopLiveVoiceMode,
    stopSpeaking,
    toggleVoiceInput,
    unlockTtsAudio,
  ]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/ai/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.configured === 'boolean') {
          const ttsReady = typeof data.ttsConfigured === 'boolean' ? data.ttsConfigured : true;
          const provider = data.ttsProvider === 'gemini' ? 'gemini' : 'neural-male';
          ttsConfiguredRef.current = ttsReady;
          ttsProviderRef.current = provider;
          transcribeConfiguredRef.current =
            typeof data.transcribeConfigured === 'boolean' ? data.transcribeConfigured : true;
          setAiStatus({
            configured: data.configured,
            ttsConfigured: ttsReady,
            ttsProvider: provider,
            ttsVoice: typeof data.ttsVoice === 'string' ? data.ttsVoice : 'Andrew',
            model: String(data.model || 'gemma-4-31b-it'),
            liveFeed: Boolean(data.liveFeed),
            wholeMarket: Boolean(data.wholeMarket),
            universeCount: typeof data.universeCount === 'number' ? data.universeCount : undefined,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      liveVoiceModeRef.current = false;
      clearLiveVoiceResumeTimer();
      stopBargeInMonitor();
      chatAbortRef.current?.abort();
      contextAbortRef.current?.abort();
      stopListening(true);
    };
  }, [clearLiveVoiceResumeTimer, stopBargeInMonitor, stopListening]);

  useEffect(() => {
    if (messages.length > 0 || sending || streamingContent) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, sending, streamingContent]);

  useEffect(() => {
    if (!attachedEvaluation) return;
    const fresher = availableEvaluations.find(
      (item) =>
        item.symbol === attachedEvaluation.symbol &&
        item.timeframe === attachedEvaluation.timeframe &&
        item !== attachedEvaluation &&
        (item.candles?.[item.candles.length - 1]?.time ?? 0) >=
          (attachedEvaluation.candles?.[attachedEvaluation.candles.length - 1]?.time ?? 0) &&
        (item.price !== attachedEvaluation.price ||
          item.signal !== attachedEvaluation.signal ||
          item.confidence !== attachedEvaluation.confidence)
    );
    if (fresher) {
      setAttachedEvaluation(fresher);
    }
  }, [availableEvaluations, attachedEvaluation]);

  const loadTickerContext = useCallback(
    async (
      rawSym: string,
      daysVal: number,
      explicitTimeframe?: EvaluationResult['timeframe']
    ): Promise<EvaluationResult | null> => {
      const clean = normalizeSymbol(rawSym, 'stocks');
      const horizon = resolveHoldingDuration(daysVal);
      const tf = explicitTimeframe ?? horizon.timeframe;
      const style = ['1m', '5m', '15m', '30m', '1h'].includes(tf) ? 'daytrade' : 'swing';
      const ttPayload = asOfPayload(timeTravel);

      contextAbortRef.current?.abort();
      const controller = new AbortController();
      contextAbortRef.current = controller;

      setLoadingContext(true);
      try {
        const params = new URLSearchParams({
          symbol: clean,
          market: 'stocks',
          timeframe: tf,
          style,
          days: String(horizon.holdDays),
        });
        if (ttPayload.asOf != null) {
          params.set('asOf', String(ttPayload.asOf));
          params.set('asOfTimezone', ttPayload.asOfTimezone);
        }
        const res = await fetch(`/api/analyze?${params.toString()}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || !res.ok) return null;

        const json = await safeReadJsonResponse<{ evaluation?: EvaluationResult }>(res);
        if (!json?.evaluation) return null;
        const stampedEval: EvaluationResult = {
          ...json.evaluation,
          holdDays: json.evaluation.holdDays ?? horizon.holdDays,
          evaluatedAt: json.evaluation.evaluatedAt ?? Date.now(),
        };
        setAttachedEvaluation(stampedEval);
        setAttachedHoldDays(stampedEval.holdDays ?? horizon.holdDays);
        onEvaluationLoaded?.(stampedEval, stampedEval.holdDays ?? horizon.holdDays);
        onUpdateTabMeta?.(
          `AI · ${stampedEval.symbol} (${stampedEval.timeframe})`,
          stampedEval.symbol,
          stampedEval.holdDays ?? horizon.holdDays
        );
        return stampedEval;
      } catch {
        return null;
      } finally {
        if (contextAbortRef.current === controller) {
          setLoadingContext(false);
        }
      }
    },
    [onEvaluationLoaded, onUpdateTabMeta, timeTravel]
  );

  const sendMessage = useCallback(
    async (
      questionText: string,
      overrideEval?: EvaluationResult | null,
      overrideHoldDays?: number,
      resetHistory = false,
      interrupt = false
    ) => {
      const trimmed = questionText.trim();
      if (!trimmed || (sendingRef.current && !resetHistory && !interrupt)) return;

      claimGlobalSpeaker();
      stopSpeaking();
      unlockTtsAudio();
      const speechSessionId = ttsSessionIdRef.current;
      const streamingMsgId = `a-live-${Date.now()}`;
      ttsActiveMessageIdRef.current = streamingMsgId;
      let speechConsumedLength = 0;
      let speechStarted = false;
      let streamedRawText = '';

      const flushLiveSpeech = (text: string, isFinal: boolean) => {
        if (speechSessionId !== ttsSessionIdRef.current) return;
        const { segments, nextConsumed } = extractReadySpeechSegments(
          text,
          speechConsumedLength,
          isFinal,
          !speechStarted
        );
        speechConsumedLength = nextConsumed;
        if (segments.length > 0) {
          speechStarted = true;
          enqueueSpeechSegments(segments, speechSessionId);
        }
      };

      const targetEval = overrideEval !== undefined ? overrideEval : attachedEvaluation;
      const targetHoldDays = overrideHoldDays ?? attachedHoldDays;

      const userMsg: AiChatMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'user',
        content: trimmed,
        timestamp: Date.now(),
      };

      const baseHistory = resetHistory ? [] : messages;
      const nextThread = [...baseHistory, userMsg].slice(-18);

      setMessages(nextThread);
      setPromptInput('');
      setChatError(null);
      setStreamingContent('');
      setThinkingPhase(true);
      setThinkingStage('Thinking...');
      setSending(true);
      sendingRef.current = true;

      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }

      chatAbortRef.current?.abort();
      const controller = new AbortController();
      chatAbortRef.current = controller;

      let accumulated = '';
      let activeModel = aiStatus?.model || 'gemma-4-31b-it';

      const appChartsPayload = availableEvaluations.slice(0, 12).map((ev) =>
        buildCompactClientContext(
          ev,
          typeof ev.holdDays === 'number' && Number.isFinite(ev.holdDays)
            ? ev.holdDays
            : ev.timeframe === '15m' || ev.timeframe === '5m' || ev.timeframe === '1m' || ev.timeframe === '30m'
            ? 0
            : ev.timeframe === '1h'
            ? 1
            : ev.timeframe === '4h'
            ? 3
            : 14
        )
      );

      const recentAppSignalsPayload = loadTrackedSignals()
        .slice(0, 20)
        .map((s) => ({
          symbol: s.symbol,
          timeframe: s.timeframe,
          tradeStyle: s.tradeStyle,
          signal: s.signal,
          score: s.score,
          confidence: s.confidence,
          grade: s.grade,
          regime: s.regime,
          entryPrice: s.entryPrice,
          targetPrice: s.targetPrice,
          stopLoss: s.stopLoss,
          createdAt: s.createdAt,
          outcome: s.outcome,
        }));

      const resolvedTargetHoldDays =
        targetEval && typeof targetEval.holdDays === 'number' && Number.isFinite(targetEval.holdDays)
          ? targetEval.holdDays
          : targetHoldDays;

      const aiMemoryPayload = loadAiMemories()
        .slice(0, 40)
        .map((m) => ({
          category: m.category,
          symbol: m.symbol,
          text: m.text,
        }));
      const priceAlertsPayload = loadPriceAlerts()
        .slice(0, 30)
        .map((a) => ({
          symbol: a.symbol,
          targetPrice: a.targetPrice,
          condition: a.condition,
          status: a.status,
          timeframe: a.timeframe,
          note: a.note,
          lastCheckedPrice: a.lastCheckedPrice ?? null,
          triggeredSignal: a.triggeredSignal
            ? {
                signal: a.triggeredSignal.signal,
                confidence: a.triggeredSignal.confidence,
                score: a.triggeredSignal.score,
              }
            : null,
        }));

      const payloadBody = JSON.stringify({
        symbol: targetEval?.symbol,
        holdDays: targetEval ? resolvedTargetHoldDays : undefined,
        timeframe: targetEval?.timeframe,
        tradeStyle: targetEval?.tradeStyle,
        includeEvaluation: true,
        asOf: activeAsOfMs,
        asOfTimezone: activeAsOfTz,
        signalContext: targetEval
          ? buildCompactClientContext(targetEval, resolvedTargetHoldDays)
          : undefined,
        appCharts: appChartsPayload.length > 0 ? appChartsPayload : undefined,
        recentAppSignals: recentAppSignalsPayload.length > 0 ? recentAppSignalsPayload : undefined,
        aiMemory: aiMemoryPayload.length > 0 ? aiMemoryPayload : undefined,
        priceAlerts: priceAlertsPayload.length > 0 ? priceAlertsPayload : undefined,
        customIndicators: (() => {
          const saved = loadPineIndicators().slice(-8);
          return saved.length > 0
            ? saved.map((s) => ({
                id: s.id,
                title: s.title,
                overlay: s.overlay,
                visible: s.visible,
                code: s.code.slice(0, 3200),
              }))
            : undefined;
        })(),
        messages: nextThread.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });

      try {
        const res = await fetch('/api/ai/explain/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: payloadBody,
        });

        let streamErrorMsg: string | null = null;
        const contentType = res.headers.get('content-type') || '';

        if (res.ok && res.body && !contentType.includes('text/html')) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let streamDone = false;

          const handleEvent = (event: any) => {
            if (!event || typeof event !== 'object') return;
            if (event.type === 'meta') {
              if (event.model) activeModel = String(event.model);
              if (event.evaluation && typeof event.evaluation === 'object' && event.evaluation.symbol) {
                const rawEv = event.evaluation as EvaluationResult;
                const liveDays =
                  typeof event.holdDays === 'number' && Number.isFinite(event.holdDays)
                    ? event.holdDays
                    : typeof rawEv.holdDays === 'number' && Number.isFinite(rawEv.holdDays)
                    ? rawEv.holdDays
                    : rawEv.timeframe === '1m' ||
                      rawEv.timeframe === '5m' ||
                      rawEv.timeframe === '15m' ||
                      rawEv.timeframe === '30m'
                    ? 0
                    : rawEv.timeframe === '1h'
                    ? 1
                    : rawEv.timeframe === '4h'
                    ? 3
                    : targetHoldDays;
                const liveEv: EvaluationResult = {
                  ...rawEv,
                  holdDays: liveDays,
                  evaluatedAt: rawEv.evaluatedAt ?? Date.now(),
                };
                setAttachedEvaluation(liveEv);
                setAttachedHoldDays(liveDays);
                onEvaluationLoaded?.(liveEv, liveDays);
                onUpdateTabMeta?.(`AI · ${liveEv.symbol} (${liveEv.timeframe})`, liveEv.symbol, liveDays);
              }
            } else if (event.type === 'thinking') {
              if (!accumulated) {
                setThinkingPhase(true);
                if (typeof event.stage === 'string' && event.stage.trim()) {
                  setThinkingStage(event.stage.trim());
                }
              }
            } else if (event.type === 'delta' && typeof event.content === 'string') {
              accumulated += event.content;
              const visibleStreamText = stripStreamingActionTags(accumulated);
              streamedRawText = visibleStreamText;
              setThinkingPhase(false);
              setStreamingContent(visibleStreamText);
              // Start speaking the first completed line/sentence immediately during streaming (tags stripped).
              flushLiveSpeech(visibleStreamText, false);
            } else if (event.type === 'done') {
              if (event.model) activeModel = String(event.model);
              if (typeof event.content === 'string' && event.content.trim()) {
                accumulated = event.content.trim();
              }
              streamDone = true;
            } else if (event.type === 'error') {
              streamErrorMsg = String(event.error || 'AI request failed.');
            } else if (typeof event.reply === 'string' && event.reply.trim()) {
              accumulated = event.reply.trim();
              if (event.model) activeModel = String(event.model);
              streamDone = true;
            }
          };

          while (!streamDone) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const cleaned = line.trim();
              if (!cleaned) continue;
              try {
                handleEvent(JSON.parse(cleaned));
              } catch {
                // ignore malformed partial chunk
              }
              if (streamErrorMsg) break;
            }
            if (streamErrorMsg) break;
          }

          if (!streamErrorMsg && buffer.trim()) {
            try {
              handleEvent(JSON.parse(buffer.trim()));
            } catch {
              // ignore incomplete tail
            }
          }

          if (streamErrorMsg) {
            throw new Error(streamErrorMsg);
          }
        } else if (!res.ok) {
          const errJson = await safeReadJsonResponse<{ error?: string }>(res).catch(() => null);
          if (errJson?.error && res.status !== 404) {
            throw new Error(errJson.error);
          }
        }

        // Automatic fallback to non-streaming /api/ai/explain if stream yielded no text
        if (!accumulated.trim() && !controller.signal.aborted) {
          const fallbackRes = await fetch('/api/ai/explain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: payloadBody,
          });
          const fallbackData = await safeReadJsonResponse<{
            reply?: string;
            model?: string;
            error?: string;
            holdDays?: number;
            evaluation?: EvaluationResult;
          }>(fallbackRes).catch(() => null);

          if (!fallbackRes.ok) {
            throw new Error(
              fallbackData?.error || `AI request failed (HTTP ${fallbackRes.status}).`
            );
          }
          if (fallbackData?.evaluation && fallbackData.evaluation.symbol) {
            const rawEv = fallbackData.evaluation;
            const liveDays =
              typeof fallbackData.holdDays === 'number' && Number.isFinite(fallbackData.holdDays)
                ? fallbackData.holdDays
                : typeof rawEv.holdDays === 'number' && Number.isFinite(rawEv.holdDays)
                ? rawEv.holdDays
                : rawEv.timeframe === '1m' ||
                  rawEv.timeframe === '5m' ||
                  rawEv.timeframe === '15m' ||
                  rawEv.timeframe === '30m'
                ? 0
                : rawEv.timeframe === '1h'
                ? 1
                : rawEv.timeframe === '4h'
                ? 3
                : targetHoldDays;
            const liveEv: EvaluationResult = {
              ...rawEv,
              holdDays: liveDays,
              evaluatedAt: rawEv.evaluatedAt ?? Date.now(),
            };
            setAttachedEvaluation(liveEv);
            setAttachedHoldDays(liveDays);
            onEvaluationLoaded?.(liveEv, liveDays);
            onUpdateTabMeta?.(`AI · ${liveEv.symbol} (${liveEv.timeframe})`, liveEv.symbol, liveDays);
          }
          if (fallbackData?.reply?.trim()) {
            accumulated = fallbackData.reply.trim();
            if (fallbackData.model) {
              activeModel = String(fallbackData.model);
            }
          }
        }

        if (!accumulated.trim()) {
          throw new Error('AI could not generate a reply for that message. Please try again.');
        }

        const parsedActions = extractAiActions(accumulated.trim());
        const fallbackCmd = parseFallbackUserCommand(trimmed, targetEval?.symbol);
        const appliedBadges: AiActionBadge[] = [];

        // Memory saves from AI tags (or fallback explicit "remember ..." command)
        const memSaves = [...parsedActions.memorySaves];
        if (memSaves.length === 0 && fallbackCmd.memorySave) {
          memSaves.push(fallbackCmd.memorySave);
        }
        for (const ms of memSaves) {
          const saved = addAiMemory({
            text: ms.text,
            category: ms.category,
            symbol: ms.symbol,
            source: 'chat',
          });
          if (saved) {
            appliedBadges.push({
              id: `act-ms-${saved.id}`,
              kind: 'memory_saved',
              label: `Saved to memory: ${saved.text.length > 48 ? `${saved.text.slice(0, 48)}…` : saved.text}`,
              symbol: saved.symbol,
            });
          }
        }

        // Memory deletes from AI tags
        for (const md of parsedActions.memoryDeletes) {
          const removed = deleteAiMemoryByMatch(md.match);
          if (removed.length > 0) {
            appliedBadges.push({
              id: `act-md-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: 'memory_deleted',
              label: `Removed ${removed.length} memor${removed.length === 1 ? 'y' : 'ies'} matching "${md.match}"`,
            });
          }
        }

        // Alert cancellations from AI tags (or fallback cancel command)
        const cancels = [...parsedActions.alertCancels];
        if (cancels.length === 0 && fallbackCmd.alertCancel) {
          cancels.push(fallbackCmd.alertCancel);
        }
        for (const ac of cancels) {
          const removed = cancelPriceAlertByMatch(ac.symbol, ac.targetPrice);
          if (removed.length > 0) {
            appliedBadges.push({
              id: `act-ac-${ac.symbol}-${Date.now()}`,
              kind: 'alert_cancelled',
              label: `Cancelled ${removed.length} ${ac.symbol} alert${removed.length === 1 ? '' : 's'}`,
              symbol: ac.symbol,
            });
          }
        }

        // Alert creates from AI tags (or fallback "alert me when X hits Y" command)
        const creates = [...parsedActions.alertCreates];
        if (creates.length === 0 && fallbackCmd.alertCreate) {
          creates.push(fallbackCmd.alertCreate);
        }
        for (const cr of creates) {
          let liveQuotePrice: number | null = null;
          if (!cr.condition) {
            try {
              const qRes = await fetch(`/api/alerts/quote?symbol=${encodeURIComponent(cr.symbol)}`);
              if (qRes.ok) {
                const qJson = await qRes.json();
                if (typeof qJson?.price === 'number' && qJson.price > 0) {
                  liveQuotePrice = qJson.price;
                }
              }
            } catch {
              // fallback to TOUCH
            }
          }
          const resolvedCond: PriceAlertCondition =
            cr.condition ||
            (liveQuotePrice != null && cr.targetPrice > liveQuotePrice
              ? 'ABOVE'
              : liveQuotePrice != null && cr.targetPrice < liveQuotePrice
              ? 'BELOW'
              : 'TOUCH');
          const created = addPriceAlert({
            symbol: cr.symbol,
            targetPrice: cr.targetPrice,
            condition: resolvedCond,
            timeframe: cr.timeframe || targetEval?.timeframe || '15m',
            holdDays: cr.holdDays ?? targetEval?.holdDays,
            note: cr.note,
            createdFrom: 'chat',
            lastCheckedPrice: liveQuotePrice,
          });
          if (created) {
            appliedBadges.push({
              id: `act-cr-${created.id}`,
              kind: 'alert_created',
              label: `Alert set: ${created.symbol} ${formatAlertConditionLabel(created.condition)} ${formatPrice(created.targetPrice)} (${created.timeframe})`,
              detail: 'Sends live app signal when hit',
              symbol: created.symbol,
            });
          }
        }

        const displayContent = parsedActions.cleanText || stripStreamingActionTags(accumulated.trim());

        // Automatically validate & add any generated Pine Script indicator blocks to My Indicators so they can be added to any chart
        const extractedIndicators = extractPineScriptsFromMarkdown(displayContent);
        for (const ind of extractedIndicators) {
          const check = validatePineScript(ind.code, undefined, ind.title, ind.overlay);
          const savedInd = upsertPineIndicator({
            title: check.result.title || ind.title,
            code: check.normalizedCode,
            overlay: check.result.overlay,
            visible: check.ok,
            createdBy: 'ai',
          });
          appliedBadges.push({
            id: `act-ind-${savedInd.id}`,
            kind: 'indicator_saved',
            label: check.ok
              ? `Verified & added to My Indicators: ${savedInd.title} · Open Chart`
              : `Saved to My Indicators (${savedInd.title}) — needs review`,
            detail: check.ok
              ? savedInd.overlay
                ? 'Overlay indicator · compiled cleanly'
                : 'Sub-pane indicator · compiled cleanly'
              : check.error || 'Check Pine Editor for details',
            symbol: targetEval?.symbol || initialSymbol || 'AAPL',
          });
        }

        const assistantMsg: AiChatMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: displayContent,
          model: activeModel,
          timestamp: Date.now(),
          actions: appliedBadges.length > 0 ? appliedBadges : undefined,
        };
        setMessages((prev) => [...prev, assistantMsg]);
        setStreamingContent('');
        // Rebind live playback indicator to the committed message without restarting audio.
        if (speechSessionId === ttsSessionIdRef.current) {
          ttsActiveMessageIdRef.current = assistantMsg.id;
          if (speechStarted) {
            setSpeakingId(assistantMsg.id);
          }
        }
        // Flush only the unconsumed tail of the streamed text (avoid re-speaking if done payload was trimmed/reformatted)
        flushLiveSpeech(speechStarted && streamedRawText ? streamedRawText : assistantMsg.content, true);
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          if (accumulated.trim()) {
            const cleanAborted = stripStreamingActionTags(accumulated.trim());
            if (cleanAborted) {
              setMessages((prev) => [
                ...prev,
                {
                  id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  role: 'assistant',
                  content: cleanAborted,
                  model: activeModel,
                  timestamp: Date.now(),
                },
              ]);
            }
          }
          setStreamingContent('');
          return;
        }
        setStreamingContent('');
        setChatError(err?.message || 'Failed to get AI response.');
      } finally {
        if (chatAbortRef.current === controller) {
          setSending(false);
          sendingRef.current = false;
          setThinkingPhase(false);
          // If no audio started (e.g. error or empty speech), re-arm hands-free listening cleanly.
          if (
            liveVoiceModeRef.current &&
            ttsSourcesRef.current.size === 0 &&
            ttsQueueRef.current.length === 0 &&
            ttsPumpSessionRef.current === null &&
            !speechUtteranceRef.current &&
            !ttsHtmlAudioRef.current
          ) {
            scheduleLiveVoiceResume(450);
          }
        }
      }
    },
    [
      activeAsOfMs,
      activeAsOfTz,
      aiStatus?.model,
      attachedEvaluation,
      attachedHoldDays,
      availableEvaluations,
      claimGlobalSpeaker,
      enqueueSpeechSegments,
      messages,
      onEvaluationLoaded,
      onUpdateTabMeta,
      scheduleLiveVoiceResume,
      stopSpeaking,
      unlockTtsAudio,
    ]
  );

  useEffect(() => {
    sendMessageRef.current = async (q: string, opts?: { interrupt?: boolean }) => {
      await sendMessage(q, undefined, undefined, false, Boolean(opts?.interrupt));
    };
  }, [sendMessage]);

  // Handle deep-link launches from Analyzer or Screener ("Ask AI")
  useEffect(() => {
    if (!launchRequest || launchRequest.nonce === lastLaunchNonceRef.current) return;
    lastLaunchNonceRef.current = launchRequest.nonce;

    const cleanSym = normalizeSymbol(launchRequest.symbol, 'stocks');
    const horizon = resolveHoldingDuration(launchRequest.holdDays);
    setAttachedHoldDays(horizon.holdDays);
    setChatError(null);
    onUpdateTabMeta?.(`AI · ${cleanSym}`, cleanSym, horizon.holdDays);

    if (launchRequest.evaluation) {
      setAttachedEvaluation(launchRequest.evaluation);
      const prompt =
        launchRequest.initialPrompt ||
        `Break down ${cleanSym}'s ${launchRequest.evaluation.signal} signal (${launchRequest.evaluation.confidence}% conf, Grade ${launchRequest.evaluation.grade}) — key drivers, targets, and risks.`;
      void sendMessage(prompt, launchRequest.evaluation, horizon.holdDays, true);
    } else {
      void (async () => {
        const ev = await loadTickerContext(cleanSym, horizon.holdDays);
        const prompt =
          launchRequest.initialPrompt ||
          (ev
            ? `Break down ${cleanSym}'s ${ev.signal} signal (${ev.confidence}% conf, Grade ${ev.grade}) — key drivers, targets, and risks.`
            : `Explain the current setup, technical levels, and key risks for $${cleanSym}.`);
        await sendMessage(prompt, ev, horizon.holdDays, true);
      })();
    }
  }, [launchRequest, loadTickerContext, onUpdateTabMeta, sendMessage]);

  const projectedMove = useMemo(() => {
    if (!attachedEvaluation) return null;
    return computeProjectedMove({
      signal: attachedEvaluation.signal,
      price: attachedEvaluation.price,
      tpPct: attachedEvaluation.tpPct,
      tp2Pct: attachedEvaluation.tp2Pct,
      expectedMovePct: attachedEvaluation.probabilities?.expectedMovePct,
      projectedPricePct: attachedEvaluation.probabilities?.projectedPricePct,
      potentialMaxMovePct: attachedEvaluation.probabilities?.potentialMaxMovePct,
    });
  }, [attachedEvaluation]);

  const starterPrompts = useMemo(() => {
    if (!attachedEvaluation) {
      return [
        'What are the top gainers, losers, and most active stocks in the US market right now?',
        'Find top Strong Buy semiconductor stocks under $150 right now',
        'How many Finance, Energy, and ETF securities are in the market and which are largest?',
        'Compare NVDA vs AMD vs AVGO vs TSM setups, targets, and news catalysts',
        'Give me the signal, fundamentals, and live news on Duolingo',
      ];
    }
    const sym = attachedEvaluation.symbol;
    const projText =
      projectedMove && projectedMove.projectedPrice != null
        ? `${formatPrice(projectedMove.projectedPrice)} (${projectedMove.headline})`
        : projectedMove?.headline || 'the target';
    return [
      `React to the latest news & catalysts on ${sym} and how they shift the signal`,
      `Why is ${sym} rated ${attachedEvaluation.signal}?`,
      `Break down ${sym}'s target ${projText} and stop-loss`,
      `Compare the bullish vs bearish evidence for ${sym}`,
      `What if ${sym} drops breaking news or cuts guidance—what levels matter?`,
    ];
  }, [attachedEvaluation, projectedMove]);

  const handleStop = () => {
    chatAbortRef.current?.abort();
    stopListening();
    stopSpeaking();
  };

  const handleNewChat = () => {
    liveVoiceModeRef.current = false;
    setLiveVoiceMode(false);
    clearLiveVoiceResumeTimer();
    stopBargeInMonitor();
    chatAbortRef.current?.abort();
    stopListening(true);
    stopSpeaking();
    setMessages([]);
    setStreamingContent('');
    setThinkingPhase(false);
    setChatError(null);
    setVoiceNotice(null);
    setSending(false);
    sendingRef.current = false;
  };

  const handleDetachStock = () => {
    setAttachedEvaluation(null);
    onUpdateTabMeta?.('AI Chat', undefined, undefined);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto min-w-0 flex flex-col h-[calc(100vh-132px)] min-h-[540px] bg-[#1E222D] border border-[#2A2E39] rounded-xl overflow-hidden">
      {/* Sleek TradingView-style Chat Header */}
      <div className="px-4 py-2.5 border-b border-[#2A2E39] bg-[#181C27] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-md bg-[#2962FF] flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-white" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[13px] font-semibold text-[#F0F3FA] tracking-tight whitespace-nowrap">
              Maqsud AI
            </h2>
            {aiStatus && !aiStatus.configured ? (
              <span className="text-[11px] text-[#F59E0B] whitespace-nowrap">
                · API key missing
              </span>
            ) : aiStatus?.configured && aiStatus.liveFeed ? (
              <span className="text-[11px] text-[#868993] hidden sm:inline whitespace-nowrap">
                ·{' '}
                {aiStatus.universeCount && aiStatus.universeCount > 1000
                  ? `${Math.floor(aiStatus.universeCount / 1000)}k+ US stocks & live news`
                  : 'Whole market & live news'}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-[#1E222D] border border-[#363A45] rounded-md overflow-hidden">
            <select
              value={selectedMaleVoice}
              onChange={(e) => {
                const nextVoice = e.target.value;
                setSelectedMaleVoice(nextVoice);
                selectedMaleVoiceRef.current = nextVoice;
                try {
                  localStorage.setItem(MALE_VOICE_STORAGE_KEY, nextVoice);
                } catch {
                  // ignore storage errors
                }
              }}
              aria-label="AI male voice"
              title="Select studio male voice"
              className="bg-transparent text-[11px] font-medium text-[#D1D4DC] pl-2 pr-1 py-1.5 outline-none cursor-pointer"
            >
              {MALE_VOICE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-[#1E222D] text-[#D1D4DC]">
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                if (speakingId === '__voice_preview__') {
                  stopSpeaking();
                } else {
                  speakAssistantMessage(
                    "Hey, good to have you here. I'm tracking the live market right now, so whenever you're ready, just ask about any ticker and I'll walk you through the setup clearly.",
                    '__voice_preview__'
                  );
                }
              }}
              className="px-2 py-1.5 border-l border-[#363A45] hover:bg-[#2A2E39] text-[#D1D4DC] inline-flex items-center justify-center transition-colors cursor-pointer"
              title={speakingId === '__voice_preview__' ? 'Stop voice preview' : 'Test male voice'}
              aria-label={speakingId === '__voice_preview__' ? 'Stop voice preview' : 'Test male voice'}
            >
              {speakingId === '__voice_preview__' ? (
                <VolumeX className="w-3.5 h-3.5 text-cyan-300" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-[#2962FF]" />
              )}
            </button>
          </div>
          {attachedEvaluation && onOpenAnalyzer && (
            <button
              type="button"
              onClick={() => onOpenAnalyzer(attachedEvaluation.symbol, attachedHoldDays)}
              className="px-2.5 py-1.5 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#363A45] rounded-md text-[11px] font-medium text-[#D1D4DC] inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
              title={`Open ${attachedEvaluation.symbol} chart`}
            >
              <span>{attachedEvaluation.symbol} Chart</span>
              <ArrowUpRight className="w-3 h-3 text-[#2962FF]" />
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('maqsud:open-memory-alerts', { detail: { tab: 'memory' } })
              )
            }
            className="px-2.5 py-1.5 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#363A45] rounded-md text-[11px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            title="View & manage AI memory"
          >
            <Brain className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span className="hidden sm:inline">Memory</span>
            {memoryCount > 0 && (
              <span className="font-mono text-[10px] text-[#60A5FA]">{memoryCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('maqsud:open-memory-alerts', { detail: { tab: 'alerts' } })
              )
            }
            className="px-2.5 py-1.5 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#363A45] rounded-md text-[11px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            title="View & manage live price alerts"
          >
            <Bell className="w-3.5 h-3.5 text-[#FCD34D]" />
            <span className="hidden sm:inline">Alerts</span>
            {activeAlertCount > 0 && (
              <span className="font-mono text-[10px] text-[#FCD34D]">{activeAlertCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={handleNewChat}
            className="px-2.5 py-1.5 bg-[#1E222D] hover:bg-[#2A2E39] border border-[#363A45] rounded-md text-[11px] font-medium text-[#D1D4DC] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            title="Start a new chat"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-[#089981]" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Live App Signal Context Bar (no chart rendered — full live chart & candle data feeds the AI behind the scenes) */}
      {(attachedEvaluation || loadingContext) && (() => {
        const liveMacd = attachedEvaluation
          ? detectMacdCrossoverState(attachedEvaluation.indicators || [], attachedEvaluation.atr)
          : null;
        const tally = attachedEvaluation?.signalTally;
        const sigColor = !attachedEvaluation
          ? 'text-slate-200'
          : attachedEvaluation.signal.includes('STRONG BUY')
          ? 'text-emerald-300'
          : attachedEvaluation.signal.includes('BUY')
          ? 'text-emerald-400'
          : attachedEvaluation.signal.includes('STRONG SELL')
          ? 'text-rose-300'
          : attachedEvaluation.signal.includes('SELL')
          ? 'text-rose-400'
          : 'text-amber-300';
        return (
          <div className="px-3.5 py-1.5 bg-[#181C27] border-b border-[#2A2E39] flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono shrink-0">
            {loadingContext && !attachedEvaluation ? (
              <span className="text-cyan-300 inline-flex items-center gap-1.5">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Loading live signal data...
              </span>
            ) : attachedEvaluation ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-slate-300 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-semibold">
                    {attachedEvaluation.symbol}
                  </span>
                  <span className="text-cyan-200/90">
                    {attachedEvaluation.timeframe}
                    {attachedEvaluation.tradeStyle === 'daytrade' ? ' daytrade' : ' swing'}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-white font-semibold tabular-nums">
                    {formatPrice(attachedEvaluation.price)}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className={`font-semibold ${sigColor}`}>{attachedEvaluation.signal}</span>
                  <span className="text-slate-500">·</span>
                  <span className="tabular-nums">
                    {attachedEvaluation.confidence}% ({attachedEvaluation.grade})
                  </span>
                  {tally && (
                    <>
                      <span className="text-slate-500">·</span>
                      <span className="tabular-nums text-slate-300">
                        <span className="text-emerald-400">{tally.bullishCount}B</span>
                        {' / '}
                        <span className="text-rose-400">{tally.bearishCount}S</span>
                        {' / '}
                        <span className="text-slate-400">{tally.neutralCount}N</span>
                      </span>
                    </>
                  )}
                  {projectedMove && (
                    <>
                      <span className="text-slate-500">·</span>
                      <span
                        className={
                          projectedMove.direction === 'UP'
                            ? 'text-emerald-400'
                            : projectedMove.direction === 'DOWN'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                        }
                      >
                        Proj {projectedMove.headline}
                      </span>
                    </>
                  )}
                  {liveMacd && liveMacd.status !== 'NONE' && (
                    <>
                      <span className="text-slate-500">·</span>
                      <span
                        className={
                          liveMacd.direction === 'BULLISH' ? 'text-emerald-300' : 'text-amber-300'
                        }
                        title={liveMacd.summary}
                      >
                        MACD {liveMacd.status.replace(/_/g, ' ').toLowerCase()}
                      </span>
                    </>
                  )}
                  {attachedEvaluation.newsSignal?.hasNews && (
                    <>
                      <span className="text-slate-500">·</span>
                      <span
                        className={
                          attachedEvaluation.newsSignal.alignment === 'NEWS_CATALYST_OVERRIDE'
                            ? 'text-amber-300'
                            : 'text-cyan-300'
                        }
                      >
                        {attachedEvaluation.newsSignal.reactionLabel ||
                          `News: ${attachedEvaluation.newsSignal.newsBias}`}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void loadTickerContext(
                        attachedEvaluation.symbol,
                        attachedHoldDays,
                        attachedEvaluation.timeframe
                      )
                    }
                    disabled={loadingContext}
                    className="text-slate-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Refresh live signal data"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingContext ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={handleDetachStock}
                    className="text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    title="Clear attached stock context"
                  >
                    <X className="w-3 h-3" />
                    <span>Detach</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        );
      })()}

      {/* Scrollable Chat Conversation Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-5 py-4 flex flex-col gap-4">
        {messages.length === 0 && !sending ? (
          <div className="my-auto py-6 flex flex-col items-center text-center gap-4">
            <div className="w-10 h-10 rounded-full bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-cyan-400" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-100">
                {attachedEvaluation
                  ? `Ask anything about ${attachedEvaluation.symbol}`
                  : 'What can I help you with?'}
              </h3>
              <p className="text-xs text-slate-400 max-w-md">
                {attachedEvaluation
                  ? `${attachedEvaluation.symbol} live signal data is attached—or detach it above to ask about anything else.`
                  : `Live access to ${
                      aiStatus?.universeCount && aiStatus.universeCount > 1000
                        ? `${aiStatus.universeCount.toLocaleString()}+`
                        : '15,000+'
                    } US stocks, screener scans, comparisons, breaking news, or any general question.`}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl mt-1">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    unlockTtsAudio();
                    void sendMessage(prompt);
                  }}
                  className="px-3 py-2.5 bg-[#121723] hover:bg-[#181f2f] border border-[#222a3c] hover:border-cyan-500/40 rounded-lg text-[11.5px] text-slate-300 hover:text-white text-left transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {!attachedEvaluation && availableEvaluations.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[10px] font-mono">
                <span className="text-slate-500">Open app charts:</span>
                {availableEvaluations.slice(0, 6).map((ev, idx) => (
                  <button
                    key={`${ev.symbol}-${ev.timeframe}-${ev.holdDays ?? 'na'}-${ev.asOfTime ?? 'live'}-${idx}`}
                    type="button"
                    onClick={() => {
                      const days =
                        typeof ev.holdDays === 'number' && Number.isFinite(ev.holdDays)
                          ? ev.holdDays
                          : ev.timeframe === '1m' || ev.timeframe === '5m' || ev.timeframe === '15m' || ev.timeframe === '30m'
                          ? 0
                          : ev.timeframe === '1h'
                          ? 1
                          : ev.timeframe === '4h'
                          ? 3
                          : 14;
                      setAttachedEvaluation(ev);
                      setAttachedHoldDays(days);
                      onUpdateTabMeta?.(`AI · ${ev.symbol} (${ev.timeframe})`, ev.symbol, days);
                    }}
                    className="px-2 py-0.5 rounded bg-[#121723] hover:bg-[#1b2234] border border-[#222a3c] text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
                  >
                    {ev.symbol} · {typeof ev.holdDays === 'number' ? `${ev.holdDays}d` : ev.timeframe} · {ev.signal.split(' ')[0]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col gap-1 ${
                  msg.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2.5 bg-[#1c2638] border border-[#2b3954] text-[13px] text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {msg.content}
                  </div>
                ) : (
                  <div className="w-full rounded-xl px-3.5 py-3 bg-[#1E222D] border border-[#2A2E39]">
                    <div className="flex items-center justify-between gap-2 mb-1.5 text-[10px] font-mono text-slate-400">
                      <span className="text-cyan-300 font-semibold inline-flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        Maqsud AI
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => speakingId === msg.id ? stopSpeaking() : speakAssistantMessage(msg.content, msg.id)}
                          className={`inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${speakingId === msg.id ? 'text-cyan-300' : 'text-slate-400 hover:text-cyan-300'}`}
                          title={speakingId === msg.id ? 'Stop speaking' : 'Speak this answer'}
                          aria-label={speakingId === msg.id ? 'Stop speaking' : 'Speak this answer'}
                        >
                          {speakingId === msg.id ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                          <span>{speakingId === msg.id ? 'Stop' : 'Speak'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.content)}
                          className="text-slate-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
                          title="Copy message"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <MarkdownContent content={msg.content} />
                    {msg.actions && msg.actions.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-[#2A2E39] flex flex-wrap gap-1.5">
                        {msg.actions.map((act) => {
                          const isIndicator = act.kind === 'indicator_saved';
                          const isAlert = act.kind === 'alert_created' || act.kind === 'alert_cancelled';
                          const chipStyle = isIndicator
                            ? 'bg-[#089981]/15 border-[#089981]/45 text-[#34D399] hover:bg-[#089981]/25'
                            : act.kind === 'alert_created'
                            ? 'bg-[#F59E0B]/12 border-[#F59E0B]/40 text-[#FCD34D] hover:bg-[#F59E0B]/20'
                            : act.kind === 'memory_saved'
                            ? 'bg-[#2962FF]/12 border-[#2962FF]/40 text-[#93C5FD] hover:bg-[#2962FF]/20'
                            : 'bg-[#2A2E39] border-[#363A45] text-[#B2B5BE] hover:text-[#F0F3FA]';
                          return (
                            <button
                              key={act.id}
                              type="button"
                              onClick={() => {
                                if (isIndicator) {
                                  const sym = act.symbol || attachedEvaluation?.symbol || initialSymbol || 'AAPL';
                                  onOpenChart?.(sym);
                                  return;
                                }
                                window.dispatchEvent(
                                  new CustomEvent('maqsud:open-memory-alerts', {
                                    detail: { tab: isAlert ? 'alerts' : 'memory' },
                                  })
                                );
                              }}
                              className={`px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${chipStyle}`}
                            >
                              {isIndicator ? (
                                <CandlestickChart className="w-3 h-3 shrink-0" />
                              ) : isAlert ? (
                                <Bell className="w-3 h-3 shrink-0" />
                              ) : (
                                <Brain className="w-3 h-3 shrink-0" />
                              )}
                              <span>{act.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="w-full rounded-xl px-3.5 py-3 bg-[#1E222D] border border-[#2A2E39]">
                <div className="flex items-center gap-2 mb-1.5 text-[10px] font-mono text-cyan-300 font-semibold">
                  <Sparkles className="w-3 h-3" />
                  <span>Maqsud AI</span>
                </div>
                {streamingContent ? (
                  <MarkdownContent content={streamingContent} />
                ) : (
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-400 py-1">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
                    <span>{thinkingPhase ? thinkingStage : 'Generating reply...'}</span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        <div ref={messagesEndRef} />
      </div>

      {chatError && (
        <div className="mx-3.5 mb-2 p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-lg text-rose-300 text-xs flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="break-words">{chatError}</span>
          </div>
          <button
            type="button"
            onClick={() => setChatError(null)}
            className="text-[10px] font-mono text-rose-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {voiceNotice && (
        <div className="mx-3.5 mb-2 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-200 text-xs flex items-center justify-between gap-2 shrink-0">
          <span className="break-words">{voiceNotice}</span>
          <button
            type="button"
            onClick={() => setVoiceNotice(null)}
            className="text-[10px] font-mono text-amber-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Live Voice Hands-Free / Single-Turn Audio-Level Strip */}
      {(liveVoiceMode || listening || transcribing) && (
        <div className={`mx-3.5 mb-2 px-3 py-2 bg-[#131722] rounded-lg flex items-center justify-between gap-3 shrink-0 border ${
          liveVoiceMode ? 'border-[#089981]/60' : 'border-[#2962FF]/45'
        }`}>
          <div className="flex items-center gap-2.5 min-w-0">
            {transcribing || (liveVoiceMode && sending && !speakingId) ? (
              <RefreshCw className={`w-3.5 h-3.5 animate-spin shrink-0 ${liveVoiceMode ? 'text-[#089981]' : 'text-[#2962FF]'}`} />
            ) : listening ? (
              <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                {[0.55, 0.9, 1.0, 0.75, 0.5].map((scale, i) => (
                  <span
                    key={i}
                    className={`w-1 rounded-full transition-all duration-75 ${liveVoiceMode ? 'bg-[#089981]' : 'bg-[#2962FF]'}`}
                    style={{
                      height: `${Math.max(4, Math.min(16, Math.round(4 + micLevel * 14 * scale)))}px`,
                    }}
                  />
                ))}
              </div>
            ) : speakingId ? (
              <Volume2 className="w-3.5 h-3.5 text-[#089981] shrink-0" />
            ) : (
              <PhoneCall className="w-3.5 h-3.5 text-[#089981] shrink-0" />
            )}
            <span className="text-xs font-medium text-[#F0F3FA] truncate">
              {transcribing
                ? 'Transcribing what you said...'
                : liveVoiceMode
                ? listening
                  ? 'Hands-free listening — just speak naturally'
                  : speakingId
                  ? 'Maqsud AI is talking — just speak to interrupt'
                  : sending
                  ? 'Thinking — just speak to interrupt'
                  : 'Hands-free voice ready — listening again...'
                : 'Listening... speak now, then tap Done'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {liveVoiceMode && speakingId && (
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  scheduleLiveVoiceResume(150);
                }}
                className="px-2.5 py-1 rounded-md bg-[#2A2E39] hover:bg-[#363A45] text-[#F0F3FA] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Interrupt
              </button>
            )}
            {listening && !liveVoiceMode && (
              <button
                type="button"
                onClick={() => stopListening(false)}
                className="px-2.5 py-1 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Done
              </button>
            )}
            {liveVoiceMode && (
              <button
                type="button"
                onClick={stopLiveVoiceMode}
                className="px-2.5 py-1 rounded-md bg-[#F23645]/20 hover:bg-[#F23645]/30 border border-[#F23645]/50 text-[#F23645] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                End
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bottom TradingView-style Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          unlockTtsAudio();
          if (listening) {
            stopListening(false);
            return;
          }
          void sendMessage(promptInput);
        }}
        className="p-3 border-t border-[#2A2E39] bg-[#181C27] flex items-end gap-2 shrink-0"
      >
        <button
          type="button"
          onClick={() => void toggleLiveVoiceMode()}
          className={`px-3 py-2.5 border rounded-lg inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold transition-colors shrink-0 cursor-pointer whitespace-nowrap ${
            liveVoiceMode
              ? 'bg-[#089981]/20 border-[#089981]/60 text-[#089981]'
              : 'bg-[#1E222D] hover:bg-[#2A2E39] border-[#363A45] text-[#D1D4DC] hover:text-white'
          }`}
          title={
            liveVoiceMode
              ? 'End hands-free voice conversation'
              : 'Start hands-free Live Voice (AI listens and talks back automatically)'
          }
          aria-label={liveVoiceMode ? 'End hands-free voice' : 'Start hands-free voice'}
        >
          {liveVoiceMode ? <PhoneOff className="w-3.5 h-3.5" /> : <PhoneCall className="w-3.5 h-3.5 text-[#089981]" />}
          <span className="hidden sm:inline">{liveVoiceMode ? 'End Call' : 'Live Voice'}</span>
        </button>
        <button
          type="button"
          onClick={() => void toggleVoiceInput()}
          disabled={transcribing}
          className={`px-3 py-2.5 border rounded-lg inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:opacity-40 ${
            listening && !liveVoiceMode
              ? 'bg-[#F23645]/20 border-[#F23645]/60 text-[#F23645]'
              : 'bg-[#1E222D] hover:bg-[#2A2E39] border-[#363A45] text-[#B2B5BE] hover:text-[#F0F3FA]'
          }`}
          title={listening ? 'Stop listening & send' : 'Push-to-talk mic'}
          aria-label={listening ? 'Stop listening' : 'Talk to Maqsud AI'}
        >
          {listening && !liveVoiceMode ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Message Maqsud AI"
          value={promptInput}
          onChange={(e) => {
            setPromptInput(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(textareaRef.current?.scrollHeight || e.target.scrollHeight, 140)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (listening) {
                stopListening(false);
                return;
              }
              void sendMessage(promptInput);
            }
          }}
          placeholder={
            transcribing
              ? 'Transcribing audio...'
              : listening
              ? 'Listening... speak clearly into your mic'
              : attachedEvaluation
              ? `Ask anything about ${attachedEvaluation.symbol} or the whole market...`
              : 'Message Maqsud AI or tap the mic to talk...'
          }
          className="flex-1 min-w-0 px-3.5 py-2.5 bg-[#131722] border border-[#2A2E39] rounded-lg text-[13px] text-[#F0F3FA] placeholder-[#5D606B] focus:outline-none focus:border-[#2962FF] resize-none max-h-[140px]"
        />
        {sending ? (
          <button
            type="button"
            onClick={handleStop}
            className="px-3.5 py-2.5 bg-[#2A2E39] hover:bg-[#363A45] border border-[#363A45] text-[#F0F3FA] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Stop generating"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!promptInput.trim() && !listening}
            className="px-4 py-2.5 bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        )}
      </form>
    </div>
  );
};
