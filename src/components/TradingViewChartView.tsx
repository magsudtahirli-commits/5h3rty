import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  IChartApi,
  ISeriesApi,
  LineSeries,
  UTCTimestamp,
} from 'lightweight-charts';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  Code2,
  Copy,
  Flag,
  Layers,
  Lock,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  Rewind,
  RotateCcw,
  Scissors,
  Search,
  Send,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Square as RectIcon,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import { OHLCV, Timeframe } from '../types/market';
import {
  ChartAiAction,
  ChartAiMessage,
  ChartAiSelectedRange,
  ChartDrawing,
  ChartDrawingLineStyle,
  ChartDrawingTool,
  ChartPoint,
  DEFAULT_PURE_CHART_INDICATORS,
  PineIndicatorConfig,
  PureChartIndicators,
  PureChartType,
} from '../types/chartDrawings';
import {
  calcBollinger,
  calcEma,
  calcMacd,
  calcRsi,
  calcSma,
  calcSupertrend,
  calcVwap,
  toUniqueSortedCandles,
} from '../engine/chartIndicators';
import {
  aggregateCandlesToTimeframe,
  CustomTimeframeUnit,
  formatCandleCountdown,
  getBucketTime,
  getCandleEndTimeSec,
  parseCustomTimeframe,
} from '../engine/customTimeframe';
import {
  colorWithAlpha,
  compileAndRunPineScript,
  PINE_TEMPLATES,
  PineCompileResult,
} from '../engine/pineScriptEngine';
import {
  extractPineScriptsFromMarkdown,
  loadPineIndicators,
  PINE_INDICATORS_UPDATED_EVENT,
  PINE_SCRIPTS_STORAGE_KEY,
  savePineIndicators,
  upsertPineIndicator,
} from '../engine/pineIndicatorStore';
import { validatePineScript } from '../engine/pineScriptValidator';
import {
  ChartDrawingsOverlay,
  CoordMapper,
  fmtChartPrice,
  HandleDragPayload,
  snapPointToCandle,
} from './chart/ChartDrawingsOverlay';
import { PineSubPane } from './chart/PineSubPane';
import { PineEditorDrawer } from './chart/PineEditorDrawer';
import {
  DrawingToolCategoryId,
  findCategoryForTool,
  getToolDef,
  TRADINGVIEW_DRAWING_CATEGORIES,
} from './chart/drawingToolRegistry';
import {
  TvBrushIcon,
  TvCrosshairIcon,
  TvEraserIcon,
  TvEyeIcon,
  TvEyeOffIcon,
  TvFibIcon,
  TvLockIcon,
  TvMagnetIcon,
  TvMeasureIcon,
  TvPatternIcon,
  TvPredictionIcon,
  TvStayDrawingIcon,
  TvTextIcon,
  TvTrashIcon,
  TvTrendlineIcon,
  TvUnlockIcon,
  TvZoomInIcon,
} from './chart/TradingViewIcons';

interface TradingViewChartViewProps {
  initialSymbol?: string;
  initialTimeframe?: Timeframe;
  onUpdateTabMeta?: (title: string, symbol: string, timeframe: Timeframe) => void;
}

const DRAWINGS_STORAGE_KEY = 'maqsud_tv_chart_drawings_v1';
const CUSTOM_TFS_STORAGE_KEY = 'maqsud_tv_custom_tfs_v1';
const CUSTOM_RANGES_STORAGE_KEY = 'maqsud_tv_custom_ranges_v1';
const QUICK_SYMBOLS = ['AAPL', 'NVDA', 'TSLA', 'SPY', 'QQQ', 'MSFT', 'META', 'CRWV'];
const TIMEFRAMES: Array<{ value: string; label: string }> = [
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '30m', label: '30m' },
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
  { value: '1d', label: 'D' },
];
const NATIVE_TF_VALUES = new Set(TIMEFRAMES.map((t) => t.value));
const STYLE_COLORS = ['#2962FF', '#089981', '#F23645', '#F59E0B', '#06B6D4', '#A855F7', '#F0F3FA'];

const AI_QUICK_PROMPTS = [
  'Draw the app signal position with TP & SL',
  'Mark key support and resistance levels',
  'Mark bullish & bearish reversals',
  'Add a 13/34 EMA crossover indicator',
  'Add a Stochastic (14,3,3) sub-pane',
  'Add Keltner Channels (20, 2.0)',
];

function loadCustomTfs(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TFS_STORAGE_KEY);
    if (!raw) return ['2h', '1w'];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && parseCustomTimeframe(x)) : ['2h', '1w'];
  } catch {
    return ['2h', '1w'];
  }
}

type CustomRangeUnit = 'D' | 'W' | 'M' | 'Y';
interface SavedCustomRange {
  id: string;
  label: string;
  kind: 'duration' | 'dates';
  value?: number;
  unit?: CustomRangeUnit;
  fromDate?: string; // YYYY-MM-DD
  toDate?: string;   // YYYY-MM-DD
}

const CUSTOM_RANGE_UNIT_DAYS: Record<CustomRangeUnit, number> = {
  D: 1,
  W: 7,
  M: 30,
  Y: 365,
};

function loadCustomRanges(): SavedCustomRange[] {
  try {
    const raw = localStorage.getItem(CUSTOM_RANGES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SavedCustomRange =>
        Boolean(x) &&
        typeof x.id === 'string' &&
        typeof x.label === 'string' &&
        (x.kind === 'duration' || x.kind === 'dates')
    );
  } catch {
    return [];
  }
}

function unixSecToIsoDate(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shortDateLabel(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (mo < 0 || mo > 11 || !Number.isFinite(day)) return iso;
  return `${months[mo]} ${day}`;
}

const nySessionFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
});

function getUsSessionType(unixSec: number): 'PRE' | 'REG' | 'POST' {
  const parts = nySessionFmt.formatToParts(new Date(unixSec * 1000));
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const mins = (hh % 24) * 60 + mm;
  if (mins >= 240 && mins < 570) return 'PRE';
  if (mins >= 570 && mins < 960) return 'REG';
  return 'POST';
}

const MAGNET_STORAGE_KEY = 'tv_chart_magnet_enabled_v1';

function loadPineScripts(): PineIndicatorConfig[] {
  return loadPineIndicators();
}

function loadSavedDrawings(symbol: string): ChartDrawing[] {
  try {
    const raw = localStorage.getItem(DRAWINGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, ChartDrawing[]>;
    return Array.isArray(parsed?.[symbol]) ? parsed[symbol] : [];
  } catch {
    return [];
  }
}

function persistDrawings(symbol: string, drawings: ChartDrawing[]): void {
  try {
    const raw = localStorage.getItem(DRAWINGS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, ChartDrawing[]>) : {};
    parsed[symbol] = drawings;
    localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function fmtCompactVol(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

function isIntradayTf(tf: Timeframe): boolean {
  return tf === '1m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '1h' || tf === '4h';
}

export const TradingViewChartView: React.FC<TradingViewChartViewProps> = ({
  initialSymbol = 'AAPL',
  initialTimeframe = '1d',
  onUpdateTabMeta,
}) => {
  const [symbol, setSymbol] = useState(initialSymbol.toUpperCase());
  const [symbolInput, setSymbolInput] = useState(initialSymbol.toUpperCase());
  const [timeframe, setTimeframe] = useState<string>(initialTimeframe);
  const [customTfs, setCustomTfs] = useState<string[]>(() => loadCustomTfs());
  const [customTfOpen, setCustomTfOpen] = useState(false);
  const [customTfValue, setCustomTfValue] = useState('7.5');
  const [customTfUnit, setCustomTfUnit] = useState<CustomTimeframeUnit>('m');
  const [customTfError, setCustomTfError] = useState<string | null>(null);
  const [customRanges, setCustomRanges] = useState<SavedCustomRange[]>(() => loadCustomRanges());
  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const [customRangeMode, setCustomRangeMode] = useState<'dates' | 'duration'>('dates');
  const [rangeFromDate, setRangeFromDate] = useState('');
  const [rangeToDate, setRangeToDate] = useState('');
  const [rangeDurValue, setRangeDurValue] = useState('14');
  const [rangeDurUnit, setRangeDurUnit] = useState<CustomRangeUnit>('D');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [chartType, setChartType] = useState<PureChartType>('candlestick');
  const [indicators, setIndicators] = useState<PureChartIndicators>(DEFAULT_PURE_CHART_INDICATORS);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);

  // Custom Pine Script indicators & editor state
  const [pineScripts, setPineScripts] = useState<PineIndicatorConfig[]>(() => loadPineScripts());
  const [pineOpen, setPineOpen] = useState(false);
  const [pineEditingId, setPineEditingId] = useState<string | null>(null);
  const [pineDraftTitle, setPineDraftTitle] = useState(PINE_TEMPLATES[0].name);
  const [pineDraftCode, setPineDraftCode] = useState(PINE_TEMPLATES[0].code);
  const [pineDraftOverlay, setPineDraftOverlay] = useState(PINE_TEMPLATES[0].overlay);
  const [pineDraftError, setPineDraftError] = useState<string | null>(null);

  const parsedTimeframe = useMemo(
    () => parseCustomTimeframe(timeframe) ?? parseCustomTimeframe('1d')!,
    [timeframe]
  );

  const [candles, setCandles] = useState<OHLCV[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoverCandle, setHoverCandle] = useState<OHLCV | null>(null);

  // Extended hours (Pre-Market & Post-Market) always enabled
  const showExtended = true;

  // Real-time live price, active candle, session breakdown & countdown state
  const [liveQuote, setLiveQuote] = useState<{
    price: number;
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
  } | null>(null);
  const [liveCandle, setLiveCandle] = useState<OHLCV | null>(null);
  const [tickFlash, setTickFlash] = useState<'up' | 'down' | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const prevLivePriceRef = useRef<number | null>(null);
  const tickFlashTimerRef = useRef<number | null>(null);
  const chartTypeRef = useRef<PureChartType>(chartType);
  chartTypeRef.current = chartType;
  const parsedTfRef = useRef(parsedTimeframe);
  parsedTfRef.current = parsedTimeframe;

  // TradingView-style Bar Replay state
  const [replayMode, setReplayMode] = useState<'off' | 'selecting' | 'active'>('off');
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  const [replayHover, setReplayHover] = useState<{ index: number; x: number; time: number } | null>(null);
  const preserveReplayViewRef = useRef(false);
  const lastRenderedLenRef = useRef(0);
  const replayActive = replayMode === 'active' && replayIndex !== null;

  const chartCandles = useMemo<OHLCV[]>(() => {
    if (replayActive && replayIndex !== null && candles.length > 0) {
      const end = Math.min(candles.length, Math.max(1, replayIndex + 1));
      return candles.slice(0, end);
    }
    return candles;
  }, [candles, replayActive, replayIndex]);

  const replayActiveRef = useRef(replayActive);
  replayActiveRef.current = replayActive;
  const replayModeRef = useRef(replayMode);
  replayModeRef.current = replayMode;

  // Drawing state (full TradingView suite)
  const [activeTool, setActiveTool] = useState<ChartDrawingTool>('cursor');
  const [openCategoryMenu, setOpenCategoryMenu] = useState<DrawingToolCategoryId | null>(null);
  const [lastToolByCat, setLastToolByCat] = useState<Record<DrawingToolCategoryId, ChartDrawingTool>>({
    lines: 'trendline',
    fib_gann: 'fib',
    patterns: 'xabcd',
    prediction: 'position_long',
    shapes: 'zone',
    annotations: 'text',
  });
  // Magnet defaults OFF so users can draw freely anywhere, not locked to candle prices
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MAGNET_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(MAGNET_STORAGE_KEY, magnetEnabled ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
  }, [magnetEnabled]);
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [drawingsVisible, setDrawingsVisible] = useState(true);
  const [allLocked, setAllLocked] = useState(false);
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => loadSavedDrawings(initialSymbol.toUpperCase()));
  const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState<ChartPoint | null>(null);
  const [draftPoints, setDraftPoints] = useState<ChartPoint[]>([]);
  const [draftCurrent, setDraftCurrent] = useState<ChartPoint | null>(null);
  const freehandPointsRef = useRef<ChartPoint[] | null>(null);
  const [freehandPreview, setFreehandPreview] = useState<ChartPoint[] | null>(null);
  const dragRef = useRef<HandleDragPayload | null>(null);
  const [textModal, setTextModal] = useState<{
    point: ChartPoint;
    mode: 'text' | 'marker' | 'callout' | 'flag' | 'anchored_note';
  } | null>(null);
  const [textInputVal, setTextInputVal] = useState('');

  // Chart AI Drawer state (pure chart by default — drawer collapsed until toggled!)
  const [aiOpen, setAiOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [aiMessages, setAiMessages] = useState<ChartAiMessage[]>([]);
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const aiScrollRef = useRef<HTMLDivElement | null>(null);
  const [aiAnimDrawing, setAiAnimDrawing] = useState<ChartDrawing | null>(null);
  const [aiAnimProgress, setAiAnimProgress] = useState<Record<string, number>>({});
  const [aiAnimStatus, setAiAnimStatus] = useState<{ label: string; index: number; total: number; color: string } | null>(null);
  const aiAnimRafRef = useRef<number | null>(null);
  const aiAnimQueueRef = useRef<{ drawing: ChartDrawing; label: string }[]>([]);
  const aiAnimCurrentRef = useRef<ChartDrawing | null>(null);

  // Optional TradingView-style left-to-right AI Focus Range state
  const [aiRangeMode, setAiRangeMode] = useState(false);
  const [aiRange, setAiRange] = useState<{ fromTime: number; toTime: number } | null>(null);
  const [aiRangeDraftStart, setAiRangeDraftStart] = useState<number | null>(null);
  const [aiRangeHoverTime, setAiRangeHoverTime] = useState<number | null>(null);
  const aiRangeModeRef = useRef(aiRangeMode);
  aiRangeModeRef.current = aiRangeMode;
  const aiRangeDraftStartRef = useRef<number | null>(aiRangeDraftStart);
  aiRangeDraftStartRef.current = aiRangeDraftStart;
  const aiRangeDragStartedRef = useRef<{ startTime: number; startClientX: number; moved: boolean } | null>(null);
  const aiRangeSkipClickRef = useRef(false);
  const lastAiCtxCandlesRef = useRef<OHLCV[] | null>(null);

  // Chart DOM refs
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const rsiContainerRef = useRef<HTMLDivElement | null>(null);
  const macdContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const overlaySeriesRef = useRef<Array<ISeriesApi<any>>>([]);
  const volumeSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const rsiChartRef = useRef<IChartApi | null>(null);
  const macdChartRef = useRef<IChartApi | null>(null);

  const [chartRev, setChartRev] = useState(0);
  const [dims, setDims] = useState({ width: 0, height: 0, plotWidth: 0 });
  const candlesRef = useRef<OHLCV[]>([]);
  const drawingsRef = useRef<ChartDrawing[]>(drawings);
  drawingsRef.current = drawings;

  useEffect(() => {
    candlesRef.current = chartCandles;
    setLiveCandle(chartCandles.length > 0 ? chartCandles[chartCandles.length - 1] : null);
  }, [chartCandles]);

  const pushDrawingsWithUndo = useCallback((next: ChartDrawing[]) => {
    setUndoStack((prev) => [...prev.slice(-24), drawingsRef.current]);
    setDrawings(next);
  }, []);

  const cancelAiAnimation = useCallback((commitRemaining: boolean) => {
    if (aiAnimRafRef.current !== null) {
      cancelAnimationFrame(aiAnimRafRef.current);
      aiAnimRafRef.current = null;
    }
    const leftovers: ChartDrawing[] = [];
    if (commitRemaining) {
      if (aiAnimCurrentRef.current) leftovers.push(aiAnimCurrentRef.current);
      for (const item of aiAnimQueueRef.current) leftovers.push(item.drawing);
    }
    aiAnimCurrentRef.current = null;
    aiAnimQueueRef.current = [];
    setAiAnimDrawing(null);
    setAiAnimProgress({});
    setAiAnimStatus(null);
    if (leftovers.length > 0) {
      setDrawings((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        const toAdd = leftovers.filter((d) => !seen.has(d.id));
        return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (aiAnimRafRef.current !== null) {
        cancelAnimationFrame(aiAnimRafRef.current);
        aiAnimRafRef.current = null;
      }
    };
  }, []);

  // Load saved drawings whenever symbol changes
  useEffect(() => {
    cancelAiAnimation(false);
    setDrawings(loadSavedDrawings(symbol));
    setUndoStack([]);
    setSelectedId(null);
    setDraftStart(null);
    setDraftCurrent(null);
    setAiRangeMode(false);
    setAiRange(null);
    setAiRangeDraftStart(null);
    setAiRangeHoverTime(null);
    lastAiCtxCandlesRef.current = null;
  }, [symbol, cancelAiAnimation]);

  useEffect(() => {
    persistDrawings(symbol, drawings);
  }, [symbol, drawings]);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_TFS_STORAGE_KEY, JSON.stringify(customTfs));
    } catch {
      // ignore
    }
  }, [customTfs]);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_RANGES_STORAGE_KEY, JSON.stringify(customRanges));
    } catch {
      // ignore
    }
  }, [customRanges]);

  const skipNextPineEmitRef = useRef(false);
  useEffect(() => {
    if (skipNextPineEmitRef.current) {
      skipNextPineEmitRef.current = false;
      return;
    }
    savePineIndicators(pineScripts, true);
  }, [pineScripts]);

  // Keep My Indicators synced in real time when AI Chat or another tab saves an indicator
  useEffect(() => {
    const syncFromStore = () => {
      const latest = loadPineIndicators();
      skipNextPineEmitRef.current = true;
      setPineScripts(latest);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PINE_SCRIPTS_STORAGE_KEY) syncFromStore();
    };
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<PineIndicatorConfig[]>).detail;
      if (Array.isArray(detail)) {
        skipNextPineEmitRef.current = true;
        setPineScripts(detail);
      } else {
        syncFromStore();
      }
    };
    window.addEventListener(PINE_INDICATORS_UPDATED_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PINE_INDICATORS_UPDATED_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Compile all custom Pine indicators whenever visible candles or scripts change (zero look-ahead in Replay)
  const compiledPineMap = useMemo<Record<string, PineCompileResult>>(() => {
    const map: Record<string, PineCompileResult> = {};
    if (chartCandles.length === 0) return map;
    for (const sc of pineScripts) {
      map[sc.id] = compileAndRunPineScript(sc.code, chartCandles, sc.title, sc.overlay);
    }
    return map;
  }, [pineScripts, chartCandles]);

  // Keep Pine shape markers synced into the overlay without polluting user saved drawings
  const combinedOverlayDrawings = useMemo<ChartDrawing[]>(() => {
    const extra: ChartDrawing[] = [];
    for (const sc of pineScripts) {
      if (!sc.visible) continue;
      const comp = compiledPineMap[sc.id];
      if (!comp || !comp.ok) continue;
      for (const sh of comp.shapes) {
        extra.push({
          id: `pine-${sc.id}-${sh.id}`,
          type: 'marker',
          time: sh.time,
          price: sh.price,
          position: sh.position,
          shape: sh.shape,
          color: sh.color,
          text: sh.text,
          locked: true,
          createdBy: 'ai',
        });
      }
    }
    const base = extra.length > 0 ? [...drawings, ...extra] : drawings;
    return aiAnimDrawing ? [...base, aiAnimDrawing] : base;
  }, [drawings, pineScripts, compiledPineMap, aiAnimDrawing]);

  // Fetch candles (pure OHLCV — aggregates seamlessly for any custom timeframe!)
  const loadCandles = useCallback(async (sym: string, tfStr: string, includeExt: boolean) => {
    const parsed = parseCustomTimeframe(tfStr) ?? parseCustomTimeframe('1d')!;
    setLoading(true);
    setError(null);
    try {
      const extQuery = includeExt && parsed.isIntraday ? '&ext=1' : '';
      const res = await fetch(
        `/api/candles?symbol=${encodeURIComponent(sym)}&market=stocks&timeframe=${encodeURIComponent(parsed.baseTimeframe)}&fresh=1${extQuery}`,
        { cache: 'no-store' }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error || `Failed to load ${sym} candles.`);
        setCandles([]);
        return;
      }
      const cleaned = toUniqueSortedCandles(Array.isArray(json?.candles) ? json.candles : []);
      const baseParsed = parseCustomTimeframe(parsed.baseTimeframe) ?? parsed;
      // Yahoo Finance appends an unaligned trailing 0-volume tick bar (e.g. 20:01:42 on a 5m chart).
      // Merge it into its proper bucket candle so the live bar & countdown stay exact to the second.
      const aligned = [...cleaned];
      if (aligned.length >= 1 && baseParsed.isIntraday) {
        const last = aligned[aligned.length - 1];
        const bucketSec = getBucketTime(last.time, baseParsed);
        if (last.time > bucketSec && last.volume === 0) {
          const prev = aligned.length >= 2 ? aligned[aligned.length - 2] : null;
          if (prev && prev.time === bucketSec) {
            aligned[aligned.length - 2] = {
              ...prev,
              high: Math.max(prev.high, last.high),
              low: Math.min(prev.low, last.low),
              close: last.close,
            };
            aligned.pop();
          } else {
            aligned[aligned.length - 1] = { ...last, time: bucketSec };
          }
        }
      }
      const finalBars = parsed.isNative ? aligned : aggregateCandlesToTimeframe(aligned, parsed);
      if (finalBars.length === 0) {
        setError(`No candle data available for ${sym} (${parsed.label}).`);
      }
      setCandles(finalBars);
      setLiveCandle(finalBars.length > 0 ? finalBars[finalBars.length - 1] : null);
      setHoverCandle(null);
    } catch (err: any) {
      setError(err?.message || 'Network error loading candles.');
      setCandles([]);
      setLiveCandle(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setReplayMode('off');
    setReplayIndex(null);
    setReplayPlaying(false);
    setReplayHover(null);
    preserveReplayViewRef.current = false;
    setLiveQuote(null);
    prevLivePriceRef.current = null;
    setTickFlash(null);
    setAiRangeMode(false);
    setAiRange(null);
    setAiRangeDraftStart(null);
    setAiRangeHoverTime(null);
    lastAiCtxCandlesRef.current = null;
    void loadCandles(symbol, timeframe, showExtended);
    const parsed = parseCustomTimeframe(timeframe) ?? parseCustomTimeframe('1d')!;
    onUpdateTabMeta?.(`Chart · ${symbol} (${parsed.label})`, symbol, parsed.baseTimeframe);
  }, [symbol, timeframe, showExtended]);

  // Bar Replay auto-playback loop
  useEffect(() => {
    if (!replayActive || !replayPlaying || candles.length === 0) return;
    const intervalMs = Math.max(80, Math.round(1000 / replaySpeed));
    const id = window.setInterval(() => {
      setReplayIndex((prev) => {
        if (prev === null) return prev;
        if (prev >= candles.length - 1) {
          setReplayPlaying(false);
          return prev;
        }
        preserveReplayViewRef.current = true;
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [replayActive, replayPlaying, replaySpeed, candles.length]);

  // 1-second timer for live candle countdown
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Poll real-time quote every 3s and update the active candle in-place (paused during Bar Replay)
  useEffect(() => {
    if (!symbol || replayActive) return;
    let cancelled = false;
    let inFlight = false;

    const triggerFlash = (dir: 'up' | 'down') => {
      setTickFlash(dir);
      if (tickFlashTimerRef.current !== null) {
        window.clearTimeout(tickFlashTimerRef.current);
      }
      tickFlashTimerRef.current = window.setTimeout(() => {
        setTickFlash(null);
        tickFlashTimerRef.current = null;
      }, 650);
    };

    const pollLive = async () => {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const res = await fetch(`/api/chart/live-quote?symbol=${encodeURIComponent(symbol)}`, {
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const q = await res.json();
        const price = Number(q?.price);
        if (!Number.isFinite(price) || price <= 0) return;

        const prevPrice = prevLivePriceRef.current;
        if (prevPrice !== null && Math.abs(price - prevPrice) > 1e-6) {
          triggerFlash(price > prevPrice ? 'up' : 'down');
        }
        prevLivePriceRef.current = price;

        const quoteTsSec = Number.isFinite(Number(q?.timestampSec))
          ? Math.floor(Number(q.timestampSec))
          : Math.floor(Date.now() / 1000);
        const marketState = typeof q?.marketState === 'string' ? q.marketState : null;
        const prevClose = Number.isFinite(Number(q?.prevClose)) && Number(q.prevClose) > 0 ? Number(q.prevClose) : null;
        const change = Number.isFinite(Number(q?.change)) ? Number(q.change) : prevClose !== null ? price - prevClose : null;
        const changePct = Number.isFinite(Number(q?.changePct))
          ? Number(q.changePct)
          : prevClose !== null && prevClose > 0
          ? ((price - prevClose) / prevClose) * 100
          : null;
        const volume = Number.isFinite(Number(q?.volume)) && Number(q.volume) >= 0 ? Number(q.volume) : null;
        const regularStartSec = Number.isFinite(Number(q?.regularStartSec)) ? Number(q.regularStartSec) : null;
        const regularEndSec = Number.isFinite(Number(q?.regularEndSec)) ? Number(q.regularEndSec) : null;

        const optNum = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);
        const optPosNum = (v: unknown) => {
          const n = Number(v);
          return Number.isFinite(n) && n > 0 ? n : null;
        };

        setLiveQuote({
          price,
          prevClose,
          change,
          changePct,
          volume,
          timestampSec: quoteTsSec,
          marketState,
          regularStartSec,
          regularEndSec,
          preStartSec: optNum(q?.preStartSec),
          preEndSec: optNum(q?.preEndSec),
          postStartSec: optNum(q?.postStartSec),
          postEndSec: optNum(q?.postEndSec),
          regularPrice: optPosNum(q?.regularPrice),
          regularChange: optNum(q?.regularChange),
          regularChangePct: optNum(q?.regularChangePct),
          preMarketPrice: optPosNum(q?.preMarketPrice),
          preMarketChange: optNum(q?.preMarketChange),
          preMarketChangePct: optNum(q?.preMarketChangePct),
          postMarketPrice: optPosNum(q?.postMarketPrice),
          postMarketChange: optNum(q?.postMarketChange),
          postMarketChangePct: optNum(q?.postMarketChangePct),
          companyName: typeof q?.companyName === 'string' && q.companyName.trim() ? q.companyName.trim() : null,
          exchange: typeof q?.exchange === 'string' && q.exchange.trim() ? q.exchange.trim() : null,
          currency: typeof q?.currency === 'string' && q.currency.trim() ? q.currency.trim() : null,
        });

        const arr = candlesRef.current;
        const series = mainSeriesRef.current;
        if (arr.length === 0 || !series) return;

        const parsed = parsedTfRef.current;
        const last = arr[arr.length - 1];
        const bucketSec = getBucketTime(quoteTsSec, parsed);
        let updatedBar: OHLCV;

        const isActiveSession =
          marketState === 'REGULAR' || (showExtended && (marketState === 'PRE' || marketState === 'POST'));
        if (parsed.isIntraday && bucketSec > last.time && isActiveSession) {
          // Rolled into a new intraday candle bucket
          updatedBar = {
            time: bucketSec,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: 0,
          };
          arr.push(updatedBar);
        } else {
          // Update the live active candle in-place
          updatedBar = {
            ...last,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
            close: price,
          };
          arr[arr.length - 1] = updatedBar;
        }

        const ct = chartTypeRef.current;
        try {
          if (ct === 'line' || ct === 'area') {
            series.update({ time: updatedBar.time as UTCTimestamp, value: updatedBar.close });
          } else {
            series.update({
              time: updatedBar.time as UTCTimestamp,
              open: updatedBar.open,
              high: updatedBar.high,
              low: updatedBar.low,
              close: updatedBar.close,
            });
          }
          if (volumeSeriesRef.current) {
            volumeSeriesRef.current.update({
              time: updatedBar.time as UTCTimestamp,
              value: updatedBar.volume,
              color: updatedBar.close >= updatedBar.open ? 'rgba(8,153,129,0.42)' : 'rgba(242,54,69,0.42)',
            });
          }
        } catch {
          // Ignore if series was just disposed/rebuilt
        }

        setLiveCandle(updatedBar);
        setChartRev((n) => n + 1);
      } catch {
        // Non-fatal transient polling error
      } finally {
        inFlight = false;
      }
    };

    void pollLive();
    const intervalId = window.setInterval(() => void pollLive(), 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void pollLive();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVis);
      if (tickFlashTimerRef.current !== null) {
        window.clearTimeout(tickFlashTimerRef.current);
        tickFlashTimerRef.current = null;
      }
    };
  }, [symbol, timeframe, replayActive, showExtended]);

  // Keyboard shortcuts: Delete selected, Escape cancel tool/replay select/fullscreen, Space/Arrows in Replay, Ctrl/Cmd+Z undo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        if (openCategoryMenu) {
          setOpenCategoryMenu(null);
        } else if (aiRangeMode) {
          setAiRangeMode(false);
          setAiRangeDraftStart(null);
          setAiRangeHoverTime(null);
          aiRangeDragStartedRef.current = null;
        } else if (replayMode === 'selecting') {
          setReplayMode(replayIndex !== null ? 'active' : 'off');
          setReplayHover(null);
        } else if (textModal || activeTool !== 'cursor' || draftStart || draftPoints.length > 0 || selectedId) {
          setActiveTool('cursor');
          setDraftStart(null);
          setDraftPoints([]);
          setDraftCurrent(null);
          freehandPointsRef.current = null;
          setFreehandPreview(null);
          setSelectedId(null);
          setTextModal(null);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        }
      } else if (e.key === 'Enter' && activeTool === 'polyline' && draftPoints.length >= 2) {
        e.preventDefault();
        const created: ChartDrawing = {
          id: uid('poly'),
          type: 'polyline',
          points: draftPoints,
          color: '#F59E0B',
          lineWidth: 1.8,
          createdBy: 'user',
        };
        pushDrawingsWithUndo([...drawingsRef.current, created]);
        setSelectedId(created.id);
        setDraftPoints([]);
        setDraftStart(null);
        setDraftCurrent(null);
        if (!stayInDrawingMode) setActiveTool('cursor');
      } else if (e.key === ' ' && replayActive) {
        e.preventDefault();
        setReplayPlaying((p) => !p);
      } else if (e.key === 'ArrowRight' && replayActive) {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((prev) => {
          if (prev === null || prev >= candles.length - 1) return prev;
          preserveReplayViewRef.current = true;
          return prev + 1;
        });
      } else if (e.key === 'ArrowLeft' && replayActive) {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((prev) => {
          if (prev === null || prev <= 0) return prev;
          preserveReplayViewRef.current = true;
          return prev - 1;
        });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !allLocked) {
        const target = drawingsRef.current.find((d) => d.id === selectedId);
        if (target && !target.locked) {
          pushDrawingsWithUndo(drawingsRef.current.filter((d) => d.id !== selectedId));
          setSelectedId(null);
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        cancelAiAnimation(false);
        setUndoStack((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          setDrawings(last);
          return prev.slice(0, -1);
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, pushDrawingsWithUndo, cancelAiAnimation, isFullscreen, textModal, activeTool, draftStart, draftPoints, openCategoryMenu, allLocked, stayInDrawingMode, replayMode, replayIndex, replayActive, candles.length, aiRangeMode]);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const id = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => {
      cancelAnimationFrame(id);
      document.body.style.overflow = prevOverflow;
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    };
  }, [isFullscreen]);

  // Create & manage main TradingView Lightweight Chart instance
  useEffect(() => {
    const container = mainContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0f0f0f' },
        textColor: '#9598a1',
        fontSize: 11,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.055)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.055)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#525252', width: 1, style: 2, labelBackgroundColor: '#262626' },
        horzLine: { color: '#525252', width: 1, style: 2, labelBackgroundColor: '#262626' },
      },
      rightPriceScale: {
        borderColor: '#262626',
        minimumWidth: 78,
        scaleMargins: { top: 0.09, bottom: 0.25 },
      },
      localization: {
        timeFormatter: (unixSec: number) => {
          const d = new Date(unixSec * 1000);
          const mon = d.toLocaleString('en-US', { month: 'short' });
          const day = d.getDate();
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          return parsedTfRef.current.isIntraday
            ? `${mon} ${day}, ${hh}:${mm}`
            : `${mon} ${day}, ${d.getFullYear()}`;
        },
      },
      timeScale: {
        borderColor: '#262626',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 12,
        tickMarkFormatter: (unixSec: number, tickMarkType: number) => {
          const d = new Date(unixSec * 1000);
          if (tickMarkType === 0) return String(d.getFullYear());
          if (tickMarkType === 1) return d.toLocaleString('en-US', { month: 'short' });
          if (tickMarkType === 2) return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          return `${hh}:${mm}`;
        },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    });

    chartRef.current = chart;

    const syncDims = () => {
      const r = container.getBoundingClientRect();
      const psW = chart.priceScale('right').width() || 62;
      setDims({ width: Math.floor(r.width), height: Math.floor(r.height), plotWidth: Math.max(0, Math.floor(r.width - psW)) });
      setChartRev((n) => n + 1);
    };

    const ro = new ResizeObserver(() => {
      const r = container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        chart.applyOptions({ width: r.width, height: r.height });
      }
      syncDims();
    });
    ro.observe(container);

    const onRangeChange = () => setChartRev((n) => n + 1);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);
    chart.timeScale().subscribeVisibleTimeRangeChange(onRangeChange);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        setHoverCandle(null);
        return;
      }
      const t = Number(param.time);
      const found = candlesRef.current.find((c) => c.time === t);
      if (found) setHoverCandle(found);
    });

    // Scrolling on the right price strip scales the price axis vertically;
    // scrolling on the main chart canvas zooms horizontally (built into lightweight-charts).
    const onPriceStripWheel = (e: WheelEvent) => {
      const rect = container.getBoundingClientRect();
      const psWidth = chart.priceScale('right').width() || 62;
      const timeAxisHeight = 26;
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const onPriceStrip =
        localX >= rect.width - psWidth &&
        localX <= rect.width &&
        localY >= 0 &&
        localY <= rect.height - timeAxisHeight;
      if (!onPriceStrip) return;

      e.preventDefault();
      e.stopPropagation();

      const deltaRaw = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (!Number.isFinite(deltaRaw) || deltaRaw === 0) return;

      const ps = chart.priceScale('right');
      let range = ps.getVisibleRange();
      if (!range) {
        const lr = chart.timeScale().getVisibleLogicalRange();
        const arr = candlesRef.current;
        if (!lr || arr.length === 0) return;
        const start = Math.max(0, Math.floor(lr.from));
        const end = Math.min(arr.length - 1, Math.ceil(lr.to));
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = start; i <= end; i++) {
          if (arr[i].low < lo) lo = arr[i].low;
          if (arr[i].high > hi) hi = arr[i].high;
        }
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return;
        const pad = (hi - lo) * 0.08;
        range = { from: lo - pad, to: hi + pad };
      }

      const mid = (range.from + range.to) / 2;
      const halfSpan = Math.max(1e-6, (range.to - range.from) / 2);
      // Scroll up -> zoom in vertically (tighter price range, taller candles)
      // Scroll down -> zoom out vertically (wider price range, shorter candles)
      const zoomFactor = Math.exp(Math.max(-180, Math.min(180, deltaRaw)) * 0.0022);
      const nextHalf = Math.max(mid * 0.0005 || 1e-4, Math.min(halfSpan * 25 + Math.abs(mid) * 10, halfSpan * zoomFactor));

      ps.applyOptions({ autoScale: false });
      ps.setVisibleRange({
        from: mid - nextHalf,
        to: mid + nextHalf,
      });
      setChartRev((n) => n + 1);
    };
    container.addEventListener('wheel', onPriceStripWheel, { passive: false, capture: true });

    syncDims();

    return () => {
      container.removeEventListener('wheel', onPriceStripWheel, { capture: true } as EventListenerOptions);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
      overlaySeriesRef.current = [];
    };
  }, []);

  // Update main series, volume, indicators, and price scale mode whenever data/options change
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const prevLogicalRange = preserveReplayViewRef.current ? chart.timeScale().getVisibleLogicalRange() : null;
    const prevLen = lastRenderedLenRef.current;

    // Remove previous main/volume/overlay series cleanly
    if (mainSeriesRef.current) {
      chart.removeSeries(mainSeriesRef.current);
      mainSeriesRef.current = null;
    }
    if (volumeSeriesRef.current) {
      chart.removeSeries(volumeSeriesRef.current);
      volumeSeriesRef.current = null;
    }
    for (const s of overlaySeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    overlaySeriesRef.current = [];

    chart.priceScale('right').applyOptions({
      scaleMargins: { top: 0.09, bottom: indicators.volume ? 0.25 : 0.06 },
    });

    const activePineBarColors = new Map<number, string>();
    for (const sc of pineScripts) {
      if (!sc.visible) continue;
      const comp = compiledPineMap[sc.id];
      if (!comp || !comp.ok || !comp.barColors || comp.barColors.length === 0) continue;
      for (const bc of comp.barColors) {
        activePineBarColors.set(bc.time, bc.color);
      }
    }

    let mainSeries: ISeriesApi<any>;
    if (chartType === 'candlestick') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#089981',
        downColor: '#F23645',
        borderVisible: false,
        wickUpColor: '#089981',
        wickDownColor: '#F23645',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.setData(
        chartCandles.map((c) => {
          const override = activePineBarColors.get(c.time);
          return {
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            ...(override ? { color: override, wickColor: override, borderColor: override } : {}),
          };
        })
      );
    } else if (chartType === 'hollow') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: 'transparent',
        downColor: '#F23645',
        borderVisible: true,
        borderUpColor: '#089981',
        borderDownColor: '#F23645',
        wickUpColor: '#089981',
        wickDownColor: '#F23645',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.setData(
        chartCandles.map((c) => {
          const override = activePineBarColors.get(c.time);
          return {
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            ...(override ? { color: override, wickColor: override, borderColor: override } : {}),
          };
        })
      );
    } else if (chartType === 'bar') {
      mainSeries = chart.addSeries(BarSeries, {
        upColor: '#089981',
        downColor: '#F23645',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.setData(
        chartCandles.map((c) => {
          const override = activePineBarColors.get(c.time);
          return {
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            ...(override ? { color: override } : {}),
          };
        })
      );
    } else if (chartType === 'line') {
      mainSeries = chart.addSeries(LineSeries, {
        color: '#2962FF',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.setData(chartCandles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    } else {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#2962FF',
        topColor: 'rgba(41,98,255,0.28)',
        bottomColor: 'rgba(41,98,255,0.02)',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      mainSeries.setData(chartCandles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    }
    mainSeriesRef.current = mainSeries;

    if (indicators.volume && chartCandles.length > 0) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.72, bottom: 0 } });
      vol.setData(
        chartCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(8,153,129,0.52)' : 'rgba(242,54,69,0.52)',
        }))
      );
      volumeSeriesRef.current = vol;
    }

    const addLineOverlay = (pts: Array<{ time: number; value: number }>, color: string, lineWidth = 1.5, lineStyle = 0) => {
      if (pts.length === 0) return;
      const s = chart.addSeries(LineSeries, {
        color,
        lineWidth: lineWidth as 1 | 2 | 3 | 4,
        lineStyle: lineStyle as 0 | 1 | 2 | 3 | 4,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      overlaySeriesRef.current.push(s);
    };

    if (indicators.ema9) addLineOverlay(calcEma(chartCandles, 9), '#22D3EE', 1.4);
    if (indicators.ema20) addLineOverlay(calcEma(chartCandles, 20), '#F59E0B', 1.6);
    if (indicators.ema50) addLineOverlay(calcEma(chartCandles, 50), '#3B82F6', 1.8);
    if (indicators.ema200) addLineOverlay(calcEma(chartCandles, 200), '#A855F7', 2);
    if (indicators.sma20) addLineOverlay(calcSma(chartCandles, 20), '#FDE047', 1.5, 2);
    if (indicators.sma50) addLineOverlay(calcSma(chartCandles, 50), '#60A5FA', 1.7, 2);
    if (indicators.sma200) addLineOverlay(calcSma(chartCandles, 200), '#F472B6', 2, 2);
    if (indicators.vwap) addLineOverlay(calcVwap(chartCandles, parsedTimeframe.isIntraday), '#06B6D4', 1.6, 1);
    if (indicators.bb) {
      const bb = calcBollinger(chartCandles, 20, 2);
      addLineOverlay(bb.upper, 'rgba(148,163,184,0.65)', 1, 2);
      addLineOverlay(bb.middle, 'rgba(148,163,184,0.5)', 1, 3);
      addLineOverlay(bb.lower, 'rgba(148,163,184,0.65)', 1, 2);
    }
    if (indicators.supertrend) {
      const st = calcSupertrend(chartCandles, 10, 3);
      const stSeries = chart.addSeries(LineSeries, {
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      stSeries.setData(
        st.full.map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
          color: p.dir === 1 ? '#089981' : '#F23645',
        }))
      );
      overlaySeriesRef.current.push(stSeries);
    }

    // Render visible overlay=true custom Pine Script indicators directly on main chart
    for (const sc of pineScripts) {
      if (!sc.visible) continue;
      const comp = compiledPineMap[sc.id];
      if (!comp || !comp.ok || !comp.overlay) continue;
      for (const p of comp.plots) {
        if (p.points.length === 0) continue;
        if (p.style === 'histogram' || p.style === 'columns') {
          const hs = chart.addSeries(HistogramSeries, {
            priceLineVisible: false,
            lastValueVisible: false,
          });
          hs.setData(p.points.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value, color: pt.color || p.color })));
          overlaySeriesRef.current.push(hs);
        } else if (p.style === 'area') {
          const as = chart.addSeries(AreaSeries, {
            lineColor: p.color,
            topColor: colorWithAlpha(p.color, 0.22),
            bottomColor: colorWithAlpha(p.color, 0.02),
            lineWidth: p.lineWidth,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          as.setData(p.points.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value })));
          overlaySeriesRef.current.push(as);
        } else if (p.style === 'circles') {
          const ls = chart.addSeries(LineSeries, {
            color: p.color,
            lineVisible: false,
            pointMarkersVisible: true,
            pointMarkersRadius: Math.max(2, p.lineWidth + 1),
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: true,
          });
          ls.setData(
            p.points.map((pt) => ({
              time: pt.time as UTCTimestamp,
              value: pt.value,
              ...(pt.color ? { color: pt.color } : {}),
            }))
          );
          overlaySeriesRef.current.push(ls);
        } else {
          const ls = chart.addSeries(LineSeries, {
            color: p.color,
            lineWidth: p.lineWidth,
            lineType: p.style === 'stepline' ? 1 : 0,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          ls.setData(
            p.points.map((pt) => ({
              time: pt.time as UTCTimestamp,
              value: pt.value,
              ...(pt.color ? { color: pt.color } : {}),
            }))
          );
          overlaySeriesRef.current.push(ls);
        }
      }
      for (const hl of comp.hlines) {
        mainSeries.createPriceLine({
          price: hl.price,
          color: hl.color,
          lineWidth: 1,
          lineStyle: hl.lineStyle === 'solid' ? 0 : hl.lineStyle === 'dotted' ? 1 : 2,
          axisLabelVisible: true,
          title: hl.title,
        });
      }
    }

    if (chartCandles.length > 0) {
      if (preserveReplayViewRef.current && prevLogicalRange) {
        const span = Math.max(10, prevLogicalRange.to - prevLogicalRange.from);
        const delta = chartCandles.length - prevLen;
        const wasNearHead = prevLogicalRange.to >= prevLen - 2 && prevLogicalRange.to <= prevLen + Math.max(20, span * 0.4);
        if (delta > 0 && wasNearHead) {
          chart.timeScale().setVisibleLogicalRange({
            from: prevLogicalRange.from + delta,
            to: prevLogicalRange.to + delta,
          });
        } else if (delta < 0 && prevLogicalRange.to > chartCandles.length + span * 0.6) {
          chart.timeScale().setVisibleLogicalRange({
            from: Math.max(0, chartCandles.length - span + 8),
            to: chartCandles.length + 8,
          });
        } else {
          chart.timeScale().setVisibleLogicalRange(prevLogicalRange);
        }
        preserveReplayViewRef.current = false;
      } else {
        const showCount = Math.min(chartCandles.length, 110);
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, chartCandles.length - showCount),
          to: chartCandles.length + 8,
        });
      }
    }
    lastRenderedLenRef.current = chartCandles.length;
    setChartRev((n) => n + 1);
  }, [chartCandles, chartType, indicators, parsedTimeframe.isIntraday, pineScripts, compiledPineMap]);

  // RSI Sub-pane
  useEffect(() => {
    const el = rsiContainerRef.current;
    if (!indicators.rsi || !el || chartCandles.length === 0) {
      if (rsiChartRef.current) {
        rsiChartRef.current.remove();
        rsiChartRef.current = null;
      }
      return;
    }
    const c = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: '#0f0f0f' }, textColor: '#9598a1', fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255, 255, 255, 0.055)' }, horzLines: { color: 'rgba(255, 255, 255, 0.055)' } },
      rightPriceScale: { borderColor: '#262626' },
      timeScale: { borderColor: '#262626', visible: !indicators.macd },
      height: 110,
    });
    const s = c.addSeries(LineSeries, { color: '#A855F7', lineWidth: 2 });
    s.setData(calcRsi(chartCandles, 14).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    s.createPriceLine({ price: 70, color: 'rgba(242,54,69,0.5)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    s.createPriceLine({ price: 30, color: 'rgba(8,153,129,0.5)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    c.timeScale().fitContent();
    rsiChartRef.current = c;

    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) c.applyOptions({ width: r.width });
    });
    ro.observe(el);

    const syncMain = () => {
      const lr = chartRef.current?.timeScale().getVisibleLogicalRange();
      if (lr) c.timeScale().setVisibleLogicalRange(lr);
    };
    chartRef.current?.timeScale().subscribeVisibleLogicalRangeChange(syncMain);
    syncMain();

    return () => {
      ro.disconnect();
      chartRef.current?.timeScale().unsubscribeVisibleLogicalRangeChange(syncMain);
      c.remove();
      rsiChartRef.current = null;
    };
  }, [indicators.rsi, indicators.macd, chartCandles]);

  // MACD Sub-pane
  useEffect(() => {
    const el = macdContainerRef.current;
    if (!indicators.macd || !el || chartCandles.length === 0) {
      if (macdChartRef.current) {
        macdChartRef.current.remove();
        macdChartRef.current = null;
      }
      return;
    }
    const c = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: '#0f0f0f' }, textColor: '#9598a1', fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255, 255, 255, 0.055)' }, horzLines: { color: 'rgba(255, 255, 255, 0.055)' } },
      rightPriceScale: { borderColor: '#262626' },
      timeScale: { borderColor: '#262626', visible: true },
      height: 115,
    });
    const mData = calcMacd(chartCandles, 12, 26, 9);
    const hist = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
    hist.setData(mData.histogram.map((p) => ({ time: p.time as UTCTimestamp, value: p.value, color: p.color })));
    const mLine = c.addSeries(LineSeries, { color: '#2962FF', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    mLine.setData(mData.macd.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    const sLine = c.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    sLine.setData(mData.signal.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    c.timeScale().fitContent();
    macdChartRef.current = c;

    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) c.applyOptions({ width: r.width });
    });
    ro.observe(el);

    const syncMain = () => {
      const lr = chartRef.current?.timeScale().getVisibleLogicalRange();
      if (lr) c.timeScale().setVisibleLogicalRange(lr);
    };
    chartRef.current?.timeScale().subscribeVisibleLogicalRangeChange(syncMain);
    syncMain();

    return () => {
      ro.disconnect();
      chartRef.current?.timeScale().unsubscribeVisibleLogicalRangeChange(syncMain);
      c.remove();
      macdChartRef.current = null;
    };
  }, [indicators.macd, chartCandles]);

  // Coordinate mapper for SVG overlay (continuous interpolation between bars + extrapolation both sides)
  const mapper = useMemo<CoordMapper>(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const arr = candlesRef.current;
    const barStep = arr.length >= 2 ? Math.max(60, arr[arr.length - 1].time - arr[arr.length - 2].time) : 86400;

    return {
      width: dims.width,
      height: dims.height,
      plotWidth: dims.plotWidth,
      timeToX: (time: number) => {
        if (!chart || arr.length === 0) return null;
        const ts = chart.timeScale();
        const direct = ts.timeToCoordinate(time as UTCTimestamp);
        if (direct !== null && Number.isFinite(direct)) return direct;

        const n = arr.length;
        // Extrapolate smoothly past the rightmost candle into blank future space
        if (time > arr[n - 1].time) {
          const lastX = ts.logicalToCoordinate((n - 1) as any);
          const prevX = n >= 2 ? ts.logicalToCoordinate((n - 2) as any) : null;
          const step = n >= 2 ? Math.max(60, arr[n - 1].time - arr[n - 2].time) : barStep;
          const pxPerBar = lastX !== null && prevX !== null && lastX > prevX ? lastX - prevX : 8;
          if (lastX !== null) {
            return lastX + ((time - arr[n - 1].time) / step) * pxPerBar;
          }
        }
        // Extrapolate smoothly before the leftmost candle into blank past space
        if (time < arr[0].time) {
          const firstX = ts.logicalToCoordinate(0 as any);
          const nextX = n >= 2 ? ts.logicalToCoordinate(1 as any) : null;
          const step = n >= 2 ? Math.max(60, arr[1].time - arr[0].time) : barStep;
          const pxPerBar = firstX !== null && nextX !== null && nextX > firstX ? nextX - firstX : 8;
          if (firstX !== null) {
            return firstX - ((arr[0].time - time) / step) * pxPerBar;
          }
        }
        // Binary search to linearly interpolate smoothly between surrounding bars
        let lo = 0;
        let hi = n - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (arr[mid].time <= time) lo = mid;
          else hi = mid;
        }
        const t0 = arr[lo].time;
        const t1 = arr[hi].time;
        const frac = t1 > t0 ? (time - t0) / (t1 - t0) : 0;
        const coord = ts.logicalToCoordinate((lo + frac) as any);
        if (coord !== null && Number.isFinite(coord)) return coord;
        const x0 = ts.logicalToCoordinate(lo as any);
        const x1 = ts.logicalToCoordinate(hi as any);
        if (x0 !== null && x1 !== null) return x0 + (x1 - x0) * frac;
        return null;
      },
      priceToY: (price: number) => {
        if (!series || !Number.isFinite(price)) return null;
        const y = series.priceToCoordinate(price);
        return y !== null && Number.isFinite(y) ? y : null;
      },
    };
  }, [dims, chartRev, candles]);

  // Convert mouse event coords inside chart container to exact free-floating { time, price }
  const clientToChartPoint = useCallback(
    (clientX: number, clientY: number, snap = false): ChartPoint | null => {
      const container = mainContainerRef.current;
      const chart = chartRef.current;
      const series = mainSeriesRef.current;
      if (!container || !chart || !series) return null;
      const rect = container.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const price = series.coordinateToPrice(y);
      if (price === null || !Number.isFinite(price)) return null;

      const arr = candlesRef.current;
      const ts = chart.timeScale();
      let time: number | null = null;

      if (arr.length >= 2) {
        const logical = ts.coordinateToLogical(x);
        if (logical !== null && Number.isFinite(logical)) {
          const n = arr.length;
          if (logical <= 0) {
            const step = Math.max(60, arr[1].time - arr[0].time);
            time = arr[0].time + logical * step;
          } else if (logical >= n - 1) {
            const step = Math.max(60, arr[n - 1].time - arr[n - 2].time);
            time = arr[n - 1].time + (logical - (n - 1)) * step;
          } else {
            const i0 = Math.floor(logical);
            const i1 = Math.min(n - 1, i0 + 1);
            const frac = logical - i0;
            time = arr[i0].time + (arr[i1].time - arr[i0].time) * frac;
          }
        }
      }
      if (time === null || !Number.isFinite(time)) {
        const tRaw = ts.coordinateToTime(x);
        time = tRaw !== null ? Number(tRaw) : arr.length > 0 ? arr[arr.length - 1].time : null;
      }
      if (time === null || !Number.isFinite(time)) return null;
      const pt = { time, price: Number(price) };
      // Only snap to candle OHLC when Magnet Mode is explicitly turned ON
      return snap && magnetEnabled ? snapPointToCandle(pt, arr, true) : pt;
    },
    [magnetEnabled]
  );

  // Helper to resolve the nearest candle bar index + x coordinate for Bar Replay selection curtain
  const resolveReplayBarAtClientX = useCallback(
    (clientX: number): { index: number; x: number; time: number } | null => {
      const chart = chartRef.current;
      const el = mainContainerRef.current;
      if (!chart || !el || candles.length === 0) return null;
      const rect = el.getBoundingClientRect();
      const rawX = clientX - rect.left;
      const clampedX = Math.max(0, Math.min(dims.plotWidth || rect.width, rawX));
      const logical = chart.timeScale().coordinateToLogical(clampedX);
      if (logical === null || !Number.isFinite(logical)) return null;
      const idx = Math.max(0, Math.min(candles.length - 1, Math.round(logical)));
      const bar = candles[idx];
      const barX = chart.timeScale().timeToCoordinate(bar.time as UTCTimestamp);
      return { index: idx, x: barX ?? clampedX, time: bar.time };
    },
    [candles, dims.plotWidth]
  );

  // Helper to resolve nearest candle bar inside currently visible chartCandles for AI Range selector
  const resolveAiRangeTimeAtClientX = useCallback(
    (clientX: number): number | null => {
      const chart = chartRef.current;
      const el = mainContainerRef.current;
      const arr = candlesRef.current;
      if (!chart || !el || arr.length === 0) return null;
      const rect = el.getBoundingClientRect();
      const rawX = clientX - rect.left;
      const plotW = dims.plotWidth || rect.width;
      const clampedX = Math.max(0, Math.min(plotW, rawX));
      const logical = chart.timeScale().coordinateToLogical(clampedX);
      if (logical === null || !Number.isFinite(logical)) return null;
      const idx = Math.max(0, Math.min(arr.length - 1, Math.round(logical)));
      return arr[idx].time;
    },
    [dims.plotWidth]
  );

  const startAiRangeEdgeDrag = useCallback(
    (edge: 'left' | 'right', e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const onMove = (ev: MouseEvent) => {
        const t = resolveAiRangeTimeAtClientX(ev.clientX);
        if (t === null) return;
        setAiRange((prev) => {
          if (!prev) return prev;
          const nextA = edge === 'left' ? t : prev.fromTime;
          const nextB = edge === 'right' ? t : prev.toTime;
          return { fromTime: Math.min(nextA, nextB), toTime: Math.max(nextA, nextB) };
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [resolveAiRangeTimeAtClientX]
  );

  // Compute authentic ordinary-least-squares regression line and std deviation from real candles
  const computeRegression = useCallback((p1: ChartPoint, p2: ChartPoint) => {
    const tMin = Math.min(p1.time, p2.time);
    const tMax = Math.max(p1.time, p2.time);
    const slice = candlesRef.current.filter((c) => c.time >= tMin && c.time <= tMax);
    if (slice.length < 3) {
      return { midStart: p1.price, midEnd: p2.price, stdDev: Math.max(Math.abs(p2.price - p1.price) * 0.2, 0.5) };
    }
    const n = slice.length;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i++) {
      const y = slice[i].close;
      sumX += i;
      sumY += y;
      sumXY += i * y;
      sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX || 1;
    const slope = (n * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / n;
    let sqErr = 0;
    for (let i = 0; i < n; i++) {
      const pred = intercept + slope * i;
      const err = slice[i].close - pred;
      sqErr += err * err;
    }
    const stdDev = Math.sqrt(sqErr / n);
    const startVal = intercept;
    const endVal = intercept + slope * (n - 1);
    return p1.time <= p2.time
      ? { midStart: startVal, midEnd: endVal, stdDev }
      : { midStart: endVal, midEnd: startVal, stdDev };
  }, []);

  const selectDrawingTool = useCallback((tool: ChartDrawingTool) => {
    setActiveTool(tool);
    setDraftStart(null);
    setDraftPoints([]);
    setDraftCurrent(null);
    freehandPointsRef.current = null;
    setFreehandPreview(null);
    setOpenCategoryMenu(null);
    const cat = findCategoryForTool(tool);
    if (cat) {
      setLastToolByCat((prev) => ({ ...prev, [cat]: tool }));
    }
  }, []);

  // Pause chart click-drag panning while sketching freehand brush/highlighter strokes or selecting AI Range
  useEffect(() => {
    const pausePan = activeTool === 'brush' || activeTool === 'highlighter' || aiRangeMode;
    chartRef.current?.applyOptions({
      handleScroll: { pressedMouseMove: !pausePan },
    });
  }, [activeTool, aiRangeMode]);

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (replayModeRef.current === 'selecting') return;
    if (aiRangeModeRef.current && e.button === 0) {
      const t = resolveAiRangeTimeAtClientX(e.clientX);
      if (t !== null) {
        e.preventDefault();
        e.stopPropagation();
        if (aiRangeDraftStartRef.current === null) {
          aiRangeDragStartedRef.current = { startTime: t, startClientX: e.clientX, moved: false };
          setAiRangeHoverTime(t);
        }
      }
      return;
    }
    if (activeTool === 'brush' || activeTool === 'highlighter') {
      const pt = clientToChartPoint(e.clientX, e.clientY, false);
      if (!pt) return;
      e.preventDefault();
      e.stopPropagation();
      freehandPointsRef.current = [pt];
      setFreehandPreview([pt]);
    }
  };

  // Interactive drawing creation handlers (supports 1-click, 2-click, 3..7-click patterns, polyline, freehand, modals)
  const handleCanvasClick = (e: React.MouseEvent) => {
    if (openCategoryMenu) setOpenCategoryMenu(null);
    if (aiRangeSkipClickRef.current) {
      aiRangeSkipClickRef.current = false;
      return;
    }
    if (aiRangeModeRef.current) {
      const t = resolveAiRangeTimeAtClientX(e.clientX);
      if (t !== null) {
        if (aiRangeDraftStartRef.current === null) {
          setAiRangeDraftStart(t);
          setAiRangeHoverTime(t);
        } else {
          const fromTime = Math.min(aiRangeDraftStartRef.current, t);
          const toTime = Math.max(aiRangeDraftStartRef.current, t);
          setAiRange({ fromTime, toTime });
          setAiRangeDraftStart(null);
          setAiRangeHoverTime(null);
          setAiRangeMode(false);
        }
      }
      return;
    }
    if (replayModeRef.current === 'selecting') {
      const hit = resolveReplayBarAtClientX(e.clientX);
      if (hit) {
        preserveReplayViewRef.current = true;
        setReplayIndex(hit.index);
        setReplayMode('active');
        setReplayPlaying(false);
        setReplayHover(null);
        setHoverCandle(null);
      }
      return;
    }
    if (activeTool === 'cursor' || activeTool === 'eraser') {
      setSelectedId(null);
      return;
    }
    if (activeTool === 'brush' || activeTool === 'highlighter') {
      return;
    }
    const def = getToolDef(activeTool);
    const snapAllowed = activeTool !== 'text' && activeTool !== 'callout' && activeTool !== 'anchored_note';
    const pt = clientToChartPoint(e.clientX, e.clientY, snapAllowed);
    if (!pt) return;

    const arr = candlesRef.current;
    const barStep = arr.length >= 2 ? Math.max(60, arr[arr.length - 1].time - arr[arr.length - 2].time) : 86400;
    const defaultColor = def?.defaultColor || '#2962FF';

    // 1-click tools
    if (activeTool === 'horizontal_line') {
      const created: ChartDrawing = { id: uid('hline'), type: 'horizontal_line', price: pt.price, color: defaultColor, lineStyle: 'solid', lineWidth: 1.7, createdBy: 'user' };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }
    if (activeTool === 'horizontal_ray') {
      const created: ChartDrawing = { id: uid('hray'), type: 'horizontal_ray', time: pt.time, price: pt.price, color: defaultColor, lineStyle: 'solid', lineWidth: 1.7, createdBy: 'user' };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }
    if (activeTool === 'vertical_line') {
      const created: ChartDrawing = { id: uid('vline'), type: 'vertical_line', time: pt.time, color: defaultColor, lineStyle: 'dashed', lineWidth: 1.5, createdBy: 'user' };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }
    if (activeTool === 'cross_line') {
      const created: ChartDrawing = { id: uid('xline'), type: 'cross_line', time: pt.time, price: pt.price, color: defaultColor, lineStyle: 'dashed', lineWidth: 1.4, createdBy: 'user' };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }
    if (activeTool === 'price_label') {
      const created: ChartDrawing = { id: uid('plbl'), type: 'price_label', time: pt.time, price: pt.price, text: fmtChartPrice(pt.price), color: defaultColor, createdBy: 'user' };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }
    if (activeTool === 'position_long' || activeTool === 'position_short') {
      const isLong = activeTool === 'position_long';
      const stepPrice = Math.max(pt.price * 0.03, 0.5);
      const sl = isLong ? pt.price - stepPrice : pt.price + stepPrice;
      const tp = isLong ? pt.price + stepPrice * 2 : pt.price - stepPrice * 2;
      const newPos: ChartDrawing = {
        id: uid('pos'),
        type: activeTool,
        entryTime: pt.time,
        endTime: pt.time + barStep * 14,
        entryPrice: pt.price,
        stopLoss: Math.max(0.01, sl),
        takeProfit: Math.max(0.01, tp),
        color: isLong ? '#089981' : '#F23645',
        createdBy: 'user',
      };
      pushDrawingsWithUndo([...drawingsRef.current, newPos]);
      setSelectedId(newPos.id);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }

    // Modal annotation tools
    if (activeTool === 'text' || activeTool === 'marker' || activeTool === 'callout' || activeTool === 'flag' || activeTool === 'anchored_note') {
      setTextModal({ point: pt, mode: activeTool });
      setTextInputVal(activeTool === 'marker' ? 'Reversal' : activeTool === 'flag' ? 'Flag' : '');
      return;
    }

    // Multi-point / Polyline / Pattern tools
    if (def?.clicks === 'multi') {
      setDraftPoints((prev) => [...prev, pt]);
      setDraftStart(draftStart ?? pt);
      setDraftCurrent(pt);
      return;
    }
    if (typeof def?.clicks === 'number' && def.clicks >= 3) {
      const nextPts = [...draftPoints, pt];
      if (nextPts.length < def.clicks) {
        setDraftPoints(nextPts);
        setDraftStart(nextPts[0]);
        setDraftCurrent(pt);
        return;
      }
      let created: ChartDrawing;
      if (
        activeTool === 'fib_extension' ||
        activeTool === 'pitchfork' ||
        activeTool === 'triangle' ||
        activeTool === 'curve' ||
        activeTool === 'arc' ||
        activeTool === 'rotated_rect' ||
        activeTool === 'disjoint_channel'
      ) {
        created = {
          id: uid(activeTool),
          type: activeTool,
          p1: nextPts[0],
          p2: nextPts[1],
          p3: nextPts[2],
          color: defaultColor,
          lineWidth: 1.7,
          createdBy: 'user',
        };
      } else {
        created = {
          id: uid(activeTool),
          type: activeTool as
            | 'xabcd'
            | 'abcd'
            | 'head_shoulders'
            | 'elliott_impulse'
            | 'elliott_correction'
            | 'triangle_pattern',
          points: nextPts,
          color: defaultColor,
          lineWidth: 1.7,
          createdBy: 'user',
        };
      }
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      setDraftPoints([]);
      setDraftStart(null);
      setDraftCurrent(null);
      if (!stayInDrawingMode) setActiveTool('cursor');
      return;
    }

    // Two-click tools
    if (!draftStart) {
      setDraftStart(pt);
      setDraftCurrent(pt);
    } else {
      let created: ChartDrawing;
      if (
        activeTool === 'trendline' ||
        activeTool === 'ray' ||
        activeTool === 'extended_line' ||
        activeTool === 'info_line' ||
        activeTool === 'trend_angle' ||
        activeTool === 'arrow_marker' ||
        activeTool === 'double_arrow' ||
        activeTool === 'forecast'
      ) {
        created = {
          id: uid('tl'),
          type: activeTool,
          p1: draftStart,
          p2: pt,
          color: defaultColor,
          lineWidth: 1.8,
          extendRight: activeTool === 'ray' || activeTool === 'extended_line',
          createdBy: 'user',
        };
      } else if (activeTool === 'channel' || activeTool === 'flat_top_bottom' || activeTool === 'fib_channel') {
        created = {
          id: uid('ch'),
          type: activeTool,
          p1: draftStart,
          p2: pt,
          offsetPrice: Math.max(pt.price * 0.035, 0.5),
          color: defaultColor,
          createdBy: 'user',
        };
      } else if (activeTool === 'regression_trend') {
        const reg = computeRegression(draftStart, pt);
        created = {
          id: uid('reg'),
          type: 'regression_trend',
          p1: draftStart,
          p2: pt,
          midStart: reg.midStart,
          midEnd: reg.midEnd,
          stdDev: reg.stdDev,
          color: defaultColor,
          createdBy: 'user',
        };
      } else if (activeTool === 'cyclic_lines') {
        created = { id: uid('cyc'), type: 'cyclic_lines', p1: draftStart, p2: pt, color: defaultColor, createdBy: 'user' };
      } else if (
        activeTool === 'zone' ||
        activeTool === 'ellipse' ||
        activeTool === 'gann_box' ||
        activeTool === 'price_range' ||
        activeTool === 'date_range' ||
        activeTool === 'date_price_range' ||
        activeTool === 'ruler'
      ) {
        created = {
          id: uid(activeTool),
          type: activeTool,
          p1: draftStart,
          p2: pt,
          color: defaultColor,
          createdBy: 'user',
        };
      } else {
        created = {
          id: uid('fib'),
          type: activeTool === 'fib_time_zone' || activeTool === 'fib_fan' ? activeTool : 'fib',
          p1: draftStart,
          p2: pt,
          color: defaultColor,
          createdBy: 'user',
        };
      }
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      setDraftStart(null);
      setDraftPoints([]);
      setDraftCurrent(null);
      if (!stayInDrawingMode) setActiveTool('cursor');
    }
  };

  const handleCanvasDoubleClick = () => {
    if (activeTool === 'polyline' && draftPoints.length >= 2) {
      const created: ChartDrawing = {
        id: uid('poly'),
        type: 'polyline',
        points: draftPoints,
        color: '#F59E0B',
        lineWidth: 1.8,
        createdBy: 'user',
      };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      setDraftPoints([]);
      setDraftStart(null);
      setDraftCurrent(null);
      if (!stayInDrawingMode) setActiveTool('cursor');
    }
  };

  const applyHandleDragAtClient = useCallback(
    (clientX: number, clientY: number) => {
      const drag = dragRef.current;
      if (!drag) return;
      const snapToCandle =
        drag.handle === 'p1' || drag.handle === 'p2' || drag.handle === 'p3' || drag.handle === 'pt';
      const pt = clientToChartPoint(clientX, clientY, snapToCandle);
      if (!pt) return;

      setDrawings((prev) =>
        prev.map((d) => {
          if (d.id !== drag.drawingId || d.locked || allLocked) return d;
          if (d.type === 'horizontal_line' && drag.handle === 'line') {
            return { ...d, price: pt.price };
          }
          if (d.type === 'vertical_line' && drag.handle === 'pos') {
            return { ...d, time: pt.time };
          }
          if ((d.type === 'horizontal_ray' || d.type === 'cross_line') && drag.handle === 'pos') {
            return { ...d, time: pt.time, price: pt.price };
          }
          if (
            (d.type === 'trendline' ||
              d.type === 'ray' ||
              d.type === 'extended_line' ||
              d.type === 'info_line' ||
              d.type === 'trend_angle' ||
              d.type === 'arrow_marker' ||
              d.type === 'double_arrow' ||
              d.type === 'forecast' ||
              d.type === 'zone' ||
              d.type === 'ellipse' ||
              d.type === 'gann_box' ||
              d.type === 'price_range' ||
              d.type === 'date_range' ||
              d.type === 'date_price_range' ||
              d.type === 'ruler' ||
              d.type === 'fib' ||
              d.type === 'fib_time_zone' ||
              d.type === 'fib_fan' ||
              d.type === 'cyclic_lines') &&
            (drag.handle === 'p1' || drag.handle === 'p2')
          ) {
            return { ...d, [drag.handle]: pt };
          }
          if (d.type === 'regression_trend' && (drag.handle === 'p1' || drag.handle === 'p2')) {
            const np1 = drag.handle === 'p1' ? pt : d.p1;
            const np2 = drag.handle === 'p2' ? pt : d.p2;
            const reg = computeRegression(np1, np2);
            return { ...d, p1: np1, p2: np2, ...reg };
          }
          if (d.type === 'channel' || d.type === 'flat_top_bottom' || d.type === 'fib_channel') {
            if (drag.handle === 'p1' || drag.handle === 'p2') return { ...d, [drag.handle]: pt };
            if (drag.handle === 'offset') {
              const midBase = (d.p1.price + d.p2.price) / 2;
              return { ...d, offsetPrice: pt.price - midBase };
            }
          }
          if (
            (d.type === 'fib_extension' ||
              d.type === 'pitchfork' ||
              d.type === 'triangle' ||
              d.type === 'curve' ||
              d.type === 'arc' ||
              d.type === 'rotated_rect' ||
              d.type === 'disjoint_channel') &&
            (drag.handle === 'p1' || drag.handle === 'p2' || drag.handle === 'p3')
          ) {
            return { ...d, [drag.handle]: pt };
          }
          if (
            (d.type === 'polyline' ||
              d.type === 'xabcd' ||
              d.type === 'abcd' ||
              d.type === 'head_shoulders' ||
              d.type === 'elliott_impulse' ||
              d.type === 'elliott_correction' ||
              d.type === 'triangle_pattern') &&
            drag.handle === 'pt' &&
            drag.ptIndex !== undefined
          ) {
            const nextPts = [...d.points];
            nextPts[drag.ptIndex] = pt;
            return { ...d, points: nextPts };
          }
          if (d.type === 'position_long' || d.type === 'position_short') {
            const isLong = d.type === 'position_long';
            const tick = d.entryPrice < 1 ? 0.0001 : 0.01;
            if (drag.handle === 'entry') {
              const nextEntry = Math.max(tick, pt.price);
              const nextTime = Math.min(pt.time, d.endTime - 60);
              return { ...d, entryPrice: nextEntry, entryTime: nextTime };
            }
            if (drag.handle === 'sl') {
              const clamped = isLong
                ? Math.max(tick, Math.min(d.entryPrice - tick, pt.price))
                : Math.max(d.entryPrice + tick, pt.price);
              return { ...d, stopLoss: clamped };
            }
            if (drag.handle === 'tp') {
              const clamped = isLong
                ? Math.max(d.entryPrice + tick, pt.price)
                : Math.max(tick, Math.min(d.entryPrice - tick, pt.price));
              return { ...d, takeProfit: clamped };
            }
            if (drag.handle === 'endTime') {
              return { ...d, endTime: Math.max(d.entryTime + 60, pt.time) };
            }
          }
          if (
            (d.type === 'text' ||
              d.type === 'callout' ||
              d.type === 'price_label' ||
              d.type === 'flag' ||
              d.type === 'anchored_note') &&
            drag.handle === 'pos'
          ) {
            return { ...d, time: pt.time, price: pt.price };
          }
          return d;
        })
      );
    },
    [allLocked, clientToChartPoint, computeRegression]
  );

  const stopHandleDragRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      stopHandleDragRef.current?.();
    };
  }, []);

  const startHandleDrag = useCallback(
    (payload: HandleDragPayload) => {
      if (payload.drawingId.startsWith('pine-')) return;
      stopHandleDragRef.current?.();
      setUndoStack((prev) => [...prev.slice(-24), drawingsRef.current]);
      dragRef.current = payload;
      chartRef.current?.applyOptions({ handleScroll: { pressedMouseMove: false } });

      const onWinMove = (ev: MouseEvent) => {
        applyHandleDragAtClient(ev.clientX, ev.clientY);
      };
      const onWinUp = () => {
        dragRef.current = null;
        chartRef.current?.applyOptions({
          handleScroll: { pressedMouseMove: activeTool !== 'brush' && activeTool !== 'highlighter' },
        });
        window.removeEventListener('mousemove', onWinMove);
        window.removeEventListener('mouseup', onWinUp);
        stopHandleDragRef.current = null;
      };
      stopHandleDragRef.current = onWinUp;
      window.addEventListener('mousemove', onWinMove);
      window.addEventListener('mouseup', onWinUp);
    },
    [activeTool, applyHandleDragAtClient]
  );

  const handleMouseMove = (e: React.MouseEvent) => {
    if (aiRangeModeRef.current) {
      const t = resolveAiRangeTimeAtClientX(e.clientX);
      if (t !== null) {
        setAiRangeHoverTime(t);
        if (aiRangeDragStartedRef.current && Math.abs(e.clientX - aiRangeDragStartedRef.current.startClientX) > 6) {
          aiRangeDragStartedRef.current.moved = true;
        }
      }
      return;
    }
    if (replayModeRef.current === 'selecting') {
      const hit = resolveReplayBarAtClientX(e.clientX);
      setReplayHover(hit);
      return;
    }
    if (freehandPointsRef.current) {
      const pt = clientToChartPoint(e.clientX, e.clientY, false);
      if (pt) {
        const arr = freehandPointsRef.current;
        const prev = arr[arr.length - 1];
        if (!prev || Math.abs(pt.time - prev.time) > 0 || Math.abs(pt.price - prev.price) > 0) {
          arr.push(pt);
          setFreehandPreview([...arr]);
        }
      }
      return;
    }
    if (draftStart || draftPoints.length > 0) {
      const pt = clientToChartPoint(e.clientX, e.clientY, true);
      if (pt) setDraftCurrent(pt);
      return;
    }
    if (!dragRef.current) {
      if (e.buttons === 1) {
        setChartRev((n) => n + 1);
      }
      return;
    }
    applyHandleDragAtClient(e.clientX, e.clientY);
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    if (aiRangeModeRef.current && aiRangeDragStartedRef.current) {
      const dragInfo = aiRangeDragStartedRef.current;
      aiRangeDragStartedRef.current = null;
      if (dragInfo.moved) {
        const endTime = resolveAiRangeTimeAtClientX(e.clientX) ?? aiRangeHoverTime ?? dragInfo.startTime;
        const fromTime = Math.min(dragInfo.startTime, endTime);
        const toTime = Math.max(dragInfo.startTime, endTime);
        if (toTime > fromTime) {
          setAiRange({ fromTime, toTime });
          setAiRangeDraftStart(null);
          setAiRangeHoverTime(null);
          setAiRangeMode(false);
          aiRangeSkipClickRef.current = true;
        }
      }
      return;
    }
    if (freehandPointsRef.current && freehandPointsRef.current.length >= 2) {
      const def = getToolDef(activeTool);
      const isHL = activeTool === 'highlighter';
      const created: ChartDrawing = {
        id: uid(isHL ? 'hl' : 'br'),
        type: isHL ? 'highlighter' : 'brush',
        points: freehandPointsRef.current,
        color: def?.defaultColor || (isHL ? '#FDE047' : '#2962FF'),
        lineWidth: isHL ? 14 : 2.5,
        createdBy: 'user',
      };
      pushDrawingsWithUndo([...drawingsRef.current, created]);
      setSelectedId(created.id);
      freehandPointsRef.current = null;
      setFreehandPreview(null);
      return;
    }
    freehandPointsRef.current = null;
    setFreehandPreview(null);
    if (dragRef.current) {
      dragRef.current = null;
    }
  };

  const draftDrawing = useMemo<ChartDrawing | null>(() => {
    if (freehandPreview && freehandPreview.length >= 2 && (activeTool === 'brush' || activeTool === 'highlighter')) {
      return {
        id: 'draft-free',
        type: activeTool,
        points: freehandPreview,
        color: activeTool === 'highlighter' ? '#FDE047' : '#2962FF',
      };
    }
    const def = getToolDef(activeTool);
    const color = def?.defaultColor || '#2962FF';

    if (draftPoints.length > 0 && draftCurrent) {
      const previewPts = [...draftPoints, draftCurrent];
      if (
        (activeTool === 'fib_extension' ||
          activeTool === 'pitchfork' ||
          activeTool === 'triangle' ||
          activeTool === 'curve' ||
          activeTool === 'arc' ||
          activeTool === 'rotated_rect' ||
          activeTool === 'disjoint_channel') &&
        previewPts.length >= 3
      ) {
        return { id: 'draft', type: activeTool, p1: previewPts[0], p2: previewPts[1], p3: previewPts[2], color };
      }
      return {
        id: 'draft',
        type:
          activeTool === 'xabcd' ||
          activeTool === 'abcd' ||
          activeTool === 'head_shoulders' ||
          activeTool === 'elliott_impulse' ||
          activeTool === 'elliott_correction' ||
          activeTool === 'triangle_pattern'
            ? activeTool
            : 'polyline',
        points: previewPts,
        color,
      };
    }

    if (!draftStart || !draftCurrent) return null;
    if (
      activeTool === 'trendline' ||
      activeTool === 'ray' ||
      activeTool === 'extended_line' ||
      activeTool === 'info_line' ||
      activeTool === 'trend_angle' ||
      activeTool === 'arrow_marker' ||
      activeTool === 'double_arrow' ||
      activeTool === 'forecast'
    ) {
      return { id: 'draft', type: activeTool, p1: draftStart, p2: draftCurrent, color, lineWidth: 1.8, extendRight: activeTool === 'ray' || activeTool === 'extended_line' };
    }
    if (activeTool === 'channel' || activeTool === 'flat_top_bottom' || activeTool === 'fib_channel') {
      return { id: 'draft', type: activeTool, p1: draftStart, p2: draftCurrent, offsetPrice: Math.max(draftCurrent.price * 0.035, 0.5), color };
    }
    if (activeTool === 'regression_trend') {
      const reg = computeRegression(draftStart, draftCurrent);
      return { id: 'draft', type: 'regression_trend', p1: draftStart, p2: draftCurrent, ...reg, color };
    }
    if (activeTool === 'cyclic_lines') {
      return { id: 'draft', type: 'cyclic_lines', p1: draftStart, p2: draftCurrent, color };
    }
    if (
      activeTool === 'zone' ||
      activeTool === 'ellipse' ||
      activeTool === 'gann_box' ||
      activeTool === 'price_range' ||
      activeTool === 'date_range' ||
      activeTool === 'date_price_range' ||
      activeTool === 'ruler'
    ) {
      return { id: 'draft', type: activeTool, p1: draftStart, p2: draftCurrent, color };
    }
    if (activeTool === 'fib' || activeTool === 'fib_time_zone' || activeTool === 'fib_fan') {
      return { id: 'draft', type: activeTool, p1: draftStart, p2: draftCurrent, color };
    }
    return null;
  }, [draftStart, draftPoints, draftCurrent, freehandPreview, activeTool, computeRegression]);

  const confirmTextModal = () => {
    if (!textModal || !textInputVal.trim()) {
      setTextModal(null);
      return;
    }
    const clean = textInputVal.trim();
    const isBullText = /bull|buy|long|support|bottom|bounce/i.test(clean);
    const isBearText = /bear|sell|short|resist|top|drop/i.test(clean);
    if (textModal.mode === 'marker') {
      pushDrawingsWithUndo([
        ...drawingsRef.current,
        {
          id: uid('mk'),
          type: 'marker',
          time: textModal.point.time,
          price: textModal.point.price,
          position: isBearText ? 'aboveBar' : 'belowBar',
          shape: isBearText ? 'arrowDown' : 'arrowUp',
          text: clean,
          color: isBearText ? '#F23645' : isBullText ? '#089981' : '#F59E0B',
          createdBy: 'user',
        },
      ]);
    } else {
      const def = getToolDef(textModal.mode);
      pushDrawingsWithUndo([
        ...drawingsRef.current,
        {
          id: uid(textModal.mode),
          type: textModal.mode,
          time: textModal.point.time,
          price: textModal.point.price,
          text: clean,
          color: def?.defaultColor || '#F0F3FA',
          createdBy: 'user',
        },
      ]);
    }
    setTextModal(null);
    setTextInputVal('');
    if (!stayInDrawingMode) setActiveTool('cursor');
  };

  // Apply structured Chart AI drawing actions to live chart state
  const applyAiActions = useCallback(
    (actions: ChartAiAction[], overrideCtxCandles?: OHLCV[]): { appliedLabels: string[]; nextDrawings: ChartDrawing[] } => {
      const ctxCandles =
        overrideCtxCandles && overrideCtxCandles.length > 0
          ? overrideCtxCandles
          : lastAiCtxCandlesRef.current && lastAiCtxCandlesRef.current.length > 0
          ? lastAiCtxCandlesRef.current
          : candlesRef.current.slice(-160);
      const lastBar = ctxCandles[ctxCandles.length - 1];
      const barStep =
        ctxCandles.length >= 2 ? Math.max(60, lastBar.time - ctxCandles[ctxCandles.length - 2].time) : 86400;

      const idxToTime = (rawIdx?: number, fallbackIdx = ctxCandles.length - 1): number => {
        if (ctxCandles.length === 0) return Math.floor(Date.now() / 1000);
        if (rawIdx === undefined || !Number.isFinite(rawIdx)) {
          return ctxCandles[Math.max(0, Math.min(ctxCandles.length - 1, fallbackIdx))].time;
        }
        const idx = rawIdx < 0 ? ctxCandles.length + rawIdx : Math.round(rawIdx);
        if (idx >= ctxCandles.length) {
          return lastBar.time + (idx - (ctxCandles.length - 1)) * barStep;
        }
        return ctxCandles[Math.max(0, idx)].time;
      };

      const safePrice = (v?: number, fallback?: number): number => {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
        return fallback ?? lastBar?.close ?? 100;
      };

      let next = [...drawingsRef.current];
      const appliedLabels: string[] = [];
      let indPatch: Partial<PureChartIndicators> | null = null;

      for (const a of actions) {
        if (a.action === 'clear_drawings') {
          next = [];
          appliedLabels.push('Cleared drawings');
          continue;
        }
        if (a.action === 'remove_by_label' && (a.label || a.text)) {
          const needle = String(a.label || a.text).toLowerCase();
          const before = next.length;
          next = next.filter((d) => !(d.label || ('text' in d ? d.text : '') || '').toLowerCase().includes(needle));
          if (next.length < before) appliedLabels.push(`Removed "${needle}"`);
          continue;
        }
        if (a.action === 'toggle_indicator' && a.indicator) {
          indPatch = { ...(indPatch || {}), [a.indicator]: a.enabled !== false };
          appliedLabels.push(`${a.enabled === false ? 'Hid' : 'Added'} ${a.indicator.toUpperCase()}`);
          continue;
        }
        if (a.action === 'add_pine_indicator' && a.pineScript) {
          const check = validatePineScript(
            String(a.pineScript),
            candlesRef.current,
            a.title || a.label || 'AI Indicator',
            a.overlay
          );
          const resolvedTitle = check.result.title || a.title || a.label || 'AI Indicator';
          const resolvedOverlay = check.result.overlay;
          const savedCfg = upsertPineIndicator({
            title: resolvedTitle,
            overlay: resolvedOverlay,
            code: check.normalizedCode,
            visible: check.ok,
            createdBy: 'ai',
          });
          setPineScripts(loadPineIndicators());
          if (check.ok) {
            appliedLabels.push(`Verified & Added to Chart: ${savedCfg.title}`);
          } else {
            appliedLabels.push(`Saved to My Indicators (${savedCfg.title}) — check Pine Editor: ${check.error}`);
          }
          continue;
        }
        if (a.action === 'remove_pine_indicator' && (a.title || a.label)) {
          const needle = String(a.title || a.label).toLowerCase();
          setPineScripts((prev) => prev.filter((sc) => !sc.title.toLowerCase().includes(needle)));
          appliedLabels.push(`Removed indicator "${needle}"`);
          continue;
        }
        if (a.action === 'add_horizontal_line') {
          const price = safePrice(a.price ?? a.p1Price);
          const color = a.color || '#2962FF';
          next.push({
            id: uid('ai-hl'),
            type: 'horizontal_line',
            price,
            color,
            lineStyle: a.lineStyle || 'dashed',
            lineWidth: a.lineWidth || 1.6,
            label: a.label || a.text || `$${fmtChartPrice(price)}`,
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || `Line $${fmtChartPrice(price)}`);
          continue;
        }
        if (a.action === 'add_trendline' || a.action === 'add_ray') {
          const p1: ChartPoint = { time: idxToTime(a.t1Index, Math.max(0, ctxCandles.length - 40)), price: safePrice(a.p1Price) };
          const p2: ChartPoint = { time: idxToTime(a.t2Index, ctxCandles.length - 1), price: safePrice(a.p2Price) };
          next.push({
            id: uid('ai-tl'),
            type: a.action === 'add_ray' ? 'ray' : 'trendline',
            p1,
            p2,
            color: a.color || '#2962FF',
            lineWidth: a.lineWidth || 2,
            lineStyle: a.lineStyle || 'solid',
            extendRight: a.action === 'add_ray' || Boolean(a.extendRight),
            label: a.label || a.text,
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || (a.action === 'add_ray' ? 'Ray' : 'Trendline'));
          continue;
        }
        if (a.action === 'add_channel') {
          const p1: ChartPoint = { time: idxToTime(a.t1Index, Math.max(0, ctxCandles.length - 40)), price: safePrice(a.p1Price) };
          const p2: ChartPoint = { time: idxToTime(a.t2Index, ctxCandles.length - 1), price: safePrice(a.p2Price) };
          const offsetPrice = Number.isFinite(a.offsetPrice) ? Number(a.offsetPrice) : Math.max(lastBar.close * 0.04, 1);
          next.push({
            id: uid('ai-ch'),
            type: 'channel',
            p1,
            p2,
            offsetPrice,
            color: a.color || '#06B6D4',
            label: a.label || 'Channel',
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || 'Channel');
          continue;
        }
        if (a.action === 'add_zone') {
          const p1: ChartPoint = { time: idxToTime(a.t1Index, Math.max(0, ctxCandles.length - 35)), price: safePrice(a.p1Price) };
          const p2: ChartPoint = { time: idxToTime(a.t2Index, ctxCandles.length - 1) + barStep * 5, price: safePrice(a.p2Price) };
          next.push({
            id: uid('ai-zone'),
            type: 'zone',
            p1,
            p2,
            color: a.color || '#089981',
            label: a.label || a.text || 'Zone',
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || 'Zone');
          continue;
        }
        if (a.action === 'add_fib') {
          const p1: ChartPoint = { time: idxToTime(a.t1Index, Math.max(0, ctxCandles.length - 50)), price: safePrice(a.p1Price) };
          const p2: ChartPoint = { time: idxToTime(a.t2Index, ctxCandles.length - 1), price: safePrice(a.p2Price) };
          next.push({
            id: uid('ai-fib'),
            type: 'fib',
            p1,
            p2,
            color: a.color || '#2962FF',
            label: a.label || 'Fib Retracement',
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || 'Fib Retracement');
          continue;
        }
        if (a.action === 'add_position_long' || a.action === 'add_position_short') {
          const isLong = a.action === 'add_position_long';
          const entryPrice = safePrice(a.entryPrice ?? a.price, lastBar.close);
          const fallbackRisk = Math.max(entryPrice * 0.03, 0.5);
          let stopLoss = safePrice(a.stopLoss, isLong ? entryPrice - fallbackRisk : entryPrice + fallbackRisk);
          let takeProfit = safePrice(a.takeProfit, isLong ? entryPrice + fallbackRisk * 2 : entryPrice - fallbackRisk * 2);
          if (isLong && stopLoss >= entryPrice) stopLoss = entryPrice - fallbackRisk;
          if (isLong && takeProfit <= entryPrice) takeProfit = entryPrice + fallbackRisk * 2;
          if (!isLong && stopLoss <= entryPrice) stopLoss = entryPrice + fallbackRisk;
          if (!isLong && takeProfit >= entryPrice) takeProfit = entryPrice - fallbackRisk * 2;
          const entryTime = idxToTime(a.entryIndex ?? a.t1Index, ctxCandles.length - 1);
          const rawEnd = idxToTime(a.endIndex ?? a.t2Index, ctxCandles.length - 1);
          const endTime = rawEnd > entryTime + barStep * 5 ? rawEnd : entryTime + barStep * 14;
          next.push({
            id: uid('ai-pos'),
            type: isLong ? 'position_long' : 'position_short',
            entryTime,
            endTime,
            entryPrice,
            stopLoss: Math.max(0.01, stopLoss),
            takeProfit: Math.max(0.01, takeProfit),
            color: isLong ? '#089981' : '#F23645',
            label: a.label,
            createdBy: 'ai',
          });
          appliedLabels.push(a.label || `${isLong ? 'Long' : 'Short'} @ $${fmtChartPrice(entryPrice)}`);
          continue;
        }
        if (a.action === 'add_marker') {
          const time = idxToTime(a.t1Index ?? a.entryIndex, ctxCandles.length - 1);
          const bar = ctxCandles.find((c) => c.time === time) || lastBar;
          const pos = a.markerPosition || (a.markerShape === 'arrowDown' ? 'aboveBar' : 'belowBar');
          const price = safePrice(a.p1Price ?? a.price, pos === 'aboveBar' ? bar.high : bar.low);
          next.push({
            id: uid('ai-mk'),
            type: 'marker',
            time,
            price,
            position: pos,
            shape: a.markerShape || (pos === 'aboveBar' ? 'arrowDown' : 'arrowUp'),
            text: a.text || a.label || 'Pivot',
            color: a.color || (pos === 'aboveBar' ? '#F23645' : '#089981'),
            createdBy: 'ai',
          });
          appliedLabels.push(a.text || a.label || 'Marker');
          continue;
        }
        if (a.action === 'add_text') {
          const time = idxToTime(a.t1Index, ctxCandles.length - 1);
          const price = safePrice(a.p1Price ?? a.price, lastBar.close);
          next.push({
            id: uid('ai-txt'),
            type: 'text',
            time,
            price,
            text: a.text || a.label || 'Note',
            color: a.color || '#F0F3FA',
            createdBy: 'ai',
          });
          appliedLabels.push(a.text || a.label || 'Note');
        }
      }

      if (indPatch) {
        setIndicators((prev) => ({ ...prev, ...indPatch }));
      }
      setDrawingsVisible(true);

      const hasClear = actions.some((a) => a.action === 'clear_drawings');
      const inFlightLeftovers: ChartDrawing[] = [];
      if (!hasClear) {
        if (aiAnimCurrentRef.current) inFlightLeftovers.push(aiAnimCurrentRef.current);
        for (const item of aiAnimQueueRef.current) inFlightLeftovers.push(item.drawing);
      }

      // Cancel any prior AI animation cleanly before starting the new sequence
      cancelAiAnimation(false);

      const mergedSnapshot =
        inFlightLeftovers.length > 0
          ? [
              ...drawingsRef.current,
              ...inFlightLeftovers.filter(
                (lf) => !drawingsRef.current.some((d) => d.id === lf.id)
              ),
            ]
          : drawingsRef.current;

      const prevIds = new Set(drawingsRef.current.map((d) => d.id));
      const baseFromNext = next.filter((d) => prevIds.has(d.id));
      const addedDrawings = next.filter((d) => !prevIds.has(d.id));
      const baseDrawings =
        inFlightLeftovers.length > 0
          ? [
              ...baseFromNext,
              ...inFlightLeftovers.filter((lf) => !baseFromNext.some((d) => d.id === lf.id)),
            ]
          : baseFromNext;

      // Save pre-AI snapshot once for full Undo
      setUndoStack((prev) => [...prev.slice(-24), mergedSnapshot]);
      setDrawings(baseDrawings);

      if (addedDrawings.length > 0) {
        const queue = addedDrawings.map((drawing) => ({
          drawing,
          label:
            drawing.label ||
            ('text' in drawing && drawing.text ? drawing.text : '') ||
            (drawing.type === 'horizontal_line'
              ? `$${fmtChartPrice(drawing.price)}`
              : drawing.type === 'fib'
              ? 'Fibonacci'
              : drawing.type === 'position_long'
              ? 'Long Setup'
              : drawing.type === 'position_short'
              ? 'Short Setup'
              : drawing.type === 'channel'
              ? 'Channel'
              : drawing.type === 'zone'
              ? 'Zone'
              : 'Trendline'),
        }));
        const total = queue.length;
        // Gently speed up large batches so the full reveal stays brisk and engaging
        const speedScale = total > 6 ? Math.max(0.55, 6 / total) : 1;

        const durationFor = (d: ChartDrawing): number => {
          const baseMs =
            d.type === 'fib'
              ? 820
              : d.type === 'position_long' || d.type === 'position_short'
              ? 760
              : d.type === 'channel'
              ? 680
              : d.type === 'trendline' || d.type === 'ray'
              ? 620
              : d.type === 'zone'
              ? 560
              : d.type === 'horizontal_line'
              ? 500
              : 320;
          return Math.round(baseMs * speedScale);
        };
        const gapMs = Math.round(115 * speedScale);

        aiAnimQueueRef.current = [...queue];
        let stepIdx = 0;

        const runNext = () => {
          const nextItem = aiAnimQueueRef.current.shift();
          if (!nextItem) {
            aiAnimCurrentRef.current = null;
            aiAnimRafRef.current = null;
            setAiAnimDrawing(null);
            setAiAnimProgress({});
            setAiAnimStatus(null);
            return;
          }
          const { drawing, label } = nextItem;
          const idxNum = ++stepIdx;
          const dur = durationFor(drawing);
          const startedAt = performance.now();

          aiAnimCurrentRef.current = drawing;
          setAiAnimDrawing(drawing);
          setAiAnimProgress({ [drawing.id]: 0.02 });
          setAiAnimStatus({ label, index: idxNum, total, color: drawing.color || '#2962FF' });

          const tick = (now: number) => {
            if (aiAnimCurrentRef.current?.id !== drawing.id) return;
            const rawT = Math.min(1, (now - startedAt) / dur);
            const eased = 1 - Math.pow(1 - rawT, 3);
            if (rawT < 1) {
              setAiAnimProgress({ [drawing.id]: eased });
              aiAnimRafRef.current = requestAnimationFrame(tick);
            } else {
              // Drawing complete — commit to saved drawings and pause briefly before next
              aiAnimCurrentRef.current = null;
              setDrawings((prev) =>
                prev.some((d) => d.id === drawing.id) ? prev : [...prev, drawing]
              );
              setAiAnimDrawing(null);
              setAiAnimProgress({});
              if (aiAnimQueueRef.current.length === 0) {
                aiAnimRafRef.current = null;
                setAiAnimStatus(null);
              } else {
                const gapStart = performance.now();
                const waitGap = (gn: number) => {
                  if (gn - gapStart >= gapMs) {
                    runNext();
                  } else {
                    aiAnimRafRef.current = requestAnimationFrame(waitGap);
                  }
                };
                aiAnimRafRef.current = requestAnimationFrame(waitGap);
              }
            }
          };
          aiAnimRafRef.current = requestAnimationFrame(tick);
        };

        runNext();
      }

      return { appliedLabels, nextDrawings: next };
    },
    [cancelAiAnimation]
  );

  const sendAiPrompt = async (overrideText?: string) => {
    const prompt = (overrideText ?? aiInput).trim();
    if (!prompt || aiBusy) return;
    if (candlesRef.current.length < 5) {
      setAiMessages((prev) => [
        ...prev,
        { id: uid('m'), role: 'assistant', content: 'Wait for candle data to load first, then ask me to draw.', timestamp: Date.now(), error: true },
      ]);
      return;
    }

    let requestCandles = candlesRef.current.slice(-160);
    let selectedRangePayload: ChartAiSelectedRange | null = null;
    if (aiRange) {
      const lo = Math.min(aiRange.fromTime, aiRange.toTime);
      const hi = Math.max(aiRange.fromTime, aiRange.toTime);
      const sliced = candlesRef.current.filter((c) => c.time >= lo && c.time <= hi);
      if (sliced.length < 5) {
        setAiOpen(true);
        setAiMessages((prev) => [
          ...prev,
          {
            id: uid('m'),
            role: 'assistant',
            content: 'Select at least 5 candles in your AI Focus Range (or click Clear to analyze the full chart).',
            timestamp: Date.now(),
            error: true,
          },
        ]);
        return;
      }
      requestCandles = sliced.slice(-250);
      selectedRangePayload = {
        fromTime: requestCandles[0].time,
        toTime: requestCandles[requestCandles.length - 1].time,
        barCount: requestCandles.length,
        fromLabel: fmtBarTimestamp(requestCandles[0].time),
        toLabel: fmtBarTimestamp(requestCandles[requestCandles.length - 1].time),
      };
    }
    lastAiCtxCandlesRef.current = requestCandles;

    setAiOpen(true);
    setAiInput('');
    const userMsg: ChartAiMessage = {
      id: uid('u'),
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
      selectedRange: selectedRangePayload,
    };
    const prevSnapshot = drawingsRef.current;
    setAiMessages((prev) => [...prev, userMsg]);
    setAiBusy(true);

    try {
      const res = await fetch('/api/chart-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          timeframe: parsedTimeframe.baseTimeframe,
          displayTimeframe: parsedTimeframe.label,
          prompt,
          candles: requestCandles,
          selectedRange: selectedRangePayload,
          existingDrawings: drawingsRef.current.map((d) => ({
            id: d.id,
            type: d.type,
            label: d.label || ('text' in d ? d.text : undefined),
            price: d.type === 'horizontal_line' ? d.price : 'entryPrice' in d ? d.entryPrice : undefined,
          })),
          activeIndicators: indicators,
          customIndicators: pineScripts.slice(-8).map((s) => ({
            id: s.id,
            title: s.title,
            overlay: s.overlay,
            visible: s.visible,
            code: s.code.slice(0, 3200),
          })),
          sessionContext: liveQuote,
          extendedHours: showExtended,
          history: aiMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiMessages((prev) => [
          ...prev,
          { id: uid('e'), role: 'assistant', content: data?.error || 'Chart AI failed.', timestamp: Date.now(), error: true },
        ]);
        return;
      }
      const actions: ChartAiAction[] = Array.isArray(data?.actions) ? data.actions : [];
      const { appliedLabels }: { appliedLabels: string[] } = actions.length > 0 ? applyAiActions(actions, requestCandles) : { appliedLabels: [] };
      // Fallback: if Chart AI wrote a Pine Script code block in its reply without emitting add_pine_indicator
      const hadPineAction = actions.some((act) => act.action === 'add_pine_indicator' && act.pineScript);
      if (!hadPineAction && typeof data?.reply === 'string') {
        const extracted = extractPineScriptsFromMarkdown(data.reply);
        for (const item of extracted) {
          const check = validatePineScript(item.code, candlesRef.current, item.title, item.overlay);
          const savedCfg = upsertPineIndicator({
            title: check.result.title || item.title,
            overlay: check.result.overlay,
            code: check.normalizedCode,
            visible: check.ok,
            createdBy: 'ai',
          });
          setPineScripts(loadPineIndicators());
          appliedLabels.push(
            check.ok
              ? `Verified & Added to Chart: ${savedCfg.title}`
              : `Saved to My Indicators (${savedCfg.title}) — check Pine Editor`
          );
        }
      }
      setAiMessages((prev) => [
        ...prev,
        {
          id: uid('a'),
          role: 'assistant',
          content: String(data?.reply || 'Done.'),
          timestamp: Date.now(),
          actionsApplied: appliedLabels,
          appSignal: data?.appSignal || null,
          selectedRange: data?.selectedRange || selectedRangePayload,
          undoSnapshot: actions.length > 0 ? prevSnapshot : undefined,
        },
      ]);
    } catch (err: any) {
      setAiMessages((prev) => [
        ...prev,
        { id: uid('e'), role: 'assistant', content: err?.message || 'Network error calling Chart AI.', timestamp: Date.now(), error: true },
      ]);
    } finally {
      setAiBusy(false);
    }
  };

  useEffect(() => {
    if (aiScrollRef.current) {
      aiScrollRef.current.scrollTop = aiScrollRef.current.scrollHeight;
    }
  }, [aiMessages, aiBusy]);

  const selectedDrawing = drawings.find((d) => d.id === selectedId) || null;
  const updateSelected = (patch: Partial<ChartDrawing>) => {
    if (!selectedId) return;
    setDrawings((prev) => prev.map((d) => (d.id === selectedId ? ({ ...d, ...patch } as ChartDrawing) : d)));
  };

  const activeBar = liveCandle || (chartCandles.length > 0 ? chartCandles[chartCandles.length - 1] : null);
  const legendCandle = hoverCandle || activeBar;
  const legendDiff = legendCandle ? legendCandle.close - legendCandle.open : 0;
  const legendChg =
    legendCandle && legendCandle.open > 0
      ? ((legendCandle.close - legendCandle.open) / legendCandle.open) * 100
      : 0;
  const legendUp = legendCandle ? legendCandle.close >= legendCandle.open : true;
  const symbolMonogram = symbol.slice(0, 2).toUpperCase();
  const displayCompanyName = liveQuote?.companyName || symbol;
  const displayCurrency = liveQuote?.currency || 'USD';

  // Live price line + TradingView-style countdown calculation (switches cleanly to REPLAY pill in replay mode)
  const livePrice = replayActive ? activeBar?.close ?? null : liveQuote?.price ?? activeBar?.close ?? null;
  const liveIsUp = activeBar ? (livePrice ?? activeBar.close) >= activeBar.open : (liveQuote?.change ?? 0) >= 0;
  const liveAccent = replayActive ? '#2962FF' : liveIsUp ? '#089981' : '#F23645';
  // Pre-market / Post-market background shading spans aligned with visible intraday candles
  const sessionBands = useMemo(() => {
    if (!showExtended || !parsedTimeframe.isIntraday || mapper.plotWidth <= 0 || chartCandles.length === 0) {
      return [] as Array<{ type: 'PRE' | 'POST'; x1: number; x2: number }>;
    }
    const bands: Array<{ type: 'PRE' | 'POST'; startX: number; endX: number; count: number }> = [];
    let current: { type: 'PRE' | 'POST'; startX: number; endX: number; count: number } | null = null;
    const stepSamples: number[] = [];
    let prevX: number | null = null;

    for (let i = 0; i < chartCandles.length; i++) {
      const c = chartCandles[i];
      const sess = getUsSessionType(c.time);
      const x = mapper.timeToX(c.time);
      if (x !== null && prevX !== null && x > prevX && x - prevX < 120) {
        stepSamples.push(x - prevX);
      }
      prevX = x;
      if (sess === 'REG') {
        if (current) {
          bands.push(current);
          current = null;
        }
        continue;
      }
      if (x === null) continue;
      if (current && current.type === sess) {
        current.endX = x;
        current.count += 1;
      } else {
        if (current) bands.push(current);
        current = { type: sess, startX: x, endX: x, count: 1 };
      }
    }
    if (current) bands.push(current);

    const avgStep = stepSamples.length > 0 ? stepSamples.reduce((a, b) => a + b, 0) / stepSamples.length : 8;
    const halfBar = Math.min(24, Math.max(2, avgStep / 2));

    return bands
      .map((b) => ({
        type: b.type,
        x1: Math.max(0, b.startX - halfBar),
        x2: Math.min(mapper.plotWidth, b.endX + halfBar),
      }))
      .filter((b) => b.x2 > 0 && b.x1 < mapper.plotWidth && b.x2 > b.x1 + 1);
  }, [showExtended, parsedTimeframe.isIntraday, chartCandles, mapper, chartRev]);

  const livePriceY =
    livePrice !== null && mainSeriesRef.current
      ? mainSeriesRef.current.priceToCoordinate(livePrice)
      : null;
  const liveBarX =
    activeBar && chartRef.current
      ? chartRef.current.timeScale().timeToCoordinate(activeBar.time as UTCTimestamp)
      : null;
  const psWidth = dims.width > 0 && dims.plotWidth > 0 ? Math.max(66, dims.width - dims.plotWidth) : 78;
  const clampedBadgeY =
    livePriceY !== null && Number.isFinite(livePriceY) && dims.height > 40
      ? Math.max(18, Math.min(dims.height - 44, livePriceY))
      : null;

  const countdownLabel = useMemo(() => {
    if (replayActive) return 'REPLAY';
    if (!activeBar) return '';
    const mState = liveQuote?.marketState;
    if (parsedTimeframe.isIntraday) {
      if (mState === 'PRE') return 'PRE';
      if (mState === 'POST') return 'POST';
      if (mState === 'CLOSED') return 'CLOSED';
      let endSec = getCandleEndTimeSec(activeBar.time, parsedTimeframe);
      if (nowSec >= endSec) {
        const rollingStart = getBucketTime(nowSec, parsedTimeframe);
        endSec = getCandleEndTimeSec(rollingStart, parsedTimeframe);
      }
      return formatCandleCountdown(Math.max(0, endSec - nowSec));
    }
    if (parsedTimeframe.unit === 'd' && parsedTimeframe.value === 1) {
      if (mState === 'PRE') return 'PRE';
      if (mState === 'POST') return 'POST';
      if (mState === 'CLOSED') return 'CLOSED';
      if (mState === 'REGULAR' && liveQuote?.regularEndSec && liveQuote.regularEndSec > nowSec) {
        return formatCandleCountdown(liveQuote.regularEndSec - nowSec);
      }
      const endSec = getCandleEndTimeSec(activeBar.time, parsedTimeframe);
      return endSec > nowSec ? formatCandleCountdown(endSec - nowSec) : 'CLOSED';
    }
    const endSec = getCandleEndTimeSec(activeBar.time, parsedTimeframe);
    return endSec > nowSec ? formatCandleCountdown(endSec - nowSec) : 'CLOSED';
  }, [replayActive, activeBar, liveQuote?.marketState, liveQuote?.regularEndSec, nowSec, parsedTimeframe]);

  const fmtBarTimestamp = (unixSec: number): string => {
    const d = new Date(unixSec * 1000);
    const mon = d.toLocaleString('en-US', { month: 'short' });
    const day = d.getDate();
    if (parsedTimeframe.isIntraday) {
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${mon} ${day}, ${hh}:${mm}`;
    }
    return `${mon} ${day}, ${d.getFullYear()}`;
  };

  // Compute live metrics & coordinates for optional AI Focus Range overlay
  const aiRangeMeta = useMemo(() => {
    if (!aiRange) return null;
    const lo = Math.min(aiRange.fromTime, aiRange.toTime);
    const hi = Math.max(aiRange.fromTime, aiRange.toTime);
    const sliced = chartCandles.filter((c) => c.time >= lo && c.time <= hi);
    if (sliced.length === 0) return null;
    const fromTime = sliced[0].time;
    const toTime = sliced[sliced.length - 1].time;
    return {
      fromTime,
      toTime,
      barCount: sliced.length,
      fromLabel: fmtBarTimestamp(fromTime),
      toLabel: fmtBarTimestamp(toTime),
    };
  }, [aiRange, chartCandles, parsedTimeframe]);

  const aiRangeCoords = useMemo(() => {
    if (dims.plotWidth <= 0) return null;
    const startT =
      aiRangeMode && (aiRangeDraftStart !== null || aiRangeDragStartedRef.current)
        ? aiRangeDraftStart ?? aiRangeDragStartedRef.current?.startTime ?? null
        : null;
    const previewActive = aiRangeMode && startT !== null && aiRangeHoverTime !== null;
    const rawFrom = previewActive ? Math.min(startT, aiRangeHoverTime) : aiRangeMeta?.fromTime ?? null;
    const rawTo = previewActive ? Math.max(startT, aiRangeHoverTime) : aiRangeMeta?.toTime ?? null;
    if (rawFrom === null || rawTo === null) return null;
    const x1Raw = mapper.timeToX(rawFrom);
    const x2Raw = mapper.timeToX(rawTo);
    if (x1Raw === null && x2Raw === null) return null;
    const leftX = x1Raw !== null ? x1Raw : 0;
    const rightX = x2Raw !== null ? x2Raw : dims.plotWidth;
    return {
      leftX: Math.min(leftX, rightX),
      rightX: Math.max(leftX, rightX),
      preview: previewActive,
    };
  }, [aiRangeMode, aiRangeDraftStart, aiRangeHoverTime, aiRangeMeta, mapper, dims.plotWidth, chartRev]);

  // Reference unused chartRev so coordinate projections update cleanly on scroll/zoom/resize
  void chartRev;

  const submitSymbol = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = symbolInput.trim().toUpperCase();
    if (!clean) return;
    setSymbol(clean);
  };

  const activeIndCount =
    Object.entries(indicators).filter(([k, v]) => k !== 'volume' && v).length +
    pineScripts.filter((sc) => sc.visible).length;

  const categoryIcons: Record<DrawingToolCategoryId, React.ComponentType<{ className?: string }>> = {
    lines: TvTrendlineIcon,
    fib_gann: TvFibIcon,
    patterns: TvPatternIcon,
    prediction: TvPredictionIcon,
    shapes: TvBrushIcon,
    annotations: TvTextIcon,
  };
  const activeToolDef = getToolDef(activeTool);
  const activeCatId = findCategoryForTool(activeTool);
  const chartBarStepSec =
    chartCandles.length >= 2
      ? Math.max(60, chartCandles[chartCandles.length - 1].time - chartCandles[chartCandles.length - 2].time)
      : 86400;

  const localClockLabel = useMemo(() => {
    const d = new Date(nowSec * 1000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absH = Math.floor(Math.abs(offsetMin) / 60);
    const absM = Math.abs(offsetMin) % 60;
    const tz = absM === 0 ? `UTC${sign}${absH}` : `UTC${sign}${absH}:${String(absM).padStart(2, '0')}`;
    return `${hh}:${mm}:${ss} ${tz}`;
  }, [nowSec]);

  const jumpToRange = useCallback(
    (rangeKey: '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL') => {
      const chart = chartRef.current;
      const arr = chartCandles;
      if (!chart || arr.length === 0) return;
      chart.priceScale('right').applyOptions({ autoScale: true });
      if (rangeKey === 'ALL') {
        chart.timeScale().fitContent();
        setChartRev((n) => n + 1);
        return;
      }
      const lastSec = arr[arr.length - 1].time;
      let cutoffSec = lastSec;
      if (rangeKey === 'YTD') {
        const y = new Date(lastSec * 1000).getFullYear();
        cutoffSec = Math.floor(Date.UTC(y, 0, 1) / 1000);
      } else {
        const daysMap: Record<string, number> = {
          '1D': 1,
          '5D': 5,
          '1M': 30,
          '3M': 90,
          '6M': 180,
          '1Y': 365,
        };
        cutoffSec = lastSec - (daysMap[rangeKey] ?? 30) * 86400;
      }
      let fromIdx = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].time <= cutoffSec) {
          fromIdx = i;
          break;
        }
      }
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, fromIdx - 2),
        to: arr.length + 6,
      });
      setChartRev((n) => n + 1);
    },
    [chartCandles]
  );

  const jumpToDurationDays = useCallback(
    (days: number) => {
      const chart = chartRef.current;
      const arr = chartCandles;
      if (!chart || arr.length === 0 || !Number.isFinite(days) || days <= 0) return;
      chart.priceScale('right').applyOptions({ autoScale: true });
      const lastSec = arr[arr.length - 1].time;
      const cutoffSec = lastSec - Math.round(days * 86400);
      let fromIdx = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].time <= cutoffSec) {
          fromIdx = i;
          break;
        }
      }
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, fromIdx - 1),
        to: arr.length + 4,
      });
      setChartRev((n) => n + 1);
    },
    [chartCandles]
  );

  const jumpToDateRange = useCallback(
    (fromIso: string, toIso: string): string | null => {
      const chart = chartRef.current;
      const arr = chartCandles;
      if (!chart || arr.length === 0) return 'No candle data loaded yet.';
      if (!fromIso || !toIso) return 'Select both start and end dates.';
      const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
      const toMs = Date.parse(`${toIso}T23:59:59Z`);
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 'Enter valid dates.';
      if (fromMs > toMs) return 'Start date must be before end date.';
      const fromSec = Math.floor(fromMs / 1000);
      const toSec = Math.floor(toMs / 1000);

      let fromIdx = arr.findIndex((c) => c.time >= fromSec);
      if (fromIdx === -1) fromIdx = arr.length - 1;
      let toIdx = arr.length - 1;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].time <= toSec) {
          toIdx = i;
          break;
        }
      }
      if (toIdx < fromIdx) {
        return 'No loaded candles in that date range.';
      }
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, fromIdx - 1),
        to: Math.min(arr.length + 4, toIdx + 2),
      });
      setChartRev((n) => n + 1);
      return null;
    },
    [chartCandles]
  );

  const openCustomRangePopover = useCallback(() => {
    setRangeError(null);
    setCustomRangeOpen((prev) => {
      const next = !prev;
      if (next && chartCandles.length > 0) {
        const lr = chartRef.current?.timeScale().getVisibleLogicalRange();
        const firstIdx = lr ? Math.max(0, Math.min(chartCandles.length - 1, Math.floor(lr.from))) : 0;
        const lastIdx = lr
          ? Math.max(firstIdx, Math.min(chartCandles.length - 1, Math.ceil(lr.to)))
          : chartCandles.length - 1;
        setRangeFromDate(unixSecToIsoDate(chartCandles[firstIdx].time));
        setRangeToDate(unixSecToIsoDate(chartCandles[lastIdx].time));
      }
      return next;
    });
  }, [chartCandles]);

  const zoomChartIn = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const lr = ts.getVisibleLogicalRange();
    if (!lr) return;
    const span = lr.to - lr.from;
    const nextSpan = Math.max(10, span * 0.72);
    const rightAnchor = lr.to;
    ts.setVisibleLogicalRange({ from: rightAnchor - nextSpan, to: rightAnchor });
    setChartRev((n) => n + 1);
  }, []);

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[100] w-screen h-screen flex flex-col bg-[#0f0f0f] overflow-hidden'
          : 'w-full flex flex-col bg-[#0f0f0f] border border-[#262626] rounded-md overflow-hidden shadow-xl'
      }
    >
      {/* TradingView Top Header Toolbar */}
      <div
        className={`min-h-12 py-1.5 bg-[#0f0f0f] border-b border-[#262626] flex flex-wrap items-center justify-between gap-2 shrink-0 ${
          isFullscreen ? 'pl-2.5 pr-28' : 'px-2.5'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <form onSubmit={submitSymbol} className="flex items-center bg-[#141414] border border-[#262626] focus-within:border-[#2962FF] rounded-md px-2.5 py-1.5">
            <Search className="w-4 h-4 text-[#5D606B] mr-1.5" />
            <input
              type="text"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              className="w-20 sm:w-24 bg-transparent text-[13px] font-bold text-[#F0F3FA] outline-none font-mono"
              placeholder="AAPL"
            />
          </form>

          <div className="hidden xl:flex items-center gap-0.5 pl-1.5 border-l border-[#262626]">
            {QUICK_SYMBOLS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setSymbolInput(s);
                  setSymbol(s);
                }}
                className={`px-2 py-1.5 rounded-md text-[12px] font-mono cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  symbol === s ? 'bg-[#2962FF]/25 text-[#93C5FD]' : 'text-[#868993] hover:text-[#F0F3FA] hover:bg-[#1f1f1f]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 pl-2 border-l border-[#262626] relative">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.value}
                type="button"
                onClick={() => setTimeframe(tf.value)}
                className={`px-2.5 py-1.5 rounded-md text-[12.5px] font-semibold font-mono cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  timeframe === tf.value
                    ? 'bg-[#2962FF] text-white'
                    : 'text-[#B2B5BE] hover:text-[#F0F3FA] hover:bg-[#1f1f1f]'
                }`}
              >
                {tf.label}
              </button>
            ))}
            {customTfs.map((ctf) => {
              const p = parseCustomTimeframe(ctf);
              if (!p || NATIVE_TF_VALUES.has(p.raw)) return null;
              return (
                <div
                  key={p.raw}
                  className={`group flex items-center rounded-md transition-colors shrink-0 ${
                    timeframe === p.raw
                      ? 'bg-[#2962FF] text-white'
                      : 'text-[#93C5FD] bg-[#2962FF]/10 hover:bg-[#2962FF]/25'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setTimeframe(p.raw)}
                    className="pl-2.5 pr-1 py-1.5 text-[12.5px] font-semibold font-mono cursor-pointer"
                    title={`Custom timeframe (${p.label} built from ${p.baseTimeframe})`}
                  >
                    {p.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomTfs((prev) => prev.filter((x) => x !== ctf));
                      if (timeframe === p.raw) setTimeframe('1d');
                    }}
                    className="pr-1.5 py-1.5 opacity-65 hover:opacity-100 cursor-pointer"
                    title={`Remove ${p.label}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setCustomTfOpen((o) => !o);
                setCustomTfError(null);
              }}
              className="p-1.5 rounded-md text-[#868993] hover:text-[#F0F3FA] hover:bg-[#1f1f1f] cursor-pointer shrink-0"
              title="Add custom timeframe (e.g. 7.5m, 8.5m, 1.5h, 3d, 1W, 1M)"
            >
              <Plus className="w-4 h-4" />
            </button>
            {customTfOpen && (
              <div className="absolute left-0 top-full mt-1 z-50 w-60 bg-[#161616] border border-[#262626] rounded-lg shadow-xl p-2.5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10.5px] font-bold uppercase text-[#868993]">Custom Timeframe</span>
                  <button type="button" onClick={() => setCustomTfOpen(false)} className="text-[#868993] hover:text-white cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const p = parseCustomTimeframe(`${customTfValue.trim()}${customTfUnit}`);
                    if (!p) {
                      setCustomTfError('Enter a valid value (e.g. 7.5m, 8.5m, 1.5h, 3d, 1W, 1M).');
                      return;
                    }
                    setCustomTfError(null);
                    if (!NATIVE_TF_VALUES.has(p.raw)) {
                      setCustomTfs((prev) => (prev.includes(p.raw) ? prev : [...prev, p.raw]));
                    }
                    setTimeframe(p.raw);
                    setCustomTfOpen(false);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="number"
                    step="any"
                    min={0.05}
                    max={240}
                    placeholder="7.5"
                    value={customTfValue}
                    onChange={(e) => setCustomTfValue(e.target.value)}
                    className="w-16 bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-2 py-1 text-[12px] font-mono text-[#F0F3FA] outline-none"
                  />
                  <select
                    value={customTfUnit}
                    onChange={(e) => setCustomTfUnit(e.target.value as CustomTimeframeUnit)}
                    className="flex-1 bg-[#0f0f0f] border border-[#262626] rounded px-1.5 py-1 text-[11.5px] text-[#D1D4DC] outline-none cursor-pointer"
                  >
                    <option value="m">Minutes</option>
                    <option value="h">Hours</option>
                    <option value="d">Days</option>
                    <option value="w">Weeks</option>
                    <option value="M">Months</option>
                  </select>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-[11.5px] font-semibold text-white cursor-pointer"
                  >
                    Add
                  </button>
                </form>
                {customTfError && <div className="mt-1.5 text-[10.5px] text-[#F23645]">{customTfError}</div>}
                <div className="mt-2 flex flex-wrap gap-1">
                  {['3m', '7.5m', '8.5m', '10m', '45m', '1.5h', '2h', '6h', '3d', '1w', '1M'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        const p = parseCustomTimeframe(preset);
                        if (!p) return;
                        if (!NATIVE_TF_VALUES.has(p.raw)) {
                          setCustomTfs((prev) => (prev.includes(p.raw) ? prev : [...prev, p.raw]));
                        }
                        setTimeframe(p.raw);
                        setCustomTfOpen(false);
                      }}
                      className="px-1.5 py-0.5 rounded bg-[#0f0f0f] hover:bg-[#1f1f1f] border border-[#262626] text-[10px] font-mono text-[#B2B5BE] cursor-pointer"
                    >
                      {preset === '1w' ? '1W' : preset}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 pl-2 border-l border-[#262626]">
            <select
              value={chartType}
              onChange={(e) => setChartType(e.target.value as PureChartType)}
              className="bg-transparent hover:bg-[#2a2a2a] rounded-md px-2.5 py-1.5 text-[12.5px] font-medium text-[#d1d4dc] hover:text-white outline-none cursor-pointer transition-colors"
              title="Chart style"
            >
              <option value="candlestick" className="bg-[#161616]">Candles</option>
              <option value="hollow" className="bg-[#161616]">Hollow Candles</option>
              <option value="bar" className="bg-[#161616]">OHLC Bars</option>
              <option value="line" className="bg-[#161616]">Line</option>
              <option value="area" className="bg-[#161616]">Area</option>
            </select>

            <div className="relative">
              <button
                type="button"
                onClick={() => setIndicatorsOpen((o) => !o)}
                className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  activeIndCount > 0
                    ? 'bg-[#2962FF]/20 text-[#93C5FD]'
                    : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>Indicators{activeIndCount > 0 ? ` (${activeIndCount})` : ''}</span>
              </button>
              {indicatorsOpen && (
                <div className="absolute left-0 top-full mt-1 z-50 w-64 max-h-[70vh] overflow-y-auto bg-[#161616] border border-[#262626] rounded-lg shadow-xl p-2 flex flex-col gap-1">
                  <div className="flex items-center justify-between px-1 pb-1 mb-0.5 border-b border-[#262626]">
                    <span className="text-[10.5px] font-bold uppercase text-[#868993]">Indicators</span>
                    <button type="button" onClick={() => setIndicatorsOpen(false)} className="text-[#868993] hover:text-white cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {(
                    [
                      ['volume', 'Volume'],
                      ['ema9', 'EMA 9'],
                      ['ema20', 'EMA 20'],
                      ['ema50', 'EMA 50'],
                      ['ema200', 'EMA 200'],
                      ['sma20', 'SMA 20'],
                      ['sma50', 'SMA 50'],
                      ['sma200', 'SMA 200'],
                      ['bb', 'Bollinger Bands (20,2)'],
                      ['vwap', 'VWAP'],
                      ['supertrend', 'Supertrend (10,3)'],
                      ['rsi', 'RSI (14) Pane'],
                      ['macd', 'MACD (12,26,9) Pane'],
                    ] as Array<[keyof PureChartIndicators, string]>
                  ).map(([k, lbl]) => (
                    <label key={k} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[#1f1f1f] text-[11.5px] text-[#D1D4DC] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={indicators[k]}
                        onChange={(e) => setIndicators((p) => ({ ...p, [k]: e.target.checked }))}
                        className="accent-[#2962FF]"
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}

                  {/* Saved Custom & AI-Generated Indicators */}
                  <div className="mt-1.5 pt-1.5 border-t border-[#262626]">
                    <div className="flex items-center justify-between px-1 mb-1">
                      <span className="text-[10.5px] font-bold uppercase text-[#868993]">
                        My Indicators ({pineScripts.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIndicatorsOpen(false);
                          setPineOpen(true);
                        }}
                        className="text-[10.5px] text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                      >
                        Editor
                      </button>
                    </div>
                    {pineScripts.length === 0 ? (
                      <div className="px-1.5 py-1.5 text-[11px] text-[#6B7080]">
                        Ask Chart AI or AI Chat to generate an indicator and it will show up here.
                      </div>
                    ) : (
                      <div className="flex flex-col gap-0.5">
                        {pineScripts.map((sc) => {
                          const comp = compiledPineMap[sc.id];
                          const hasErr = Boolean(comp && !comp.ok);
                          return (
                            <div
                              key={sc.id}
                              className="flex items-center justify-between gap-1 px-1.5 py-1 rounded hover:bg-[#1f1f1f] text-[11.5px] text-[#D1D4DC]"
                            >
                              <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={sc.visible}
                                  onChange={() =>
                                    setPineScripts((prev) =>
                                      prev.map((item) =>
                                        item.id === sc.id ? { ...item, visible: !item.visible } : item
                                      )
                                    )
                                  }
                                  className="accent-[#2962FF] shrink-0"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1 truncate">
                                    {sc.createdBy === 'ai' && (
                                      <Sparkles className="w-2.5 h-2.5 text-[#60A5FA] shrink-0" />
                                    )}
                                    <span className="truncate">{sc.title}</span>
                                  </span>
                                  <span className={`block text-[9.5px] font-mono ${hasErr ? 'text-[#F23645]' : 'text-[#6B7080]'}`}>
                                    {sc.overlay ? 'Overlay' : 'Pane'}
                                    {hasErr ? ' · Error' : ''}
                                  </span>
                                </span>
                              </label>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIndicatorsOpen(false);
                                    setPineEditingId(sc.id);
                                    setPineDraftTitle(sc.title);
                                    setPineDraftCode(sc.code);
                                    setPineDraftOverlay(sc.overlay);
                                    setPineDraftError(compiledPineMap[sc.id]?.error || null);
                                    setPineOpen(true);
                                  }}
                                  className="p-1 text-[#868993] hover:text-white cursor-pointer"
                                  title="Edit script"
                                >
                                  <Code2 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPineScripts((prev) => prev.filter((item) => item.id !== sc.id));
                                    if (pineEditingId === sc.id) setPineEditingId(null);
                                  }}
                                  className="p-1 text-[#868993] hover:text-[#F23645] cursor-pointer"
                                  title="Delete indicator"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIndicatorsOpen(false);
                        setPineOpen(true);
                      }}
                      className="mt-1.5 w-full px-2 py-1.5 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 text-[11px] font-medium text-[#93C5FD] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Code2 className="w-3 h-3" />
                      <span>Open Pine Editor</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPineOpen((o) => !o)}
              className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                pineOpen || pineScripts.length > 0
                  ? 'bg-[#2962FF]/20 text-[#93C5FD]'
                  : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
              }`}
              title="Open Pine Script Editor to build your own custom indicators"
            >
              <Code2 className="w-4 h-4" />
              <span>Pine{pineScripts.length > 0 ? ` (${pineScripts.length})` : ''}</span>
            </button>
          </div>
        </div>

        {/* Right Toolbar Actions */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
              chartRef.current?.timeScale().fitContent();
              setChartRev((n) => n + 1);
            }}
            className="p-2 rounded-md hover:bg-[#2a2a2a] text-[#d1d4dc] hover:text-white cursor-pointer transition-colors"
            title="Reset zoom / Auto-scale chart"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              cancelAiAnimation(false);
              setUndoStack((prev) => {
                if (prev.length === 0) return prev;
                setDrawings(prev[prev.length - 1]);
                return prev.slice(0, -1);
              });
            }}
            disabled={undoStack.length === 0}
            className="p-2 rounded-md hover:bg-[#2a2a2a] disabled:opacity-35 text-[#d1d4dc] hover:text-white cursor-pointer transition-colors"
            title="Undo drawing (Ctrl+Z)"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={candles.length < 5}
            onClick={() => {
              if (replayMode !== 'off') {
                setReplayPlaying(false);
                setReplayMode('off');
                setReplayIndex(null);
                setReplayHover(null);
              } else {
                setActiveTool('cursor');
                setDraftStart(null);
                setDraftCurrent(null);
                setSelectedId(null);
                setReplayPlaying(false);
                setReplayMode('selecting');
              }
            }}
            className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
              replayMode !== 'off'
                ? 'bg-[#2962FF] text-white'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
            title={replayMode !== 'off' ? 'Exit Bar Replay' : 'Bar Replay (pick a starting bar)'}
          >
            <Rewind className="w-4 h-4" />
            <span className="hidden sm:inline">Replay</span>
          </button>
          <button
            type="button"
            disabled={candles.length < 5}
            onClick={() => {
              if (aiRangeMode) {
                setAiRangeMode(false);
                setAiRangeDraftStart(null);
                setAiRangeHoverTime(null);
                aiRangeDragStartedRef.current = null;
              } else {
                setReplayPlaying(false);
                if (replayMode === 'selecting') {
                  setReplayMode(replayIndex !== null ? 'active' : 'off');
                  setReplayHover(null);
                }
                setActiveTool('cursor');
                setDraftStart(null);
                setDraftCurrent(null);
                setSelectedId(null);
                setAiRangeDraftStart(null);
                setAiRangeMode(true);
              }
            }}
            className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
              aiRangeMode || aiRangeMeta
                ? 'bg-[#2962FF]/25 border border-[#2962FF]/60 text-[#93C5FD]'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
            title={
              aiRangeMode
                ? 'Cancel AI Focus Range selection (Esc)'
                : aiRangeMeta
                ? `AI Focus Range: ${aiRangeMeta.fromLabel} – ${aiRangeMeta.toLabel} (${aiRangeMeta.barCount} bars) — click to reselect`
                : 'Optional: select left-to-right chart range for AI to look at'
            }
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span className="hidden md:inline">{aiRangeMeta ? `${aiRangeMeta.barCount}b Range` : 'AI Range'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAiOpen((o) => !o)}
            className={`px-3.5 py-1.5 rounded-md text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              aiOpen
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2962FF]/15 hover:bg-[#2962FF]/30 text-[#93C5FD]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Chart AI</span>
          </button>
          {!isFullscreen && (
            <button
              type="button"
              onClick={() => setIsFullscreen(true)}
              className="p-2 rounded-md text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a] cursor-pointer transition-colors"
              title="Fullscreen chart"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Workspace: Left Drawing Bar + Pure Chart + Optional Right AI Rail */}
      <div
        className={
          isFullscreen
            ? 'flex w-full flex-1 min-h-0 min-w-0 relative'
            : 'flex w-full min-h-[650px] h-[calc(100vh-205px)] max-h-[840px] min-w-0 relative'
        }
      >
        {/* Prominent corner Exit Fullscreen button when in fullscreen mode */}
        {isFullscreen && (
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="fixed top-2 right-2.5 z-[120] px-3.5 py-2 rounded-md bg-[#161616]/95 hover:bg-[#F23645] border border-[#262626] hover:border-[#F23645] text-[#F0F3FA] text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xl cursor-pointer transition-colors"
            title="Exit fullscreen (Esc)"
          >
            <X className="w-4 h-4" />
            <span>Exit</span>
          </button>
        )}
        {/* Authentic TradingView Left Vertical Drawing Sidebar */}
        <div className="w-[54px] shrink-0 bg-[#0f0f0f] border-r border-[#262626] py-1.5 flex flex-col items-center gap-0.5 select-none relative z-30">
          <button
            type="button"
            onClick={() => selectDrawingTool('cursor')}
            title="Crosshair / Select (Esc)"
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              activeTool === 'cursor'
                ? 'bg-[#2962FF]/20 text-[#2962FF]'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            <TvCrosshairIcon className="w-[26px] h-[26px]" />
          </button>

          <div className="w-7 h-px bg-[#262626] my-0.5 shrink-0" />

          {TRADINGVIEW_DRAWING_CATEGORIES.map((cat) => {
            const CatIcon = categoryIcons[cat.id];
            const isCatActive = activeCatId === cat.id;
            const isMenuOpen = openCategoryMenu === cat.id;
            const currentCatTool = getToolDef(lastToolByCat[cat.id]);
            return (
              <div key={cat.id} className="relative flex items-center group shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (isMenuOpen) {
                      setOpenCategoryMenu(null);
                    } else if (isCatActive) {
                      setOpenCategoryMenu(cat.id);
                    } else {
                      selectDrawingTool(lastToolByCat[cat.id]);
                    }
                  }}
                  title={`${cat.label} — ${currentCatTool?.label || ''}`}
                  className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors relative ${
                    isCatActive || isMenuOpen
                      ? 'bg-[#2962FF]/20 text-[#2962FF]'
                      : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
                  }`}
                >
                  <CatIcon className="w-[26px] h-[26px]" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenCategoryMenu(isMenuOpen ? null : cat.id);
                  }}
                  title={`Open ${cat.label} (${cat.tools.length})`}
                  className="absolute right-[1px] bottom-[1px] w-3.5 h-3.5 flex items-end justify-end p-[1px] text-[#787B86] opacity-70 group-hover:opacity-100 hover:text-white cursor-pointer"
                >
                  <span
                    className="block w-0 h-0"
                    style={{
                      borderTop: '4px solid transparent',
                      borderLeft: '4px solid transparent',
                      borderBottom: `4px solid ${isMenuOpen || isCatActive ? '#2962FF' : 'currentColor'}`,
                    }}
                  />
                </button>

                {isMenuOpen && (
                  <div
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-[52px] top-0 z-50 w-64 max-h-[460px] overflow-y-auto bg-[#1f1f1f] border border-[#2a2a2a] rounded-md shadow-[0_12px_36px_rgba(0,0,0,0.6)] py-1.5"
                  >
                    <div className="px-3 pb-1.5 mb-1 border-b border-[#2a2a2a] flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9598A1]">
                        {cat.label}
                      </span>
                      <span className="text-[10px] font-mono text-[#6B7280]">{cat.tools.length}</span>
                    </div>
                    {cat.tools.map((tool) => {
                      const active = activeTool === tool.id;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => selectDrawingTool(tool.id)}
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#2962FF]/25 text-[#F0F3FA]'
                              : 'text-[#D1D4DC] hover:bg-[#2a2a2a] hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-[3px] shrink-0 border border-white/15"
                              style={{ backgroundColor: tool.defaultColor }}
                            />
                            <span className="text-[12.5px] font-medium truncate">{tool.label}</span>
                          </span>
                          <span className="text-[10px] font-mono text-[#787B86] shrink-0">{tool.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <div className="w-7 h-px bg-[#262626] my-0.5 shrink-0" />

          <button
            type="button"
            onClick={() => selectDrawingTool('ruler')}
            title="Measure Ruler (Δ price, %, bars)"
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              activeTool === 'ruler'
                ? 'bg-[#2962FF]/20 text-[#2962FF]'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            <TvMeasureIcon className="w-[26px] h-[26px]" />
          </button>

          <button
            type="button"
            onClick={zoomChartIn}
            title="Zoom in chart"
            className="w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]"
          >
            <TvZoomInIcon className="w-[26px] h-[26px]" />
          </button>

          <button
            type="button"
            onClick={() => setMagnetEnabled((m) => !m)}
            title={`Magnet Mode: ${magnetEnabled ? 'ON (snaps to candle OHLC)' : 'OFF (draw freely anywhere)'}`}
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              magnetEnabled
                ? 'bg-[#2962FF]/25 text-[#60A5FA]'
                : 'text-[#9598a1] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            <TvMagnetIcon className="w-[26px] h-[26px]" />
          </button>

          <button
            type="button"
            onClick={() => setStayInDrawingMode((s) => !s)}
            title={`Stay in Drawing Mode: ${stayInDrawingMode ? 'ON' : 'OFF'}`}
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              stayInDrawingMode
                ? 'bg-[#2962FF]/25 text-[#60A5FA]'
                : 'text-[#9598a1] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            <TvStayDrawingIcon className="w-[26px] h-[26px]" />
          </button>

          <button
            type="button"
            onClick={() => setAllLocked((l) => !l)}
            title={allLocked ? 'Unlock all drawings' : 'Lock all drawings'}
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              allLocked
                ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            {allLocked ? <TvLockIcon className="w-[26px] h-[26px]" /> : <TvUnlockIcon className="w-[26px] h-[26px]" />}
          </button>

          <button
            type="button"
            onClick={() => setDrawingsVisible((v) => !v)}
            title={drawingsVisible ? 'Hide all drawings' : 'Show all drawings'}
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              !drawingsVisible
                ? 'bg-[#2a2a2a] text-white'
                : 'text-[#d1d4dc] hover:text-white hover:bg-[#2a2a2a]'
            }`}
          >
            {drawingsVisible ? <TvEyeIcon className="w-[26px] h-[26px]" /> : <TvEyeOffIcon className="w-[26px] h-[26px]" />}
          </button>

          <button
            type="button"
            onClick={() => selectDrawingTool('eraser')}
            title="Eraser (click drawing to delete)"
            className={`w-[42px] h-[38px] rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              activeTool === 'eraser'
                ? 'bg-[#F23645]/25 text-[#FCA5A5]'
                : 'text-[#d1d4dc] hover:text-[#F23645] hover:bg-[#2a2a2a]'
            }`}
          >
            <TvEraserIcon className="w-[26px] h-[26px]" />
          </button>

          <div className="w-7 h-px bg-[#262626] my-0.5 mt-auto shrink-0" />

          <button
            type="button"
            onClick={() => {
              if (drawings.length === 0 || allLocked) return;
              pushDrawingsWithUndo([]);
              setSelectedId(null);
            }}
            title="Remove all drawings"
            className="w-[42px] h-[38px] rounded-[6px] flex items-center justify-center text-[#9598a1] hover:text-[#F23645] hover:bg-[#2a2a2a] cursor-pointer transition-colors shrink-0"
          >
            <TvTrashIcon className="w-[26px] h-[26px]" />
          </button>
        </div>

        {/* Center Pure Chart Canvas + Sub-panes */}
        <div className="flex-1 min-w-0 flex flex-col relative bg-[#0f0f0f]">
          {/* Selected Drawing Floating Style Bar */}
          {selectedDrawing && (
            <div className="absolute top-2 right-20 z-30 bg-[#161616]/95 border border-[#262626] rounded-md px-2 py-1 flex flex-wrap items-center gap-1.5 shadow-lg">
              {STYLE_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => updateSelected({ color: col })}
                  className={`w-4 h-4 rounded-full cursor-pointer border ${
                    selectedDrawing.color === col ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: col }}
                  title={`Color ${col}`}
                />
              ))}
              <select
                value={selectedDrawing.lineStyle || 'solid'}
                onChange={(e) => updateSelected({ lineStyle: e.target.value as ChartDrawingLineStyle })}
                className="bg-[#0f0f0f] border border-[#262626] rounded px-1 py-0.5 text-[10.5px] text-[#D1D4DC] outline-none"
                title="Line style"
              >
                <option value="solid">Solid</option>
                <option value="dashed">Dash</option>
                <option value="dotted">Dot</option>
              </select>
              <select
                value={selectedDrawing.lineWidth ?? 1.7}
                onChange={(e) => updateSelected({ lineWidth: Number(e.target.value) })}
                className="bg-[#0f0f0f] border border-[#262626] rounded px-1 py-0.5 text-[10.5px] text-[#D1D4DC] outline-none"
                title="Line width"
              >
                <option value={1}>1px</option>
                <option value={1.7}>2px</option>
                <option value={2.6}>3px</option>
                <option value={4}>4px</option>
              </select>
              <input
                type="text"
                value={selectedDrawing.label ?? ('text' in selectedDrawing ? selectedDrawing.text : '')}
                onChange={(e) =>
                  'text' in selectedDrawing
                    ? updateSelected({ text: e.target.value } as any)
                    : updateSelected({ label: e.target.value })
                }
                placeholder="Label"
                className="w-24 bg-[#0f0f0f] border border-[#262626] rounded px-1.5 py-0.5 text-[10.5px] text-[#F0F3FA] outline-none"
              />
              {(selectedDrawing.type === 'position_long' || selectedDrawing.type === 'position_short') && (
                <div className="flex items-center gap-1.5 pl-1 border-l border-[#262626] text-[10px] font-mono">
                  <label className="flex items-center gap-1 text-[#868993]" title="Entry price">
                    <span>E</span>
                    <input
                      type="number"
                      step={selectedDrawing.entryPrice < 1 ? '0.0001' : '0.01'}
                      value={Number(selectedDrawing.entryPrice.toFixed(selectedDrawing.entryPrice < 1 ? 4 : 2))}
                      disabled={Boolean(selectedDrawing.locked || allLocked)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (Number.isFinite(val) && val > 0) updateSelected({ entryPrice: val } as any);
                      }}
                      className="w-16 bg-[#0f0f0f] border border-[#262626] rounded px-1 py-0.5 text-[#F0F3FA] outline-none focus:border-[#2962FF]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[#089981]" title="Take Profit price">
                    <span>TP</span>
                    <input
                      type="number"
                      step={selectedDrawing.entryPrice < 1 ? '0.0001' : '0.01'}
                      value={Number(selectedDrawing.takeProfit.toFixed(selectedDrawing.entryPrice < 1 ? 4 : 2))}
                      disabled={Boolean(selectedDrawing.locked || allLocked)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (Number.isFinite(val) && val > 0) updateSelected({ takeProfit: val } as any);
                      }}
                      className="w-16 bg-[#0f0f0f] border border-[#089981]/60 rounded px-1 py-0.5 text-[#6EE7B7] outline-none focus:border-[#089981]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[#F23645]" title="Stop Loss price">
                    <span>SL</span>
                    <input
                      type="number"
                      step={selectedDrawing.entryPrice < 1 ? '0.0001' : '0.01'}
                      value={Number(selectedDrawing.stopLoss.toFixed(selectedDrawing.entryPrice < 1 ? 4 : 2))}
                      disabled={Boolean(selectedDrawing.locked || allLocked)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (Number.isFinite(val) && val > 0) updateSelected({ stopLoss: val } as any);
                      }}
                      className="w-16 bg-[#0f0f0f] border border-[#F23645]/60 rounded px-1 py-0.5 text-[#FCA5A5] outline-none focus:border-[#F23645]"
                    />
                  </label>
                </div>
              )}
              <button
                type="button"
                onClick={() => updateSelected({ locked: !selectedDrawing.locked })}
                className={`p-1 cursor-pointer ${selectedDrawing.locked ? 'text-[#FCD34D]' : 'text-[#868993] hover:text-white'}`}
                title={selectedDrawing.locked ? 'Unlock drawing' : 'Lock drawing'}
              >
                {selectedDrawing.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const cloned = { ...selectedDrawing, id: uid(selectedDrawing.type) } as ChartDrawing;
                  pushDrawingsWithUndo([...drawingsRef.current, cloned]);
                  setSelectedId(cloned.id);
                }}
                className="p-1 text-[#868993] hover:text-white cursor-pointer"
                title="Duplicate drawing"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={Boolean(selectedDrawing.locked || allLocked)}
                onClick={() => {
                  pushDrawingsWithUndo(drawingsRef.current.filter((d) => d.id !== selectedDrawing.id));
                  setSelectedId(null);
                }}
                className="p-1 text-[#868993] hover:text-[#F23645] disabled:opacity-35 cursor-pointer"
                title="Delete drawing"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Main Chart Container */}
          <div
            className="flex-1 min-h-0 relative"
            style={{ cursor: activeTool === 'cursor' ? 'crosshair' : activeTool === 'eraser' ? 'not-allowed' : 'crosshair' }}
            onMouseDownCapture={handleCanvasMouseDown}
            onClick={handleCanvasClick}
            onDoubleClick={handleCanvasDoubleClick}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            {/* Authentic TradingView Top-Left Legend */}
            <div className="absolute top-2.5 left-3 z-20 pointer-events-none flex flex-col gap-1.5 max-w-[calc(100%-150px)]">
              {/* Row 1: Monogram · Company/Symbol · TF · Exchange · Live Dot · Inline OHLC */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] font-mono">
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="w-[18px] h-[18px] rounded-full bg-white text-[#0f0f0f] text-[8.5px] font-extrabold font-sans flex items-center justify-center tracking-tighter shrink-0">
                    {symbolMonogram}
                  </span>
                  <span className="text-[13.5px] font-semibold text-[#F0F3FA] font-sans tracking-tight">
                    {displayCompanyName}
                  </span>
                  <span className="text-[#868993] text-[12px] font-sans">· {parsedTimeframe.label}</span>
                  {liveQuote?.exchange && (
                    <span className="text-[#868993] text-[12px] font-sans">· {liveQuote.exchange}</span>
                  )}
                  {liveQuote && !replayActive && (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        liveQuote.marketState === 'REGULAR'
                          ? tickFlash === 'up'
                            ? 'bg-[#10B981]'
                            : tickFlash === 'down'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#089981]'
                          : liveQuote.marketState === 'PRE'
                          ? 'bg-[#3B82F6]'
                          : 'bg-[#F59E0B]'
                      }`}
                      title={`Market state: ${liveQuote.marketState || 'LIVE'}`}
                    />
                  )}
                </div>
                {legendCandle && (
                  <div className="flex flex-wrap items-center gap-x-2 tabular-nums text-[11.5px]">
                    <span className="text-[#9598a1]">
                      O<span className={legendUp ? 'text-[#089981] ml-0.5' : 'text-[#F23645] ml-0.5'}>{fmtChartPrice(legendCandle.open)}</span>
                    </span>
                    <span className="text-[#9598a1]">
                      H<span className={legendUp ? 'text-[#089981] ml-0.5' : 'text-[#F23645] ml-0.5'}>{fmtChartPrice(legendCandle.high)}</span>
                    </span>
                    <span className="text-[#9598a1]">
                      L<span className={legendUp ? 'text-[#089981] ml-0.5' : 'text-[#F23645] ml-0.5'}>{fmtChartPrice(legendCandle.low)}</span>
                    </span>
                    <span className="text-[#9598a1]">
                      C<span className={legendUp ? 'text-[#089981] ml-0.5' : 'text-[#F23645] ml-0.5'}>{fmtChartPrice(legendCandle.close)}</span>
                    </span>
                    <span className={legendDiff >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                      {legendDiff >= 0 ? '+' : ''}
                      {legendDiff.toFixed(2)} ({legendChg >= 0 ? '+' : ''}
                      {legendChg.toFixed(2)}%)
                    </span>
                  </div>
                )}
                {replayActive && activeBar && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/25 border border-[#2962FF]/60 text-[#93C5FD] text-[10px] font-mono font-semibold">
                    <Rewind className="w-3 h-3" />
                    REPLAY · {fmtBarTimestamp(activeBar.time)}
                  </span>
                )}
              </div>

              {/* Volume readout */}
              {legendCandle && indicators.volume && (
                <div className="text-[11.5px] font-mono tabular-nums flex items-center gap-1.5">
                  <span className="text-[#9598a1] font-sans">Vol</span>
                  <span className={legendUp ? 'text-[#089981]' : 'text-[#F23645]'}>
                    {fmtCompactVol(legendCandle.volume)}
                  </span>
                </div>
              )}

              {activeTool !== 'cursor' && (
                <span className="inline-flex w-fit px-1.5 py-0.5 rounded bg-[#2962FF]/25 text-[#93C5FD] text-[10px]">
                  Tool: {activeToolDef?.label || activeTool.replace(/_/g, ' ')}
                  {typeof activeToolDef?.clicks === 'number' && activeToolDef.clicks > 2
                    ? ` (${draftPoints.length}/${activeToolDef.clicks})`
                    : activeToolDef?.clicks === 'multi'
                    ? draftPoints.length > 0
                      ? ` (${draftPoints.length} pts — Enter or dbl-click to finish)`
                      : ' — click points, Enter or dbl-click to finish'
                    : activeToolDef?.clicks === 'freehand'
                    ? ' — hold & drag to draw'
                    : draftStart
                    ? ' — click 2nd point'
                    : activeToolDef?.hint
                    ? ` · ${activeToolDef.hint}`
                    : ''}
                </span>
              )}
            </div>

            {/* Top-Right In-Chart Currency Chip (matches TradingView screenshot) */}
            {!isFullscreen && (
              <div
                className="absolute top-2 z-20 pointer-events-none select-none px-2 py-0.5 rounded-[4px] bg-[#0f0f0f]/90 border border-[#262626] text-[11px] font-sans font-medium text-[#d1d4dc]"
                style={{ right: `${Math.max(10, Math.floor((psWidth - 42) / 2))}px` }}
              >
                {displayCurrency}
              </div>
            )}

            {/* lightweight-charts Canvas */}
            <div ref={mainContainerRef} className="w-full h-full" />

            {/* Subtle TradingView-style Pre-Market & Post-Market Session Shading */}
            {showExtended && parsedTimeframe.isIntraday && sessionBands.length > 0 && mapper.plotWidth > 0 && dims.height > 26 && (
              <svg
                width={mapper.plotWidth}
                height={dims.height - 26}
                className="absolute top-0 left-0 pointer-events-none z-[5]"
              >
                {sessionBands.map((b, idx) => (
                  <g key={`${b.type}-${idx}`}>
                    <rect
                      x={b.x1}
                      y={0}
                      width={Math.max(2, b.x2 - b.x1)}
                      height={dims.height - 26}
                      fill={b.type === 'PRE' ? '#2962FF' : '#F59E0B'}
                      fillOpacity={0.07}
                    />
                    <line
                      x1={b.x1}
                      y1={0}
                      x2={b.x1}
                      y2={dims.height - 26}
                      stroke={b.type === 'PRE' ? '#2962FF' : '#F59E0B'}
                      strokeOpacity={0.22}
                      strokeDasharray="2 3"
                    />
                    {b.x2 - b.x1 >= 34 && (
                      <text
                        x={b.x1 + 4}
                        y={dims.height - 34}
                        fill={b.type === 'PRE' ? '#60A5FA' : '#FBBF24'}
                        fillOpacity={0.6}
                        fontSize={9}
                        fontFamily="monospace"
                        fontWeight={700}
                      >
                        {b.type}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            )}

            {/* TradingView-style Live Price Dotted Horizontal Line, Dual-Row Countdown Badge & Bottom Volume Pill */}
            {!loading && livePrice !== null && clampedBadgeY !== null && dims.plotWidth > 0 && (
              <div className="absolute inset-0 pointer-events-none overflow-hidden z-[15]">
                {livePriceY !== null && livePriceY >= 0 && livePriceY <= dims.height - 26 && (
                  <>
                    <div
                      className="absolute left-0 border-t border-dotted transition-opacity duration-200"
                      style={{
                        top: `${Math.round(livePriceY)}px`,
                        width: `${dims.plotWidth}px`,
                        borderColor: !replayActive && tickFlash === 'up' ? '#34D399' : !replayActive && tickFlash === 'down' ? '#FB7185' : liveAccent,
                        opacity: !replayActive && tickFlash ? 1 : 0.9,
                      }}
                    />
                    {liveBarX !== null && liveBarX >= 0 && liveBarX <= dims.plotWidth - 4 && (
                      <div
                        className="absolute w-1.5 h-1.5 rounded-full -translate-x-1/2 -translate-y-1/2"
                        style={{
                          left: `${liveBarX}px`,
                          top: `${Math.round(livePriceY)}px`,
                          backgroundColor: !replayActive && tickFlash === 'up' ? '#34D399' : !replayActive && tickFlash === 'down' ? '#FB7185' : liveAccent,
                        }}
                      />
                    )}
                  </>
                )}
                <div
                  className="absolute -translate-y-1/2 flex flex-col items-center justify-center rounded-l-[2px] px-1.5 py-0.5 text-white shadow-sm transition-colors duration-200"
                  style={{
                    left: `${dims.plotWidth}px`,
                    width: `${psWidth}px`,
                    top: `${Math.round(clampedBadgeY)}px`,
                    backgroundColor: !replayActive && tickFlash === 'up' ? '#10B981' : !replayActive && tickFlash === 'down' ? '#EF4444' : liveAccent,
                  }}
                >
                  <span className="text-[11px] font-mono font-bold leading-[13px] tabular-nums tracking-tight">
                    {fmtChartPrice(livePrice)}
                  </span>
                  {countdownLabel && (
                    <span className="text-[9.5px] font-mono font-medium leading-[11px] tabular-nums text-white/95">
                      {countdownLabel}
                    </span>
                  )}
                </div>
                {indicators.volume && activeBar && (
                  <div
                    className="absolute flex items-center justify-center rounded-l-[2px] px-1.5 h-[19px] text-white text-[10.5px] font-mono font-semibold tabular-nums"
                    style={{
                      left: `${dims.plotWidth}px`,
                      width: `${psWidth}px`,
                      bottom: '28px',
                      backgroundColor: activeBar.close >= activeBar.open ? '#089981' : '#F23645',
                    }}
                  >
                    {fmtCompactVol(activeBar.volume)}
                  </div>
                )}
              </div>
            )}

            {/* Interactive SVG Drawing Overlay (+ Pine plotshape markers) */}
            <ChartDrawingsOverlay
              drawings={combinedOverlayDrawings}
              draftDrawing={draftDrawing}
              selectedId={selectedId}
              visible={drawingsVisible}
              allLocked={allLocked}
              barStepSec={chartBarStepSec}
              animProgress={aiAnimProgress}
              mapper={mapper}
              activeTool={activeTool}
              onSelectDrawing={(id) => {
                if (id?.startsWith('pine-')) return;
                setSelectedId(id);
              }}
              onStartHandleDrag={startHandleDrag}
              onDeleteDrawing={(id) => {
                if (id.startsWith('pine-')) return;
                pushDrawingsWithUndo(drawingsRef.current.filter((d) => d.id !== id));
                if (selectedId === id) setSelectedId(null);
              }}
            />

            {/* Real-time AI drawing progress pill */}
            {aiAnimStatus && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#161616]/95 border border-[#2f2f2f] shadow-lg text-[11.5px] font-mono text-[#F0F3FA] backdrop-blur-sm">
                <span
                  className="w-2 h-2 rounded-full animate-pulse shrink-0"
                  style={{ backgroundColor: aiAnimStatus.color }}
                />
                <span className="truncate max-w-[200px]">
                  Drawing {aiAnimStatus.label} ({aiAnimStatus.index}/{aiAnimStatus.total})
                </span>
                <button
                  type="button"
                  onClick={() => cancelAiAnimation(true)}
                  className="ml-1 px-2 py-0.5 rounded bg-[#2a2a2a] hover:bg-[#3a3a3a] text-[#d1d4dc] hover:text-white text-[10.5px] cursor-pointer transition-colors"
                >
                  Skip
                </button>
              </div>
            )}

            {/* Optional TradingView-style AI Focus Range Overlay (Left/Right Dimmed Curtains & Draggable Handles) */}
            {aiRangeCoords && dims.plotWidth > 0 && dims.height > 26 && (
              <div className="absolute inset-0 pointer-events-none z-[18] overflow-hidden">
                {/* Left dimmed area (outside selected range) */}
                {aiRangeCoords.leftX > 0 && (
                  <div
                    className="absolute top-0 bottom-[26px] left-0 bg-black/45"
                    style={{ width: `${Math.max(0, Math.min(dims.plotWidth, aiRangeCoords.leftX))}px` }}
                  />
                )}
                {/* Right dimmed area (outside selected range) */}
                {aiRangeCoords.rightX < dims.plotWidth && (
                  <div
                    className="absolute top-0 bottom-[26px] bg-black/45"
                    style={{
                      left: `${Math.max(0, Math.min(dims.plotWidth, aiRangeCoords.rightX))}px`,
                      width: `${Math.max(0, dims.plotWidth - Math.max(0, aiRangeCoords.rightX))}px`,
                    }}
                  />
                )}
                {/* Soft blue top tint inside the active AI focus window */}
                <div
                  className="absolute top-0 bottom-[26px] bg-[#2962FF]/[0.06] border-t-2 border-[#2962FF]"
                  style={{
                    left: `${Math.max(0, Math.min(dims.plotWidth, aiRangeCoords.leftX))}px`,
                    width: `${Math.max(2, Math.min(dims.plotWidth, aiRangeCoords.rightX) - Math.max(0, aiRangeCoords.leftX))}px`,
                  }}
                />
                {/* Left draggable boundary line & handle */}
                {aiRangeCoords.leftX >= -2 && aiRangeCoords.leftX <= dims.plotWidth + 2 && (
                  <div
                    className="absolute top-0 bottom-[26px] w-[2px] bg-[#2962FF] shadow-[0_0_8px_rgba(41,98,255,0.65)]"
                    style={{ left: `${aiRangeCoords.leftX}px` }}
                  >
                    {!aiRangeCoords.preview && !aiRangeMode && (
                      <div
                        onMouseDown={(e) => startAiRangeEdgeDrag('left', e)}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag left edge of AI focus range"
                        className="pointer-events-auto absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[38px] rounded-full bg-[#2962FF] border border-[#93C5FD]/80 shadow-lg flex items-center justify-center gap-[2px] cursor-ew-resize hover:bg-[#3B82F6] transition-colors"
                      >
                        <span className="w-[1.5px] h-3.5 bg-white/85 rounded-full" />
                        <span className="w-[1.5px] h-3.5 bg-white/85 rounded-full" />
                      </div>
                    )}
                  </div>
                )}
                {/* Right draggable boundary line & handle */}
                {aiRangeCoords.rightX >= -2 && aiRangeCoords.rightX <= dims.plotWidth + 2 && (
                  <div
                    className="absolute top-0 bottom-[26px] w-[2px] bg-[#2962FF] shadow-[0_0_8px_rgba(41,98,255,0.65)]"
                    style={{ left: `${aiRangeCoords.rightX}px` }}
                  >
                    {!aiRangeCoords.preview && !aiRangeMode && (
                      <div
                        onMouseDown={(e) => startAiRangeEdgeDrag('right', e)}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag right edge of AI focus range"
                        className="pointer-events-auto absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[38px] rounded-full bg-[#2962FF] border border-[#93C5FD]/80 shadow-lg flex items-center justify-center gap-[2px] cursor-ew-resize hover:bg-[#3B82F6] transition-colors"
                      >
                        <span className="w-[1.5px] h-3.5 bg-white/85 rounded-full" />
                        <span className="w-[1.5px] h-3.5 bg-white/85 rounded-full" />
                      </div>
                    )}
                  </div>
                )}
                {/* Compact floating range pill centered over selected window */}
                {!aiRangeCoords.preview && aiRangeMeta && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute top-2.5 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#131722]/95 border border-[#2962FF]/70 shadow-lg text-[10.5px] font-mono text-[#E5E7EB] whitespace-nowrap backdrop-blur-sm"
                    style={{
                      left: `${Math.max(
                        115,
                        Math.min(
                          dims.plotWidth - 115,
                          (Math.max(0, aiRangeCoords.leftX) + Math.min(dims.plotWidth, aiRangeCoords.rightX)) / 2
                        )
                      )}px`,
                    }}
                  >
                    <ArrowLeftRight className="w-3 h-3 text-[#60A5FA] shrink-0" />
                    <span className="text-[#93C5FD] font-semibold">AI Range</span>
                    <span className="text-[#d1d4dc]">
                      {aiRangeMeta.fromLabel} – {aiRangeMeta.toLabel}
                    </span>
                    <span className="text-[#868993]">({aiRangeMeta.barCount}b)</span>
                    {!aiOpen && (
                      <button
                        type="button"
                        onClick={() => setAiOpen(true)}
                        className="ml-0.5 px-1.5 py-0.5 rounded bg-[#2962FF] hover:bg-[#1e53e5] text-white text-[10px] font-sans font-semibold cursor-pointer"
                      >
                        Ask AI
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAiRange(null);
                        setAiRangeDraftStart(null);
                        setAiRangeHoverTime(null);
                      }}
                      className="p-0.5 rounded-full text-[#868993] hover:text-white hover:bg-[#2a2a2a] cursor-pointer"
                      title="Clear AI Focus Range (back to full chart)"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Hover vertical cursor line when picking start point in AI Range selection mode */}
            {aiRangeMode && aiRangeDraftStart === null && !aiRangeDragStartedRef.current && aiRangeHoverTime !== null && dims.plotWidth > 0 && (() => {
              const hx = mapper.timeToX(aiRangeHoverTime);
              if (hx === null || hx < 0 || hx > dims.plotWidth) return null;
              return (
                <div className="absolute inset-0 pointer-events-none z-[24] overflow-hidden">
                  <div
                    className="absolute top-0 bottom-[26px] w-[1.5px] bg-[#2962FF]/90"
                    style={{ left: `${hx}px` }}
                  />
                  <div
                    className="absolute top-12 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#2962FF] text-white text-[10px] font-mono font-semibold shadow whitespace-nowrap"
                    style={{ left: `${Math.max(54, Math.min(dims.plotWidth - 54, hx))}px` }}
                  >
                    {fmtBarTimestamp(aiRangeHoverTime)}
                  </div>
                </div>
              );
            })()}

            {/* Floating prompt banner while AI Range selection mode is active */}
            {aiRangeMode && (
              <div
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute bottom-9 left-1/2 -translate-x-1/2 z-40 bg-[#161616]/95 backdrop-blur border border-[#2962FF]/60 rounded-lg px-3 py-1.5 shadow-2xl flex items-center gap-2 text-[11.5px] text-[#E5E7EB] select-none max-w-[95%]"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                <span className="whitespace-nowrap">
                  {aiRangeDraftStart === null
                    ? 'Drag left-to-right (or click start & end bars) to focus AI'
                    : 'Now click the end bar for your AI range'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAiRangeMode(false);
                    setAiRangeDraftStart(null);
                    setAiRangeHoverTime(null);
                    aiRangeDragStartedRef.current = null;
                  }}
                  className="ml-1 px-2 py-0.5 rounded bg-[#0f0f0f] hover:bg-[#262626] border border-[#262626] text-[11px] text-[#B2B5BE] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {loading && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0f0f0f]/60 text-[12px] font-mono text-[#B2B5BE]">
                Loading {symbol} ({parsedTimeframe.label})...
              </div>
            )}
            {!loading && error && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0f0f0f]/80 px-6 text-center text-[12.5px] text-[#F23645]">
                {error}
              </div>
            )}

            {/* TradingView Bar Replay Select-Bar Vertical Blue Cut Line & Dimmed Future Curtain */}
            {replayMode === 'selecting' && replayHover && dims.plotWidth > 0 && (
              <div className="absolute inset-0 pointer-events-none z-25 overflow-hidden">
                <div
                  className="absolute top-0 bottom-[26px] bg-[#2962FF]/12 backdrop-blur-[0.5px]"
                  style={{
                    left: `${Math.max(0, Math.min(dims.plotWidth, replayHover.x))}px`,
                    width: `${Math.max(0, dims.plotWidth - replayHover.x)}px`,
                  }}
                />
                <div
                  className="absolute top-0 bottom-[26px] w-[2px] bg-[#2962FF] shadow-[0_0_8px_rgba(41,98,255,0.85)]"
                  style={{ left: `${Math.max(0, Math.min(dims.plotWidth, replayHover.x))}px` }}
                />
                <div
                  className="absolute top-9 -translate-x-1/2 px-2 py-0.5 rounded bg-[#2962FF] text-white text-[10.5px] font-mono font-semibold inline-flex items-center gap-1 shadow-md whitespace-nowrap"
                  style={{ left: `${Math.max(66, Math.min(dims.plotWidth - 66, replayHover.x))}px` }}
                >
                  <Scissors className="w-3 h-3" />
                  <span>{fmtBarTimestamp(replayHover.time)}</span>
                </div>
              </div>
            )}

            {/* Floating Bottom TradingView Bar Replay Control Dock */}
            {replayMode !== 'off' && (
              <div
                onClick={(e) => e.stopPropagation()}
                onMouseMove={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                className="absolute bottom-9 left-1/2 -translate-x-1/2 z-40 bg-[#161616]/95 backdrop-blur border border-[#262626] rounded-lg px-2.5 py-1.5 shadow-2xl flex items-center gap-1.5 select-none max-w-[95%]"
              >
                {replayMode === 'selecting' ? (
                  <>
                    <Scissors className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                    <span className="text-[11.5px] text-[#E5E7EB] font-medium whitespace-nowrap">
                      Click any bar on the chart to start replay
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setReplayMode(replayIndex !== null ? 'active' : 'off');
                        setReplayHover(null);
                      }}
                      className="ml-1 px-2 py-0.5 rounded bg-[#0f0f0f] hover:bg-[#262626] border border-[#262626] text-[11px] text-[#B2B5BE] hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayMode('selecting');
                      }}
                      className="p-1.5 rounded bg-[#0f0f0f] hover:bg-[#2962FF]/25 border border-[#262626] text-[#93C5FD] cursor-pointer"
                      title="Jump to another bar"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={replayIndex === null || replayIndex <= 0}
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayIndex((prev) => {
                          if (prev === null || prev <= 0) return prev;
                          preserveReplayViewRef.current = true;
                          return prev - 1;
                        });
                      }}
                      className="p-1.5 rounded bg-[#0f0f0f] hover:bg-[#1f1f1f] border border-[#262626] text-[#D1D4DC] hover:text-white disabled:opacity-35 cursor-pointer"
                      title="Step back 1 bar (←)"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (replayIndex !== null && replayIndex >= candles.length - 1) {
                          preserveReplayViewRef.current = true;
                          setReplayIndex(0);
                          setReplayPlaying(true);
                        } else {
                          setReplayPlaying((p) => !p);
                        }
                      }}
                      className={`p-1.5 rounded border cursor-pointer transition-colors ${
                        replayPlaying
                          ? 'bg-[#2962FF] border-[#2962FF] text-white'
                          : 'bg-[#2962FF]/20 hover:bg-[#2962FF] border-[#2962FF]/60 text-[#93C5FD] hover:text-white'
                      }`}
                      title={replayPlaying ? 'Pause (Space)' : 'Play (Space)'}
                    >
                      {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      disabled={replayIndex === null || replayIndex >= candles.length - 1}
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayIndex((prev) => {
                          if (prev === null || prev >= candles.length - 1) return prev;
                          preserveReplayViewRef.current = true;
                          return prev + 1;
                        });
                      }}
                      className="p-1.5 rounded bg-[#0f0f0f] hover:bg-[#1f1f1f] border border-[#262626] text-[#D1D4DC] hover:text-white disabled:opacity-35 cursor-pointer"
                      title="Step forward 1 bar (→)"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>

                    <select
                      value={replaySpeed}
                      onChange={(e) => setReplaySpeed(Number(e.target.value))}
                      className="bg-[#0f0f0f] border border-[#262626] rounded px-1.5 py-1 text-[11px] font-mono text-[#E5E7EB] outline-none cursor-pointer"
                      title="Replay speed"
                    >
                      <option value={0.25}>0.25x</option>
                      <option value={0.5}>0.5x</option>
                      <option value={1}>1x</option>
                      <option value={2}>2x</option>
                      <option value={3}>3x</option>
                      <option value={5}>5x</option>
                      <option value={10}>10x</option>
                    </select>

                    <div className="hidden md:flex items-center gap-2 px-1.5 border-l border-[#262626]">
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, candles.length - 1)}
                        value={replayIndex ?? 0}
                        onChange={(e) => {
                          setReplayPlaying(false);
                          preserveReplayViewRef.current = true;
                          setReplayIndex(Number(e.target.value));
                        }}
                        className="w-24 accent-[#2962FF] cursor-pointer"
                        aria-label="Replay bar position"
                      />
                      <span className="text-[10.5px] font-mono text-[#9CA3AF] tabular-nums whitespace-nowrap">
                        {(replayIndex ?? 0) + 1}/{candles.length}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayMode('off');
                        setReplayIndex(null);
                        setReplayHover(null);
                      }}
                      className="ml-0.5 px-2 py-1 rounded bg-[#F23645]/15 hover:bg-[#F23645] border border-[#F23645]/40 text-[#FCA5A5] hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      title="Exit Replay & jump to live chart"
                    >
                      <X className="w-3 h-3" />
                      <span>Exit</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* RSI Sub-Pane */}
          {indicators.rsi && (
            <div className="border-t border-[#262626] relative shrink-0">
              <span className="absolute top-1 left-2 z-10 text-[10px] font-mono text-[#A855F7] pointer-events-none">
                RSI (14)
              </span>
              <div ref={rsiContainerRef} className="w-full h-[110px]" />
            </div>
          )}

          {/* MACD Sub-Pane */}
          {indicators.macd && (
            <div className="border-t border-[#262626] relative shrink-0">
              <span className="absolute top-1 left-2 z-10 text-[10px] font-mono text-[#2962FF] pointer-events-none">
                MACD (12, 26, 9)
              </span>
              <div ref={macdContainerRef} className="w-full h-[115px]" />
            </div>
          )}

          {/* Custom Pine Script Sub-Panes (overlay = false) */}
          {pineScripts
            .filter((sc) => sc.visible && compiledPineMap[sc.id] && !compiledPineMap[sc.id].overlay)
            .map((sc) => (
              <PineSubPane
                key={sc.id}
                id={sc.id}
                title={sc.title}
                result={compiledPineMap[sc.id]}
                mainChartRef={chartRef}
                onEdit={() => {
                  setPineEditingId(sc.id);
                  setPineDraftTitle(sc.title);
                  setPineDraftCode(sc.code);
                  setPineDraftOverlay(sc.overlay);
                  setPineDraftError(compiledPineMap[sc.id]?.error || null);
                  setPineOpen(true);
                }}
                onToggleVisible={() =>
                  setPineScripts((prev) => prev.map((x) => (x.id === sc.id ? { ...x, visible: !x.visible } : x)))
                }
                onRemove={() => {
                  setPineScripts((prev) => prev.filter((x) => x.id !== sc.id));
                  if (pineEditingId === sc.id) setPineEditingId(null);
                }}
              />
            ))}

          {/* Authentic TradingView Bottom Status & Quick Range Bar */}
          <div className="relative h-[42px] bg-[#0f0f0f] border-t border-[#262626] px-3 flex items-center justify-between gap-2 shrink-0 select-none">
            <div className="flex items-center gap-1 overflow-x-auto">
              {(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', 'ALL'] as const).map((rng) => (
                <button
                  key={rng}
                  type="button"
                  onClick={() => jumpToRange(rng)}
                  className="px-2.5 py-1.5 rounded-md text-[13px] font-medium text-[#d1d4dc] hover:text-white hover:bg-[#262626] cursor-pointer transition-colors whitespace-nowrap"
                  title={`Zoom visible chart to ${rng}`}
                >
                  {rng === 'ALL' ? 'All' : rng}
                </button>
              ))}
              {customRanges.map((cr) => (
                <div
                  key={cr.id}
                  className="group flex items-center rounded-md bg-[#2962FF]/10 hover:bg-[#2962FF]/25 text-[#93C5FD] transition-colors shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (cr.kind === 'duration' && cr.value && cr.unit) {
                        jumpToDurationDays(cr.value * CUSTOM_RANGE_UNIT_DAYS[cr.unit]);
                      } else if (cr.kind === 'dates' && cr.fromDate && cr.toDate) {
                        jumpToDateRange(cr.fromDate, cr.toDate);
                      }
                    }}
                    className="pl-2 pr-1 py-1 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                    title={
                      cr.kind === 'dates'
                        ? `Custom range: ${cr.fromDate} → ${cr.toDate}`
                        : `Custom range: ${cr.value}${cr.unit}`
                    }
                  >
                    {cr.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomRanges((prev) => prev.filter((x) => x.id !== cr.id))}
                    className="pr-1.5 py-1 opacity-60 hover:opacity-100 cursor-pointer"
                    title={`Remove ${cr.label}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <span className="w-px h-5 bg-[#262626] mx-1.5 shrink-0" />
              <button
                type="button"
                onClick={openCustomRangePopover}
                className={`p-1.5 rounded-md cursor-pointer transition-colors shrink-0 ${
                  customRangeOpen
                    ? 'bg-[#2962FF]/25 text-[#93C5FD]'
                    : 'text-[#9598a1] hover:text-white hover:bg-[#262626]'
                }`}
                title="Custom date range / Go to date"
              >
                <Calendar className="w-4 h-4" />
              </button>
            </div>
            {customRangeOpen && (
              <div className="absolute left-3 bottom-full mb-2 z-50 w-72 bg-[#161616] border border-[#262626] rounded-lg shadow-2xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#B2B5BE]">
                    Custom Date Range
                  </span>
                  <button
                    type="button"
                    onClick={() => setCustomRangeOpen(false)}
                    className="text-[#868993] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded bg-[#0f0f0f] border border-[#262626] mb-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomRangeMode('dates');
                      setRangeError(null);
                    }}
                    className={`py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      customRangeMode === 'dates'
                        ? 'bg-[#2962FF] text-white'
                        : 'text-[#868993] hover:text-[#D1D4DC]'
                    }`}
                  >
                    Exact Dates
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomRangeMode('duration');
                      setRangeError(null);
                    }}
                    className={`py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      customRangeMode === 'duration'
                        ? 'bg-[#2962FF] text-white'
                        : 'text-[#868993] hover:text-[#D1D4DC]'
                    }`}
                  >
                    Duration
                  </button>
                </div>

                {customRangeMode === 'dates' ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const err = jumpToDateRange(rangeFromDate, rangeToDate);
                      if (err) {
                        setRangeError(err);
                        return;
                      }
                      setRangeError(null);
                      setCustomRangeOpen(false);
                    }}
                    className="flex flex-col gap-2"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#868993] mb-0.5">From</label>
                        <input
                          type="date"
                          value={rangeFromDate}
                          onChange={(e) => setRangeFromDate(e.target.value)}
                          className="w-full bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-1.5 py-1 text-[11px] text-[#F0F3FA] outline-none [color-scheme:dark]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#868993] mb-0.5">To</label>
                        <input
                          type="date"
                          value={rangeToDate}
                          onChange={(e) => setRangeToDate(e.target.value)}
                          className="w-full bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-1.5 py-1 text-[11px] text-[#F0F3FA] outline-none [color-scheme:dark]"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="submit"
                        className="flex-1 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-[11.5px] font-semibold text-white cursor-pointer"
                      >
                        Go
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const err = jumpToDateRange(rangeFromDate, rangeToDate);
                          if (err) {
                            setRangeError(err);
                            return;
                          }
                          const id = `dates:${rangeFromDate}:${rangeToDate}`;
                          const label = `${shortDateLabel(rangeFromDate)}–${shortDateLabel(rangeToDate)}`;
                          setCustomRanges((prev) =>
                            prev.some((x) => x.id === id)
                              ? prev
                              : [...prev, { id, label, kind: 'dates', fromDate: rangeFromDate, toDate: rangeToDate }]
                          );
                          setRangeError(null);
                          setCustomRangeOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#262626] text-[11.5px] text-[#D1D4DC] cursor-pointer"
                        title="Jump and save this range to the bottom bar"
                      >
                        Pin
                      </button>
                    </div>
                  </form>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = Number(rangeDurValue);
                      if (!Number.isFinite(v) || v <= 0 || v > 1000) {
                        setRangeError('Enter a valid positive number (e.g. 14 or 1.5).');
                        return;
                      }
                      jumpToDurationDays(v * CUSTOM_RANGE_UNIT_DAYS[rangeDurUnit]);
                      setRangeError(null);
                      setCustomRangeOpen(false);
                    }}
                    className="flex flex-col gap-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="any"
                        min={0.1}
                        max={1000}
                        placeholder="14"
                        value={rangeDurValue}
                        onChange={(e) => setRangeDurValue(e.target.value)}
                        className="w-20 bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-2 py-1 text-[12px] font-mono text-[#F0F3FA] outline-none"
                      />
                      <select
                        value={rangeDurUnit}
                        onChange={(e) => setRangeDurUnit(e.target.value as CustomRangeUnit)}
                        className="flex-1 bg-[#0f0f0f] border border-[#262626] rounded px-1.5 py-1 text-[11.5px] text-[#D1D4DC] outline-none cursor-pointer"
                      >
                        <option value="D">Days</option>
                        <option value="W">Weeks</option>
                        <option value="M">Months</option>
                        <option value="Y">Years</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="submit"
                        className="flex-1 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-[11.5px] font-semibold text-white cursor-pointer"
                      >
                        Go
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const v = Number(rangeDurValue);
                          if (!Number.isFinite(v) || v <= 0 || v > 1000) {
                            setRangeError('Enter a valid positive number (e.g. 14 or 1.5).');
                            return;
                          }
                          const cleanV = Number(v.toFixed(2));
                          const id = `dur:${cleanV}${rangeDurUnit}`;
                          const label = `${cleanV}${rangeDurUnit}`;
                          setCustomRanges((prev) =>
                            prev.some((x) => x.id === id)
                              ? prev
                              : [...prev, { id, label, kind: 'duration', value: cleanV, unit: rangeDurUnit }]
                          );
                          jumpToDurationDays(cleanV * CUSTOM_RANGE_UNIT_DAYS[rangeDurUnit]);
                          setRangeError(null);
                          setCustomRangeOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#262626] text-[11.5px] text-[#D1D4DC] cursor-pointer"
                        title="Jump and save this range to the bottom bar"
                      >
                        Pin
                      </button>
                    </div>
                  </form>
                )}

                {rangeError && <div className="mt-2 text-[10.5px] text-[#F23645]">{rangeError}</div>}
                <div className="mt-2.5 pt-2 border-t border-[#262626] flex items-center justify-between text-[10.5px]">
                  <span className="text-[#5D606B]">
                    {chartCandles.length > 0
                      ? `${unixSecToIsoDate(chartCandles[0].time)} → ${unixSecToIsoDate(chartCandles[chartCandles.length - 1].time)}`
                      : 'No bars loaded'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                      chartRef.current?.timeScale().fitContent();
                      setChartRev((n) => n + 1);
                      setCustomRangeOpen(false);
                    }}
                    className="text-[#93C5FD] hover:text-white cursor-pointer"
                  >
                    Fit All
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="hidden sm:inline text-[12.5px] font-mono text-[#d1d4dc] tabular-nums">
                {localClockLabel}
              </span>
              <span className="hidden sm:block w-px h-4 bg-[#262626]" />
              <button
                type="button"
                onClick={() => {
                  chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                  setChartRev((n) => n + 1);
                }}
                className="px-2 py-1 rounded-md text-[12.5px] font-mono font-semibold text-[#d1d4dc] hover:text-white hover:bg-[#262626] cursor-pointer transition-colors"
                title="Reset vertical price scale to auto"
              >
                auto
              </button>
              <button
                type="button"
                onClick={() => setIndicatorsOpen((o) => !o)}
                className="p-1.5 rounded-md text-[#9598a1] hover:text-white hover:bg-[#262626] cursor-pointer transition-colors"
                title="Chart indicators & settings"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Right Docked Chart AI Drawing Assistant */}
        {aiOpen && (
          <div className="w-80 shrink-0 bg-[#161616] border-l border-[#262626] flex flex-col">
            <div className="px-3 py-2 border-b border-[#262626] flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#2962FF]" />
                <span className="text-[12.5px] font-bold text-[#F0F3FA]">Chart AI</span>
                <span className="text-[10px] font-mono text-[#868993]">{symbol}</span>
              </div>
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                className="p-1 text-[#868993] hover:text-white cursor-pointer"
                title="Collapse Chart AI"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div ref={aiScrollRef} className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5 text-[12px]">
              {aiMessages.length === 0 ? (
                <div className="flex flex-col gap-2.5">
                  <p className="text-[#868993] text-[11.5px] leading-relaxed">
                    Ask me to draw directly on <strong className="text-[#F0F3FA]">{symbol}</strong> — trendlines, support &amp; resistance, channels, Fib retracements, reversals, or Long/Short positions with SL &amp; TP.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {(aiRangeMeta
                      ? [
                          'Analyze this selected range in detail',
                          'Mark key support & resistance in this range',
                          'Draw trendline & reversals in this range',
                          'Add Fibonacci retracement across this range',
                        ]
                      : AI_QUICK_PROMPTS
                    ).map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        onClick={() => void sendAiPrompt(qp)}
                        className="text-left px-2.5 py-2 rounded-md bg-[#0f0f0f] hover:bg-[#1f1f1f] border border-[#262626] hover:border-[#2962FF]/50 text-[11.5px] text-[#D1D4DC] cursor-pointer transition-colors"
                      >
                        {qp}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                aiMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-lg px-2.5 py-2 ${
                      m.role === 'user'
                        ? 'bg-[#2962FF]/20 border border-[#2962FF]/40 text-[#F0F3FA] self-end max-w-[92%]'
                        : m.error
                        ? 'bg-[#F23645]/15 border border-[#F23645]/40 text-[#FCA5A5]'
                        : 'bg-[#0f0f0f] border border-[#262626] text-[#D1D4DC]'
                    }`}
                  >
                    {m.selectedRange && (
                      <div className="mb-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/15 border border-[#2962FF]/35 text-[9.5px] font-mono text-[#93C5FD]">
                        <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                        <span>
                          {m.selectedRange.fromLabel} – {m.selectedRange.toLabel} ({m.selectedRange.barCount}b)
                        </span>
                      </div>
                    )}
                    <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
                    {m.appSignal && (
                      <div className="mt-1.5 pt-1.5 border-t border-[#262626] space-y-1 font-mono text-[10px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold border ${
                              m.appSignal.direction === 'long'
                                ? 'bg-[#089981]/20 text-[#34D399] border-[#089981]/50'
                                : m.appSignal.direction === 'short'
                                ? 'bg-[#F23645]/20 text-[#FB7185] border-[#F23645]/50'
                                : 'bg-[#F59E0B]/20 text-[#FCD34D] border-[#F59E0B]/50'
                            }`}
                          >
                            {m.appSignal.signal}
                          </span>
                          <span className="text-[#9598a1]">
                            {m.appSignal.confidence}% · Grade {m.appSignal.grade}
                            {m.appSignal.riskReward != null ? ` · R:R ${m.appSignal.riskReward.toFixed(2)}` : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[#D1D4DC]">
                          <span>Entry ${fmtChartPrice(m.appSignal.entryPrice)}</span>
                          {m.appSignal.stopLoss != null && (
                            <span className="text-[#FB7185]">SL ${fmtChartPrice(m.appSignal.stopLoss)}</span>
                          )}
                          {m.appSignal.takeProfit != null && (
                            <span className="text-[#34D399]">TP ${fmtChartPrice(m.appSignal.takeProfit)}</span>
                          )}
                          {m.appSignal.takeProfit2 != null && (
                            <span className="text-cyan-300">TP2 ${fmtChartPrice(m.appSignal.takeProfit2)}</span>
                          )}
                        </div>
                      </div>
                    )}
                    {m.actionsApplied && m.actionsApplied.length > 0 && (
                      <div className="mt-1.5 pt-1.5 border-t border-[#262626] flex flex-wrap items-center gap-1">
                        {m.actionsApplied.map((lbl, i) => (
                          <span key={`${m.id}-a-${i}`} className="px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#93C5FD] text-[10px] font-mono">
                            {lbl}
                          </span>
                        ))}
                        {m.undoSnapshot && (
                          <button
                            type="button"
                            onClick={() => {
                              cancelAiAnimation(false);
                              setDrawings(m.undoSnapshot!);
                            }}
                            className="ml-auto text-[10px] font-mono text-[#868993] hover:text-white underline cursor-pointer"
                          >
                            Undo
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
              {aiBusy && (
                <div className="px-2.5 py-2 rounded-lg bg-[#0f0f0f] border border-[#262626] text-[11.5px] text-[#868993] font-mono">
                  {aiRangeMeta
                    ? `Analyzing ${aiRangeMeta.fromLabel} – ${aiRangeMeta.toLabel} (${aiRangeMeta.barCount} bars)...`
                    : `Analyzing ${symbol} candles & drawing...`}
                </div>
              )}
            </div>

            {/* Optional AI Focus Range Control Bar */}
            <div className="px-2.5 py-1.5 border-t border-[#262626] bg-[#121212] flex items-center justify-between gap-2 text-[10.5px]">
              {aiRangeMeta ? (
                <>
                  <div className="flex items-center gap-1.5 min-w-0 text-[#93C5FD] font-mono">
                    <ArrowLeftRight className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {aiRangeMeta.fromLabel} – {aiRangeMeta.toLabel} ({aiRangeMeta.barCount}b)
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAiRangeDraftStart(null);
                        setAiRangeMode(true);
                      }}
                      className="px-1.5 py-0.5 rounded bg-[#1f1f1f] hover:bg-[#2a2a2a] text-[#d1d4dc] hover:text-white cursor-pointer"
                      title="Pick a different range"
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAiRange(null);
                        setAiRangeMode(false);
                        setAiRangeDraftStart(null);
                        setAiRangeHoverTime(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-[#F23645]/15 hover:bg-[#F23645]/35 text-[#FCA5A5] hover:text-white cursor-pointer"
                      title="Clear range and look at full chart"
                    >
                      Clear
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="text-[#868993] truncate">
                    {aiRangeMode ? 'Select start & end on chart...' : 'Scope: Full chart (optional)'}
                  </span>
                  <button
                    type="button"
                    disabled={candles.length < 5}
                    onClick={() => {
                      if (aiRangeMode) {
                        setAiRangeMode(false);
                        setAiRangeDraftStart(null);
                        setAiRangeHoverTime(null);
                        aiRangeDragStartedRef.current = null;
                      } else {
                        setActiveTool('cursor');
                        setDraftStart(null);
                        setDraftCurrent(null);
                        setSelectedId(null);
                        setAiRangeDraftStart(null);
                        setAiRangeMode(true);
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 disabled:opacity-40 ${
                      aiRangeMode
                        ? 'bg-[#2962FF] text-white'
                        : 'bg-[#1f1f1f] hover:bg-[#2962FF]/25 border border-[#2f2f2f] text-[#d1d4dc] hover:text-[#93C5FD]'
                    }`}
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>{aiRangeMode ? 'Cancel' : 'Select range'}</span>
                  </button>
                </>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendAiPrompt();
              }}
              className="p-2.5 border-t border-[#262626] flex items-center gap-1.5"
            >
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder={
                  aiRangeMeta
                    ? `Ask about ${aiRangeMeta.fromLabel} – ${aiRangeMeta.toLabel}...`
                    : 'Draw S/R, long w/ TP, reversals...'
                }
                className="flex-1 min-w-0 bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-[12px] text-[#F0F3FA] outline-none placeholder-[#5D606B]"
              />
              <button
                type="submit"
                disabled={aiBusy || !aiInput.trim()}
                className="p-2 rounded bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-40 text-white cursor-pointer"
                title="Send"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Bottom Docked Pine Script Editor Drawer */}
      <PineEditorDrawer
        open={pineOpen}
        onClose={() => setPineOpen(false)}
        scripts={pineScripts}
        compiledMap={compiledPineMap}
        editingId={pineEditingId}
        draftTitle={pineDraftTitle}
        draftCode={pineDraftCode}
        draftOverlay={pineDraftOverlay}
        draftError={pineDraftError}
        onChangeTitle={setPineDraftTitle}
        onChangeCode={(v) => {
          setPineDraftCode(v);
          if (pineDraftError) setPineDraftError(null);
        }}
        onChangeOverlay={setPineDraftOverlay}
        onNewScript={() => {
          setPineEditingId(null);
          setPineDraftTitle('My Custom Indicator');
          setPineDraftCode(`//@version=5\nindicator("My Custom Indicator", overlay=true)\nlen = input.int(21, "Length")\nplot(ta.ema(close, len), title="EMA 21", color=#22D3EE, linewidth=2)`);
          setPineDraftOverlay(true);
          setPineDraftError(null);
        }}
        onLoadTemplate={(tid) => {
          const t = PINE_TEMPLATES.find((x) => x.id === tid);
          if (!t) return;
          setPineEditingId(null);
          setPineDraftTitle(t.name);
          setPineDraftCode(t.code);
          setPineDraftOverlay(t.overlay);
          setPineDraftError(null);
        }}
        onRunSave={() => {
          if (candlesRef.current.length === 0) {
            setPineDraftError('Wait for candles to load first.');
            return;
          }
          const res = compileAndRunPineScript(pineDraftCode, candlesRef.current, pineDraftTitle || 'Custom Indicator', pineDraftOverlay);
          if (!res.ok) {
            setPineDraftError(res.error || 'Pine Script compile error.');
            return;
          }
          setPineDraftError(null);
          const finalTitle = pineDraftTitle.trim() || res.title || 'Custom Indicator';
          const finalOverlay = pineDraftCode.includes('overlay=') ? res.overlay : pineDraftOverlay;
          if (pineEditingId) {
            setPineScripts((prev) =>
              prev.map((sc) =>
                sc.id === pineEditingId
                  ? { ...sc, title: finalTitle, overlay: finalOverlay, code: pineDraftCode, visible: true }
                  : sc
              )
            );
          } else {
            const newId = uid('pine');
            setPineScripts((prev) => [
              ...prev,
              { id: newId, title: finalTitle, overlay: finalOverlay, code: pineDraftCode, visible: true, createdBy: 'user' },
            ]);
            setPineEditingId(newId);
          }
        }}
        onEditScript={(cfg) => {
          setPineEditingId(cfg.id);
          setPineDraftTitle(cfg.title);
          setPineDraftCode(cfg.code);
          setPineDraftOverlay(cfg.overlay);
          setPineDraftError(compiledPineMap[cfg.id]?.error || null);
        }}
        onToggleScript={(id) =>
          setPineScripts((prev) => prev.map((sc) => (sc.id === id ? { ...sc, visible: !sc.visible } : sc)))
        }
        onDeleteScript={(id) => {
          setPineScripts((prev) => prev.filter((sc) => sc.id !== id));
          if (pineEditingId === id) setPineEditingId(null);
        }}
        onAskAiForIndicator={(idea) => {
          setAiOpen(true);
          void sendAiPrompt(`Create and add a custom Pine Script indicator on this chart: ${idea}`);
        }}
      />

      {/* Inline Text / Marker Prompt Modal */}
      {textModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-[#161616] border border-[#262626] rounded-lg p-3.5 shadow-xl">
            <h3 className="text-[13px] font-bold text-[#F0F3FA] mb-2">
              {textModal.mode === 'marker'
                ? 'Add Chart Marker'
                : textModal.mode === 'callout'
                ? 'Add Callout Bubble'
                : textModal.mode === 'flag'
                ? 'Add Flag Mark'
                : textModal.mode === 'anchored_note'
                ? 'Add Anchored Note'
                : 'Add Text Annotation'}
            </h3>
            <input
              autoFocus
              type="text"
              value={textInputVal}
              onChange={(e) => setTextInputVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') confirmTextModal();
                if (e.key === 'Escape') setTextModal(null);
              }}
              placeholder={textModal.mode === 'marker' ? 'e.g. Bull Reversal, BOS' : 'Enter note...'}
              className="w-full bg-[#0f0f0f] border border-[#262626] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-[12.5px] text-[#F0F3FA] outline-none mb-3"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTextModal(null)}
                className="px-2.5 py-1 rounded bg-[#1f1f1f] text-[12px] text-[#B2B5BE] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmTextModal}
                className="px-3 py-1 rounded bg-[#2962FF] text-[12px] font-semibold text-white cursor-pointer"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
