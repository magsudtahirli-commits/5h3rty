import React, { useEffect, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  HistogramSeries,
  IChartApi,
  LineSeries,
  LineStyle,
  UTCTimestamp,
} from 'lightweight-charts';
import { Code2, Eye, EyeOff, Trash2 } from 'lucide-react';
import { colorWithAlpha, PineCompileResult } from '../../engine/pineScriptEngine';

interface PineSubPaneProps {
  id: string;
  title: string;
  result: PineCompileResult;
  mainChartRef: React.MutableRefObject<IChartApi | null>;
  onEdit: () => void;
  onToggleVisible: () => void;
  onRemove: () => void;
}

export const PineSubPane: React.FC<PineSubPaneProps> = ({
  title,
  result,
  mainChartRef,
  onEdit,
  onToggleVisible,
  onRemove,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !result.ok) return;

    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: '#0f0f0f' }, textColor: '#9598a1', fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255, 255, 255, 0.055)' }, horzLines: { color: 'rgba(255, 255, 255, 0.055)' } },
      rightPriceScale: { borderColor: '#262626' },
      timeScale: { borderColor: '#262626', visible: false },
      height: 118,
    });

    let firstSeries: any = null;
    for (const p of result.plots) {
      if (p.points.length === 0) continue;
      if (p.style === 'histogram' || p.style === 'columns') {
        const s = chart.addSeries(HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(p.points.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value, color: pt.color || p.color })));
        if (!firstSeries) firstSeries = s;
      } else if (p.style === 'area') {
        const s = chart.addSeries(AreaSeries, {
          lineColor: p.color,
          topColor: colorWithAlpha(p.color, 0.28),
          bottomColor: colorWithAlpha(p.color, 0.04),
          lineWidth: p.lineWidth,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        s.setData(p.points.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value })));
        if (!firstSeries) firstSeries = s;
      } else if (p.style === 'circles') {
        const s = chart.addSeries(LineSeries, {
          color: p.color,
          lineVisible: false,
          pointMarkersVisible: true,
          pointMarkersRadius: Math.max(2, p.lineWidth + 1),
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: true,
        });
        s.setData(
          p.points.map((pt) => ({
            time: pt.time as UTCTimestamp,
            value: pt.value,
            ...(pt.color ? { color: pt.color } : {}),
          }))
        );
        if (!firstSeries) firstSeries = s;
      } else {
        const s = chart.addSeries(LineSeries, {
          color: p.color,
          lineWidth: p.lineWidth,
          lineType: p.style === 'stepline' ? 1 : 0,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData(
          p.points.map((pt) => ({
            time: pt.time as UTCTimestamp,
            value: pt.value,
            ...(pt.color ? { color: pt.color } : {}),
          }))
        );
        if (!firstSeries) firstSeries = s;
      }
    }

    if (firstSeries) {
      for (const hl of result.hlines) {
        firstSeries.createPriceLine({
          price: hl.price,
          color: hl.color,
          lineWidth: 1,
          lineStyle:
            hl.lineStyle === 'solid'
              ? LineStyle.Solid
              : hl.lineStyle === 'dotted'
              ? LineStyle.Dotted
              : LineStyle.Dashed,
          axisLabelVisible: true,
          title: hl.title,
        });
      }
    }

    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) chart.applyOptions({ width: r.width });
    });
    ro.observe(el);

    const syncMain = () => {
      const lr = mainChartRef.current?.timeScale().getVisibleLogicalRange();
      if (lr) chart.timeScale().setVisibleLogicalRange(lr);
    };
    mainChartRef.current?.timeScale().subscribeVisibleLogicalRangeChange(syncMain);
    syncMain();

    // Right price strip wheel scales this sub-pane's price axis vertically
    const onPriceStripWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      const psW = chart.priceScale('right').width() || 62;
      const localX = e.clientX - rect.left;
      if (localX < rect.width - psW) return;
      e.preventDefault();
      e.stopPropagation();
      const ps = chart.priceScale('right');
      const range = ps.getVisibleRange();
      if (!range) return;
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (!Number.isFinite(d) || d === 0) return;
      const mid = (range.from + range.to) / 2;
      const half = Math.max(1e-6, (range.to - range.from) / 2);
      const nextHalf = Math.max(1e-4, half * Math.exp(Math.max(-180, Math.min(180, d)) * 0.0022));
      ps.applyOptions({ autoScale: false });
      ps.setVisibleRange({ from: mid - nextHalf, to: mid + nextHalf });
    };
    el.addEventListener('wheel', onPriceStripWheel, { passive: false, capture: true });

    return () => {
      el.removeEventListener('wheel', onPriceStripWheel, { capture: true } as EventListenerOptions);
      ro.disconnect();
      mainChartRef.current?.timeScale().unsubscribeVisibleLogicalRangeChange(syncMain);
      chart.remove();
    };
  }, [result, mainChartRef]);

  return (
    <div className="border-t border-[#262626] relative shrink-0 bg-[#0f0f0f]">
      <div className="absolute top-1 left-2 right-20 z-10 flex items-center gap-2 pointer-events-none">
        <span className="text-[10.5px] font-mono font-semibold text-[#D1D4DC] truncate">
          {title}
        </span>
        <div className="flex items-center gap-2">
          {result.plots.slice(0, 4).map((p) => (
            <span key={p.id} className="text-[10px] font-mono" style={{ color: p.color }}>
              {p.title}: {p.lastValue !== null ? p.lastValue.toFixed(2) : '—'}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-0.5 pointer-events-auto ml-1">
          <button
            type="button"
            onClick={onEdit}
            title="Edit Pine Script"
            className="p-0.5 rounded text-[#5D606B] hover:text-[#93C5FD] cursor-pointer"
          >
            <Code2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onToggleVisible}
            title="Hide indicator"
            className="p-0.5 rounded text-[#5D606B] hover:text-white cursor-pointer"
          >
            <Eye className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            title="Remove indicator"
            className="p-0.5 rounded text-[#5D606B] hover:text-[#F23645] cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
      {!result.ok ? (
        <div className="h-[72px] flex items-center px-3 text-[11px] font-mono text-[#F23645]">
          Pine error: {result.error}
        </div>
      ) : (
        <div ref={containerRef} className="w-full h-[118px]" />
      )}
    </div>
  );
};
