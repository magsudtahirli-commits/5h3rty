# Trading AI projected-move fix

## Files to replace
Copy these files into the matching locations in your project:

- `src/engine/calibrationEngine.ts`
- `src/engine/indicators.ts`
- `src/engine/intelligenceUpgrade.test.ts`

## What changed
1. The horizon expected-move forecast is no longer capped by TP1. TP1 is an execution target; the projected move is an independent forecast over the selected holding horizon.
2. The final forecast blend no longer caps the forecast at TP1.
3. Removed the artificial 0.10% minimum displayed move, which could make a near-zero forecast appear to predict a meaningful move.
4. Added a regression test confirming that changing TP/SL distances does not change the horizon price forecast.

## Important
This fixes a structural source of projected-move distortion. It does not guarantee prediction accuracy. Validate the result with chronological out-of-sample tests and realistic transaction costs before relying on it.
