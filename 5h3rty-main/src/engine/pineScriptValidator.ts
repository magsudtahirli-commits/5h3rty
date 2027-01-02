import { OHLCV } from '../types/market';
import { compileAndRunPineScript, PineCompileResult } from './pineScriptEngine';

/**
 * Single authoritative Pine Script v5 engine spec shared by Chart AI and AI Chat prompts
 * (and by the automatic server-side compile/repair loop).
 */
export const PINE_ENGINE_SPEC_PROMPT = [
  'Strict Pine Script v5 engine rules (must compile with zero errors):',
  '- Header: //@version=5 on line 1, then indicator("Clear Title", overlay=true) for price-scale indicators or indicator("Clear Title", overlay=false) for oscillators/sub-panes.',
  '- Inputs: input.int, input.float, input.bool, input.string (options=[...] allowed), input.color, input.source.',
  '- Built-in series: open, high, low, close, volume, hl2, hlc3, ohlc4, hlcc4, bar_index, time, na.',
  '- Supported TA functions:',
  '  * Moving averages: ta.sma(src, len), ta.ema(src, len), ta.rma(src, len), ta.wma(src, len), ta.hma(src, len), ta.vwma(src, len), ta.alma(src, len, offset, sigma), ta.swma(src), ta.vwap(hlc3).',
  '  * Oscillators & momentum: ta.rsi(src, len), ta.cci(src, len), ta.mfi(src, len), ta.wpr(len), ta.cmo(src, len), ta.tsi(src, shortLen, longLen), ta.stoch(close, high, low, len), ta.roc(src, len), ta.mom(src, len), ta.change(src, len), ta.percentrank(src, len).',
  '  * Volatility & trend: ta.atr(len), ta.tr(), ta.stdev(src, len), ta.variance(src, len), ta.dev(src, len), ta.median(src, len), ta.range(src, len), ta.sar(start, inc, max), ta.linreg(src, len, offset), ta.cog(src, len).',
  '  * Tuples: [macdLine, sigLine, hist] = ta.macd(close, 12, 26, 9); [basis, upper, lower] = ta.bb(close, 20, 2); [kcMid, kcUpper, kcLower] = ta.kc(close, 20, 1.5); [plusDI, minusDI, adx] = ta.dmi(14, 14); [st, dir] = ta.supertrend(3, 10); ta.bbw(close, 20, 2).',
  '  * Structure & signals: ta.highest([src,] len), ta.lowest([src,] len), ta.highestbars([src,] len), ta.lowestbars([src,] len), ta.pivothigh([src,] left, right), ta.pivotlow([src,] left, right), ta.obv, ta.cum(src), ta.crossover(a, b), ta.crossunder(a, b), ta.cross(a, b), ta.rising(src, len), ta.falling(src, len), ta.barssince(cond), ta.valuewhen(cond, src, occ).',
  '- Utilities & math: na(x), nz(x, repl), fixnan(x), int(x), float(x), bool(x), str.tostring(x), color.new(col, transp), color.rgb(r, g, b, transp), color.from_gradient(val, bottom, top, bottomColor, topColor), math.abs/sqrt/exp/log/log10/round/floor/ceil/sign/pow/max/min/avg/sum/sin/cos/tan/asin/acos/atan/pi/e.',
  '- Outputs: plot(series, title="...", color=..., linewidth=1..4, style=plot.style_line|histogram|columns|area|circles|stepline, offset=N), hline(price, title="...", color=..., linestyle=hline.style_solid|dashed|dotted), plotshape(cond, title="...", style=shape.triangleup|triangledown|circle|square|diamond, location=location.belowbar|abovebar, color=..., text="SHORT"), barcolor(colorExpr).',
  '- Colors: hex (#089981, #F23645, #2962FF, #F59E0B, #A855F7, #06B6D4) or color.green/red/blue/orange/yellow/purple/aqua/teal/lime/gray/white/black/transparent.',
  '- Operators: +, -, *, /, %, ==, != (works on numbers, bools, and strings), <, <=, >, >=, and, or, not, ternary (cond ? a : b), history indexing (x[1]).',
  '- FORBIDDEN (causes compile errors — never use): if/else blocks, for/while loops, user-defined functions (=>), request.security(), arrays/matrices/maps/tables, line.new/label.new/box.new, switch, self-referencing var history loops (e.g. x := nz(x[1]) + y — use ta.supertrend/ta.sar/ta.ema/ta.rma/ta.valuewhen/ta.barssince/ta.cum/fixnan instead).',
  '- Fidelity checklist (CRITICAL): Honor EVERY exact detail the user requested — exact lengths/periods, source series, thresholds/levels (via hline), buy/sell/entry/exit signals or arrows (via plotshape), candle coloring (via barcolor), plot styles (histogram, circles/dots, area, stepline), colors, offset shifts, and overlay=true vs overlay=false. If the user asks to tweak/update/add to an existing saved indicator, start from its exact existing code and keep its exact title.',
].join('\n');

let cachedValidationCandles: OHLCV[] | null = null;

/**
 * Deterministic realistic OHLCV dataset for server-side / client-side compile validation.
 */
export function buildPineValidationCandles(count = 260): OHLCV[] {
  if (count === 260 && cachedValidationCandles) return cachedValidationCandles;
  const out: OHLCV[] = [];
  const start = 1735689600; // 2025-01-01T00:00:00Z
  let price = 150;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.19) * 2.4 + Math.cos(i * 0.07) * 1.1;
    const drift = i % 17 < 9 ? 0.35 : -0.25;
    const open = price;
    const close = Math.max(10, price + wave + drift);
    const high = Math.max(open, close) + 0.9 + (i % 5) * 0.25;
    const low = Math.min(open, close) - 0.85 - (i % 4) * 0.22;
    out.push({
      time: start + i * 86400,
      open,
      high,
      low,
      close,
      volume: 1_200_000 + (i % 9) * 180_000 + Math.abs(Math.round(wave * 95_000)),
    });
    price = close;
  }
  if (count === 260) cachedValidationCandles = out;
  return out;
}

/**
 * Safe deterministic cleanup for common LLM formatting glitches before compiling.
 */
export function tryAutoFixCommonPineSyntax(rawCode: string): string {
  let code = String(rawCode || '').replace(/\r\n/g, '\n').trim();

  // Strip stray outer markdown fences if LLM wrapped pineScript inside backticks
  const fenced = code.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/);
  if (fenced && fenced[1]) {
    code = fenced[1].trim();
  }

  // Normalize curly quotes to ASCII quotes
  code = code
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'");

  // Normalize unsupported Pine v6 header to v5
  code = code.replace(/\/\/@version\s*=\s*6\b/, '//@version=5');

  // Remove accidental backticks left on boundaries
  code = code.replace(/^`+|`+$/g, '').trim();

  // Remove stray trailing semicolons
  code = code
    .split('\n')
    .map((line) => line.replace(/;\s*$/, ''))
    .join('\n');

  // Normalize common deprecated ta.* names or spacing issues
  code = code.replace(/\bstudy\s*\(/g, 'indicator(');
  code = code.replace(/\bplot\.style_linebr\b/g, 'plot.style_line');
  code = code.replace(/\bplot\.style_stepline_diamond\b/g, 'plot.style_stepline');
  code = code.replace(/\bplot\.style_cross\b/g, 'plot.style_circles');
  code = code.replace(/\bta\.rma\s*\(\s*ta\.tr\s*\(\s*true\s*\)/g, 'ta.rma(ta.tr()');
  code = code.replace(/\bta\.tr\s*\(\s*true\s*\)|\bta\.tr\s*\(\s*false\s*\)/g, 'ta.tr()');

  return code.trim();
}

export interface PineValidationSummary {
  ok: boolean;
  error?: string;
  normalizedCode: string;
  result: PineCompileResult;
}

export function validatePineScript(
  rawCode: string,
  candles?: OHLCV[],
  fallbackTitle = 'Custom Indicator',
  fallbackOverlay?: boolean
): PineValidationSummary {
  const normalizedCode = tryAutoFixCommonPineSyntax(rawCode);
  const testCandles = candles && candles.length >= 60 ? candles : buildPineValidationCandles(260);
  const result = compileAndRunPineScript(normalizedCode, testCandles, fallbackTitle, fallbackOverlay);

  if (!result.ok) {
    return {
      ok: false,
      error: result.error || 'Pine Script failed to compile.',
      normalizedCode,
      result,
    };
  }

  // Ensure the script actually draws something visible (plot points, hlines, shapes, or barcolors)
  const totalPlotPoints = result.plots.reduce((sum, p) => sum + p.points.length, 0);
  const barColorCount = result.barColors?.length ?? 0;
  if (totalPlotPoints === 0 && result.hlines.length === 0 && result.shapes.length === 0 && barColorCount === 0) {
    return {
      ok: false,
      error: 'Script compiled, but every plot produced empty/na values. Check warmup lengths, division by zero, or self-referencing variables.',
      normalizedCode,
      result,
    };
  }

  return {
    ok: true,
    normalizedCode,
    result,
  };
}

/**
 * Checks whether a compiled Pine indicator actually includes the specific visual/structural
 * features the user explicitly asked for in their prompt.
 */
export function checkIndicatorMatchesRequest(
  result: PineCompileResult,
  code: string,
  userRequest: string
): string[] {
  const req = String(userRequest || '').trim();
  if (!req) return [];
  const lower = req.toLowerCase();
  const issues: string[] = [];

  // 1. Explicit buy/sell signals, arrows, or markers
  const wantsSignals =
    /\b(buy|sell|long|short|entry|exit)\s+(signal|signals|arrow|arrows|marker|markers|alert|alerts|dot|dots|label|labels)\b/.test(lower) ||
    /\b(with|add|show|include)\s+(buy|sell|arrows|signals|markers|triangles)\b/.test(lower) ||
    /\b(crossover|crossunder)\s+(arrow|arrows|signal|signals|marker|markers)\b/.test(lower);
  if (wantsSignals && !/\bplotshape\s*\(|\bplotchar\s*\(/i.test(code)) {
    issues.push('The user asked for buy/sell signals or arrows, so include plotshape() markers with clear location (belowbar/abovebar), style (triangleup/triangledown), color, and short text.');
  }

  // 2. Explicit horizontal / overbought / oversold / zero lines
  const wantsHlines = /\b(overbought|oversold|midline|zero\s*line|horizontal\s+line|70\s*\/\s*30|80\s*\/\s*20|ob\s*\/\s*os)\b/.test(lower);
  if (wantsHlines && result.hlines.length === 0 && !/\bhline\s*\(/i.test(code)) {
    issues.push('The user asked for horizontal threshold/overbought/oversold/zero lines, so include hline() calls at the requested levels.');
  }

  // 3. Explicit candle / bar coloring
  const wantsBarColor = /\b(color|colour|paint|turn)\s+(the\s+)?(candles?|bars?)\b|\bbarcolor\b/.test(lower);
  if (wantsBarColor && !/\bbarcolor\s*\(/i.test(code)) {
    issues.push('The user asked to color the candles/bars, so include barcolor(...) with the requested conditions and colors.');
  }

  // 4. Explicit histogram / columns
  const wantsHistogram = /\bhistogram\b|\bbars?\s+below\b/.test(lower);
  if (wantsHistogram && !result.plots.some((p) => p.style === 'histogram' || p.style === 'columns')) {
    issues.push('The user asked for a histogram, so plot it with style=plot.style_histogram.');
  }

  // 5. Explicit dots / circles
  const wantsDots = /\b(dots?|circles?)\b/.test(lower) && !/\b(plotshape|buy|sell)\b/.test(lower);
  if (wantsDots && !result.plots.some((p) => p.style === 'circles') && result.shapes.length === 0) {
    issues.push('The user asked for dots/circles, so use style=plot.style_circles.');
  }

  // 6. Explicit pane placement (overlay vs sub-pane)
  const wantsSubPane = /\b(sub[\s-]?pane|separate\s+pane|bottom\s+pane|below\s+the\s+chart|oscillator\s+pane)\b/.test(lower);
  if (wantsSubPane && result.overlay) {
    issues.push('The user asked for a separate sub-pane/oscillator below the chart, so set overlay=false in indicator().');
  }
  const wantsOverlay = /\b(overlay|on\s+the\s+(main\s+)?chart|on\s+price)\b/.test(lower);
  if (wantsOverlay && !result.overlay) {
    issues.push('The user asked for an overlay on the main price chart, so set overlay=true in indicator().');
  }

  // 7. Explicit integer parameters / lengths mentioned near indicator keywords (e.g. "9 and 21 EMA", "RSI 7", "70/30")
  const explicitNums = Array.from(
    lower.matchAll(/\b(?:ema|sma|rma|wma|hma|vwma|alma|rsi|atr|cci|mfi|adx|stoch|length|period|fast|slow|mid|lookback)\s*[=:]?\s*(\d{1,3})\b/g)
  ).map((m) => m[1]);
  const slashNums = Array.from(lower.matchAll(/\b(\d{1,3})\s*\/\s*(\d{1,3})(?:\s*\/\s*(\d{1,3}))?\b/g)).flatMap((m) =>
    [m[1], m[2], m[3]].filter(Boolean)
  );
  const mustHaveNums = Array.from(new Set([...explicitNums, ...slashNums])).slice(0, 6);
  const missingNums = mustHaveNums.filter((num) => !new RegExp(`\\b${num}\\b`).test(code));
  if (missingNums.length > 0) {
    issues.push(`The user requested specific numeric setting(s) (${missingNums.join(', ')}), which are missing from the script. Use those exact values as defaults.`);
  }

  return issues;
}
