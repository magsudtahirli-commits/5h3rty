import { ChartDrawingTool } from '../../types/chartDrawings';

export type DrawingToolCategoryId =
  | 'lines'
  | 'fib_gann'
  | 'patterns'
  | 'prediction'
  | 'shapes'
  | 'annotations';

export interface DrawingToolDef {
  id: ChartDrawingTool;
  label: string;
  shortLabel: string;
  clicks: number | 'freehand' | 'multi' | 'modal';
  defaultColor: string;
  category: DrawingToolCategoryId;
  hint: string;
}

export interface DrawingToolCategory {
  id: DrawingToolCategoryId;
  label: string;
  defaultTool: ChartDrawingTool;
  tools: DrawingToolDef[];
}

export const TRADINGVIEW_DRAWING_CATEGORIES: DrawingToolCategory[] = [
  {
    id: 'lines',
    label: 'Trend Line Tools',
    defaultTool: 'trendline',
    tools: [
      { id: 'trendline', label: 'Trend Line', shortLabel: 'Trend', clicks: 2, defaultColor: '#2962FF', category: 'lines', hint: '2 clicks' },
      { id: 'ray', label: 'Ray', shortLabel: 'Ray', clicks: 2, defaultColor: '#2962FF', category: 'lines', hint: 'Infinite right' },
      { id: 'extended_line', label: 'Extended Line', shortLabel: 'Extend', clicks: 2, defaultColor: '#2962FF', category: 'lines', hint: 'Both sides' },
      { id: 'info_line', label: 'Info Line', shortLabel: 'Info', clicks: 2, defaultColor: '#38BDF8', category: 'lines', hint: 'Price, %, bars' },
      { id: 'trend_angle', label: 'Trend Angle', shortLabel: 'Angle', clicks: 2, defaultColor: '#F59E0B', category: 'lines', hint: 'Shows degrees' },
      { id: 'horizontal_line', label: 'Horizontal Line', shortLabel: 'H-Line', clicks: 1, defaultColor: '#2962FF', category: 'lines', hint: '1 click S/R' },
      { id: 'horizontal_ray', label: 'Horizontal Ray', shortLabel: 'H-Ray', clicks: 1, defaultColor: '#2962FF', category: 'lines', hint: '1 click right' },
      { id: 'vertical_line', label: 'Vertical Line', shortLabel: 'V-Line', clicks: 1, defaultColor: '#94A3B8', category: 'lines', hint: '1 click date' },
      { id: 'cross_line', label: 'Cross Line', shortLabel: 'Cross', clicks: 1, defaultColor: '#94A3B8', category: 'lines', hint: '1 click H+V' },
      { id: 'channel', label: 'Parallel Channel', shortLabel: 'Channel', clicks: 2, defaultColor: '#2962FF', category: 'lines', hint: '2 clicks' },
      { id: 'flat_top_bottom', label: 'Flat Top/Bottom', shortLabel: 'Flat Ch', clicks: 2, defaultColor: '#A855F7', category: 'lines', hint: '2 clicks' },
      { id: 'disjoint_channel', label: 'Disjoint Channel', shortLabel: 'Disjoint', clicks: 3, defaultColor: '#60A5FA', category: 'lines', hint: '3 clicks' },
      { id: 'regression_trend', label: 'Regression Trend', shortLabel: 'Regress', clicks: 2, defaultColor: '#06B6D4', category: 'lines', hint: '±2σ channel' },
    ],
  },
  {
    id: 'fib_gann',
    label: 'Fib, Gann & Pitchforks',
    defaultTool: 'fib',
    tools: [
      { id: 'fib', label: 'Fib Retracement', shortLabel: 'Fib Ret', clicks: 2, defaultColor: '#2962FF', category: 'fib_gann', hint: '2 clicks' },
      { id: 'fib_extension', label: 'Trend-Based Fib Extension', shortLabel: 'Fib Ext', clicks: 3, defaultColor: '#089981', category: 'fib_gann', hint: '3 clicks A-B-C' },
      { id: 'fib_channel', label: 'Fib Channel', shortLabel: 'Fib Ch', clicks: 2, defaultColor: '#F59E0B', category: 'fib_gann', hint: '2 clicks' },
      { id: 'fib_time_zone', label: 'Fib Time Zone', shortLabel: 'Fib Time', clicks: 2, defaultColor: '#A855F7', category: 'fib_gann', hint: '2 clicks' },
      { id: 'fib_fan', label: 'Fib Speed Resistance Fan', shortLabel: 'Fib Fan', clicks: 2, defaultColor: '#06B6D4', category: 'fib_gann', hint: '2 clicks' },
      { id: 'gann_box', label: 'Gann Box', shortLabel: 'Gann', clicks: 2, defaultColor: '#F472B6', category: 'fib_gann', hint: '2 clicks' },
      { id: 'pitchfork', label: "Andrews' Pitchfork", shortLabel: 'Pitchfork', clicks: 3, defaultColor: '#38BDF8', category: 'fib_gann', hint: '3 clicks A-B-C' },
    ],
  },
  {
    id: 'patterns',
    label: 'Patterns & Elliott Waves',
    defaultTool: 'xabcd',
    tools: [
      { id: 'xabcd', label: 'XABCD Harmonic Pattern', shortLabel: 'XABCD', clicks: 5, defaultColor: '#2962FF', category: 'patterns', hint: '5 clicks' },
      { id: 'abcd', label: 'ABCD Pattern', shortLabel: 'ABCD', clicks: 4, defaultColor: '#06B6D4', category: 'patterns', hint: '4 clicks' },
      { id: 'head_shoulders', label: 'Head & Shoulders', shortLabel: 'H&S', clicks: 7, defaultColor: '#F59E0B', category: 'patterns', hint: '7 clicks' },
      { id: 'elliott_impulse', label: 'Elliott Impulse (1-5)', shortLabel: 'EW 1-5', clicks: 6, defaultColor: '#089981', category: 'patterns', hint: '6 clicks 0-5' },
      { id: 'elliott_correction', label: 'Elliott Correction (A-C)', shortLabel: 'EW ABC', clicks: 4, defaultColor: '#F23645', category: 'patterns', hint: '4 clicks 0-C' },
      { id: 'triangle_pattern', label: 'Triangle Pattern', shortLabel: 'Tri Pat', clicks: 4, defaultColor: '#A855F7', category: 'patterns', hint: '4 clicks A-D' },
      { id: 'cyclic_lines', label: 'Cyclic Lines', shortLabel: 'Cycles', clicks: 2, defaultColor: '#94A3B8', category: 'patterns', hint: '2 clicks' },
    ],
  },
  {
    id: 'prediction',
    label: 'Prediction & Measurement',
    defaultTool: 'position_long',
    tools: [
      { id: 'position_long', label: 'Long Position (TP/SL)', shortLabel: 'Long', clicks: 1, defaultColor: '#089981', category: 'prediction', hint: '1 click' },
      { id: 'position_short', label: 'Short Position (TP/SL)', shortLabel: 'Short', clicks: 1, defaultColor: '#F23645', category: 'prediction', hint: '1 click' },
      { id: 'forecast', label: 'Forecast Arrow', shortLabel: 'Forecast', clicks: 2, defaultColor: '#089981', category: 'prediction', hint: '2 clicks' },
      { id: 'price_range', label: 'Price Range', shortLabel: 'Price Δ', clicks: 2, defaultColor: '#38BDF8', category: 'prediction', hint: '2 clicks' },
      { id: 'date_range', label: 'Date Range', shortLabel: 'Date Δ', clicks: 2, defaultColor: '#A855F7', category: 'prediction', hint: '2 clicks' },
      { id: 'date_price_range', label: 'Date & Price Range', shortLabel: 'D+P Δ', clicks: 2, defaultColor: '#2962FF', category: 'prediction', hint: '2 clicks' },
      { id: 'ruler', label: 'Measure Ruler', shortLabel: 'Ruler', clicks: 2, defaultColor: '#F59E0B', category: 'prediction', hint: 'Quick measure' },
    ],
  },
  {
    id: 'shapes',
    label: 'Brushes & Geometric Shapes',
    defaultTool: 'zone',
    tools: [
      { id: 'brush', label: 'Brush', shortLabel: 'Brush', clicks: 'freehand', defaultColor: '#2962FF', category: 'shapes', hint: 'Hold & drag' },
      { id: 'highlighter', label: 'Highlighter', shortLabel: 'Highlight', clicks: 'freehand', defaultColor: '#FDE047', category: 'shapes', hint: 'Hold & drag' },
      { id: 'zone', label: 'Rectangle / Zone', shortLabel: 'Rect', clicks: 2, defaultColor: '#2962FF', category: 'shapes', hint: '2 clicks' },
      { id: 'rotated_rect', label: 'Rotated Rectangle', shortLabel: 'Rot Rect', clicks: 3, defaultColor: '#60A5FA', category: 'shapes', hint: '3 clicks' },
      { id: 'ellipse', label: 'Ellipse / Circle', shortLabel: 'Ellipse', clicks: 2, defaultColor: '#A855F7', category: 'shapes', hint: '2 clicks' },
      { id: 'triangle', label: 'Triangle', shortLabel: 'Triangle', clicks: 3, defaultColor: '#06B6D4', category: 'shapes', hint: '3 clicks' },
      { id: 'polyline', label: 'Path / Polyline', shortLabel: 'Path', clicks: 'multi', defaultColor: '#F59E0B', category: 'shapes', hint: 'Enter to finish' },
      { id: 'curve', label: 'Curve', shortLabel: 'Curve', clicks: 3, defaultColor: '#38BDF8', category: 'shapes', hint: '3 clicks' },
      { id: 'arc', label: 'Arc', shortLabel: 'Arc', clicks: 3, defaultColor: '#F472B6', category: 'shapes', hint: '3 clicks' },
      { id: 'arrow_marker', label: 'Arrow', shortLabel: 'Arrow', clicks: 2, defaultColor: '#089981', category: 'shapes', hint: '2 clicks' },
      { id: 'double_arrow', label: 'Double Arrow', shortLabel: '2-Arrow', clicks: 2, defaultColor: '#F23645', category: 'shapes', hint: '2 clicks' },
    ],
  },
  {
    id: 'annotations',
    label: 'Annotation Tools',
    defaultTool: 'text',
    tools: [
      { id: 'text', label: 'Text', shortLabel: 'Text', clicks: 'modal', defaultColor: '#F0F3FA', category: 'annotations', hint: '1 click' },
      { id: 'callout', label: 'Callout Bubble', shortLabel: 'Callout', clicks: 'modal', defaultColor: '#38BDF8', category: 'annotations', hint: '1 click' },
      { id: 'price_label', label: 'Price Label', shortLabel: 'Price Lbl', clicks: 1, defaultColor: '#2962FF', category: 'annotations', hint: '1 click' },
      { id: 'flag', label: 'Flag Mark', shortLabel: 'Flag', clicks: 'modal', defaultColor: '#F59E0B', category: 'annotations', hint: '1 click' },
      { id: 'marker', label: 'Reversal / Event Marker', shortLabel: 'Marker', clicks: 'modal', defaultColor: '#F59E0B', category: 'annotations', hint: '1 click' },
      { id: 'anchored_note', label: 'Anchored Note', shortLabel: 'Note', clicks: 'modal', defaultColor: '#A855F7', category: 'annotations', hint: '1 click' },
    ],
  },
];

export const DRAWING_TOOL_MAP: Record<string, DrawingToolDef> = {};
for (const cat of TRADINGVIEW_DRAWING_CATEGORIES) {
  for (const t of cat.tools) {
    DRAWING_TOOL_MAP[t.id] = t;
  }
}

export function getToolDef(id: ChartDrawingTool): DrawingToolDef | null {
  return DRAWING_TOOL_MAP[id] || null;
}

export function findCategoryForTool(id: ChartDrawingTool): DrawingToolCategoryId | null {
  return DRAWING_TOOL_MAP[id]?.category || null;
}
