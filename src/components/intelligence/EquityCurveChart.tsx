import React, { useEffect, useRef } from 'react';
import { StrategyBacktestSummary } from '../../types/intelligence';

const COLORS = ['#2962FF', '#089981', '#F59E0B', '#94A3B8'];

interface EquityCurveChartProps {
  strategies: StrategyBacktestSummary[];
  initialCapital: number;
  height?: number;
}

export const EquityCurveChart: React.FC<EquityCurveChartProps> = ({
  strategies,
  initialCapital,
  height = 240,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || strategies.length === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(280, Math.floor(rect.width || 680));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#131722';
    ctx.fillRect(0, 0, width, height);

    let minVal = initialCapital;
    let maxVal = initialCapital;
    for (const st of strategies) {
      for (const pt of st.equityCurve) {
        if (pt.value < minVal) minVal = pt.value;
        if (pt.value > maxVal) maxVal = pt.value;
      }
    }
    const padRange = Math.max(100, (maxVal - minVal) * 0.08);
    minVal -= padRange;
    maxVal += padRange;

    const padLeft = 58;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    // Grid
    ctx.strokeStyle = '#1E222D';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = '#868993';
    for (let i = 0; i <= 4; i++) {
      const y = padTop + (plotH * i) / 4;
      const val = maxVal - ((maxVal - minVal) * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(width - padRight, y);
      ctx.stroke();
      ctx.fillText(`$${Math.round(val).toLocaleString()}`, 6, y + 3);
    }

    // Baseline
    const baseY = padTop + ((maxVal - initialCapital) / (maxVal - minVal)) * plotH;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#363A45';
    ctx.beginPath();
    ctx.moveTo(padLeft, baseY);
    ctx.lineTo(width - padRight, baseY);
    ctx.stroke();
    ctx.restore();

    // Strategy lines
    strategies.forEach((st, idx) => {
      const pts = st.equityCurve;
      if (pts.length < 2) return;
      ctx.strokeStyle = COLORS[idx % COLORS.length];
      ctx.lineWidth = idx === 3 ? 1.5 : 2;
      if (idx === 3) ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.beginPath();
      pts.forEach((pt, i) => {
        const x = padLeft + (i / (pts.length - 1)) * plotW;
        const y = padTop + ((maxVal - pt.value) / (maxVal - minVal)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // X-axis labels
    const refPts = strategies[0].equityCurve;
    if (refPts.length >= 2) {
      ctx.fillStyle = '#868993';
      ctx.fillText(refPts[0].dateLabel, padLeft, height - 8);
      const mid = refPts[Math.floor(refPts.length / 2)].dateLabel;
      ctx.fillText(mid, padLeft + plotW / 2 - 28, height - 8);
      const end = refPts[refPts.length - 1].dateLabel;
      ctx.fillText(end, width - padRight - 64, height - 8);
    }
  }, [strategies, initialCapital, height]);

  return (
    <div className="rounded-lg border border-[#2A2E39] bg-[#131722] p-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-2 text-[11px] font-mono">
        {strategies.map((st, idx) => (
          <span key={st.id} className="inline-flex items-center gap-1.5 text-[#D1D4DC]">
            <span
              className="inline-block w-2.5 h-2.5 rounded-sm"
              style={{ backgroundColor: COLORS[idx % COLORS.length] }}
            />
            <span>{st.name}</span>
            <span className={st.totalReturnPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
              ({st.totalReturnPct >= 0 ? '+' : ''}
              {st.totalReturnPct.toFixed(1)}%)
            </span>
          </span>
        ))}
      </div>
      <canvas ref={canvasRef} style={{ width: '100%', height }} className="block" />
    </div>
  );
};
