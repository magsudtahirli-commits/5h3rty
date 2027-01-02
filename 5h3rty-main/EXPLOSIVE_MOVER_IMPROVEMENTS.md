# Explosive-mover screening improvements

Reference session supplied by the user: **21 December 2026**.

## What changed
- Added `src/engine/explosiveMoverEngine.ts`, a transparent 0–100 heuristic ranking engine.
- Scores current-snapshot evidence including relative volume, volume spikes, upside breakouts, squeeze expansion, positive momentum/acceleration, RSI/ADX confirmation, channel pressure, volatility and dollar-volume liquidity.
- Added `ExplosiveScore`, `ExplosiveTier`, and `ExplosiveReasons` to screener rows.
- Adds a modest ranking boost, larger when the screener is searching for a 20%+ target. It does not force a BUY signal or bypass existing risk filters.

## Important limitations
- This is a candidate-ranking improvement, not a promise that the app will predict every 25%+ mover.
- The score is **not a probability** and has not been calibrated to a historical 25% outcome rate.
- The supplied date is recorded for the intended replay, but this ZIP does not claim to have replayed 21 December 2026. A valid replay needs timestamped historical intraday/pre-market data, historical news timestamps, a complete point-in-time symbol universe (including delisted names), and a defined alert deadline.
- A 25% intraday peak and a 25% closing gain are separate outcomes and should be measured separately.
- Existing data providers may not supply all historical pre-market/quote/news data needed to reconstruct what was knowable before each move.

## Suggested evaluation
For every symbol, freeze the data at each alert timestamp and score only information available by then. Report separately:
1. Recall: fraction of eventual +25% intraday movers alerted before reaching +25%.
2. Precision: fraction of alerts that later reached +25%.
3. Median lead time before first reaching +25%.
4. False-positive count and liquidity/halts exclusions.
5. Closing-gain results separately from intraday-peak results.

Do not tune thresholds on the same session used as the final test. Use separate training, validation and untouched test dates.
