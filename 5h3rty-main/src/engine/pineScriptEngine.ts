import { OHLCV } from '../types/market';

export interface PinePlotPoint {
  time: number;
  value: number;
  color?: string;
}

export interface PinePlotOutput {
  id: string;
  title: string;
  style: 'line' | 'histogram' | 'columns' | 'area' | 'circles' | 'stepline';
  color: string;
  lineWidth: 1 | 2 | 3 | 4;
  points: PinePlotPoint[];
  lastValue: number | null;
}

export interface PineHLineOutput {
  id: string;
  price: number;
  title: string;
  color: string;
  lineStyle: 'solid' | 'dashed' | 'dotted';
}

export interface PineShapeOutput {
  id: string;
  time: number;
  price: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  color: string;
  text: string;
}

export interface PineBarColorOutput {
  time: number;
  color: string;
}

export interface PineCompileResult {
  ok: boolean;
  error?: string;
  title: string;
  shortTitle: string;
  overlay: boolean;
  plots: PinePlotOutput[];
  hlines: PineHLineOutput[];
  shapes: PineShapeOutput[];
  barColors?: PineBarColorOutput[];
}

export interface PineIndicatorTemplate {
  id: string;
  name: string;
  overlay: boolean;
  code: string;
}

export const PINE_TEMPLATES: PineIndicatorTemplate[] = [
  {
    id: 'ema_ribbon',
    name: 'EMA Cross Ribbon (13/34/89)',
    overlay: true,
    code: `//@version=5
indicator("EMA Ribbon 13/34/89", overlay=true)
fast = input.int(13, "Fast EMA")
mid  = input.int(34, "Mid EMA")
slow = input.int(89, "Slow EMA")

e1 = ta.ema(close, fast)
e2 = ta.ema(close, mid)
e3 = ta.ema(close, slow)

plot(e1, title="EMA Fast", color=#22D3EE, linewidth=2)
plot(e2, title="EMA Mid",  color=#F59E0B, linewidth=2)
plot(e3, title="EMA Slow", color=#A855F7, linewidth=2)

bullCross = ta.crossover(e1, e2)
bearCross = ta.crossunder(e1, e2)
plotshape(bullCross, title="Bull Cross", location=location.belowbar, style=shape.triangleup, color=#089981, text="BUY")
plotshape(bearCross, title="Bear Cross", location=location.abovebar, style=shape.triangledown, color=#F23645, text="SELL")`,
  },
  {
    id: 'rsi_ma',
    name: 'RSI + Signal MA',
    overlay: false,
    code: `//@version=5
indicator("RSI + Signal MA", overlay=false)
len   = input.int(14, "RSI Length")
maLen = input.int(14, "Signal SMA")

r = ta.rsi(close, len)
rMa = ta.sma(r, maLen)

hline(70, "Overbought", color=#F23645, linestyle=hline.style_dashed)
hline(50, "Midline",    color=#5D606B, linestyle=hline.style_dotted)
hline(30, "Oversold",   color=#089981, linestyle=hline.style_dashed)

plot(r,   title="RSI",    color=#A855F7, linewidth=2)
plot(rMa, title="RSI MA", color=#F59E0B, linewidth=1)`,
  },
  {
    id: 'stoch_osc',
    name: 'Stochastic (14, 3, 3)',
    overlay: false,
    code: `//@version=5
indicator("Stochastic", overlay=false)
periodK = input.int(14, "%K Length")
smoothK = input.int(3,  "%K Smoothing")
periodD = input.int(3,  "%D Smoothing")

k = ta.sma(ta.stoch(close, high, low, periodK), smoothK)
d = ta.sma(k, periodD)

hline(80, "OB", color=#F23645, linestyle=hline.style_dashed)
hline(20, "OS", color=#089981, linestyle=hline.style_dashed)

plot(k, title="%K", color=#2962FF, linewidth=2)
plot(d, title="%D", color=#F59E0B, linewidth=1)`,
  },
  {
    id: 'keltner',
    name: 'Keltner Channels (20, 2.0)',
    overlay: true,
    code: `//@version=5
indicator("Keltner Channels", overlay=true)
len  = input.int(20, "Length")
mult = input.float(2.0, "Multiplier")

basis = ta.ema(close, len)
rng   = ta.atr(len) * mult
upper = basis + rng
lower = basis - rng

plot(upper, title="Upper KC", color=#06B6D4, linewidth=1)
plot(basis, title="Basis KC", color=#F59E0B, linewidth=2)
plot(lower, title="Lower KC", color=#06B6D4, linewidth=1)`,
  },
  {
    id: 'donchian',
    name: 'Donchian Breakout (20)',
    overlay: true,
    code: `//@version=5
indicator("Donchian Channels", overlay=true)
len = input.int(20, "Length")

upper = ta.highest(high, len)
lower = ta.lowest(low, len)
mid   = (upper + lower) / 2

plot(upper, title="Upper", color=#089981, linewidth=2)
plot(mid,   title="Mid",   color=#868993, linewidth=1)
plot(lower, title="Lower", color=#F23645, linewidth=2)`,
  },
];

// Color table matching TradingView Pine Script v5 named colors
const PINE_COLORS: Record<string, string> = {
  red: '#F23645',
  green: '#089981',
  blue: '#2962FF',
  orange: '#F59E0B',
  yellow: '#FDE047',
  purple: '#A855F7',
  aqua: '#06B6D4',
  teal: '#14B8A6',
  lime: '#22C55E',
  fuchsia: '#E879F9',
  maroon: '#991B1B',
  navy: '#1E3A8A',
  olive: '#84CC16',
  silver: '#CBD5E1',
  gray: '#868993',
  grey: '#868993',
  white: '#F0F3FA',
  black: '#131722',
};

function resolvePineColor(raw: unknown, fallback = '#2962FF'): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const s = raw.trim();
  if (s.toLowerCase() === 'transparent' || s.toLowerCase() === 'color.transparent') return 'rgba(0,0,0,0)';
  if (/^rgba?\(/i.test(s)) return s;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return s;
  if (s.startsWith('color.')) {
    const name = s.slice(6).toLowerCase();
    return PINE_COLORS[name] || fallback;
  }
  return PINE_COLORS[s.toLowerCase()] || fallback;
}

export function colorWithAlpha(color: string, alpha: number): string {
  const c = resolvePineColor(color);
  const a = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const rgbaMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbaMatch) {
    return `rgba(${rgbaMatch[1]},${rgbaMatch[2]},${rgbaMatch[3]},${a.toFixed(2)})`;
  }
  let hex = c.replace('#', '');
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  if (hex.length >= 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r},${g},${b},${a.toFixed(2)})`;
    }
  }
  return c;
}

function colorToRgb(color: string): [number, number, number] {
  const c = resolvePineColor(color);
  const rgbaMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbaMatch) return [Number(rgbaMatch[1]), Number(rgbaMatch[2]), Number(rgbaMatch[3])];
  let hex = c.replace('#', '');
  if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  if (hex.length >= 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return [41, 98, 255];
}

function colorWithTransp(color: string, transp: number): string {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(transp) ? transp : 0));
  return colorWithAlpha(color, 1 - clamped / 100);
}

// =========================================================================
// Lexer & Safe Recursive-Descent Parser (ZERO eval / new Function!)
// =========================================================================
type TokType =
  | 'NUM'
  | 'STR'
  | 'COLOR'
  | 'ID'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACK'
  | 'RBRACK'
  | 'COMMA'
  | 'QMARK'
  | 'COLON'
  | 'EOF';

interface Token {
  type: TokType;
  value: string;
  line: number;
}

function tokenizeLine(line: string, lineNum: number): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = line.length;

  while (i < n) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      break; // comment
    }
    // Hex color literal e.g. #2962FF
    if (ch === '#') {
      let j = i + 1;
      while (j < n && /[0-9a-fA-F]/.test(line[j])) j++;
      tokens.push({ type: 'COLOR', value: line.slice(i, j), line: lineNum });
      i = j;
      continue;
    }
    // String literal
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      let str = '';
      while (j < n && line[j] !== q) {
        if (line[j] === '\\' && j + 1 < n) {
          str += line[j + 1];
          j += 2;
        } else {
          str += line[j];
          j++;
        }
      }
      tokens.push({ type: 'STR', value: str, line: lineNum });
      i = j + 1;
      continue;
    }
    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] || ''))) {
      let j = i;
      while (j < n && /[0-9.]/.test(line[j])) j++;
      tokens.push({ type: 'NUM', value: line.slice(i, j), line: lineNum });
      i = j;
      continue;
    }
    // Identifier (allows dots like ta.ema, color.red, input.int)
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_.]/.test(line[j])) j++;
      tokens.push({ type: 'ID', value: line.slice(i, j), line: lineNum });
      i = j;
      continue;
    }
    // Multi-char operators
    const two = line.slice(i, i + 2);
    if ([':=', '==', '!=', '<=', '>='].includes(two)) {
      tokens.push({ type: 'OP', value: two, line: lineNum });
      i += 2;
      continue;
    }
    if ('+-*/%<>=!'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch, line: lineNum });
      i++;
      continue;
    }
    if (ch === '(') { tokens.push({ type: 'LPAREN', value: '(', line: lineNum }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'RPAREN', value: ')', line: lineNum }); i++; continue; }
    if (ch === '[') { tokens.push({ type: 'LBRACK', value: '[', line: lineNum }); i++; continue; }
    if (ch === ']') { tokens.push({ type: 'RBRACK', value: ']', line: lineNum }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'COMMA', value: ',', line: lineNum }); i++; continue; }
    if (ch === '?') { tokens.push({ type: 'QMARK', value: '?', line: lineNum }); i++; continue; }
    if (ch === ':') { tokens.push({ type: 'COLON', value: ':', line: lineNum }); i++; continue; }
    throw new Error(`Line ${lineNum}: Unexpected character "${ch}"`);
  }
  tokens.push({ type: 'EOF', value: '', line: lineNum });
  return tokens;
}

type Expr =
  | { kind: 'num'; val: number }
  | { kind: 'str'; val: string }
  | { kind: 'bool'; val: boolean }
  | { kind: 'na' }
  | { kind: 'id'; name: string }
  | { kind: 'unary'; op: string; expr: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'ternary'; cond: Expr; thenExpr: Expr; elseExpr: Expr }
  | { kind: 'index'; target: Expr; offset: Expr }
  | { kind: 'array'; items: Expr[] }
  | { kind: 'call'; name: string; posArgs: Expr[]; namedArgs: Record<string, Expr> };

class Parser {
  private pos = 0;
  constructor(private tokens: Token[], private lineNum: number) {}

  peek(): Token {
    return this.tokens[this.pos] || { type: 'EOF', value: '', line: this.lineNum };
  }
  next(): Token {
    const t = this.peek();
    this.pos++;
    return t;
  }
  match(type: TokType, value?: string): boolean {
    const t = this.peek();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    this.pos++;
    return true;
  }
  expect(type: TokType, value?: string): Token {
    const t = this.peek();
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new Error(`Line ${this.lineNum}: Expected "${value ?? type}" but got "${t.value || t.type}"`);
    }
    this.pos++;
    return t;
  }

  parseExpr(): Expr {
    return this.parseTernary();
  }

  private parseTernary(): Expr {
    const cond = this.parseOr();
    if (this.match('QMARK')) {
      const thenExpr = this.parseTernary();
      this.expect('COLON');
      const elseExpr = this.parseTernary();
      return { kind: 'ternary', cond, thenExpr, elseExpr };
    }
    return cond;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.peek().type === 'ID' && this.peek().value === 'or') {
      this.next();
      left = { kind: 'binary', op: 'or', left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseCmp();
    while (this.peek().type === 'ID' && this.peek().value === 'and') {
      this.next();
      left = { kind: 'binary', op: 'and', left, right: this.parseCmp() };
    }
    return left;
  }

  private parseCmp(): Expr {
    let left = this.parseAdd();
    while (this.peek().type === 'OP' && ['==', '!=', '<', '<=', '>', '>='].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: 'binary', op, left, right: this.parseAdd() };
    }
    return left;
  }

  private parseAdd(): Expr {
    let left = this.parseMul();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.next().value;
      left = { kind: 'binary', op, left, right: this.parseMul() };
    }
    return left;
  }

  private parseMul(): Expr {
    let left = this.parseUnary();
    while (this.peek().type === 'OP' && ['*', '/', '%'].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.peek().type === 'OP' && (this.peek().value === '-' || this.peek().value === '+' || this.peek().value === '!')) {
      const op = this.next().value;
      return { kind: 'unary', op, expr: this.parseUnary() };
    }
    if (this.peek().type === 'ID' && this.peek().value === 'not') {
      this.next();
      return { kind: 'unary', op: 'not', expr: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let node = this.parsePrimary();
    while (this.match('LBRACK')) {
      const offset = this.parseExpr();
      this.expect('RBRACK');
      node = { kind: 'index', target: node, offset };
    }
    return node;
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.type === 'NUM') {
      this.next();
      return { kind: 'num', val: Number(t.value) };
    }
    if (t.type === 'STR' || t.type === 'COLOR') {
      this.next();
      return { kind: 'str', val: t.value };
    }
    if (t.type === 'LPAREN') {
      this.next();
      const e = this.parseExpr();
      this.expect('RPAREN');
      return e;
    }
    if (t.type === 'LBRACK') {
      this.next();
      const items: Expr[] = [];
      if (!this.match('RBRACK')) {
        do {
          items.push(this.parseExpr());
        } while (this.match('COMMA'));
        this.expect('RBRACK');
      }
      return { kind: 'array', items };
    }
    if (t.type === 'ID') {
      this.next();
      if (t.value === 'true') return { kind: 'bool', val: true };
      if (t.value === 'false') return { kind: 'bool', val: false };
      if (t.value === 'na' && !this.match('LPAREN')) return { kind: 'na' };
      if (t.value === 'na' && this.tokens[this.pos - 1]?.type === 'LPAREN') {
        // na(x) function call
        const posArgs: Expr[] = [];
        const namedArgs: Record<string, Expr> = {};
        if (!this.match('RPAREN')) {
          do {
            posArgs.push(this.parseExpr());
          } while (this.match('COMMA'));
          this.expect('RPAREN');
        }
        return { kind: 'call', name: 'na', posArgs, namedArgs };
      }
      if (this.match('LPAREN')) {
        const posArgs: Expr[] = [];
        const namedArgs: Record<string, Expr> = {};
        if (!this.match('RPAREN')) {
          do {
            // Check named arg: id = expr
            if (
              this.peek().type === 'ID' &&
              this.tokens[this.pos + 1]?.type === 'OP' &&
              this.tokens[this.pos + 1]?.value === '='
            ) {
              const argName = this.next().value;
              this.next(); // consume '='
              namedArgs[argName] = this.parseExpr();
            } else {
              posArgs.push(this.parseExpr());
            }
          } while (this.match('COMMA'));
          this.expect('RPAREN');
        }
        return { kind: 'call', name: t.value, posArgs, namedArgs };
      }
      return { kind: 'id', name: t.value };
    }
    throw new Error(`Line ${this.lineNum}: Unexpected token "${t.value || t.type}"`);
  }
}

// =========================================================================
// Vectorized TA Helpers (return length-N arrays filled with NaN for warmup)
// =========================================================================
const numArr = (n: number, fill = NaN): number[] => new Array(n).fill(fill);
const isOk = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function taSma(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (isOk(v)) { sum += v; valid++; }
    if (i >= L) {
      const old = src[i - L];
      if (isOk(old)) { sum -= old; valid--; }
    }
    if (i >= L - 1 && valid === L) out[i] = sum / L;
  }
  return out;
}

function taEma(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  const alpha = 2 / (L + 1);
  let seedSum = 0;
  let seedCount = 0;
  let prev = NaN;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isOk(v)) { out[i] = prev; continue; }
    if (!isOk(prev)) {
      seedSum += v;
      seedCount++;
      if (seedCount === L) {
        prev = seedSum / L;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

function taRma(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  const alpha = 1 / L;
  let seedSum = 0;
  let seedCount = 0;
  let prev = NaN;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isOk(v)) { out[i] = prev; continue; }
    if (!isOk(prev)) {
      seedSum += v;
      seedCount++;
      if (seedCount === L) {
        prev = seedSum / L;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

function taWma(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  const denom = (L * (L + 1)) / 2;
  for (let i = L - 1; i < n; i++) {
    let acc = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (!isOk(v)) { ok = false; break; }
      acc += v * (L - j);
    }
    if (ok) out[i] = acc / denom;
  }
  return out;
}

function taVwma(src: number[], vol: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  for (let i = L - 1; i < n; i++) {
    let pv = 0;
    let vv = 0;
    for (let j = 0; j < L; j++) {
      const s = src[i - j];
      const v = vol[i - j];
      if (isOk(s) && isOk(v)) {
        pv += s * v;
        vv += v;
      }
    }
    if (vv > 0) out[i] = pv / vv;
  }
  return out;
}

function taStdev(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  const sma = taSma(src, L);
  for (let i = L - 1; i < n; i++) {
    const m = sma[i];
    if (!isOk(m)) continue;
    let acc = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (!isOk(v)) { ok = false; break; }
      const d = v - m;
      acc += d * d;
    }
    if (ok) out[i] = Math.sqrt(acc / L);
  }
  return out;
}

function taHighest(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  for (let i = L - 1; i < n; i++) {
    let mx = -Infinity;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (isOk(v) && v > mx) mx = v;
    }
    if (Number.isFinite(mx)) out[i] = mx;
  }
  return out;
}

function taLowest(src: number[], len: number): number[] {
  const n = src.length;
  const out = numArr(n);
  const L = Math.max(1, Math.round(len));
  for (let i = L - 1; i < n; i++) {
    let mn = Infinity;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (isOk(v) && v < mn) mn = v;
    }
    if (Number.isFinite(mn)) out[i] = mn;
  }
  return out;
}

function taTr(high: number[], low: number[], close: number[]): number[] {
  const n = close.length;
  const out = numArr(n);
  for (let i = 0; i < n; i++) {
    if (i === 0) out[i] = high[i] - low[i];
    else {
      out[i] = Math.max(
        high[i] - low[i],
        Math.abs(high[i] - close[i - 1]),
        Math.abs(low[i] - close[i - 1])
      );
    }
  }
  return out;
}

function taAtr(high: number[], low: number[], close: number[], len: number): number[] {
  return taRma(taTr(high, low, close), len);
}

function taRsi(src: number[], len: number): number[] {
  const n = src.length;
  const gains = numArr(n, 0);
  const losses = numArr(n, 0);
  for (let i = 1; i < n; i++) {
    if (isOk(src[i]) && isOk(src[i - 1])) {
      const d = src[i] - src[i - 1];
      gains[i] = d > 0 ? d : 0;
      losses[i] = d < 0 ? -d : 0;
    }
  }
  const avgG = taRma(gains, len);
  const avgL = taRma(losses, len);
  const out = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(avgG[i]) && isOk(avgL[i])) {
      if (avgL[i] === 0) out[i] = 100;
      else {
        const rs = avgG[i] / avgL[i];
        out[i] = 100 - 100 / (1 + rs);
      }
    }
  }
  return out;
}

function taMacd(src: number[], fast: number, slow: number, sig: number): [number[], number[], number[]] {
  const f = taEma(src, fast);
  const s = taEma(src, slow);
  const n = src.length;
  const macdLine = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(f[i]) && isOk(s[i])) macdLine[i] = f[i] - s[i];
  }
  const sigLine = taEma(macdLine, sig);
  const hist = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(macdLine[i]) && isOk(sigLine[i])) hist[i] = macdLine[i] - sigLine[i];
  }
  return [macdLine, sigLine, hist];
}

function taBb(src: number[], len: number, mult: number): [number[], number[], number[]] {
  const basis = taSma(src, len);
  const sd = taStdev(src, len);
  const n = src.length;
  const upper = numArr(n);
  const lower = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(basis[i]) && isOk(sd[i])) {
      upper[i] = basis[i] + sd[i] * mult;
      lower[i] = basis[i] - sd[i] * mult;
    }
  }
  return [basis, upper, lower];
}

function taStoch(close: number[], high: number[], low: number[], len: number): number[] {
  const hh = taHighest(high, len);
  const ll = taLowest(low, len);
  const n = close.length;
  const out = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(hh[i]) && isOk(ll[i])) {
      const rng = hh[i] - ll[i];
      out[i] = rng === 0 ? 50 : ((close[i] - ll[i]) / rng) * 100;
    }
  }
  return out;
}

function taCci(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const sma = taSma(src, L);
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    if (!isOk(sma[i])) continue;
    let devSum = 0;
    for (let j = 0; j < L; j++) devSum += Math.abs(src[i - j] - sma[i]);
    const meanDev = devSum / L;
    out[i] = meanDev === 0 ? 0 : (src[i] - sma[i]) / (0.015 * meanDev);
  }
  return out;
}

function taObv(close: number[], vol: number[]): number[] {
  const n = close.length;
  const out = numArr(n, 0);
  for (let i = 1; i < n; i++) {
    if (close[i] > close[i - 1]) out[i] = out[i - 1] + vol[i];
    else if (close[i] < close[i - 1]) out[i] = out[i - 1] - vol[i];
    else out[i] = out[i - 1];
  }
  return out;
}

function taVwap(candles: OHLCV[]): number[] {
  const n = candles.length;
  const out = numArr(n);
  let cumPV = 0;
  let cumV = 0;
  let lastDay = '';
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const day = new Date(c.time * 1000).toISOString().slice(0, 10);
    if (day !== lastDay && n > 2 && candles[1].time - candles[0].time < 86400) {
      cumPV = 0;
      cumV = 0;
      lastDay = day;
    }
    const typ = (c.high + c.low + c.close) / 3;
    cumPV += typ * (c.volume || 1);
    cumV += c.volume || 1;
    out[i] = cumV > 0 ? cumPV / cumV : typ;
  }
  return out;
}

function taSupertrend(high: number[], low: number[], close: number[], factor: number, atrLen: number): [number[], number[]] {
  const n = close.length;
  const atr = taAtr(high, low, close, atrLen);
  const st = numArr(n);
  const dir = numArr(n, 1);
  let prevUpper = NaN;
  let prevLower = NaN;
  let prevDir = 1;
  for (let i = 0; i < n; i++) {
    if (!isOk(atr[i])) continue;
    const hl2 = (high[i] + low[i]) / 2;
    let upper = hl2 + factor * atr[i];
    let lower = hl2 - factor * atr[i];
    if (isOk(prevUpper)) {
      upper = upper < prevUpper || close[i - 1] > prevUpper ? upper : prevUpper;
      lower = lower > prevLower || close[i - 1] < prevLower ? lower : prevLower;
    }
    let d = prevDir;
    if (prevDir === -1 && close[i] > upper) d = 1;
    else if (prevDir === 1 && close[i] < lower) d = -1;
    st[i] = d === 1 ? lower : upper;
    dir[i] = -d; // Pine convention: -1 = bullish (uptrend), 1 = bearish
    prevUpper = upper;
    prevLower = lower;
    prevDir = d;
  }
  return [st, dir];
}

function taHma(src: number[], len: number): number[] {
  const L = Math.max(1, Math.round(len));
  const halfLen = Math.max(1, Math.floor(L / 2));
  const sqrtLen = Math.max(1, Math.round(Math.sqrt(L)));
  const w1 = taWma(src, halfLen);
  const w2 = taWma(src, L);
  const diff = src.map((_, i) => (isOk(w1[i]) && isOk(w2[i]) ? 2 * w1[i] - w2[i] : NaN));
  return taWma(diff, sqrtLen);
}

function taSwma(src: number[]): number[] {
  const n = src.length;
  const out = numArr(n);
  for (let i = 3; i < n; i++) {
    const a = src[i - 3], b = src[i - 2], c = src[i - 1], d = src[i];
    if (isOk(a) && isOk(b) && isOk(c) && isOk(d)) {
      out[i] = (a + 2 * b + 2 * c + d) / 6;
    }
  }
  return out;
}

function taDev(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const sma = taSma(src, L);
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    if (!isOk(sma[i])) continue;
    let sum = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (!isOk(v)) { ok = false; break; }
      sum += Math.abs(v - sma[i]);
    }
    if (ok) out[i] = sum / L;
  }
  return out;
}

function taVariance(src: number[], len: number): number[] {
  const sd = taStdev(src, len);
  return sd.map((v) => (isOk(v) ? v * v : NaN));
}

function taCog(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    let num = 0;
    let den = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (!isOk(v)) { ok = false; break; }
      num += v * (j + 1);
      den += v;
    }
    if (ok && den !== 0) out[i] = -num / den;
  }
  return out;
}

function taPercentrank(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L; i < n; i++) {
    const cur = src[i];
    if (!isOk(cur)) continue;
    let count = 0;
    for (let j = 1; j <= L; j++) {
      const v = src[i - j];
      if (isOk(v) && cur >= v) count++;
    }
    out[i] = (count / L) * 100;
  }
  return out;
}

function taHighestBars(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    let mx = -Infinity;
    let idx = 0;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (isOk(v) && v > mx) { mx = v; idx = j; }
    }
    if (Number.isFinite(mx)) out[i] = -idx;
  }
  return out;
}

function taLowestBars(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    let mn = Infinity;
    let idx = 0;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (isOk(v) && v < mn) { mn = v; idx = j; }
    }
    if (Number.isFinite(mn)) out[i] = -idx;
  }
  return out;
}

function taDmi(high: number[], low: number[], close: number[], diLen: number, adxLen: number): [number[], number[], number[]] {
  const n = close.length;
  const up = numArr(n, 0);
  const dn = numArr(n, 0);
  for (let i = 1; i < n; i++) {
    const upMove = high[i] - high[i - 1];
    const dnMove = low[i - 1] - low[i];
    up[i] = upMove > dnMove && upMove > 0 ? upMove : 0;
    dn[i] = dnMove > upMove && dnMove > 0 ? dnMove : 0;
  }
  const atr = taRma(taTr(high, low, close), diLen);
  const plusDm = taRma(up, diLen);
  const minusDm = taRma(dn, diLen);
  const plusDi = numArr(n);
  const minusDi = numArr(n);
  const dx = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(atr[i]) && atr[i] !== 0 && isOk(plusDm[i]) && isOk(minusDm[i])) {
      plusDi[i] = (100 * plusDm[i]) / atr[i];
      minusDi[i] = (100 * minusDm[i]) / atr[i];
      const sum = plusDi[i] + minusDi[i];
      dx[i] = sum === 0 ? 0 : (100 * Math.abs(plusDi[i] - minusDi[i])) / sum;
    }
  }
  const adx = taRma(dx, adxLen);
  return [plusDi, minusDi, adx];
}

function taMfi(src: number[], vol: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const pos = numArr(n, 0);
  const neg = numArr(n, 0);
  for (let i = 1; i < n; i++) {
    if (!isOk(src[i]) || !isOk(src[i - 1])) continue;
    const flow = src[i] * (isOk(vol[i]) ? vol[i] : 0);
    if (src[i] > src[i - 1]) pos[i] = flow;
    else if (src[i] < src[i - 1]) neg[i] = flow;
  }
  const out = numArr(n);
  for (let i = L; i < n; i++) {
    let p = 0;
    let g = 0;
    for (let j = 0; j < L; j++) {
      p += pos[i - j];
      g += neg[i - j];
    }
    if (g === 0) out[i] = p === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + p / g);
  }
  return out;
}

function taWpr(high: number[], low: number[], close: number[], len: number): number[] {
  const hh = taHighest(high, len);
  const ll = taLowest(low, len);
  return close.map((c, i) => {
    if (!isOk(hh[i]) || !isOk(ll[i])) return NaN;
    const rng = hh[i] - ll[i];
    return rng === 0 ? -50 : ((hh[i] - c) / rng) * -100;
  });
}

function taKc(src: number[], high: number[], low: number[], close: number[], len: number, mult: number, useTrueRange = true): [number[], number[], number[]] {
  const mid = taEma(src, len);
  const span = useTrueRange
    ? taAtr(high, low, close, len)
    : taRma(high.map((h, i) => h - low[i]), len);
  const upper = mid.map((m, i) => (isOk(m) && isOk(span[i]) ? m + span[i] * mult : NaN));
  const lower = mid.map((m, i) => (isOk(m) && isOk(span[i]) ? m - span[i] * mult : NaN));
  return [mid, upper, lower];
}

function taBbw(src: number[], len: number, mult: number): number[] {
  const [basis, upper, lower] = taBb(src, len, mult);
  return basis.map((b, i) => (isOk(b) && b !== 0 && isOk(upper[i]) && isOk(lower[i]) ? (upper[i] - lower[i]) / b : NaN));
}

function taLinreg(src: number[], len: number, offset = 0): number[] {
  const n = src.length;
  const L = Math.max(2, Math.round(len));
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const y = src[i - L + 1 + j];
      if (!isOk(y)) { ok = false; break; }
      sumX += j;
      sumY += y;
      sumXY += j * y;
      sumXX += j * j;
    }
    if (!ok) continue;
    const denom = L * sumXX - sumX * sumX;
    if (denom === 0) continue;
    const slope = (L * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / L;
    out[i] = intercept + slope * (L - 1 - offset);
  }
  return out;
}

function taSar(high: number[], low: number[], close: number[], start: number, inc: number, maxAf: number): number[] {
  const n = close.length;
  const out = numArr(n);
  if (n < 2) return out;
  let bull = close[1] >= close[0];
  let af = start;
  let ep = bull ? high[0] : low[0];
  let sar = bull ? low[0] : high[0];
  out[0] = sar;
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (bull) {
      if (i >= 2) sar = Math.min(sar, low[i - 1], low[i - 2]);
      else sar = Math.min(sar, low[i - 1]);
      if (low[i] < sar) {
        bull = false;
        sar = ep;
        ep = low[i];
        af = start;
      } else if (high[i] > ep) {
        ep = high[i];
        af = Math.min(maxAf, af + inc);
      }
    } else {
      if (i >= 2) sar = Math.max(sar, high[i - 1], high[i - 2]);
      else sar = Math.max(sar, high[i - 1]);
      if (high[i] > sar) {
        bull = true;
        sar = ep;
        ep = high[i];
        af = start;
      } else if (low[i] < ep) {
        ep = low[i];
        af = Math.min(maxAf, af + inc);
      }
    }
    out[i] = sar;
  }
  return out;
}

function taCmo(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L; i < n; i++) {
    let up = 0;
    let dn = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const a = src[i - j];
      const b = src[i - j - 1];
      if (!isOk(a) || !isOk(b)) { ok = false; break; }
      const d = a - b;
      if (d > 0) up += d;
      else dn += -d;
    }
    if (ok) out[i] = up + dn === 0 ? 0 : (100 * (up - dn)) / (up + dn);
  }
  return out;
}

function taTsi(src: number[], shortLen: number, longLen: number): number[] {
  const n = src.length;
  const mom = src.map((v, i) => (i > 0 && isOk(v) && isOk(src[i - 1]) ? v - src[i - 1] : NaN));
  const absMom = mom.map((v) => (isOk(v) ? Math.abs(v) : NaN));
  const doubleS = taEma(taEma(mom, longLen), shortLen);
  const doubleA = taEma(taEma(absMom, longLen), shortLen);
  const out = numArr(n);
  for (let i = 0; i < n; i++) {
    if (isOk(doubleS[i]) && isOk(doubleA[i]) && doubleA[i] !== 0) {
      out[i] = (100 * doubleS[i]) / doubleA[i];
    }
  }
  return out;
}

function taPivot(src: number[], left: number, right: number, isHigh: boolean): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(left));
  const R = Math.max(1, Math.round(right));
  const out = numArr(n);
  for (let i = L + R; i < n; i++) {
    const pIdx = i - R;
    const pVal = src[pIdx];
    if (!isOk(pVal)) continue;
    let ok = true;
    for (let j = pIdx - L; j <= pIdx + R; j++) {
      if (j === pIdx) continue;
      if (!isOk(src[j])) { ok = false; break; }
      if (isHigh ? src[j] >= pVal : src[j] <= pVal) { ok = false; break; }
    }
    if (ok) out[i] = pVal;
  }
  return out;
}

function taAlma(src: number[], len: number, offset = 0.85, sigma = 6): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const m = offset * (L - 1);
  const s = Math.max(0.001, L / Math.max(0.001, sigma));
  const weights: number[] = [];
  let norm = 0;
  for (let j = 0; j < L; j++) {
    const w = Math.exp(-((j - m) * (j - m)) / (2 * s * s));
    weights.push(w);
    norm += w;
  }
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    let sum = 0;
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - L + 1 + j];
      if (!isOk(v)) { ok = false; break; }
      sum += v * weights[j];
    }
    if (ok && norm > 0) out[i] = sum / norm;
  }
  return out;
}

function taMedian(src: number[], len: number): number[] {
  const n = src.length;
  const L = Math.max(1, Math.round(len));
  const out = numArr(n);
  for (let i = L - 1; i < n; i++) {
    const vals: number[] = [];
    let ok = true;
    for (let j = 0; j < L; j++) {
      const v = src[i - j];
      if (!isOk(v)) { ok = false; break; }
      vals.push(v);
    }
    if (!ok) continue;
    vals.sort((a, b) => a - b);
    const mid = Math.floor(L / 2);
    out[i] = L % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  }
  return out;
}

function taRange(src: number[], len: number): number[] {
  const hh = taHighest(src, len);
  const ll = taLowest(src, len);
  return hh.map((h, i) => (isOk(h) && isOk(ll[i]) ? h - ll[i] : NaN));
}

// =========================================================================
// Main Public Compiler & Evaluator
// =========================================================================
export function compileAndRunPineScript(
  script: string,
  candles: OHLCV[],
  fallbackTitle = 'Custom Indicator',
  fallbackOverlay?: boolean
): PineCompileResult {
  const n = candles.length;
  let title = fallbackTitle;
  let shortTitle = fallbackTitle;
  let overlay = fallbackOverlay ?? true;

  if (!script || !script.trim()) {
    return { ok: false, error: 'Pine Script is empty.', title, shortTitle, overlay, plots: [], hlines: [], shapes: [] };
  }

  try {
    const open = candles.map((c) => c.open);
    const high = candles.map((c) => c.high);
    const low = candles.map((c) => c.low);
    const close = candles.map((c) => c.close);
    const volume = candles.map((c) => c.volume);
    const hl2 = candles.map((c) => (c.high + c.low) / 2);
    const hlc3 = candles.map((c) => (c.high + c.low + c.close) / 3);
    const ohlc4 = candles.map((c) => (c.open + c.high + c.low + c.close) / 4);
    const hlcc4 = candles.map((c) => (c.high + c.low + 2 * c.close) / 4);
    const barIndex = candles.map((_, i) => i);
    const timeArr = candles.map((c) => c.time * 1000);

    // Environment holds length-N arrays of numbers, booleans, or strings
    const numVars = new Map<string, number[]>([
      ['open', open],
      ['high', high],
      ['low', low],
      ['close', close],
      ['volume', volume],
      ['hl2', hl2],
      ['hlc3', hlc3],
      ['ohlc4', ohlc4],
      ['hlcc4', hlcc4],
      ['bar_index', barIndex],
      ['time', timeArr],
    ]);
    const boolVars = new Map<string, boolean[]>();
    const strVars = new Map<string, string[]>();

    // Helper to extract a scalar at index 0..n-1 from any evaluated value
    type Val =
      | { t: 'num'; arr: number[] }
      | { t: 'bool'; arr: boolean[] }
      | { t: 'str'; arr: string[] }
      | { t: 'tuple'; items: number[][] };

    const asNumArr = (v: Val): number[] => {
      if (v.t === 'num') return v.arr;
      if (v.t === 'bool') return v.arr.map((b) => (b ? 1 : 0));
      if (v.t === 'tuple') return v.items[0] || numArr(n);
      return numArr(n);
    };
    const asBoolArr = (v: Val): boolean[] => {
      if (v.t === 'bool') return v.arr;
      if (v.t === 'num') return v.arr.map((x) => isOk(x) && x !== 0);
      return new Array(n).fill(false);
    };
    const asStrArr = (v: Val, fallback = ''): string[] => {
      if (v.t === 'str') return v.arr;
      return new Array(n).fill(fallback);
    };
    const asScalarNum = (v: Val | undefined, fallback: number): number => {
      if (!v) return fallback;
      const arr = asNumArr(v);
      for (let i = n - 1; i >= 0; i--) if (isOk(arr[i])) return arr[i];
      return fallback;
    };
    const asScalarStr = (v: Val | undefined, fallback: string): string => {
      if (!v) return fallback;
      const arr = asStrArr(v, fallback);
      return arr[n - 1] ?? arr[0] ?? fallback;
    };
    const asScalarBool = (v: Val | undefined, fallback: boolean): boolean => {
      if (!v) return fallback;
      if (v.t === 'bool') return Boolean(v.arr[n - 1] ?? v.arr[0]);
      if (v.t === 'num') return Boolean(v.arr[n - 1]);
      return fallback;
    };

    const plots: PinePlotOutput[] = [];
    const hlines: PineHLineOutput[] = [];
    const shapes: PineShapeOutput[] = [];
    const barColorMap = new Map<number, string>();

    const evalExpr = (expr: Expr, lineNum: number): Val => {
      switch (expr.kind) {
        case 'num':
          return { t: 'num', arr: new Array(n).fill(expr.val) };
        case 'str':
          return { t: 'str', arr: new Array(n).fill(expr.val) };
        case 'bool':
          return { t: 'bool', arr: new Array(n).fill(expr.val) };
        case 'na':
          return { t: 'num', arr: numArr(n) };
        case 'array':
          if (expr.items.length > 0) {
            const first = evalExpr(expr.items[0], lineNum);
            return first;
          }
          return { t: 'num', arr: numArr(n) };
        case 'id': {
          const name = expr.name;
          if (numVars.has(name)) return { t: 'num', arr: numVars.get(name)! };
          if (boolVars.has(name)) return { t: 'bool', arr: boolVars.get(name)! };
          if (strVars.has(name)) return { t: 'str', arr: strVars.get(name)! };
          if (name === 'color.transparent') {
            return { t: 'str', arr: new Array(n).fill('transparent') };
          }
          if (name.startsWith('color.')) {
            return { t: 'str', arr: new Array(n).fill(resolvePineColor(name)) };
          }
          if (name === 'math.pi') return { t: 'num', arr: new Array(n).fill(Math.PI) };
          if (name === 'math.e') return { t: 'num', arr: new Array(n).fill(Math.E) };
          if (name === 'math.phi') return { t: 'num', arr: new Array(n).fill((1 + Math.sqrt(5)) / 2) };
          if (name === 'math.rphi') return { t: 'num', arr: new Array(n).fill((Math.sqrt(5) - 1) / 2) };
          if (
            name.startsWith('plot.style_') ||
            name.startsWith('hline.style_') ||
            name.startsWith('location.') ||
            name.startsWith('shape.') ||
            name.startsWith('size.') ||
            name.startsWith('display.') ||
            name.startsWith('format.') ||
            name.startsWith('extend.') ||
            name.startsWith('line.style_') ||
            name.startsWith('label.style_') ||
            name.startsWith('text.') ||
            name.startsWith('position.') ||
            name.startsWith('xloc.') ||
            name.startsWith('yloc.') ||
            name.startsWith('barmerge.') ||
            name.startsWith('alert.') ||
            name.startsWith('strategy.') ||
            name.startsWith('timeframe.') ||
            name.startsWith('session.')
          ) {
            return { t: 'str', arr: new Array(n).fill(name) };
          }
          if (name === 'syminfo.ticker' || name === 'syminfo.tickerid') return { t: 'str', arr: new Array(n).fill('TICKER') };
          if (name === 'barstate.islast' || name === 'barstate.isrealtime') return { t: 'bool', arr: barIndex.map((i) => i === n - 1) };
          if (name === 'barstate.isconfirmed' || name === 'barstate.ishistory') return { t: 'bool', arr: new Array(n).fill(true) };
          if (name === 'barstate.isfirst') return { t: 'bool', arr: barIndex.map((i) => i === 0) };
          throw new Error(`Line ${lineNum}: Unknown identifier "${name}"`);
        }
        case 'unary': {
          const inner = evalExpr(expr.expr, lineNum);
          if (expr.op === '-') return { t: 'num', arr: asNumArr(inner).map((x) => (isOk(x) ? -x : NaN)) };
          if (expr.op === '+') return { t: 'num', arr: asNumArr(inner) };
          return { t: 'bool', arr: asBoolArr(inner).map((b) => !b) };
        }
        case 'index': {
          const target = evalExpr(expr.target, lineNum);
          const off = Math.max(0, Math.round(asScalarNum(evalExpr(expr.offset, lineNum), 0)));
          if (target.t === 'bool') {
            return { t: 'bool', arr: target.arr.map((_, i) => (i >= off ? target.arr[i - off] : false)) };
          }
          if (target.t === 'str') {
            return { t: 'str', arr: target.arr.map((_, i) => (i >= off ? target.arr[i - off] : '')) };
          }
          const src = asNumArr(target);
          return { t: 'num', arr: src.map((_, i) => (i >= off ? src[i - off] : NaN)) };
        }
        case 'ternary': {
          const cond = asBoolArr(evalExpr(expr.cond, lineNum));
          const a = evalExpr(expr.thenExpr, lineNum);
          const b = evalExpr(expr.elseExpr, lineNum);
          if (a.t === 'str' || b.t === 'str') {
            const sa = asStrArr(a, 'transparent');
            const sb = asStrArr(b, 'transparent');
            return { t: 'str', arr: cond.map((c, i) => (c ? sa[i] : sb[i])) };
          }
          if (a.t === 'bool' && b.t === 'bool') {
            return { t: 'bool', arr: cond.map((c, i) => (c ? a.arr[i] : b.arr[i])) };
          }
          const na = asNumArr(a);
          const nb = asNumArr(b);
          return { t: 'num', arr: cond.map((c, i) => (c ? na[i] : nb[i])) };
        }
        case 'binary': {
          const L = evalExpr(expr.left, lineNum);
          const R = evalExpr(expr.right, lineNum);
          const op = expr.op;
          if (op === 'and') {
            const lb = asBoolArr(L);
            const rb = asBoolArr(R);
            return { t: 'bool', arr: lb.map((x, i) => x && rb[i]) };
          }
          if (op === 'or') {
            const lb = asBoolArr(L);
            const rb = asBoolArr(R);
            return { t: 'bool', arr: lb.map((x, i) => x || rb[i]) };
          }
          if (op === '==' || op === '!=') {
            if (L.t === 'str' || R.t === 'str') {
              const ls = asStrArr(L);
              const rs = asStrArr(R);
              return {
                t: 'bool',
                arr: ls.map((x, i) => (op === '==' ? x === rs[i] : x !== rs[i])),
              };
            }
            if (L.t === 'bool' && R.t === 'bool') {
              return {
                t: 'bool',
                arr: L.arr.map((x, i) => (op === '==' ? x === R.arr[i] : x !== R.arr[i])),
              };
            }
            const la0 = asNumArr(L);
            const ra0 = asNumArr(R);
            return {
              t: 'bool',
              arr: la0.map((x, i) => (op === '==' ? x === ra0[i] : x !== ra0[i])),
            };
          }
          const la = asNumArr(L);
          const ra = asNumArr(R);
          if (op === '<') return { t: 'bool', arr: la.map((x, i) => isOk(x) && isOk(ra[i]) && x < ra[i]) };
          if (op === '<=') return { t: 'bool', arr: la.map((x, i) => isOk(x) && isOk(ra[i]) && x <= ra[i]) };
          if (op === '>') return { t: 'bool', arr: la.map((x, i) => isOk(x) && isOk(ra[i]) && x > ra[i]) };
          if (op === '>=') return { t: 'bool', arr: la.map((x, i) => isOk(x) && isOk(ra[i]) && x >= ra[i]) };
          if (op === '+') return { t: 'num', arr: la.map((x, i) => (isOk(x) && isOk(ra[i]) ? x + ra[i] : NaN)) };
          if (op === '-') return { t: 'num', arr: la.map((x, i) => (isOk(x) && isOk(ra[i]) ? x - ra[i] : NaN)) };
          if (op === '*') return { t: 'num', arr: la.map((x, i) => (isOk(x) && isOk(ra[i]) ? x * ra[i] : NaN)) };
          if (op === '/') return { t: 'num', arr: la.map((x, i) => (isOk(x) && isOk(ra[i]) && ra[i] !== 0 ? x / ra[i] : NaN)) };
          if (op === '%') return { t: 'num', arr: la.map((x, i) => (isOk(x) && isOk(ra[i]) && ra[i] !== 0 ? x % ra[i] : NaN)) };
          throw new Error(`Line ${lineNum}: Unsupported operator "${op}"`);
        }
        case 'call':
          return evalCall(expr.name, expr.posArgs, expr.namedArgs, lineNum);
      }
    };

    const evalCall = (
      rawName: string,
      posArgs: Expr[],
      namedArgs: Record<string, Expr>,
      lineNum: number
    ): Val => {
      const name = rawName;
      const arg = (i: number, ...keys: string[]): Val | undefined => {
        for (const key of keys) {
          if (namedArgs[key] !== undefined) return evalExpr(namedArgs[key], lineNum);
        }
        if (posArgs[i] !== undefined) return evalExpr(posArgs[i], lineNum);
        return undefined;
      };
      const requireSrc = (i: number, fallback: number[], ...keys: string[]): number[] => {
        const v = arg(i, ...keys);
        return v ? asNumArr(v) : fallback;
      };

      // Declarations
      if (name === 'indicator' || name === 'study' || name === 'strategy') {
        title = asScalarStr(arg(0, 'title'), title);
        shortTitle = asScalarStr(arg(1, 'shorttitle'), title);
        if (namedArgs.overlay !== undefined) {
          overlay = asScalarBool(evalExpr(namedArgs.overlay, lineNum), overlay);
        } else if (posArgs[2] !== undefined) {
          overlay = asScalarBool(evalExpr(posArgs[2], lineNum), overlay);
        }
        return { t: 'num', arr: numArr(n) };
      }

      // Type casts & string helpers
      if (name === 'int') return { t: 'num', arr: requireSrc(0, numArr(n)).map((v) => (isOk(v) ? Math.trunc(v) : NaN)) };
      if (name === 'float') return { t: 'num', arr: requireSrc(0, numArr(n)) };
      if (name === 'bool') return { t: 'bool', arr: asBoolArr(arg(0) || { t: 'bool', arr: new Array(n).fill(false) }) };
      if (name === 'string' || name === 'str.tostring' || name === 'tostring') {
        const v = arg(0);
        if (!v) return { t: 'str', arr: new Array(n).fill('') };
        if (v.t === 'str') return v;
        if (v.t === 'bool') return { t: 'str', arr: v.arr.map((b) => (b ? 'true' : 'false')) };
        return { t: 'str', arr: asNumArr(v).map((x) => (isOk(x) ? String(Number(x.toFixed(4))) : '')) };
      }
      if (name === 'color') return { t: 'str', arr: asStrArr(arg(0) || { t: 'str', arr: new Array(n).fill('#2962FF') }) };

      // Inputs (return defval)
      if (name.startsWith('input.') || name === 'input') {
        const def = arg(0, 'defval');
        if (name === 'input.bool') return { t: 'bool', arr: asBoolArr(def || { t: 'bool', arr: new Array(n).fill(false) }) };
        if (name === 'input.color' || name === 'input.string') return { t: 'str', arr: asStrArr(def || { t: 'str', arr: new Array(n).fill('#2962FF') }) };
        if (def) return def;
        return { t: 'num', arr: new Array(n).fill(14) };
      }

      // Color helpers
      if (name === 'color.new') {
        const base = asStrArr(arg(0, 'color') || { t: 'str', arr: new Array(n).fill('#2962FF') });
        const transp = asScalarNum(arg(1, 'transp'), 0);
        return { t: 'str', arr: base.map((c) => colorWithTransp(c, transp)) };
      }
      if (name === 'color.rgb') {
        const r = Math.round(asScalarNum(arg(0), 41));
        const g = Math.round(asScalarNum(arg(1), 98));
        const b = Math.round(asScalarNum(arg(2), 255));
        const transp = asScalarNum(arg(3), 0);
        const a = Math.max(0, Math.min(1, 1 - transp / 100));
        return { t: 'str', arr: new Array(n).fill(`rgba(${r},${g},${b},${a.toFixed(2)})`) };
      }
      if (name === 'color.from_gradient') {
        const valArr = requireSrc(0, close, 'value');
        const lo = asScalarNum(arg(1, 'bottom_value'), 0);
        const hi = asScalarNum(arg(2, 'top_value'), 100);
        const [r1, g1, b1] = colorToRgb(asScalarStr(arg(3, 'bottom_color'), '#F23645'));
        const [r2, g2, b2] = colorToRgb(asScalarStr(arg(4, 'top_color'), '#089981'));
        const span = hi - lo || 1;
        return {
          t: 'str',
          arr: valArr.map((v) => {
            if (!isOk(v)) return 'transparent';
            const t = Math.max(0, Math.min(1, (v - lo) / span));
            const r = Math.round(r1 + (r2 - r1) * t);
            const g = Math.round(g1 + (g2 - g1) * t);
            const b = Math.round(b1 + (b2 - b1) * t);
            return `rgb(${r},${g},${b})`;
          }),
        };
      }

      // NA / utilities
      if (name === 'na') {
        const x = arg(0);
        if (!x) return { t: 'num', arr: numArr(n) };
        return { t: 'bool', arr: asNumArr(x).map((v) => !isOk(v)) };
      }
      if (name === 'nz') {
        const x = asNumArr(arg(0) || { t: 'num', arr: numArr(n) });
        const repl = asNumArr(arg(1) || { t: 'num', arr: new Array(n).fill(0) });
        return { t: 'num', arr: x.map((v, i) => (isOk(v) ? v : isOk(repl[i]) ? repl[i] : 0)) };
      }
      if (name === 'fixnan') {
        const x = asNumArr(arg(0) || { t: 'num', arr: numArr(n) });
        const out = numArr(n);
        let last = NaN;
        for (let i = 0; i < n; i++) {
          if (isOk(x[i])) last = x[i];
          out[i] = last;
        }
        return { t: 'num', arr: out };
      }

      // Normalize ta.* / math.* (also allow v4 unprefixed aliases!)
      const taFn = name.startsWith('ta.') ? name.slice(3) : name;
      const mathFn = name.startsWith('math.') ? name.slice(5) : name;

      // TA Functions
      if (taFn === 'sma') return { t: 'num', arr: taSma(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'ema') return { t: 'num', arr: taEma(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'rma') return { t: 'num', arr: taRma(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'wma') return { t: 'num', arr: taWma(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'hma') return { t: 'num', arr: taHma(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 9)) };
      if (taFn === 'swma') return { t: 'num', arr: taSwma(requireSrc(0, close, 'source', 'src', 'series')) };
      if (taFn === 'vwma') return { t: 'num', arr: taVwma(requireSrc(0, close, 'source', 'src', 'series'), volume, asScalarNum(arg(1, 'length', 'len'), 20)) };
      if (taFn === 'alma') {
        return {
          t: 'num',
          arr: taAlma(
            requireSrc(0, close, 'series', 'source', 'src'),
            asScalarNum(arg(1, 'length', 'len'), 9),
            asScalarNum(arg(2, 'offset'), 0.85),
            asScalarNum(arg(3, 'sigma'), 6)
          ),
        };
      }
      if (taFn === 'median') return { t: 'num', arr: taMedian(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'range') return { t: 'num', arr: taRange(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'stdev') return { t: 'num', arr: taStdev(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 20)) };
      if (taFn === 'variance') return { t: 'num', arr: taVariance(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 20)) };
      if (taFn === 'dev') return { t: 'num', arr: taDev(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 20)) };
      if (taFn === 'cog') return { t: 'num', arr: taCog(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 10)) };
      if (taFn === 'rsi') return { t: 'num', arr: taRsi(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'tr') return { t: 'num', arr: taTr(high, low, close) };
      if (taFn === 'atr') return { t: 'num', arr: taAtr(high, low, close, asScalarNum(arg(0, 'length', 'len'), 14)) };
      if (taFn === 'vwap') return { t: 'num', arr: taVwap(candles) };
      if (taFn === 'obv') return { t: 'num', arr: taObv(close, volume) };
      if (taFn === 'cci') return { t: 'num', arr: taCci(requireSrc(0, hlc3, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 20)) };
      if (taFn === 'mfi') return { t: 'num', arr: taMfi(requireSrc(0, hlc3, 'source', 'src', 'series'), volume, asScalarNum(arg(1, 'length', 'len'), 14)) };
      if (taFn === 'wpr' || taFn === 'willr') return { t: 'num', arr: taWpr(high, low, close, asScalarNum(arg(0, 'length', 'len'), 14)) };
      if (taFn === 'cmo') return { t: 'num', arr: taCmo(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 9)) };
      if (taFn === 'tsi') return { t: 'num', arr: taTsi(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'short_length', 'shortLen'), 13), asScalarNum(arg(2, 'long_length', 'longLen'), 25)) };
      if (taFn === 'percentrank') return { t: 'num', arr: taPercentrank(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 100)) };
      if (taFn === 'linreg') return { t: 'num', arr: taLinreg(requireSrc(0, close, 'source', 'src', 'series'), asScalarNum(arg(1, 'length', 'len'), 20), asScalarNum(arg(2, 'offset'), 0)) };
      if (taFn === 'sar') return { t: 'num', arr: taSar(high, low, close, asScalarNum(arg(0, 'start'), 0.02), asScalarNum(arg(1, 'inc'), 0.02), asScalarNum(arg(2, 'max'), 0.2)) };
      if (taFn === 'cum') {
        const src = requireSrc(0, close, 'source', 'src');
        const out = numArr(n, 0);
        for (let i = 0; i < n; i++) out[i] = (i > 0 ? out[i - 1] : 0) + (isOk(src[i]) ? src[i] : 0);
        return { t: 'num', arr: out };
      }
      if (taFn === 'highest') {
        const hasNamedSrc = namedArgs.source !== undefined || namedArgs.src !== undefined || namedArgs.series !== undefined;
        const hasTwo = posArgs.length >= 2 || hasNamedSrc;
        const src = hasTwo ? requireSrc(0, high, 'source', 'src', 'series') : high;
        const len = asScalarNum(hasTwo ? arg(1, 'length', 'len') : arg(0, 'length', 'len'), 14);
        return { t: 'num', arr: taHighest(src, len) };
      }
      if (taFn === 'lowest') {
        const hasNamedSrc = namedArgs.source !== undefined || namedArgs.src !== undefined || namedArgs.series !== undefined;
        const hasTwo = posArgs.length >= 2 || hasNamedSrc;
        const src = hasTwo ? requireSrc(0, low, 'source', 'src', 'series') : low;
        const len = asScalarNum(hasTwo ? arg(1, 'length', 'len') : arg(0, 'length', 'len'), 14);
        return { t: 'num', arr: taLowest(src, len) };
      }
      if (taFn === 'highestbars') {
        const hasTwo = posArgs.length >= 2 || namedArgs.source !== undefined;
        const src = hasTwo ? requireSrc(0, high, 'source', 'src') : high;
        const len = asScalarNum(hasTwo ? arg(1, 'length', 'len') : arg(0, 'length', 'len'), 14);
        return { t: 'num', arr: taHighestBars(src, len) };
      }
      if (taFn === 'lowestbars') {
        const hasTwo = posArgs.length >= 2 || namedArgs.source !== undefined;
        const src = hasTwo ? requireSrc(0, low, 'source', 'src') : low;
        const len = asScalarNum(hasTwo ? arg(1, 'length', 'len') : arg(0, 'length', 'len'), 14);
        return { t: 'num', arr: taLowestBars(src, len) };
      }
      if (taFn === 'pivothigh') {
        const hasThree = posArgs.length >= 3 || namedArgs.source !== undefined;
        const src = hasThree ? requireSrc(0, high, 'source', 'src') : high;
        const left = asScalarNum(hasThree ? arg(1, 'leftbars') : arg(0, 'leftbars'), 5);
        const right = asScalarNum(hasThree ? arg(2, 'rightbars') : arg(1, 'rightbars'), 5);
        return { t: 'num', arr: taPivot(src, left, right, true) };
      }
      if (taFn === 'pivotlow') {
        const hasThree = posArgs.length >= 3 || namedArgs.source !== undefined;
        const src = hasThree ? requireSrc(0, low, 'source', 'src') : low;
        const left = asScalarNum(hasThree ? arg(1, 'leftbars') : arg(0, 'leftbars'), 5);
        const right = asScalarNum(hasThree ? arg(2, 'rightbars') : arg(1, 'rightbars'), 5);
        return { t: 'num', arr: taPivot(src, left, right, false) };
      }
      if (taFn === 'change') {
        const src = requireSrc(0, close, 'source', 'src');
        const len = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 1)));
        return { t: 'num', arr: src.map((v, i) => (i >= len && isOk(v) && isOk(src[i - len]) ? v - src[i - len] : NaN)) };
      }
      if (taFn === 'mom') {
        const src = requireSrc(0, close, 'source', 'src');
        const len = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 10)));
        return { t: 'num', arr: src.map((v, i) => (i >= len && isOk(v) && isOk(src[i - len]) ? v - src[i - len] : NaN)) };
      }
      if (taFn === 'roc') {
        const src = requireSrc(0, close, 'source', 'src');
        const len = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 9)));
        return { t: 'num', arr: src.map((v, i) => (i >= len && isOk(v) && isOk(src[i - len]) && src[i - len] !== 0 ? ((v - src[i - len]) / src[i - len]) * 100 : NaN)) };
      }
      if (taFn === 'crossover') {
        const a = requireSrc(0, close, 'source1');
        const b = requireSrc(1, close, 'source2');
        return { t: 'bool', arr: a.map((_, i) => i > 0 && isOk(a[i]) && isOk(b[i]) && isOk(a[i - 1]) && isOk(b[i - 1]) && a[i - 1] <= b[i - 1] && a[i] > b[i]) };
      }
      if (taFn === 'crossunder') {
        const a = requireSrc(0, close, 'source1');
        const b = requireSrc(1, close, 'source2');
        return { t: 'bool', arr: a.map((_, i) => i > 0 && isOk(a[i]) && isOk(b[i]) && isOk(a[i - 1]) && isOk(b[i - 1]) && a[i - 1] >= b[i - 1] && a[i] < b[i]) };
      }
      if (taFn === 'cross') {
        const a = requireSrc(0, close, 'source1');
        const b = requireSrc(1, close, 'source2');
        return { t: 'bool', arr: a.map((_, i) => i > 0 && isOk(a[i]) && isOk(b[i]) && isOk(a[i - 1]) && isOk(b[i - 1]) && ((a[i - 1] <= b[i - 1] && a[i] > b[i]) || (a[i - 1] >= b[i - 1] && a[i] < b[i]))) };
      }
      if (taFn === 'rising') {
        const src = requireSrc(0, close, 'source', 'src');
        const L = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 1)));
        return { t: 'bool', arr: src.map((v, i) => { if (i < L || !isOk(v)) return false; for (let j = 1; j <= L; j++) if (!isOk(src[i - j]) || v <= src[i - j]) return false; return true; }) };
      }
      if (taFn === 'falling') {
        const src = requireSrc(0, close, 'source', 'src');
        const L = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 1)));
        return { t: 'bool', arr: src.map((v, i) => { if (i < L || !isOk(v)) return false; for (let j = 1; j <= L; j++) if (!isOk(src[i - j]) || v >= src[i - j]) return false; return true; }) };
      }
      if (taFn === 'barssince') {
        const cond = asBoolArr(arg(0, 'condition') || { t: 'bool', arr: new Array(n).fill(false) });
        const out = numArr(n);
        let since = NaN;
        for (let i = 0; i < n; i++) {
          if (cond[i]) since = 0;
          else if (isOk(since)) since += 1;
          out[i] = since;
        }
        return { t: 'num', arr: out };
      }
      if (taFn === 'valuewhen') {
        const cond = asBoolArr(arg(0, 'condition') || { t: 'bool', arr: new Array(n).fill(false) });
        const src = requireSrc(1, close, 'source');
        const occ = Math.max(0, Math.round(asScalarNum(arg(2, 'occurrence'), 0)));
        const hits: number[] = [];
        const out = numArr(n);
        for (let i = 0; i < n; i++) {
          if (cond[i]) hits.unshift(src[i]);
          if (hits.length > occ) out[i] = hits[occ];
        }
        return { t: 'num', arr: out };
      }
      if (taFn === 'stoch') {
        const c = requireSrc(0, close, 'source', 'src');
        const h = requireSrc(1, high, 'high');
        const l = requireSrc(2, low, 'low');
        const len = asScalarNum(arg(3, 'length', 'len'), 14);
        return { t: 'num', arr: taStoch(c, h, l, len) };
      }
      if (taFn === 'macd') {
        const items = taMacd(
          requireSrc(0, close, 'source', 'src'),
          asScalarNum(arg(1, 'fastlen'), 12),
          asScalarNum(arg(2, 'slowlen'), 26),
          asScalarNum(arg(3, 'siglen'), 9)
        );
        return { t: 'tuple', items };
      }
      if (taFn === 'bb') {
        const items = taBb(
          requireSrc(0, close, 'series', 'source', 'src'),
          asScalarNum(arg(1, 'length', 'len'), 20),
          asScalarNum(arg(2, 'mult'), 2)
        );
        return { t: 'tuple', items };
      }
      if (taFn === 'bbw') {
        return {
          t: 'num',
          arr: taBbw(
            requireSrc(0, close, 'series', 'source', 'src'),
            asScalarNum(arg(1, 'length', 'len'), 20),
            asScalarNum(arg(2, 'mult'), 2)
          ),
        };
      }
      if (taFn === 'kc') {
        const useTr = namedArgs.useTrueRange !== undefined
          ? asScalarBool(evalExpr(namedArgs.useTrueRange, lineNum), true)
          : posArgs[3] !== undefined
          ? asScalarBool(evalExpr(posArgs[3], lineNum), true)
          : true;
        const items = taKc(
          requireSrc(0, close, 'series', 'source', 'src'),
          high,
          low,
          close,
          asScalarNum(arg(1, 'length', 'len'), 20),
          asScalarNum(arg(2, 'mult'), 1.5),
          useTr
        );
        return { t: 'tuple', items };
      }
      if (taFn === 'dmi') {
        const items = taDmi(
          high,
          low,
          close,
          asScalarNum(arg(0, 'diLength', 'dilen'), 14),
          asScalarNum(arg(1, 'adxSmoothing', 'adxlen'), 14)
        );
        return { t: 'tuple', items };
      }
      if (taFn === 'supertrend') {
        const items = taSupertrend(high, low, close, asScalarNum(arg(0, 'factor'), 3), asScalarNum(arg(1, 'atrPeriod'), 10));
        return { t: 'tuple', items };
      }

      // Math Functions
      if (mathFn === 'abs') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.abs(x) : NaN)) };
      if (mathFn === 'sqrt') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) && x >= 0 ? Math.sqrt(x) : NaN)) };
      if (mathFn === 'exp') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.exp(x) : NaN)) };
      if (mathFn === 'log') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) && x > 0 ? Math.log(x) : NaN)) };
      if (mathFn === 'log10') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) && x > 0 ? Math.log10(x) : NaN)) };
      if (mathFn === 'sin') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.sin(x) : NaN)) };
      if (mathFn === 'cos') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.cos(x) : NaN)) };
      if (mathFn === 'tan') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.tan(x) : NaN)) };
      if (mathFn === 'asin') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) && x >= -1 && x <= 1 ? Math.asin(x) : NaN)) };
      if (mathFn === 'acos') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) && x >= -1 && x <= 1 ? Math.acos(x) : NaN)) };
      if (mathFn === 'atan') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.atan(x) : NaN)) };
      if (mathFn === 'todegrees') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? (x * 180) / Math.PI : NaN)) };
      if (mathFn === 'toradians') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? (x * Math.PI) / 180 : NaN)) };
      if (mathFn === 'round') {
        const prec = asScalarNum(arg(1, 'precision'), 0);
        const f = prec > 0 ? Math.pow(10, Math.round(prec)) : 1;
        return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.round(x * f) / f : NaN)) };
      }
      if (mathFn === 'floor') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.floor(x) : NaN)) };
      if (mathFn === 'ceil') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.ceil(x) : NaN)) };
      if (mathFn === 'sign') return { t: 'num', arr: requireSrc(0, numArr(n)).map((x) => (isOk(x) ? Math.sign(x) : NaN)) };
      if (mathFn === 'pow') {
        const a = requireSrc(0, numArr(n));
        const b = requireSrc(1, numArr(n));
        return { t: 'num', arr: a.map((x, i) => (isOk(x) && isOk(b[i]) ? Math.pow(x, b[i]) : NaN)) };
      }
      if (mathFn === 'max') {
        const arrs = posArgs.map((e) => asNumArr(evalExpr(e, lineNum)));
        return { t: 'num', arr: barIndex.map((i) => { const vs = arrs.map((a) => a[i]).filter(isOk); return vs.length ? Math.max(...vs) : NaN; }) };
      }
      if (mathFn === 'min') {
        const arrs = posArgs.map((e) => asNumArr(evalExpr(e, lineNum)));
        return { t: 'num', arr: barIndex.map((i) => { const vs = arrs.map((a) => a[i]).filter(isOk); return vs.length ? Math.min(...vs) : NaN; }) };
      }
      if (mathFn === 'avg') {
        const arrs = posArgs.map((e) => asNumArr(evalExpr(e, lineNum)));
        return { t: 'num', arr: barIndex.map((i) => { const vs = arrs.map((a) => a[i]).filter(isOk); return vs.length ? vs.reduce((s, v) => s + v, 0) / vs.length : NaN; }) };
      }
      if (mathFn === 'sum') {
        const src = requireSrc(0, close, 'source', 'src');
        const L = Math.max(1, Math.round(asScalarNum(arg(1, 'length', 'len'), 14)));
        const sma = taSma(src, L);
        return { t: 'num', arr: sma.map((x) => (isOk(x) ? x * L : NaN)) };
      }

      // Plotting directives
      if (name === 'plot') {
        const seriesVal = arg(0, 'series');
        const arr = seriesVal ? asNumArr(seriesVal) : numArr(n);
        const plotTitle = asScalarStr(arg(1, 'title'), `Plot ${plots.length + 1}`);
        const colorVal = arg(2, 'color');
        const colorArr = colorVal ? asStrArr(colorVal, '#2962FF') : new Array(n).fill('#2962FF');
        const baseColor = resolvePineColor(colorArr[n - 1] || colorArr[0], '#2962FF');
        const lwRaw = Math.round(asScalarNum(arg(3, 'linewidth'), 2));
        const lineWidth = Math.max(1, Math.min(4, lwRaw)) as 1 | 2 | 3 | 4;
        const styleStr = asScalarStr(arg(4, 'style'), 'plot.style_line').toLowerCase();
        const style: PinePlotOutput['style'] =
          styleStr.includes('histogram')
            ? 'histogram'
            : styleStr.includes('column')
            ? 'columns'
            : styleStr.includes('area')
            ? 'area'
            : styleStr.includes('circle')
            ? 'circles'
            : styleStr.includes('stepline')
            ? 'stepline'
            : 'line';

        const offsetBars = Math.round(asScalarNum(namedArgs.offset ? evalExpr(namedArgs.offset, lineNum) : undefined, 0));
        const pts: PinePlotPoint[] = [];
        for (let i = 0; i < n; i++) {
          const targetIdx = i + offsetBars;
          if (targetIdx < 0 || targetIdx >= n) continue;
          if (isOk(arr[i])) {
            pts.push({
              time: candles[targetIdx].time,
              value: arr[i],
              color: colorVal ? resolvePineColor(colorArr[i], baseColor) : baseColor,
            });
          }
        }
        plots.push({
          id: `plot-${plots.length}`,
          title: plotTitle,
          style,
          color: baseColor,
          lineWidth,
          points: pts,
          lastValue: pts.length > 0 ? pts[pts.length - 1].value : null,
        });
        return { t: 'num', arr };
      }

      if (name === 'hline') {
        const price = asScalarNum(arg(0, 'price'), NaN);
        if (isOk(price)) {
          const hlTitle = asScalarStr(arg(1, 'title'), `${price}`);
          const hlColor = resolvePineColor(asScalarStr(arg(2, 'color'), '#868993'), '#868993');
          const stStr = asScalarStr(arg(3, 'linestyle'), 'hline.style_dashed').toLowerCase();
          const lineStyle: PineHLineOutput['lineStyle'] = stStr.includes('solid')
            ? 'solid'
            : stStr.includes('dot')
            ? 'dotted'
            : 'dashed';
          hlines.push({ id: `hl-${hlines.length}`, price, title: hlTitle, color: hlColor, lineStyle });
        }
        return { t: 'num', arr: numArr(n) };
      }

      if (name === 'plotshape' || name === 'plotchar') {
        const cond = asBoolArr(arg(0, 'series') || { t: 'bool', arr: new Array(n).fill(false) });
        const shpTitle = asScalarStr(arg(1, 'title'), 'Signal');
        const styleStr = asScalarStr(arg(2, 'style'), 'shape.triangleup').toLowerCase();
        const locStr = asScalarStr(arg(3, 'location'), 'location.belowbar').toLowerCase();
        const colVal = arg(4, 'color');
        const colArr = colVal ? asStrArr(colVal, '#089981') : new Array(n).fill('#089981');
        const txtStr = asScalarStr(namedArgs.text ? evalExpr(namedArgs.text, lineNum) : undefined, shpTitle);
        const position: PineShapeOutput['position'] = locStr.includes('above')
          ? 'aboveBar'
          : locStr.includes('below')
          ? 'belowBar'
          : 'inBar';
        const shape: PineShapeOutput['shape'] =
          styleStr.includes('down')
            ? 'arrowDown'
            : styleStr.includes('circle')
            ? 'circle'
            : styleStr.includes('square') || styleStr.includes('diamond')
            ? 'square'
            : 'arrowUp';
        for (let i = 0; i < n; i++) {
          if (cond[i]) {
            shapes.push({
              id: `shp-${shapes.length}`,
              time: candles[i].time,
              price: position === 'aboveBar' ? candles[i].high : position === 'belowBar' ? candles[i].low : candles[i].close,
              position,
              shape,
              color: resolvePineColor(colArr[i], '#089981'),
              text: txtStr.slice(0, 18),
            });
          }
        }
        return { t: 'num', arr: numArr(n) };
      }

      if (name === 'barcolor') {
        const colVal = arg(0, 'color');
        if (colVal) {
          const colArr = asStrArr(colVal, 'transparent');
          for (let i = 0; i < n; i++) {
            const rawC = colArr[i];
            if (!rawC || rawC === 'transparent' || rawC === 'color.transparent') continue;
            barColorMap.set(candles[i].time, resolvePineColor(rawC, 'transparent'));
          }
        }
        return { t: 'num', arr: numArr(n) };
      }

      // Gracefully ignore non-core visual/alert directives pasted from TradingView
      if (
        name === 'fill' ||
        name === 'bgcolor' ||
        name === 'alertcondition' ||
        name === 'alert' ||
        name === 'plotcandle' ||
        name === 'plotbar'
      ) {
        return { t: 'num', arr: numArr(n) };
      }

      throw new Error(`Line ${lineNum}: Unsupported function "${name}()"`);
    };

    // Quote-aware comment stripping & multi-line continuation joining
    const stripLineComment = (raw: string): string => {
      let quote: string | null = null;
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (quote) {
          if (ch === '\\') { i++; continue; }
          if (ch === quote) quote = null;
        } else {
          if (ch === '"' || ch === "'") quote = ch;
          else if (ch === '/' && raw[i + 1] === '/') return raw.slice(0, i);
        }
      }
      return raw;
    };
    const countBracketDelta = (text: string): number => {
      let quote: string | null = null;
      let delta = 0;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
          if (ch === '\\') { i++; continue; }
          if (ch === quote) quote = null;
        } else {
          if (ch === '"' || ch === "'") quote = ch;
          else if (ch === '(' || ch === '[') delta++;
          else if (ch === ')' || ch === ']') delta--;
        }
      }
      return delta;
    };
    const endsWithContinuation = (text: string): boolean => {
      const t = text.trim();
      if (!t) return false;
      return /(\?|:|,|:=|=|==|!=|<=|>=|<|>|\+|-|\*|\/|%|\band|\bor|\bnot)$/.test(t);
    };
    const startsWithContinuation = (text: string): boolean => {
      const t = text.trim();
      if (!t) return false;
      return /^(\?|:|\band\b|\bor\b|\+|-|\*|\/|%)/.test(t);
    };

    const rawLines = script.split('\n');
    const cleanedLines: Array<{ text: string; lineNum: number }> = [];
    for (let i = 0; i < rawLines.length; i++) {
      const cleaned = stripLineComment(rawLines[i]).trim();
      if (cleaned) cleanedLines.push({ text: cleaned, lineNum: i + 1 });
    }

    const statements: Array<{ text: string; lineNum: number }> = [];
    let buffer = '';
    let bufferLine = 1;
    let parenDepth = 0;

    for (let i = 0; i < cleanedLines.length; i++) {
      const cur = cleanedLines[i];
      if (!buffer) bufferLine = cur.lineNum;
      buffer += (buffer ? ' ' : '') + cur.text;
      parenDepth = Math.max(0, parenDepth + countBracketDelta(cur.text));
      const next = cleanedLines[i + 1];
      const shouldJoin =
        parenDepth > 0 ||
        endsWithContinuation(cur.text) ||
        Boolean(next && startsWithContinuation(next.text));
      if (!shouldJoin) {
        statements.push({ text: buffer, lineNum: bufferLine });
        buffer = '';
      }
    }
    if (buffer.trim()) statements.push({ text: buffer, lineNum: bufferLine });

    for (const stmt of statements) {
      const s = stmt.text.trim();
      if (!s) continue;
      // Skip unsupported type hints or strategy declarations safely
      if (s.startsWith('import ') || s.startsWith('export ')) continue;
      if (/^if\s+/.test(s) || /^else\b/.test(s)) {
        throw new Error(`Line ${stmt.lineNum}: Use inline ternary expressions (cond ? a : b) instead of "if/else" blocks.`);
      }
      if (/^for\s+/.test(s) || /^while\s+/.test(s)) {
        throw new Error(`Line ${stmt.lineNum}: Loops ("for"/"while") are not supported; use vectorized ta.* functions instead.`);
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)\s*=>/.test(s)) {
        throw new Error(`Line ${stmt.lineNum}: User-defined functions ("=>") are not supported; inline the expression directly.`);
      }

      // Tuple destructuring: [a, b, c] = expr
      const tupleMatch = s.match(/^\[([A-Za-z0-9_,\s]+)\]\s*=\s*([\s\S]+)$/);
      if (tupleMatch) {
        const names = tupleMatch[1].split(',').map((x) => x.trim()).filter(Boolean);
        const tokens = tokenizeLine(tupleMatch[2], stmt.lineNum);
        const expr = new Parser(tokens, stmt.lineNum).parseExpr();
        const val = evalExpr(expr, stmt.lineNum);
        if (val.t === 'tuple') {
          names.forEach((nm, idx) => {
            if (nm && nm !== '_') numVars.set(nm, val.items[idx] || numArr(n));
          });
        } else {
          if (names[0] && names[0] !== '_') numVars.set(names[0], asNumArr(val));
        }
        continue;
      }

      // Variable assignment: optional type + name = / := expr
      const assignMatch = s.match(/^(?:(?:var|varip)\s+)?(?:(?:float|int|bool|string|color|series\s+\w+)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(:?=)\s*([\s\S]+)$/);
      if (assignMatch && !s.startsWith('if ') && !s.startsWith('for ')) {
        const varName = assignMatch[1];
        const assignOp = assignMatch[2];
        const rhs = assignMatch[3];
        if (
          assignOp === ':=' &&
          new RegExp(`\\b${varName}\\s*\\[\\s*\\d+\\s*\\]`).test(rhs)
        ) {
          throw new Error(
            `Line ${stmt.lineNum}: Self-referencing historical assignment "${varName} := ... ${varName}[1] ..." is not supported in vectorized mode. Use built-in functions like ta.supertrend(), ta.sar(), ta.ema(), ta.rma(), ta.valuewhen(), ta.barssince(), ta.cum(), or fixnan() instead.`
          );
        }
        const tokens = tokenizeLine(rhs, stmt.lineNum);
        const expr = new Parser(tokens, stmt.lineNum).parseExpr();
        const val = evalExpr(expr, stmt.lineNum);
        if (val.t === 'bool') {
          boolVars.set(varName, val.arr);
          numVars.delete(varName);
          strVars.delete(varName);
        } else if (val.t === 'str') {
          strVars.set(varName, val.arr);
          numVars.delete(varName);
          boolVars.delete(varName);
        } else {
          numVars.set(varName, asNumArr(val));
          boolVars.delete(varName);
          strVars.delete(varName);
        }
        continue;
      }

      // Expression statement (indicator(), plot(), hline(), plotshape(), etc.)
      const tokens = tokenizeLine(s, stmt.lineNum);
      const expr = new Parser(tokens, stmt.lineNum).parseExpr();
      evalExpr(expr, stmt.lineNum);
    }

    const barColors: PineBarColorOutput[] = Array.from(barColorMap.entries()).map(([time, color]) => ({
      time,
      color,
    }));

    if (plots.length === 0 && hlines.length === 0 && shapes.length === 0 && barColors.length === 0) {
      return {
        ok: false,
        error: 'Script compiled, but has no plot(), hline(), plotshape(), or barcolor() calls to display.',
        title,
        shortTitle,
        overlay,
        plots,
        hlines,
        shapes,
        barColors,
      };
    }

    return { ok: true, title, shortTitle, overlay, plots, hlines, shapes, barColors };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Failed to parse Pine Script.',
      title,
      shortTitle,
      overlay,
      plots: [],
      hlines: [],
      shapes: [],
    };
  }
}
