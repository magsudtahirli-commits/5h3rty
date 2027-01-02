import React, { useEffect, useRef, useState } from 'react';
import type { PredictivePriceIntelligence } from '../types/predictive';

interface PredictiveForecastChartProps {
  data: PredictivePriceIntelligence;
  height?: number;
}

export const PredictiveForecastChart: React.FC<PredictiveForecastChartProps> = ({
  data,
  height = 310,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [width, setWidth] = useState(800);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 120) setWidth(Math.floor(w));
    });
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width || 800));
    return () => ro.disconnect();
  }, []);

  const candles = data.chartCandles.slice(-85);
  const forecastCount = 16;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padL = 12;
    const padR = 72;
    const padT = 18;
    const padB = 26;
    const plotW = Math.max(80, width - padL - padR);
    const plotH = Math.max(80, height - padT - padB);

    // Background
    ctx.fillStyle = '#0c0e14';
    ctx.fillRect(0, 0, width, height);

    // Price scale covering candles + TP1/TP2/TP3 + Invalidation + forecast range
    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of candles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    for (const t of data.targets) {
      if (t.price > 0) {
        if (t.price < minP) minP = t.price;
        if (t.price > maxP) maxP = t.price;
      }
    }
    if (data.invalidation?.price) {
      minP = Math.min(minP, data.invalidation.price);
      maxP = Math.max(maxP, data.invalidation.price);
    }
    if (data.expectedRange) {
      minP = Math.min(minP, data.expectedRange.low);
      maxP = Math.max(maxP, data.expectedRange.high);
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      minP = data.currentPrice * 0.95;
      maxP = data.currentPrice * 1.05;
    }
    const pPad = (maxP - minP) * 0.08;
    minP -= pPad;
    maxP += pPad;

    const totalSlots = candles.length + forecastCount;
    const xOf = (idx: number) => padL + ((idx + 0.5) / totalSlots) * plotW;
    const yOf = (price: number) => padT + ((maxP - price) / (maxP - minP)) * plotH;

    // Subtle horizontal grid + right price axis
    ctx.strokeStyle = '#181d29';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';
    for (let g = 0; g <= 5; g++) {
      const p = minP + ((maxP - minP) * g) / 5;
      const y = yOf(p);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(p >= 10 ? p.toFixed(2) : p.toFixed(3), padL + plotW + 6, y + 3);
    }

    // Supply & Demand shaded zones
    for (const z of data.supplyDemandZones) {
      const yTop = yOf(Math.min(maxP, z.high));
      const yBot = yOf(Math.max(minP, z.low));
      if (yBot < padT || yTop > padT + plotH) continue;
      ctx.fillStyle = z.kind === 'DEMAND' ? 'rgba(16, 185, 129, 0.09)' : 'rgba(244, 63, 94, 0.09)';
      ctx.fillRect(padL, yTop, plotW, Math.max(2, yBot - yTop));
      ctx.fillStyle = z.kind === 'DEMAND' ? 'rgba(52, 211, 153, 0.55)' : 'rgba(251, 113, 133, 0.55)';
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${z.kind} (${z.status})`, padL + 4, Math.max(padT + 9, yTop + 10));
    }

    // Support & Resistance subtle hairlines
    ctx.save();
    ctx.setLineDash([2, 4]);
    for (const s of data.marketStructure.supports.slice(0, 2)) {
      const y = yOf(s.price);
      if (y < padT || y > padT + plotH) continue;
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }
    for (const r of data.marketStructure.resistances.slice(0, 2)) {
      const y = yOf(r.price);
      if (y < padT || y > padT + plotH) continue;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.28)';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }
    ctx.restore();

    // Forecast zone divider
    const splitX = xOf(candles.length - 0.5);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.035)';
    ctx.fillRect(splitX, padT, padL + plotW - splitX, plotH);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    ctx.beginPath();
    ctx.moveTo(splitX, padT);
    ctx.lineTo(splitX, padT + plotH);
    ctx.stroke();
    ctx.restore();

    // Forecast cone (lower/upper range & central curve)
    if (data.expectedRange) {
      const startX = xOf(candles.length - 1);
      const startY = yOf(data.currentPrice);
      const endX = xOf(totalSlots - 1);
      const tp1 = data.targets[0]?.price ?? data.currentPrice;
      const centralEnd = data.currentPrice + (tp1 - data.currentPrice) * 0.55;
      const upY = yOf(data.expectedRange.high);
      const loY = yOf(data.expectedRange.low);
      const midY = yOf(centralEnd);

      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo((startX + endX) / 2, (startY + upY) / 2, endX, upY);
      ctx.lineTo(endX, loY);
      ctx.quadraticCurveTo((startX + endX) / 2, (startY + loY) / 2, startX, startY);
      ctx.closePath();
      ctx.fillStyle =
        data.bias === 'BEARISH'
          ? 'rgba(244, 63, 94, 0.14)'
          : data.bias === 'BULLISH'
          ? 'rgba(16, 185, 129, 0.14)'
          : 'rgba(245, 158, 11, 0.12)';
      ctx.fill();

      ctx.strokeStyle =
        data.bias === 'BEARISH' ? '#fb7185' : data.bias === 'BULLISH' ? '#34d399' : '#fbbf24';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo((startX + endX) / 2, (startY + midY) / 2, endX, midY);
      ctx.stroke();
    }

    // Historical Candlesticks
    const candleW = Math.max(2, Math.min(9, (plotW / totalSlots) * 0.68));
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const x = xOf(i);
      const isUp = c.close >= c.open;
      const color = isUp ? '#10b981' : '#f43f5e';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yOf(c.high));
      ctx.lineTo(x, yOf(c.low));
      ctx.stroke();

      const yOpen = yOf(c.open);
      const yClose = yOf(c.close);
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
    }

    // Helper for horizontal tagged lines (Current, TP1/2/3, Invalidation)
    const drawTaggedLine = (
      price: number,
      label: string,
      color: string,
      dashed: boolean,
      tagRight = false
    ) => {
      const y = yOf(price);
      if (y < padT - 4 || y > padT + plotH + 4) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = dashed ? 1.2 : 1.5;
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(tagRight ? splitX - 18 : padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.restore();

      const tagText = `${label} ${price >= 10 ? price.toFixed(2) : price.toFixed(3)}`;
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(tagText).width + 8;
      const tx = padL + plotW - tw - 4;
      const ty = clamp(y - 13, padT + 1, padT + plotH - 14);
      ctx.fillStyle = 'rgba(12, 14, 20, 0.88)';
      ctx.fillRect(tx, ty, tw, 13);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(tx, ty, tw, 13);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(tagText, tx + 4, ty + 9.5);
    };

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

    drawTaggedLine(data.currentPrice, 'NOW', '#22d3ee', false, false);
    const tpColors = ['#34d399', '#2dd4bf', '#38bdf8'];
    data.targets.forEach((t, i) => {
      drawTaggedLine(
        t.price,
        `${t.label}${t.reliable ? '' : '*'} (${t.probabilityPct.toFixed(0)}%)`,
        tpColors[i] || '#34d399',
        !t.reliable || i > 0,
        true
      );
    });
    if (data.invalidation) {
      drawTaggedLine(data.invalidation.price, 'INVAL', '#f43f5e', true, true);
    }

    // Forecast horizon label
    ctx.fillStyle = '#22d3ee';
    ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`FORECAST (${data.expectedRange?.horizonLabel || 'Horizon'})`, splitX + 6, padT + 12);

    // Date axis labels
    ctx.fillStyle = '#64748b';
    ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (const frac of [0, 0.35, 0.7]) {
      const i = Math.min(candles.length - 1, Math.floor(frac * (candles.length - 1)));
      const d = new Date(candles[i].time);
      const lbl = `${d.getMonth() + 1}/${d.getDate()}`;
      ctx.fillText(lbl, xOf(i) - 10, height - 8);
    }

    // Crosshair hover highlight
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < candles.length) {
      const x = xOf(hoverIdx);
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.restore();
    }
  }, [data, width, height, hoverIdx, candles]);

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padL = 12;
    const padR = 72;
    const plotW = Math.max(80, width - padL - padR);
    const totalSlots = candles.length + forecastCount;
    const idx = Math.floor(((x - padL) / plotW) * totalSlots);
    if (idx >= 0 && idx < candles.length) setHoverIdx(idx);
    else setHoverIdx(null);
  };

  const hovered = hoverIdx !== null ? candles[hoverIdx] : null;

  return (
    <div ref={containerRef} className="relative w-full rounded-lg border border-[#2A2E39] bg-[#0c0e14] overflow-hidden">
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height }}
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverIdx(null)}
        className="block cursor-crosshair"
      />
      {hovered && (
        <div className="pointer-events-none absolute top-2 left-2.5 px-2 py-1 rounded bg-[#131722]/90 border border-[#2A2E39] text-[10px] font-mono text-slate-200 tabular-nums flex flex-wrap gap-x-2.5 gap-y-0.5">
          <span className="text-slate-400">{new Date(hovered.time).toLocaleDateString()}</span>
          <span>O {hovered.open.toFixed(2)}</span>
          <span>H {hovered.high.toFixed(2)}</span>
          <span>L {hovered.low.toFixed(2)}</span>
          <span className={hovered.close >= hovered.open ? 'text-emerald-400' : 'text-rose-400'}>
            C {hovered.close.toFixed(2)}
          </span>
        </div>
      )}
    </div>
  );
};
