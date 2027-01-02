import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCandlesToTimeframe, parseCustomTimeframe } from './customTimeframe.ts';
import { colorWithAlpha, compileAndRunPineScript, PINE_TEMPLATES } from './pineScriptEngine.ts';
import { checkIndicatorMatchesRequest, tryAutoFixCommonPineSyntax, validatePineScript } from './pineScriptValidator.ts';
import type { OHLCV } from '../types/market.ts';

function makeCandles(count: number, stepSec = 3600): OHLCV[] {
  const out: OHLCV[] = [];
  const start = 1735689600; // 2025-01-01T00:00:00Z
  let price = 100;
  for (let i = 0; i < count; i++) {
    const delta = Math.sin(i * 0.25) * 1.8 + (i % 3 === 0 ? 0.6 : -0.35);
    const open = price;
    const close = Math.max(10, price + delta);
    const high = Math.max(open, close) + 0.8 + (i % 5) * 0.15;
    const low = Math.min(open, close) - 0.7 - (i % 4) * 0.12;
    out.push({
      time: start + i * stepSec,
      open,
      high,
      low,
      close,
      volume: 100000 + i * 2500,
    });
    price = close;
  }
  return out;
}

test('parseCustomTimeframe parses custom minute, hour, day, week, and month timeframes', () => {
  assert.equal(parseCustomTimeframe('3m')?.baseTimeframe, '1m');
  assert.equal(parseCustomTimeframe('10m')?.baseTimeframe, '5m');
  assert.equal(parseCustomTimeframe('45m')?.baseTimeframe, '15m');
  assert.equal(parseCustomTimeframe('2h')?.baseTimeframe, '1h');
  assert.equal(parseCustomTimeframe('8h')?.baseTimeframe, '4h');
  assert.equal(parseCustomTimeframe('3d')?.baseTimeframe, '1d');
  assert.equal(parseCustomTimeframe('1W')?.label, 'W');
  assert.equal(parseCustomTimeframe('1M')?.label, 'M');
  assert.equal(parseCustomTimeframe('60m')?.raw, '1h');
  assert.equal(parseCustomTimeframe('24h')?.raw, '1d');
  assert.equal(parseCustomTimeframe('0m'), null);
  assert.equal(parseCustomTimeframe('invalid'), null);
  assert.equal(parseCustomTimeframe('7.5m')?.raw, '7.5m');
  assert.equal(parseCustomTimeframe('7.5m')?.baseTimeframe, '1m');
  assert.equal(parseCustomTimeframe('8.5m')?.raw, '8.5m');
  assert.equal(parseCustomTimeframe('8.5m')?.baseTimeframe, '1m');
  assert.equal(parseCustomTimeframe('1.5h')?.baseTimeframe, '30m');
  assert.equal(parseCustomTimeframe('0.5h')?.raw, '30m');
  assert.equal(parseCustomTimeframe('1.5d')?.baseTimeframe, '1h');
});

test('aggregateCandlesToTimeframe computes exact OHLCV buckets for custom timeframes', () => {
  const hourly = makeCandles(6, 3600);
  const twoH = parseCustomTimeframe('2h')!;
  const agg = aggregateCandlesToTimeframe(hourly, twoH);
  assert.equal(agg.length, 3);
  assert.equal(agg[0].open, hourly[0].open);
  assert.equal(agg[0].close, hourly[1].close);
  assert.equal(agg[0].high, Math.max(hourly[0].high, hourly[1].high));
  assert.equal(agg[0].low, Math.min(hourly[0].low, hourly[1].low));
  assert.equal(agg[0].volume, hourly[0].volume + hourly[1].volume);
});

test('compileAndRunPineScript executes all built-in Pine Script v5 templates cleanly', () => {
  const candles = makeCandles(160, 86400);
  for (const tpl of PINE_TEMPLATES) {
    const res = compileAndRunPineScript(tpl.code, candles, tpl.name, tpl.overlay);
    assert.equal(res.ok, true, `Template ${tpl.id} failed: ${res.error}`);
    assert.equal(res.overlay, tpl.overlay);
    assert.ok(res.plots.length > 0, `Template ${tpl.id} should produce plots`);
    assert.ok(res.plots[0].points.length > 20, `Template ${tpl.id} should produce bar values`);
  }
});

test('compileAndRunPineScript supports MACD tuple destructuring, ternary colors, and history indexing', () => {
  const candles = makeCandles(120, 86400);
  const script = `//@version=5
indicator("MACD Hist", overlay=false)
[m, s, h] = ta.macd(close, 12, 26, 9)
histColor = h >= 0 ? color.green : color.red
plot(h, title="Hist", color=histColor, style=plot.style_histogram)
plot(m, title="MACD", color=#2962FF, linewidth=2)
plot(s, title="Signal", color=color.orange, linewidth=1)
bull = m > m[1] and ta.crossover(m, s)
plotshape(bull, title="Cross", location=location.belowbar, style=shape.triangleup, color=color.lime, text="UP")`;

  const res = compileAndRunPineScript(script, candles);
  assert.equal(res.ok, true, `MACD script failed: ${res.error}`);
  assert.equal(res.overlay, false);
  assert.equal(res.plots.length, 3);
  assert.equal(res.plots[0].style, 'histogram');
});

test('compileAndRunPineScript reports clear line-numbered errors for invalid scripts', () => {
  const candles = makeCandles(40, 86400);
  const bad = `//@version=5\nindicator("Broken", overlay=true)\nx = unknownFunc(close, 10)\nplot(x)`;
  const res = compileAndRunPineScript(bad, candles);
  assert.equal(res.ok, false);
  assert.match(res.error || '', /Line 3/);
});

test('compileAndRunPineScript supports ADX/DMI, HMA, MFI, WPR, KC, BBW, linreg, SAR, CMO, TSI, pivots', () => {
  const candles = makeCandles(220, 86400);
  const script = `//@version=5
indicator("Full Suite", overlay=false)
[pdi, mdi, adx] = ta.dmi(14, 14)
[kcm, kcu, kcl] = ta.kc(close, 20, 1.5)
h = ta.hma(close, 9)
m = ta.mfi(hlc3, 14)
w = ta.wpr(14)
bw = ta.bbw(close, 20, 2.0)
lr = ta.linreg(close, 20, 0)
ps = ta.sar(0.02, 0.02, 0.2)
cm = ta.cmo(close, 9)
ts = ta.tsi(close, 13, 25)
ph = ta.pivothigh(high, 3, 3)
pl = ta.pivotlow(low, 3, 3)
hb = ta.highestbars(source=close, length=10)
sw = ta.swma(close)
plot(adx, "ADX", color=color.orange)
plot(m, "MFI", color=color.aqua)
plot(w, "WPR", color=color.purple)
plot(cm, "CMO", color=color.lime)
plot(ts, "TSI", color=color.blue)
plot(bw, "BBW", color=color.gray)`;
  const res = compileAndRunPineScript(script, candles);
  assert.equal(res.ok, true, `Full suite failed: ${res.error}`);
  assert.equal(res.plots.length, 6);
  for (const p of res.plots) {
    assert.ok(p.points.length > 20, `Plot ${p.title} should have >20 points`);
  }
});

test('compileAndRunPineScript supports array options, multi-line ternaries, comments in strings, and transparent color', () => {
  const candles = makeCandles(140, 86400);
  const script = `//@version=5
indicator("Adaptive // MA", overlay=true)
maType = input.string("HMA", "MA Type", options=["SMA", "EMA", "HMA"])
len = input.int(20, "Length")
lineVal = maType == "EMA" ? ta.ema(close, len) :
          ta.hma(close, len)
c = close > lineVal ? color.green :
    close < lineVal ? color.red :
    color.transparent
plot(lineVal, title="MA", color=c, linewidth=2)`;
  const res = compileAndRunPineScript(script, candles);
  assert.equal(res.ok, true, `Adaptive MA failed: ${res.error}`);
  assert.equal(res.title, 'Adaptive // MA');
  assert.equal(res.plots[0].points.length > 50, true);
});

test('validatePineScript normalizes common LLM formatting glitches and rejects loops/if-blocks with actionable errors', () => {
  const raw = '```pine\n//@version=6\nstudy(“Clean RSI”, overlay=false)\nr = ta.rsi(close, 14);\nplot(r, style=plot.style_linebr);\n```';
  const cleaned = tryAutoFixCommonPineSyntax(raw);
  assert.match(cleaned, /^\/\/@version=5/);
  assert.match(cleaned, /indicator\("Clean RSI"/);
  const okRes = validatePineScript(raw);
  assert.equal(okRes.ok, true, `Cleanup should pass: ${okRes.error}`);

  const loopRes = validatePineScript('//@version=5\nindicator("Bad Loop")\nfor i = 0 to 10\n    x = i\nplot(close)');
  assert.equal(loopRes.ok, false);
  assert.match(loopRes.error || '', /Loops/i);

  const ifRes = validatePineScript('//@version=5\nindicator("Bad If")\nif close > open\n    x = 1\nplot(close)');
  assert.equal(ifRes.ok, false);
  assert.match(ifRes.error || '', /ternary/i);
});

test('string equality switches MA type accurately, barcolor & offset work, and self-referencing var loops are caught', () => {
  const candles = makeCandles(100, 86400);
  const script = `//@version=5
indicator("Exact Switch Test", overlay=true)
maType = input.string("SMA", "MA Type", options=["SMA", "EMA"])
chosen = maType == "SMA" ? ta.sma(close, 10) : ta.ema(close, 10)
directSma = ta.sma(close, 10)
plot(chosen, title="Chosen", color=color.from_gradient(close, 90, 130, color.red, color.green), offset=2)
plot(directSma, title="DirectSMA", color=color.blue)
barcolor(close > open ? #089981 : #F23645)`;
  const res = compileAndRunPineScript(script, candles);
  assert.equal(res.ok, true, `Switch script failed: ${res.error}`);
  // Chosen plot value (index 0) must equal DirectSMA value (exact string equality worked!)
  assert.ok(Math.abs(res.plots[0].points[0].value - res.plots[1].points[0].value) < 1e-6);
  // Offset=2 shifts the first plotted timestamp forward by 2 daily bars
  assert.equal(res.plots[0].points[0].time, res.plots[1].points[0].time + 2 * 86400);
  // barcolor populated for every bar
  assert.equal(res.barColors?.length, candles.length);

  // ALMA / median / range
  const ext = compileAndRunPineScript(
    `//@version=5\nindicator("Ext", overlay=true)\nplot(ta.alma(close, 9, 0.85, 6), "ALMA")\nplot(ta.median(close, 9), "MED")\nplot(ta.range(high, 10), "RNG")`,
    candles
  );
  assert.equal(ext.ok, true, `Ext failed: ${ext.error}`);
  assert.ok(ext.plots[0].points.length > 50);

  // colorWithAlpha handles 3-digit hex, 6-digit hex, and rgba()
  assert.equal(colorWithAlpha('#0f0', 0.5), 'rgba(0,255,0,0.50)');
  assert.equal(colorWithAlpha('rgba(10, 20, 30, 0.9)', 0.25), 'rgba(10,20,30,0.25)');

  // Self-referencing historical assignment must fail loudly instead of silently returning garbage
  const badVar = compileAndRunPineScript(
    `//@version=5\nindicator("SelfRef", overlay=true)\nvar float c = 0\nc := close > open ? c[1] + 1 : 0\nplot(c)`,
    candles
  );
  assert.equal(badVar.ok, false);
  assert.match(badVar.error || '', /Self-referencing/i);
});

test('checkIndicatorMatchesRequest catches missing signals, hlines, barcolor, overlay mismatch, and lengths', () => {
  const simple = validatePineScript('//@version=5\nindicator("Plain RSI", overlay=true)\nplot(ta.rsi(close, 14), "RSI")');
  assert.equal(simple.ok, true);
  const issues = checkIndicatorMatchesRequest(
    simple.result,
    simple.normalizedCode,
    'Make an RSI 7 indicator in a sub-pane with 70/30 overbought/oversold lines, buy/sell arrows, and color the candles'
  );
  assert.ok(issues.some((x) => /plotshape/i.test(x)));
  assert.ok(issues.some((x) => /hline/i.test(x)));
  assert.ok(issues.some((x) => /barcolor/i.test(x)));
  assert.ok(issues.some((x) => /overlay=false/i.test(x)));
  assert.ok(issues.some((x) => /\b7\b/.test(x) && /\b70\b/.test(x) && /\b30\b/.test(x)));
});
