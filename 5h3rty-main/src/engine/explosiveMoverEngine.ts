import { EvaluationResult, IndicatorRow } from '../types/market';

/**
 * Ranks observable conditions commonly associated with outsized momentum moves.
 *
 * This is a transparent heuristic ranking score, NOT a calibrated probability,
 * and it cannot know future news, halts, dilution, or liquidity shocks.
 * All inputs are taken from the current evaluation snapshot to avoid look-ahead.
 */
export interface ExplosiveMoverAssessment {
  score: number;
  tier: 'EXTREME' | 'HIGH' | 'WATCH' | 'NORMAL';
  reasons: string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function safeNum(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function pctChange(a: number, b: number): number {
  return a > 0 && Number.isFinite(a) && Number.isFinite(b) ? ((b - a) / a) * 100 : 0;
}

export function scoreExplosiveMoverSetup(ev: EvaluationResult): ExplosiveMoverAssessment {
  const rows = Array.isArray(ev.indicators) ? ev.indicators : [];
  const last: IndicatorRow | undefined = rows[rows.length - 1];
  const prev: IndicatorRow | undefined = rows[rows.length - 2];
  const prev2: IndicatorRow | undefined = rows[rows.length - 3];
  const reasons: string[] = [];
  let score = 0;

  if (!last || !prev) {
    return { score: 0, tier: 'NORMAL', reasons: [] };
  }

  const relVol = Math.max(safeNum(ev.relVol), safeNum(last.relVol));
  if (relVol >= 8) { score += 24; reasons.push(`Extreme relative volume (${relVol.toFixed(1)}x)`); }
  else if (relVol >= 5) { score += 20; reasons.push(`Very high relative volume (${relVol.toFixed(1)}x)`); }
  else if (relVol >= 3) { score += 15; reasons.push(`High relative volume (${relVol.toFixed(1)}x)`); }
  else if (relVol >= 2) { score += 10; reasons.push(`Elevated relative volume (${relVol.toFixed(1)}x)`); }
  else if (relVol >= 1.4) { score += 5; reasons.push(`Above-normal relative volume (${relVol.toFixed(1)}x)`); }

  if (last.volSpike) { score += 7; reasons.push('Volume spike detected'); }
  if (last.brkUp) { score += 13; reasons.push('Upside breakout condition'); }
  if (last.ttmSqueeze && (last.brkUp || safeNum(last.momAccel) > 0)) {
    score += 8; reasons.push('Squeeze with positive expansion');
  }

  const roc = safeNum(last.roc10);
  if (roc >= 20) { score += 12; reasons.push(`Strong positive 10-bar rate of change (${roc.toFixed(1)}%)`); }
  else if (roc >= 10) { score += 8; reasons.push(`Positive 10-bar momentum (${roc.toFixed(1)}%)`); }
  else if (roc >= 5) { score += 4; reasons.push('Improving positive momentum'); }
  else if (roc < -5) { score -= 5; }

  const accel = safeNum(last.momAccel);
  if (accel > 0) { score += clamp(accel * 1.5, 0, 8); reasons.push('Momentum acceleration is positive'); }
  else if (accel < 0) { score -= 3; }

  const rsi = safeNum(last.rsi, safeNum(ev.rsi, 50));
  if (rsi >= 55 && rsi <= 78) { score += 5; reasons.push('RSI confirms bullish momentum'); }
  else if (rsi > 85) { score -= 5; reasons.push('Very extended RSI: chase risk'); }
  else if (rsi < 45) { score -= 3; }

  const adx = safeNum(last.adx, safeNum(ev.adx));
  if (adx >= 25 && safeNum(last.diPlus) > safeNum(last.diMinus)) {
    score += 7; reasons.push('Directional trend strength supports buyers');
  } else if (adx >= 18 && safeNum(last.diPlus) > safeNum(last.diMinus)) {
    score += 4; reasons.push('Bullish directional trend developing');
  }

  const shortMove = pctChange(prev.close, last.close);
  const priorMove = prev2 ? pctChange(prev2.close, prev.close) : 0;
  if (shortMove > 0 && shortMove > priorMove * 1.4) {
    score += 6; reasons.push('Recent price acceleration');
  }
  if (last.close > 0 && last.donU && last.close >= last.donU * 0.995) {
    score += 5; reasons.push('Price pressing an upper-channel breakout');
  }

  const atr = safeNum(last.atr, safeNum(ev.atr));
  const atrPct = last.close > 0 && atr > 0 ? (atr / last.close) * 100 : 0;
  if (atrPct >= 3 && atrPct <= 15) {
    score += 5; reasons.push('Elevated but not extreme volatility');
  } else if (atrPct > 25) {
    score -= 4; reasons.push('Extreme volatility increases execution risk');
  }

  const avgVol = safeNum(last.volMa);
  const dollarVolume = avgVol * safeNum(last.close);
  if (dollarVolume > 0 && dollarVolume < 150_000) {
    score -= 12; reasons.push('Very low dollar-volume liquidity penalty');
  } else if (dollarVolume >= 1_000_000) {
    score += 3; reasons.push('Adequate average dollar-volume liquidity');
  }

  // Do not award points simply because a stock is small or has a low share price.
  // That would create severe false positives and encourage illiquid names.
  score = Math.round(clamp(score, 0, 100));
  const tier: ExplosiveMoverAssessment['tier'] =
    score >= 75 ? 'EXTREME' : score >= 55 ? 'HIGH' : score >= 35 ? 'WATCH' : 'NORMAL';

  return { score, tier, reasons };
}
