import { PineIndicatorConfig } from '../types/chartDrawings';

export const PINE_SCRIPTS_STORAGE_KEY = 'maqsud_tv_pine_indicators_v1';
export const PINE_INDICATORS_UPDATED_EVENT = 'maqsud:pine-indicators-updated';

export function loadPineIndicators(): PineIndicatorConfig[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PINE_SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is PineIndicatorConfig =>
        Boolean(x) &&
        typeof x.id === 'string' &&
        typeof x.code === 'string' &&
        typeof x.title === 'string'
    );
  } catch {
    return [];
  }
}

export function savePineIndicators(items: PineIndicatorConfig[], emitEvent = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PINE_SCRIPTS_STORAGE_KEY, JSON.stringify(items));
    if (emitEvent) {
      window.dispatchEvent(new CustomEvent(PINE_INDICATORS_UPDATED_EVENT, { detail: items }));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function makePineIndicatorId(prefix = 'pine-ai'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parsePineIndicatorMeta(
  code: string,
  fallbackTitle = 'Custom Indicator',
  fallbackOverlay?: boolean
): { title: string; overlay: boolean } {
  let title = fallbackTitle.trim() || 'Custom Indicator';
  let overlay = fallbackOverlay ?? true;

  const declMatch = code.match(/\b(?:indicator|study|strategy)\s*\(([\s\S]*?)\)/i);
  if (declMatch && declMatch[1]) {
    const args = declMatch[1];
    const titleMatch =
      args.match(/\btitle\s*=\s*["']([^"']+)["']/i) ||
      args.match(/^\s*["']([^"']+)["']/);
    if (titleMatch && titleMatch[1].trim()) {
      title = titleMatch[1].trim();
    }
    const overlayMatch = args.match(/\boverlay\s*=\s*(true|false)/i);
    if (overlayMatch) {
      overlay = overlayMatch[1].toLowerCase() === 'true';
    }
  } else if (fallbackOverlay === undefined) {
    // Guess overlay=false for classic oscillator-only scripts without an explicit header
    if (/\bta\.(?:rsi|macd|stoch|cci|obv|atr|roc|mom)\b/i.test(code) && !/\bta\.(?:ema|sma|bb|supertrend|vwap|wma|rma)\b/i.test(code)) {
      overlay = false;
    }
  }

  return { title, overlay };
}

export function upsertPineIndicator(input: {
  id?: string;
  title: string;
  code: string;
  overlay?: boolean;
  visible?: boolean;
  createdBy?: 'user' | 'ai';
}): PineIndicatorConfig {
  const code = input.code.trim();
  const meta = parsePineIndicatorMeta(code, input.title, input.overlay);
  const items = loadPineIndicators();

  const existingIdx = items.findIndex((item) => {
    if (input.id && item.id === input.id) return true;
    const sameTitle = item.title.trim().toLowerCase() === meta.title.trim().toLowerCase();
    const sameCode = item.code.trim() === code;
    return sameCode || (sameTitle && (input.createdBy === 'ai' ? item.createdBy === 'ai' : false));
  });

  if (existingIdx >= 0) {
    const updated: PineIndicatorConfig = {
      ...items[existingIdx],
      title: meta.title,
      overlay: input.overlay ?? meta.overlay,
      code,
      visible: input.visible ?? true,
      createdBy: input.createdBy ?? items[existingIdx].createdBy,
    };
    const next = [...items];
    next[existingIdx] = updated;
    savePineIndicators(next);
    return updated;
  }

  const created: PineIndicatorConfig = {
    id: input.id || makePineIndicatorId(input.createdBy === 'ai' ? 'pine-ai' : 'pine'),
    title: meta.title,
    overlay: input.overlay ?? meta.overlay,
    code,
    visible: input.visible ?? true,
    createdBy: input.createdBy ?? 'ai',
  };
  savePineIndicators([...items, created]);
  return created;
}

export function extractPineScriptsFromMarkdown(
  markdown: string
): Array<{ title: string; code: string; overlay: boolean }> {
  const results: Array<{ title: string; code: string; overlay: boolean }> = [];
  if (!markdown) return results;

  const blockRegex = /```([a-zA-Z0-9_-]*)\s*\n([\s\S]*?)```/g;
  const seenCodes = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(markdown)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const body = (match[2] || '').trim();
    if (!body) continue;

    const isPineLang = lang === 'pine' || lang === 'pinescript' || lang === 'pine-script';
    const hasPineHeader = /\/\/@version\s*=\s*\d/i.test(body) || /\b(?:indicator|study)\s*\(/i.test(body);
    const hasPineFuncs = /\bplot\s*\(|\bplotshape\s*\(|\bhline\s*\(/i.test(body) && /\bta\.\w+\s*\(/i.test(body);

    if (!isPineLang && !hasPineHeader && !hasPineFuncs) continue;
    if (seenCodes.has(body)) continue;
    seenCodes.add(body);

    const meta = parsePineIndicatorMeta(body, `AI Indicator ${results.length + 1}`);
    results.push({
      title: meta.title,
      code: body,
      overlay: meta.overlay,
    });
  }

  return results;
}
