import { AiMemoryCategory, PriceAlertCondition } from '../types/aiMemory';
import { Timeframe } from '../types/market';

export interface ParsedAiMemorySave {
  text: string;
  category: AiMemoryCategory;
  symbol?: string;
}

export interface ParsedAiMemoryDelete {
  match: string;
}

export interface ParsedAiAlertCreate {
  symbol: string;
  targetPrice: number;
  condition?: PriceAlertCondition;
  timeframe?: Timeframe;
  holdDays?: number;
  note?: string;
}

export interface ParsedAiAlertCancel {
  symbol: string;
  targetPrice?: number | null;
}

export interface ParsedAiActions {
  cleanText: string;
  memorySaves: ParsedAiMemorySave[];
  memoryDeletes: ParsedAiMemoryDelete[];
  alertCreates: ParsedAiAlertCreate[];
  alertCancels: ParsedAiAlertCancel[];
}

const VALID_CATEGORIES = new Set<AiMemoryCategory>([
  'preference',
  'rule',
  'position',
  'watchlist',
  'fact',
  'note',
]);

const VALID_CONDITIONS = new Set<PriceAlertCondition>([
  'ABOVE',
  'BELOW',
  'CROSS_UP',
  'CROSS_DOWN',
  'TOUCH',
]);

const VALID_TIMEFRAMES = new Set<Timeframe>(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);

function parseAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrString)) !== null) {
    const key = m[1].toLowerCase();
    const val = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (val) attrs[key] = val;
  }
  return attrs;
}

/**
 * Strips hidden [[MEMORY_...]] and [[ALERT_...]] tags from streaming text
 * (including any incomplete trailing tag chunk so users never see raw brackets).
 */
export function stripStreamingActionTags(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\[\[\s*(?:MEMORY_SAVE|MEMORY_DELETE|ALERT_CREATE|ALERT_CANCEL)\s*:[\s\S]*?\]\]/gi, '');
  // Hide partial tag at the very end while streaming
  text = text.replace(/\[\[\s*(?:M(?:E(?:M(?:O(?:R(?:Y(?:_(?:S(?:A(?:V(?:E)?)?)?)?|D(?:E(?:L(?:E(?:T(?:E)?)?)?)?)?)?)?)?)?)?)?|A(?:L(?:E(?:R(?:T(?:_(?:C(?:R(?:E(?:A(?:T(?:E)?)?)?)?|A(?:N(?:C(?:E(?:L)?)?)?)?)?)?)?)?)?)?)?)?(?::[^\]]*)?$/i, '');
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

export function extractAiActions(raw: string): ParsedAiActions {
  const memorySaves: ParsedAiMemorySave[] = [];
  const memoryDeletes: ParsedAiMemoryDelete[] = [];
  const alertCreates: ParsedAiAlertCreate[] = [];
  const alertCancels: ParsedAiAlertCancel[] = [];

  if (!raw) {
    return { cleanText: '', memorySaves, memoryDeletes, alertCreates, alertCancels };
  }

  const tagRe = /\[\[\s*(MEMORY_SAVE|MEMORY_DELETE|ALERT_CREATE|ALERT_CANCEL)\s*:\s*([\s\S]*?)\]\]/gi;
  const cleanText = raw
    .replace(tagRe, (_full, kindRaw: string, body: string) => {
      const kind = kindRaw.toUpperCase();
      const attrs = parseAttrs(body);
      if (kind === 'MEMORY_SAVE') {
        const text = attrs.text || attrs.note || attrs.content || '';
        const catRaw = (attrs.category || 'note').toLowerCase() as AiMemoryCategory;
        const category: AiMemoryCategory = VALID_CATEGORIES.has(catRaw) ? catRaw : 'note';
        if (text.trim().length >= 3) {
          memorySaves.push({
            text: text.trim(),
            category,
            symbol: attrs.symbol ? attrs.symbol.toUpperCase().replace(/^\$/, '') : undefined,
          });
        }
      } else if (kind === 'MEMORY_DELETE') {
        const match = attrs.match || attrs.text || attrs.symbol || '';
        if (match.trim().length >= 2) {
          memoryDeletes.push({ match: match.trim() });
        }
      } else if (kind === 'ALERT_CREATE') {
        const sym = (attrs.symbol || attrs.ticker || '').toUpperCase().replace(/^\$/, '');
        const priceNum = Number(String(attrs.target || attrs.price || '').replace(/[$,]/g, ''));
        if (sym && /^[A-Z]{1,6}(?:[.\-][A-Z]{1,2})?$/.test(sym) && Number.isFinite(priceNum) && priceNum > 0) {
          const condRaw = (attrs.condition || attrs.direction || '').toUpperCase() as PriceAlertCondition;
          const condition = VALID_CONDITIONS.has(condRaw) ? condRaw : undefined;
          const tfRaw = (attrs.timeframe || attrs.tf || '').toLowerCase() as Timeframe;
          const timeframe = VALID_TIMEFRAMES.has(tfRaw) ? tfRaw : undefined;
          const holdNum = attrs.holddays !== undefined ? Number(attrs.holddays) : undefined;
          const holdDays =
            holdNum !== undefined && Number.isFinite(holdNum) && holdNum >= 0 && holdNum <= 365
              ? Math.round(holdNum)
              : undefined;
          alertCreates.push({
            symbol: sym,
            targetPrice: priceNum,
            condition,
            timeframe,
            holdDays,
            note: attrs.note || undefined,
          });
        }
      } else if (kind === 'ALERT_CANCEL') {
        const sym = (attrs.symbol || attrs.ticker || '').toUpperCase().replace(/^\$/, '');
        if (sym && /^[A-Z]{1,6}(?:[.\-][A-Z]{1,2})?$/.test(sym)) {
          const priceRaw = attrs.target || attrs.price;
          const priceNum = priceRaw ? Number(String(priceRaw).replace(/[$,]/g, '')) : null;
          alertCancels.push({
            symbol: sym,
            targetPrice: priceNum != null && Number.isFinite(priceNum) && priceNum > 0 ? priceNum : null,
          });
        }
      }
      return '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, memorySaves, memoryDeletes, alertCreates, alertCancels };
}

const STOP_WORDS = new Set([
  'A', 'AN', 'THE', 'ME', 'MY', 'ON', 'AT', 'IN', 'TO', 'IF', 'WHEN', 'FOR', 'OF', 'BY',
  'IS', 'IT', 'BE', 'OR', 'AND', 'SET', 'PUT', 'ADD', 'MAKE', 'SEND', 'TELL', 'GIVE',
  'ALERT', 'PRICE', 'HIT', 'HITS', 'REACH', 'REACHES', 'CROSS', 'CROSSES', 'ABOVE',
  'BELOW', 'OVER', 'UNDER', 'STOCK', 'SHARES', 'BUY', 'SELL', 'SIGNAL', 'DAY', 'DAYS',
  'CHART', 'PLEASE', 'CAN', 'YOU', 'WANT', 'HOLD', 'THIS', 'THAT', 'FROM', 'WITH',
]);

function inferTimeframeFromText(text: string): { timeframe?: Timeframe; holdDays?: number } {
  const lower = text.toLowerCase();
  if (/\b(?:1\s*m|1\s*min(?:ute)?)\b/.test(lower)) return { timeframe: '1m', holdDays: 0 };
  if (/\b(?:5\s*m|5\s*min(?:ute)?)\b/.test(lower)) return { timeframe: '5m', holdDays: 0 };
  if (/\b(?:15\s*m|15\s*min(?:ute)?|day\s*trade|intraday)\b/.test(lower)) return { timeframe: '15m', holdDays: 0 };
  if (/\b(?:30\s*m|30\s*min(?:ute)?)\b/.test(lower)) return { timeframe: '30m', holdDays: 0 };
  if (/\b(?:1\s*h|1\s*hour|hourly)\b/.test(lower)) return { timeframe: '1h', holdDays: 1 };
  if (/\b(?:4\s*h|4\s*hour)\b/.test(lower)) return { timeframe: '4h', holdDays: 5 };
  const holdMatch = lower.match(/\b(\d{1,3})\s*[- ]?day\b/);
  if (holdMatch) {
    const days = Number(holdMatch[1]);
    if (days <= 1) return { timeframe: '1h', holdDays: 1 };
    if (days <= 7) return { timeframe: '4h', holdDays: days };
    return { timeframe: '1d', holdDays: Math.min(365, days) };
  }
  return {};
}

/**
 * Deterministic fallback parser for clear user commands like:
 * - "Remember that I prefer 5-day swing trades"
 * - "Alert me when NVDA hits $140"
 * - "Put an alert on AAPL below 220"
 * - "Cancel my NVDA alert"
 */
export function parseFallbackUserCommand(
  userText: string,
  attachedSymbol?: string
): {
  memorySave?: ParsedAiMemorySave;
  alertCreate?: ParsedAiAlertCreate;
  alertCancel?: ParsedAiAlertCancel;
} {
  const trimmed = userText.trim();
  if (!trimmed) return {};
  const lower = trimmed.toLowerCase();

  // 1. Explicit memory save request
  const rememberMatch = trimmed.match(
    /^(?:please\s+|hey\s+ai\s*,?\s*|maqsud\s*,?\s*)?(?:remember(?:\s+that|\s+this)?|keep\s+in\s+mind(?:\s+that)?|save\s+to\s+memory(?:\s+that)?|don'?t\s+forget(?:\s+that)?)\s*[:,\-]?\s*(.+)$/i
  );
  if (rememberMatch && rememberMatch[1].trim().length >= 5) {
    const body = rememberMatch[1].trim().replace(/[.?!]+$/, '');
    const cat: AiMemoryCategory =
      /\b(own|bought|holding|position|shares|avg|average cost|cost basis)\b/i.test(body)
        ? 'position'
        : /\b(never|always|max risk|stop loss|rule|don'?t buy|avoid)\b/i.test(body)
        ? 'rule'
        : /\b(prefer|like|favorite|swing|day trade|horizon|timeframe|style)\b/i.test(body)
        ? 'preference'
        : 'note';
    const symMatch = body.match(/\$([A-Za-z]{1,6})\b/) || body.match(/\b([A-Z]{2,5})\b/);
    const sym = symMatch && !STOP_WORDS.has(symMatch[1].toUpperCase()) ? symMatch[1].toUpperCase() : undefined;
    return {
      memorySave: { text: body, category: cat, symbol: sym },
    };
  }

  // 2. Cancel alert request
  const cancelMatch = trimmed.match(/\b(?:cancel|delete|remove|clear|stop)\s+(?:my\s+|the\s+)?(?:([A-Za-z]{1,6})\s+)?alerts?(?:\s+(?:on|for)\s+\$?([A-Za-z]{1,6}))?(?:\s+at\s+\$?(\d+(?:\.\d+)?))?/i);
  if (cancelMatch) {
    const symCandidate = (cancelMatch[1] || cancelMatch[2] || attachedSymbol || '').toUpperCase();
    if (symCandidate && !STOP_WORDS.has(symCandidate) && /^[A-Z]{1,6}$/.test(symCandidate)) {
      const priceVal = cancelMatch[3] ? Number(cancelMatch[3]) : null;
      return {
        alertCancel: {
          symbol: symCandidate,
          targetPrice: priceVal && Number.isFinite(priceVal) ? priceVal : null,
        },
      };
    }
  }

  // 3. Price alert creation request
  const isAlertIntent =
    /\b(?:alert|notify|ping|let me know|tell me|watch)\b/i.test(lower) &&
    /\b(?:hit|hits|reach|reaches|cross|crosses|above|below|over|under|at|breaks?|drops?\s+to|rises?\s+to|gets?\s+to|touches?|>=|<=)\b/i.test(lower);

  if (isAlertIntent) {
    const priceMatch =
      trimmed.match(/\$\s*(\d{1,6}(?:,\d{3})*(?:\.\d{1,4})?)/) ||
      trimmed.match(/\b(?:hits?|reaches?|crosses?(?:\s+above|\s+below)?|above|below|over|under|at|to|>=|<=)\s*\$?\s*(\d{1,6}(?:\.\d{1,4})?)\b/i);

    if (priceMatch) {
      const targetPrice = Number(priceMatch[1].replace(/,/g, ''));
      if (Number.isFinite(targetPrice) && targetPrice > 0) {
        let symbol: string | undefined;
        const dollarSym = trimmed.match(/\$([A-Za-z]{1,6})\b/);
        if (dollarSym && !STOP_WORDS.has(dollarSym[1].toUpperCase())) {
          symbol = dollarSym[1].toUpperCase();
        }
        if (!symbol) {
          const contextSym = trimmed.match(/\b(?:on|for|when|if|alert\s+me\s+on|alert\s+on)\s+\$?([A-Za-z]{1,6})\b/i);
          if (contextSym && !STOP_WORDS.has(contextSym[1].toUpperCase())) {
            symbol = contextSym[1].toUpperCase();
          }
        }
        if (!symbol) {
          const upperTokens = trimmed.match(/\b[A-Z]{1,5}\b/g) || [];
          symbol = upperTokens.find((t) => !STOP_WORDS.has(t));
        }
        if (!symbol && attachedSymbol) {
          symbol = attachedSymbol.toUpperCase();
        }

        if (symbol && /^[A-Z]{1,6}$/.test(symbol)) {
          let condition: PriceAlertCondition | undefined;
          if (/\b(?:crosses?\s+above|breaks?\s+above|above|over|rises?\s+to|>=)\b/i.test(lower)) {
            condition = 'ABOVE';
          } else if (/\b(?:crosses?\s+below|breaks?\s+below|drops?\s+(?:to|below)|falls?\s+(?:to|below)|below|under|<=)\b/i.test(lower)) {
            condition = 'BELOW';
          }
          const tfInfo = inferTimeframeFromText(trimmed);
          return {
            alertCreate: {
              symbol,
              targetPrice,
              condition,
              timeframe: tfInfo.timeframe,
              holdDays: tfInfo.holdDays,
            },
          };
        }
      }
    }
  }

  return {};
}
