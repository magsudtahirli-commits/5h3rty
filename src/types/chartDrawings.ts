import { Timeframe } from './market';

export type PureChartType = 'candlestick' | 'hollow' | 'bar' | 'line' | 'area';

export type ChartDrawingTool =
  | 'cursor'
  // Lines & Channels
  | 'trendline'
  | 'ray'
  | 'extended_line'
  | 'info_line'
  | 'trend_angle'
  | 'horizontal_line'
  | 'horizontal_ray'
  | 'vertical_line'
  | 'cross_line'
  | 'channel'
  | 'flat_top_bottom'
  | 'disjoint_channel'
  | 'regression_trend'
  // Fib, Gann & Pitchforks
  | 'fib'
  | 'fib_extension'
  | 'fib_channel'
  | 'fib_time_zone'
  | 'fib_fan'
  | 'gann_box'
  | 'pitchfork'
  // Brushes & Shapes
  | 'brush'
  | 'highlighter'
  | 'zone'
  | 'rotated_rect'
  | 'ellipse'
  | 'triangle'
  | 'polyline'
  | 'curve'
  | 'arc'
  | 'arrow_marker'
  | 'double_arrow'
  // Annotations & Callouts
  | 'text'
  | 'callout'
  | 'price_label'
  | 'flag'
  | 'marker'
  | 'anchored_note'
  // Patterns & Elliott Waves
  | 'xabcd'
  | 'abcd'
  | 'head_shoulders'
  | 'elliott_impulse'
  | 'elliott_correction'
  | 'triangle_pattern'
  | 'cyclic_lines'
  // Prediction & Measurement
  | 'position_long'
  | 'position_short'
  | 'forecast'
  | 'price_range'
  | 'date_range'
  | 'date_price_range'
  | 'ruler'
  | 'eraser';

export interface ChartPoint {
  time: number; // unix seconds (matches lightweight-charts UTCTimestamp)
  price: number;
}

export type ChartDrawingLineStyle = 'solid' | 'dashed' | 'dotted';

interface BaseDrawing {
  id: string;
  color: string;
  lineWidth?: number;
  lineStyle?: ChartDrawingLineStyle;
  label?: string;
  createdBy?: 'user' | 'ai';
  locked?: boolean;
}

export interface TrendlineDrawing extends BaseDrawing {
  type:
    | 'trendline'
    | 'ray'
    | 'extended_line'
    | 'info_line'
    | 'trend_angle'
    | 'arrow_marker'
    | 'double_arrow'
    | 'forecast';
  p1: ChartPoint;
  p2: ChartPoint;
  extendRight?: boolean;
}

export interface ChannelDrawing extends BaseDrawing {
  type: 'channel' | 'flat_top_bottom' | 'fib_channel';
  p1: ChartPoint;
  p2: ChartPoint;
  offsetPrice: number;
}

export interface RegressionTrendDrawing extends BaseDrawing {
  type: 'regression_trend';
  p1: ChartPoint;
  p2: ChartPoint;
  midStart?: number;
  midEnd?: number;
  stdDev?: number;
}

export interface HorizontalLineDrawing extends BaseDrawing {
  type: 'horizontal_line';
  price: number;
}

export interface HorizontalRayDrawing extends BaseDrawing {
  type: 'horizontal_ray';
  time: number;
  price: number;
}

export interface VerticalLineDrawing extends BaseDrawing {
  type: 'vertical_line';
  time: number;
}

export interface CrossLineDrawing extends BaseDrawing {
  type: 'cross_line';
  time: number;
  price: number;
}

export interface ZoneDrawing extends BaseDrawing {
  type: 'zone' | 'ellipse' | 'gann_box' | 'price_range' | 'date_range' | 'date_price_range' | 'ruler';
  p1: ChartPoint;
  p2: ChartPoint;
  fillColor?: string;
}

export interface FibDrawing extends BaseDrawing {
  type: 'fib' | 'fib_time_zone' | 'fib_fan';
  p1: ChartPoint; // anchor 1 (0% or 100%)
  p2: ChartPoint; // anchor 2
}

export interface ThreePointDrawing extends BaseDrawing {
  type: 'fib_extension' | 'pitchfork' | 'triangle' | 'curve' | 'arc' | 'rotated_rect' | 'disjoint_channel';
  p1: ChartPoint;
  p2: ChartPoint;
  p3: ChartPoint;
}

export interface FreehandDrawing extends BaseDrawing {
  type: 'brush' | 'highlighter';
  points: ChartPoint[];
}

export interface MultiPointDrawing extends BaseDrawing {
  type:
    | 'polyline'
    | 'xabcd'
    | 'abcd'
    | 'head_shoulders'
    | 'elliott_impulse'
    | 'elliott_correction'
    | 'triangle_pattern';
  points: ChartPoint[];
}

export interface CyclicLinesDrawing extends BaseDrawing {
  type: 'cyclic_lines';
  p1: ChartPoint;
  p2: ChartPoint;
}

export interface PositionDrawing extends BaseDrawing {
  type: 'position_long' | 'position_short';
  entryTime: number;
  endTime: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
}

export interface MarkerDrawing extends BaseDrawing {
  type: 'marker';
  time: number;
  price: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  text: string;
}

export interface TextDrawing extends BaseDrawing {
  type: 'text' | 'callout' | 'price_label' | 'flag' | 'anchored_note';
  time: number;
  price: number;
  text: string;
}

export type ChartDrawing =
  | TrendlineDrawing
  | ChannelDrawing
  | RegressionTrendDrawing
  | HorizontalLineDrawing
  | HorizontalRayDrawing
  | VerticalLineDrawing
  | CrossLineDrawing
  | ZoneDrawing
  | FibDrawing
  | ThreePointDrawing
  | FreehandDrawing
  | MultiPointDrawing
  | CyclicLinesDrawing
  | PositionDrawing
  | MarkerDrawing
  | TextDrawing;

export interface PureChartIndicators {
  volume: boolean;
  ema9: boolean;
  ema20: boolean;
  ema50: boolean;
  ema200: boolean;
  sma20: boolean;
  sma50: boolean;
  sma200: boolean;
  bb: boolean;
  vwap: boolean;
  supertrend: boolean;
  rsi: boolean;
  macd: boolean;
}

export const DEFAULT_PURE_CHART_INDICATORS: PureChartIndicators = {
  volume: true,
  ema9: false,
  ema20: false,
  ema50: false,
  ema200: false,
  sma20: false,
  sma50: false,
  sma200: false,
  bb: false,
  vwap: false,
  supertrend: false,
  rsi: false,
  macd: false,
};

export interface PineIndicatorConfig {
  id: string;
  title: string;
  overlay: boolean;
  code: string;
  visible: boolean;
  createdBy?: 'user' | 'ai';
}

export interface ChartAiAction {
  action:
    | 'add_trendline'
    | 'add_ray'
    | 'add_channel'
    | 'add_horizontal_line'
    | 'add_zone'
    | 'add_fib'
    | 'add_position_long'
    | 'add_position_short'
    | 'add_marker'
    | 'add_text'
    | 'toggle_indicator'
    | 'add_pine_indicator'
    | 'remove_pine_indicator'
    | 'clear_drawings'
    | 'remove_by_label';
  label?: string;
  text?: string;
  title?: string;
  pineScript?: string;
  overlay?: boolean;
  color?: string;
  lineStyle?: ChartDrawingLineStyle;
  lineWidth?: number;
  extendRight?: boolean;
  price?: number;
  t1Index?: number; // candle index from start (or negative from end: -1 = latest bar)
  p1Price?: number;
  t2Index?: number;
  p2Price?: number;
  offsetPrice?: number;
  entryIndex?: number;
  endIndex?: number;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  markerPosition?: 'aboveBar' | 'belowBar' | 'inBar';
  markerShape?: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  indicator?: keyof PureChartIndicators;
  enabled?: boolean;
}

export interface ChartAiSelectedRange {
  fromTime: number; // unix seconds (inclusive start)
  toTime: number; // unix seconds (inclusive end)
  barCount: number;
  fromLabel?: string;
  toLabel?: string;
}

export interface ChartAiRequestPayload {
  symbol: string;
  timeframe: Timeframe;
  displayTimeframe?: string;
  prompt: string;
  candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
  existingDrawings: Array<{ id: string; type: string; label?: string; price?: number }>;
  activeIndicators: Partial<PureChartIndicators>;
  customIndicators?: Array<{ id: string; title: string; overlay: boolean; visible: boolean }>;
  selectedRange?: ChartAiSelectedRange | null;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface ChartAiAppSignalSummary {
  signal: string;
  confidence: number;
  grade: string;
  score: number;
  direction: 'long' | 'short' | 'neutral';
  entryPrice: number;
  entryZone?: { low: number; high: number } | null;
  stopLoss: number | null;
  takeProfit: number | null;
  takeProfit2?: number | null;
  riskReward?: number | null;
  timeframe?: Timeframe;
  setupType?: string;
}

export interface ChartAiResponsePayload {
  reply: string;
  actions: ChartAiAction[];
  model?: string;
  appSignal?: ChartAiAppSignalSummary | null;
  selectedRange?: ChartAiSelectedRange | null;
}

export interface ChartAiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  actionsApplied?: string[];
  appSignal?: ChartAiAppSignalSummary | null;
  selectedRange?: ChartAiSelectedRange | null;
  undoSnapshot?: ChartDrawing[];
  error?: boolean;
}
