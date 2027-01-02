import React from 'react';
import {
  ChartDrawing,
  ChartDrawingLineStyle,
  ChartPoint,
  FibDrawing,
  PositionDrawing,
} from '../../types/chartDrawings';

const FIB_LEVELS = [
  { r: 0, color: '#868993' },
  { r: 0.236, color: '#F23645' },
  { r: 0.382, color: '#F59E0B' },
  { r: 0.5, color: '#089981' },
  { r: 0.618, color: '#2962FF' },
  { r: 0.786, color: '#06B6D4' },
  { r: 1, color: '#868993' },
];

const FIB_EXT_LEVELS = [
  { r: 0, color: '#868993' },
  { r: 0.382, color: '#F59E0B' },
  { r: 0.618, color: '#2962FF' },
  { r: 1, color: '#089981' },
  { r: 1.272, color: '#06B6D4' },
  { r: 1.618, color: '#F472B6' },
  { r: 2.618, color: '#A855F7' },
];

const FIB_TIME_SEQ = [0, 1, 2, 3, 5, 8, 13, 21, 34];

export function dashArrayForStyle(style?: ChartDrawingLineStyle): string | undefined {
  if (style === 'dashed') return '6,4';
  if (style === 'dotted') return '2,3';
  return undefined;
}

export function fmtChartPrice(p: number): string {
  if (!Number.isFinite(p)) return '';
  const ax = Math.abs(p);
  if (ax >= 1000) return p.toFixed(2);
  if (ax >= 1) return p.toFixed(2);
  return p.toFixed(4);
}

function fmtDuration(secAbs: number): string {
  const s = Math.max(0, Math.round(secAbs));
  if (s >= 86400 * 30) return `${Math.round(s / (86400 * 30))}mo`;
  if (s >= 86400) return `${Math.round(s / 86400)}d`;
  if (s >= 3600) return `${Math.round(s / 3600)}h`;
  return `${Math.max(1, Math.round(s / 60))}m`;
}

function fmtShortDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  return `${mon} ${d.getDate()}`;
}

export interface CoordMapper {
  width: number;
  height: number;
  plotWidth: number;
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
}

export type HandleDragPayload = {
  drawingId: string;
  handle:
    | 'p1'
    | 'p2'
    | 'p3'
    | 'offset'
    | 'line'
    | 'entry'
    | 'sl'
    | 'tp'
    | 'endTime'
    | 'pos'
    | 'pt';
  ptIndex?: number;
};

interface ChartDrawingsOverlayProps {
  drawings: ChartDrawing[];
  draftDrawing: ChartDrawing | null;
  selectedId: string | null;
  visible: boolean;
  allLocked?: boolean;
  barStepSec?: number;
  animProgress?: Record<string, number>;
  mapper: CoordMapper;
  activeTool: string;
  onSelectDrawing: (id: string | null, e: React.MouseEvent) => void;
  onStartHandleDrag: (payload: HandleDragPayload, e: React.MouseEvent) => void;
  onDeleteDrawing: (id: string) => void;
}

function renderAnchor(
  cx: number,
  cy: number,
  color: string,
  onMouseDown: (e: React.MouseEvent) => void,
  title?: string,
  key?: string | number,
  cursor: string = 'grab'
) {
  return (
    <g
      key={key}
      style={{ cursor, pointerEvents: 'all' }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onMouseDown(e);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {title ? <title>{title}</title> : null}
      <circle cx={cx} cy={cy} r={10} fill="transparent" />
      <circle cx={cx} cy={cy} r={5.2} fill="#131722" stroke={color} strokeWidth={2.2} />
    </g>
  );
}

function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, len = 10): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const a1 = angle + Math.PI * 0.82;
  const a2 = angle - Math.PI * 0.82;
  return `${x2},${y2} ${x2 + Math.cos(a1) * len},${y2 + Math.sin(a1) * len} ${x2 + Math.cos(a2) * len},${y2 + Math.sin(a2) * len}`;
}

function renderAiPenCursor(x: number, y: number, color: string, label?: string) {
  return (
    <g style={{ pointerEvents: 'none' }}>
      <circle cx={x} cy={y} r={14} fill={color} fillOpacity={0.18} />
      <circle cx={x} cy={y} r={7.5} fill="none" stroke={color} strokeWidth={1.6} strokeOpacity={0.85} />
      <circle cx={x} cy={y} r={3.2} fill="#FFFFFF" stroke={color} strokeWidth={1.6} />
      {label ? (
        <g transform={`translate(${Math.max(12, x)}, ${Math.max(22, y - 16)})`}>
          <rect
            x={-Math.max(30, label.length * 3.1 + 8)}
            y={-12}
            width={Math.max(60, label.length * 6.2 + 16)}
            height={17}
            rx={4}
            fill="#141824"
            fillOpacity={0.94}
            stroke={color}
            strokeOpacity={0.75}
            strokeWidth={1}
          />
          <text
            x={0}
            y={-0.5}
            textAnchor="middle"
            fill="#F0F3FA"
            fontSize={9.5}
            fontFamily="monospace"
            fontWeight={600}
          >
            {label}
          </text>
        </g>
      ) : null}
    </g>
  );
}

export const ChartDrawingsOverlay: React.FC<ChartDrawingsOverlayProps> = ({
  drawings,
  draftDrawing,
  selectedId,
  visible,
  allLocked = false,
  barStepSec = 86400,
  animProgress,
  mapper,
  activeTool,
  onSelectDrawing,
  onStartHandleDrag,
  onDeleteDrawing,
}) => {
  if (!visible || mapper.width <= 0 || mapper.height <= 0) return null;

  const all = draftDrawing ? [...drawings, draftDrawing] : drawings;
  const clickable = activeTool === 'cursor' || activeTool === 'eraser';

  const handleClick = (d: ChartDrawing, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeTool === 'eraser') {
      if (!d.locked && !allLocked) onDeleteDrawing(d.id);
      return;
    }
    onSelectDrawing(d.id, e);
  };

  const canDrag = (d: ChartDrawing) => activeTool === 'cursor' && !d.locked && !allLocked;

  const safeBarCount = (t1: number, t2: number) =>
    Math.max(1, Math.round(Math.abs(t2 - t1) / Math.max(60, barStepSec)));

  return (
    <svg
      width={mapper.width}
      height={mapper.height}
      className="absolute inset-0 z-20 overflow-hidden"
      style={{ pointerEvents: 'none' }}
    >
      <defs>
        <clipPath id="tv-plot-clip">
          <rect x={0} y={0} width={mapper.plotWidth} height={mapper.height} />
        </clipPath>
      </defs>

      <g clipPath="url(#tv-plot-clip)">
        {all.map((d) => {
          const isSelected = d.id === selectedId;
          const strokeDash = dashArrayForStyle(d.lineStyle);
          const sw = d.lineWidth ?? (isSelected ? 2.2 : 1.7);
          const rawAnim = animProgress?.[d.id];
          const isAnimating = rawAnim !== undefined && rawAnim < 1;
          const p = isAnimating ? Math.max(0.02, Math.min(1, rawAnim)) : 1;

          // ── Horizontal Line ──
          if (d.type === 'horizontal_line') {
            const y = mapper.priceToY(d.price);
            if (y === null || y < -10 || y > mapper.height + 10) return null;
            const endX = mapper.plotWidth * p;
            const labelOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.25) / 0.45)) : 1;
            const pillOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.72) / 0.28)) : 1;
            return (
              <g key={d.id}>
                <line
                  x1={0}
                  y1={y}
                  x2={endX}
                  y2={y}
                  stroke={d.color}
                  strokeWidth={isAnimating ? sw + 0.6 : sw}
                  strokeDasharray={isAnimating ? undefined : strokeDash}
                />
                {clickable && !isAnimating && (
                  <line
                    x1={0}
                    y1={y}
                    x2={mapper.plotWidth}
                    y2={y}
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : canDrag(d) ? 'ns-resize' : 'pointer' }}
                    onClick={(e) => handleClick(d, e)}
                    onMouseDown={(e) => {
                      if (canDrag(d)) {
                        e.stopPropagation();
                        onSelectDrawing(d.id, e);
                        onStartHandleDrag({ drawingId: d.id, handle: 'line' }, e);
                      }
                    }}
                  />
                )}
                {d.label && (
                  <g transform={`translate(10, ${y - 6})`} opacity={labelOpacity}>
                    <rect x={-4} y={-11} width={Math.max(46, d.label.length * 6.5 + 10)} height={15} rx={3} fill="#181C27" stroke={d.color} strokeOpacity={0.65} strokeWidth={1} />
                    <text x={1} y={0} fill={d.color} fontSize={10} fontFamily="monospace" fontWeight={600}>
                      {d.label}
                    </text>
                  </g>
                )}
                <g transform={`translate(${mapper.plotWidth - 62}, ${y})`} opacity={pillOpacity}>
                  <rect x={0} y={-8} width={60} height={16} rx={3} fill={d.color} />
                  <text x={30} y={3.5} textAnchor="middle" fill="#fff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    {fmtChartPrice(d.price)}
                  </text>
                </g>
                {isAnimating && renderAiPenCursor(endX, y, d.color, d.label || `$${fmtChartPrice(d.price)}`)}
              </g>
            );
          }

          // ── Horizontal Ray ──
          if (d.type === 'horizontal_ray') {
            const x = mapper.timeToX(d.time);
            const y = mapper.priceToY(d.price);
            if (x === null || y === null) return null;
            return (
              <g key={d.id}>
                <line x1={x} y1={y} x2={mapper.plotWidth} y2={y} stroke={d.color} strokeWidth={sw} strokeDasharray={strokeDash} />
                {clickable && (
                  <line
                    x1={x}
                    y1={y}
                    x2={mapper.plotWidth}
                    y2={y}
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : 'pointer' }}
                    onClick={(e) => handleClick(d, e)}
                  />
                )}
                <g transform={`translate(${mapper.plotWidth - 62}, ${y})`}>
                  <rect x={0} y={-8} width={60} height={16} rx={3} fill={d.color} />
                  <text x={30} y={3.5} textAnchor="middle" fill="#fff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    {fmtChartPrice(d.price)}
                  </text>
                </g>
                {d.label && (
                  <text x={x + 6} y={y - 6} fill={d.color} fontSize={10} fontFamily="monospace" fontWeight={600}>
                    {d.label}
                  </text>
                )}
                {isSelected && canDrag(d) && renderAnchor(x, y, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'pos' }, e))}
              </g>
            );
          }

          // ── Vertical Line ──
          if (d.type === 'vertical_line') {
            const x = mapper.timeToX(d.time);
            if (x === null || x < -10 || x > mapper.plotWidth + 10) return null;
            return (
              <g key={d.id}>
                <line x1={x} y1={0} x2={x} y2={mapper.height - 26} stroke={d.color} strokeWidth={sw} strokeDasharray={strokeDash || '4,4'} />
                {clickable && (
                  <line
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={mapper.height - 26}
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : canDrag(d) ? 'ew-resize' : 'pointer' }}
                    onClick={(e) => handleClick(d, e)}
                    onMouseDown={(e) => {
                      if (canDrag(d)) {
                        e.stopPropagation();
                        onSelectDrawing(d.id, e);
                        onStartHandleDrag({ drawingId: d.id, handle: 'pos' }, e);
                      }
                    }}
                  />
                )}
                <g transform={`translate(${x}, ${mapper.height - 34})`}>
                  <rect x={-26} y={-10} width={52} height={15} rx={3} fill={d.color} />
                  <text x={0} y={1} textAnchor="middle" fill="#fff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    {d.label || fmtShortDate(d.time)}
                  </text>
                </g>
              </g>
            );
          }

          // ── Cross Line ──
          if (d.type === 'cross_line') {
            const x = mapper.timeToX(d.time);
            const y = mapper.priceToY(d.price);
            if (x === null || y === null) return null;
            return (
              <g key={d.id}>
                <line x1={0} y1={y} x2={mapper.plotWidth} y2={y} stroke={d.color} strokeWidth={sw} strokeDasharray={strokeDash || '4,4'} />
                <line x1={x} y1={0} x2={x} y2={mapper.height - 26} stroke={d.color} strokeWidth={sw} strokeDasharray={strokeDash || '4,4'} />
                <circle
                  cx={x}
                  cy={y}
                  r={7}
                  fill="transparent"
                  stroke={d.color}
                  strokeWidth={isSelected ? 2 : 1.2}
                  style={clickable ? { pointerEvents: 'all', cursor: canDrag(d) ? 'move' : 'pointer' } : undefined}
                  onClick={clickable ? (e) => handleClick(d, e) : undefined}
                  onMouseDown={(e) => {
                    if (canDrag(d)) {
                      e.stopPropagation();
                      onSelectDrawing(d.id, e);
                      onStartHandleDrag({ drawingId: d.id, handle: 'pos' }, e);
                    }
                  }}
                />
                <g transform={`translate(${mapper.plotWidth - 62}, ${y})`}>
                  <rect x={0} y={-8} width={60} height={16} rx={3} fill={d.color} />
                  <text x={30} y={3.5} textAnchor="middle" fill="#fff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    {fmtChartPrice(d.price)}
                  </text>
                </g>
              </g>
            );
          }

          // ── Trendline / Ray / Extended / Info Line / Trend Angle / Arrows / Forecast ──
          if (
            d.type === 'trendline' ||
            d.type === 'ray' ||
            d.type === 'extended_line' ||
            d.type === 'info_line' ||
            d.type === 'trend_angle' ||
            d.type === 'arrow_marker' ||
            d.type === 'double_arrow' ||
            d.type === 'forecast'
          ) {
            const x1 = mapper.timeToX(d.p1.time);
            const y1 = mapper.priceToY(d.p1.price);
            const x2 = mapper.timeToX(d.p2.time);
            const y2 = mapper.priceToY(d.p2.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;

            let sx = x1;
            let sy = y1;
            let ex = x2;
            let ey = y2;
            if ((d.type === 'ray' || d.type === 'extended_line' || d.extendRight) && Math.abs(x2 - x1) > 0.5) {
              const slope = (y2 - y1) / (x2 - x1);
              ex = mapper.plotWidth + 20;
              ey = y1 + slope * (ex - x1);
              if (d.type === 'extended_line') {
                sx = -20;
                sy = y1 + slope * (sx - x1);
              }
            }

            const dp = d.p2.price - d.p1.price;
            const pct = d.p1.price > 0 ? (dp / d.p1.price) * 100 : 0;
            const bars = safeBarCount(d.p1.time, d.p2.time);
            const angleDeg = (Math.atan2(-(y2 - y1), x2 - x1) * 180) / Math.PI;
            const dash = strokeDash ?? (d.type === 'forecast' ? '5,4' : undefined);

            const curEx = isAnimating ? sx + (ex - sx) * p : ex;
            const curEy = isAnimating ? sy + (ey - sy) * p : ey;
            const detailOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.68) / 0.32)) : 1;

            return (
              <g key={d.id}>
                <line
                  x1={sx}
                  y1={sy}
                  x2={curEx}
                  y2={curEy}
                  stroke={d.color}
                  strokeWidth={isAnimating ? sw + 0.6 : sw}
                  strokeDasharray={dash}
                />
                {(d.type === 'arrow_marker' || d.type === 'double_arrow' || d.type === 'forecast') && detailOpacity > 0.05 && (
                  <polygon points={arrowHeadPoints(x1, y1, x2, y2, 11)} fill={d.color} opacity={detailOpacity} />
                )}
                {d.type === 'double_arrow' && detailOpacity > 0.05 && (
                  <polygon points={arrowHeadPoints(x2, y2, x1, y1, 11)} fill={d.color} opacity={detailOpacity} />
                )}
                {d.type === 'trend_angle' && (
                  <g opacity={detailOpacity}>
                    <line x1={x1} y1={y1} x2={x1 + 52} y2={y1} stroke={d.color} strokeWidth={1} strokeDasharray="3,3" strokeOpacity={0.7} />
                    <text x={x1 + 28} y={y1 + (y2 < y1 ? -8 : 14)} fill={d.color} fontSize={10} fontFamily="monospace" fontWeight={700}>
                      {angleDeg.toFixed(1)}°
                    </text>
                  </g>
                )}
                {(d.type === 'info_line' || d.type === 'forecast') && (
                  <g transform={`translate(${(x1 + x2) / 2}, ${(y1 + y2) / 2 - 14})`} opacity={detailOpacity}>
                    <rect x={-72} y={-11} width={144} height={18} rx={3} fill="#181C27" fillOpacity={0.94} stroke={d.color} strokeWidth={1} />
                    <text x={0} y={1.5} textAnchor="middle" fill={d.type === 'forecast' ? (dp >= 0 ? '#089981' : '#F23645') : d.color} fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                      {dp >= 0 ? '+' : ''}{dp.toFixed(2)} ({pct >= 0 ? '+' : ''}{pct.toFixed(1)}%) · {bars}b
                    </text>
                  </g>
                )}
                {clickable && !isAnimating && (
                  <line
                    x1={sx}
                    y1={sy}
                    x2={ex}
                    y2={ey}
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : 'pointer' }}
                    onClick={(e) => handleClick(d, e)}
                  />
                )}
                {d.label && (
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 7}
                    fill={d.color}
                    fontSize={10}
                    fontFamily="monospace"
                    fontWeight={600}
                    textAnchor="middle"
                    opacity={detailOpacity}
                  >
                    {d.label}
                  </text>
                )}
                {isAnimating && renderAiPenCursor(curEx, curEy, d.color, d.label)}
                {isSelected && canDrag(d) && !isAnimating && (
                  <>
                    {renderAnchor(x1, y1, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── Parallel Channel / Flat Top-Bottom / Fib Channel ──
          if (d.type === 'channel' || d.type === 'flat_top_bottom' || d.type === 'fib_channel') {
            const x1 = mapper.timeToX(d.p1.time);
            const y1 = mapper.priceToY(d.p1.price);
            const x2 = mapper.timeToX(d.p2.time);
            const y2 = mapper.priceToY(d.p2.price);
            const y1Off =
              d.type === 'flat_top_bottom'
                ? mapper.priceToY(Math.max(d.p1.price, d.p2.price) + Math.abs(d.offsetPrice))
                : mapper.priceToY(d.p1.price + d.offsetPrice);
            const y2Off =
              d.type === 'flat_top_bottom'
                ? y1Off
                : mapper.priceToY(d.p2.price + d.offsetPrice);
            if (x1 === null || y1 === null || x2 === null || y2 === null || y1Off === null || y2Off === null) return null;
            const curX2 = isAnimating ? x1 + (x2 - x1) * p : x2;
            const curY2 = isAnimating ? y1 + (y2 - y1) * p : y2;
            const curY2Off = isAnimating ? y1Off + (y2Off - y1Off) * p : y2Off;
            const y1Mid = (y1 + y1Off) / 2;
            const curY2Mid = (curY2 + curY2Off) / 2;
            const poly = `${x1},${y1} ${curX2},${curY2} ${curX2},${curY2Off} ${x1},${y1Off}`;
            const labelOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.65) / 0.35)) : 1;
            return (
              <g key={d.id}>
                <polygon
                  points={poly}
                  fill={d.color}
                  fillOpacity={0.1 * (isAnimating ? Math.min(1, p * 1.4) : 1)}
                  style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                  onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                />
                <line x1={x1} y1={y1} x2={curX2} y2={curY2} stroke={d.color} strokeWidth={isAnimating ? sw + 0.5 : sw} />
                <line x1={x1} y1={y1Off} x2={curX2} y2={curY2Off} stroke={d.color} strokeWidth={isAnimating ? sw + 0.5 : sw} />
                {d.type === 'fib_channel'
                  ? [0.236, 0.382, 0.5, 0.618, 0.786].map((r) => (
                      <line
                        key={r}
                        x1={x1}
                        y1={y1 + (y1Off - y1) * r}
                        x2={curX2}
                        y2={curY2 + (curY2Off - curY2) * r}
                        stroke={d.color}
                        strokeWidth={1}
                        strokeDasharray="3,3"
                        strokeOpacity={0.75}
                      />
                    ))
                  : (
                    <line x1={x1} y1={y1Mid} x2={curX2} y2={curY2Mid} stroke={d.color} strokeWidth={1} strokeDasharray="4,4" strokeOpacity={0.65} />
                  )}
                {d.label && (
                  <text x={(x1 + x2) / 2} y={Math.min(y1Off, y2Off) - 6} fill={d.color} fontSize={10} fontFamily="monospace" textAnchor="middle" opacity={labelOpacity}>
                    {d.label}
                  </text>
                )}
                {isAnimating && renderAiPenCursor(curX2, curY2, d.color, d.label)}
                {isSelected && canDrag(d) && !isAnimating && (
                  <>
                    {renderAnchor(x1, y1, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    {renderAnchor((x1 + x2) / 2, (y1Off + y2Off) / 2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'offset' }, e), 'Drag channel width')}
                  </>
                )}
              </g>
            );
          }

          // ── Regression Trend (±2σ Linear Channel) ──
          if (d.type === 'regression_trend') {
            const x1 = mapper.timeToX(d.p1.time);
            const x2 = mapper.timeToX(d.p2.time);
            const ms = d.midStart ?? d.p1.price;
            const me = d.midEnd ?? d.p2.price;
            const sd = d.stdDev ?? Math.max(Math.abs(me - ms) * 0.25, 0.5);
            const y1m = mapper.priceToY(ms);
            const y2m = mapper.priceToY(me);
            const y1u = mapper.priceToY(ms + sd * 2);
            const y2u = mapper.priceToY(me + sd * 2);
            const y1l = mapper.priceToY(ms - sd * 2);
            const y2l = mapper.priceToY(me - sd * 2);
            if (x1 === null || x2 === null || y1m === null || y2m === null || y1u === null || y2u === null || y1l === null || y2l === null) return null;
            return (
              <g key={d.id}>
                <polygon points={`${x1},${y1u} ${x2},${y2u} ${x2},${y2m} ${x1},${y1m}`} fill="#F23645" fillOpacity={0.09} style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                <polygon points={`${x1},${y1m} ${x2},${y2m} ${x2},${y2l} ${x1},${y1l}`} fill="#089981" fillOpacity={0.09} style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                <line x1={x1} y1={y1u} x2={x2} y2={y2u} stroke="#F23645" strokeWidth={1.3} />
                <line x1={x1} y1={y1m} x2={x2} y2={y2m} stroke={d.color} strokeWidth={1.6} strokeDasharray="4,3" />
                <line x1={x1} y1={y1l} x2={x2} y2={y2l} stroke="#089981" strokeWidth={1.3} />
                {isSelected && canDrag(d) && (
                  <>
                    {renderAnchor(x1, y1m, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2m, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── Zone / Ellipse / Gann Box / Price Range / Date Range / Date+Price Range / Ruler ──
          if (
            d.type === 'zone' ||
            d.type === 'ellipse' ||
            d.type === 'gann_box' ||
            d.type === 'price_range' ||
            d.type === 'date_range' ||
            d.type === 'date_price_range' ||
            d.type === 'ruler'
          ) {
            const x1 = mapper.timeToX(d.p1.time);
            const x2 = mapper.timeToX(d.p2.time);
            const y1 = mapper.priceToY(d.p1.price);
            const y2 = mapper.priceToY(d.p2.price);
            if (x1 === null || x2 === null || y1 === null || y2 === null) return null;
            const left = Math.min(x1, x2);
            const top = Math.min(y1, y2);
            const w = Math.max(6, Math.abs(x2 - x1));
            const h = Math.max(6, Math.abs(y2 - y1));

            if (d.type === 'ellipse') {
              return (
                <g key={d.id}>
                  <ellipse
                    cx={(x1 + x2) / 2}
                    cy={(y1 + y2) / 2}
                    rx={w / 2}
                    ry={h / 2}
                    fill={d.fillColor || d.color}
                    fillOpacity={0.14}
                    stroke={d.color}
                    strokeWidth={isSelected ? 2 : 1.3}
                    strokeDasharray={strokeDash}
                    style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                    onClick={clickable ? (e) => handleClick(d, e) : undefined}
                  />
                  {isSelected && canDrag(d) && (
                    <>
                      {renderAnchor(x1, y1, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                      {renderAnchor(x2, y2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    </>
                  )}
                </g>
              );
            }

            if (d.type === 'gann_box') {
              const frac = [0, 0.25, 0.5, 0.75, 1];
              return (
                <g key={d.id}>
                  <rect x={left} y={top} width={w} height={h} fill={d.color} fillOpacity={0.07} stroke={d.color} strokeWidth={1.3} style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                  {frac.map((f) => (
                    <g key={f}>
                      <line x1={left} y1={top + h * f} x2={left + w} y2={top + h * f} stroke={d.color} strokeWidth={0.8} strokeOpacity={0.55} strokeDasharray={f === 0.5 ? undefined : '3,3'} />
                      <line x1={left + w * f} y1={top} x2={left + w * f} y2={top + h} stroke={d.color} strokeWidth={0.8} strokeOpacity={0.55} strokeDasharray={f === 0.5 ? undefined : '3,3'} />
                    </g>
                  ))}
                  <line x1={left} y1={top} x2={left + w} y2={top + h} stroke={d.color} strokeWidth={1.1} strokeOpacity={0.8} />
                  <line x1={left} y1={top + h} x2={left + w} y2={top} stroke={d.color} strokeWidth={1.1} strokeOpacity={0.8} />
                  <line x1={left} y1={top + h} x2={left + w * 0.5} y2={top} stroke={d.color} strokeWidth={0.9} strokeOpacity={0.6} />
                  <line x1={left} y1={top + h} x2={left + w} y2={top + h * 0.5} stroke={d.color} strokeWidth={0.9} strokeOpacity={0.6} />
                  {isSelected && canDrag(d) && (
                    <>
                      {renderAnchor(x1, y1, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                      {renderAnchor(x2, y2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    </>
                  )}
                </g>
              );
            }

            const isRange = d.type === 'price_range' || d.type === 'date_range' || d.type === 'date_price_range' || d.type === 'ruler';
            const dp = d.p2.price - d.p1.price;
            const pct = d.p1.price > 0 ? (dp / d.p1.price) * 100 : 0;
            const bars = safeBarCount(d.p1.time, d.p2.time);
            const dur = fmtDuration(Math.abs(d.p2.time - d.p1.time));
            const rangeColor = d.type === 'date_range' ? d.color : dp >= 0 ? '#089981' : '#F23645';

            const curW = isAnimating ? Math.max(2, w * p) : w;
            const labelOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.55) / 0.45)) : 1;
            return (
              <g key={d.id}>
                <rect
                  x={left}
                  y={top}
                  width={curW}
                  height={h}
                  fill={isRange ? rangeColor : d.fillColor || d.color}
                  fillOpacity={(isRange ? 0.16 : 0.14) * (isAnimating ? Math.min(1, p * 1.35) : 1)}
                  stroke={isRange ? rangeColor : d.color}
                  strokeWidth={isSelected ? 1.8 : 1.15}
                  strokeDasharray={strokeDash || (d.type === 'ruler' ? '4,3' : undefined)}
                  style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                  onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                />
                {isRange ? (
                  <g opacity={labelOpacity}>
                    <line x1={left + w / 2} y1={top} x2={left + w / 2} y2={top + h} stroke={rangeColor} strokeWidth={1} strokeOpacity={0.75} />
                    <line x1={left} y1={top + h / 2} x2={left + w} y2={top + h / 2} stroke={rangeColor} strokeWidth={1} strokeOpacity={0.75} />
                    <g transform={`translate(${left + w / 2}, ${dp >= 0 ? top - 16 : top + h + 16})`}>
                      <rect x={-74} y={-11} width={148} height={22} rx={4} fill={rangeColor} fillOpacity={0.94} />
                      <text x={0} y={3} textAnchor="middle" fill="#fff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                        {d.type === 'price_range' && `${dp >= 0 ? '+' : ''}${dp.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`}
                        {d.type === 'date_range' && `${bars} bars · ${dur}`}
                        {(d.type === 'date_price_range' || d.type === 'ruler') && `${dp >= 0 ? '+' : ''}${dp.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%) · ${bars}b`}
                      </text>
                    </g>
                  </g>
                ) : (
                  d.label && (
                    <text x={left + 6} y={top + 13} fill={d.color} fontSize={10} fontFamily="monospace" fontWeight={600} opacity={labelOpacity}>
                      {d.label}
                    </text>
                  )
                )}
                {isAnimating && renderAiPenCursor(left + curW, top + h / 2, isRange ? rangeColor : d.color, d.label)}
                {isSelected && canDrag(d) && !isAnimating && (
                  <>
                    {renderAnchor(x1, y1, isRange ? rangeColor : d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2, isRange ? rangeColor : d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── Fib Retracement / Fib Time Zone / Fib Speed Fan ──
          if (d.type === 'fib' || d.type === 'fib_time_zone' || d.type === 'fib_fan') {
            const fib = d as FibDrawing;
            const x1 = mapper.timeToX(fib.p1.time);
            const x2 = mapper.timeToX(fib.p2.time);
            const y1 = mapper.priceToY(fib.p1.price);
            const y2 = mapper.priceToY(fib.p2.price);
            if (x1 === null || x2 === null || y1 === null || y2 === null) return null;

            if (d.type === 'fib_time_zone') {
              const dt = Math.max(60, Math.abs(fib.p2.time - fib.p1.time));
              const dir = fib.p2.time >= fib.p1.time ? 1 : -1;
              return (
                <g key={d.id}>
                  {FIB_TIME_SEQ.map((n) => {
                    const lx = mapper.timeToX(fib.p1.time + dir * dt * n);
                    if (lx === null || lx < -10 || lx > mapper.plotWidth + 10) return null;
                    return (
                      <g key={n}>
                        <line x1={lx} y1={0} x2={lx} y2={mapper.height - 26} stroke={fib.color} strokeWidth={1.1} strokeDasharray="3,3" strokeOpacity={0.85} style={clickable ? { pointerEvents: 'stroke', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                        <text x={lx + 3} y={24} fill={fib.color} fontSize={9.5} fontFamily="monospace" fontWeight={700}>{n}</text>
                      </g>
                    );
                  })}
                  {isSelected && canDrag(d) && (
                    <>
                      {renderAnchor(x1, y1, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                      {renderAnchor(x2, y2, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    </>
                  )}
                </g>
              );
            }

            if (d.type === 'fib_fan') {
              const ratios = [0.236, 0.382, 0.5, 0.618, 0.786];
              return (
                <g key={d.id}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#868993" strokeWidth={1} strokeDasharray="3,3" />
                  {ratios.map((r) => {
                    const ty = y1 + (y2 - y1) * r;
                    const dx = x2 - x1 || 1;
                    const slope = (ty - y1) / dx;
                    const ex = dx >= 0 ? mapper.plotWidth + 10 : -10;
                    const ey = y1 + slope * (ex - x1);
                    return (
                      <g key={r}>
                        <line x1={x1} y1={y1} x2={ex} y2={ey} stroke={fib.color} strokeWidth={r === 0.618 ? 1.6 : 1.1} strokeOpacity={0.85} style={clickable ? { pointerEvents: 'stroke', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                        <text x={x2 + 4} y={ty} fill={fib.color} fontSize={9} fontFamily="monospace">{r.toFixed(3)}</text>
                      </g>
                    );
                  })}
                  {isSelected && canDrag(d) && (
                    <>
                      {renderAnchor(x1, y1, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                      {renderAnchor(x2, y2, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    </>
                  )}
                </g>
              );
            }

            const left = Math.min(x1, x2);
            const right = Math.max(Math.max(x1, x2), left + 110);
            const clampedRight = Math.min(right, mapper.plotWidth);
            const diff = fib.p2.price - fib.p1.price;
            const anchorP = isAnimating ? Math.max(0, Math.min(1, p / 0.36)) : 1;
            const curAx = x1 + (x2 - x1) * anchorP;
            const curAy = y1 + (y2 - y1) * anchorP;
            const sweepW = Math.max(0, clampedRight - left);
            return (
              <g key={d.id}>
                <line x1={x1} y1={y1} x2={curAx} y2={curAy} stroke="#868993" strokeWidth={1.1} strokeDasharray="3,3" />
                {FIB_LEVELS.map((lvl, idx) => {
                  const startAt = 0.24 + idx * 0.085;
                  const lvlP = isAnimating ? Math.max(0, Math.min(1, (p - startAt) / 0.34)) : 1;
                  if (lvlP <= 0) return null;
                  const price = fib.p2.price - diff * lvl.r;
                  const y = mapper.priceToY(price);
                  if (y === null) return null;
                  const nextLvl = FIB_LEVELS[idx + 1];
                  const nextY = nextLvl ? mapper.priceToY(fib.p2.price - diff * nextLvl.r) : null;
                  const curEnd = left + sweepW * lvlP;
                  return (
                    <g key={lvl.r}>
                      {nextY !== null && (
                        <rect
                          x={left}
                          y={Math.min(y, nextY)}
                          width={curEnd - left}
                          height={Math.abs(nextY - y)}
                          fill={lvl.color}
                          fillOpacity={0.07 * lvlP}
                          style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                          onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                        />
                      )}
                      <line x1={left} y1={y} x2={curEnd} y2={y} stroke={lvl.color} strokeWidth={lvl.r === 0.618 || lvl.r === 0.5 ? 1.6 : 1} strokeOpacity={0.9} />
                      <text x={left + 4} y={y - 3} fill={lvl.color} fontSize={9.5} fontFamily="monospace" fontWeight={lvl.r === 0.618 ? 700 : 500} opacity={lvlP}>
                        {lvl.r.toFixed(3)} ({fmtChartPrice(price)})
                      </text>
                    </g>
                  );
                })}
                {isAnimating && (
                  anchorP < 1
                    ? renderAiPenCursor(curAx, curAy, fib.color, d.label || 'Fibonacci')
                    : renderAiPenCursor(left + sweepW * Math.min(1, Math.max(0, (p - 0.24) / 0.76)), y1 + (y2 - y1) * Math.min(1, Math.max(0, (p - 0.24) / 0.76)), fib.color, d.label || 'Fibonacci')
                )}
                {isSelected && canDrag(d) && !isAnimating && (
                  <>
                    {renderAnchor(x1, y1, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2, fib.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── 3-Point Tools: Fib Extension / Pitchfork / Triangle / Curve / Arc / Rotated Rect / Disjoint Channel ──
          if (
            d.type === 'fib_extension' ||
            d.type === 'pitchfork' ||
            d.type === 'triangle' ||
            d.type === 'curve' ||
            d.type === 'arc' ||
            d.type === 'rotated_rect' ||
            d.type === 'disjoint_channel'
          ) {
            const x1 = mapper.timeToX(d.p1.time);
            const y1 = mapper.priceToY(d.p1.price);
            const x2 = mapper.timeToX(d.p2.time);
            const y2 = mapper.priceToY(d.p2.price);
            const x3 = mapper.timeToX(d.p3.time);
            const y3 = mapper.priceToY(d.p3.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) return null;

            return (
              <g key={d.id}>
                {d.type === 'fib_extension' && (() => {
                  const ab = d.p2.price - d.p1.price;
                  const rightX = Math.min(mapper.plotWidth, Math.max(x3 + 120, Math.max(x1, x2, x3)));
                  return (
                    <>
                      <polyline points={`${x1},${y1} ${x2},${y2} ${x3},${y3}`} fill="none" stroke="#868993" strokeWidth={1} strokeDasharray="3,3" />
                      {FIB_EXT_LEVELS.map((lvl) => {
                        const pr = d.p3.price + ab * lvl.r;
                        const ly = mapper.priceToY(pr);
                        if (ly === null) return null;
                        return (
                          <g key={lvl.r}>
                            <line x1={x3} y1={ly} x2={rightX} y2={ly} stroke={lvl.color} strokeWidth={lvl.r === 1 || lvl.r === 1.618 ? 1.5 : 1} style={clickable ? { pointerEvents: 'stroke', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                            <text x={x3 + 4} y={ly - 3} fill={lvl.color} fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                              {lvl.r.toFixed(3)} ({fmtChartPrice(pr)})
                            </text>
                          </g>
                        );
                      })}
                    </>
                  );
                })()}

                {d.type === 'pitchfork' && (() => {
                  const mx = (x2 + x3) / 2;
                  const my = (y2 + y3) / 2;
                  const dx = mx - x1 || 1;
                  const slope = (my - y1) / dx;
                  const ex = dx >= 0 ? mapper.plotWidth + 15 : -15;
                  const emy = y1 + slope * (ex - x1);
                  const e2y = y2 + slope * (ex - x2);
                  const e3y = y3 + slope * (ex - x3);
                  return (
                    <>
                      <polygon points={`${x2},${y2} ${ex},${e2y} ${ex},${e3y} ${x3},${y3}`} fill={d.color} fillOpacity={0.09} style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
                      <line x1={x1} y1={y1} x2={ex} y2={emy} stroke={d.color} strokeWidth={1.6} />
                      <line x1={x2} y1={y2} x2={ex} y2={e2y} stroke={d.color} strokeWidth={1.2} />
                      <line x1={x3} y1={y3} x2={ex} y2={e3y} stroke={d.color} strokeWidth={1.2} />
                    </>
                  );
                })()}

                {d.type === 'triangle' && (
                  <polygon
                    points={`${x1},${y1} ${x2},${y2} ${x3},${y3}`}
                    fill={d.color}
                    fillOpacity={0.14}
                    stroke={d.color}
                    strokeWidth={sw}
                    strokeDasharray={strokeDash}
                    style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                    onClick={clickable ? (e) => handleClick(d, e) : undefined}
                  />
                )}

                {(d.type === 'curve' || d.type === 'arc') && (
                  <path
                    d={`M ${x1} ${y1} Q ${x3} ${y3} ${x2} ${y2}`}
                    fill={d.type === 'arc' ? d.color : 'none'}
                    fillOpacity={d.type === 'arc' ? 0.08 : 0}
                    stroke={d.color}
                    strokeWidth={sw}
                    strokeDasharray={strokeDash}
                    style={clickable ? { pointerEvents: 'stroke', cursor: 'pointer' } : undefined}
                    onClick={clickable ? (e) => handleClick(d, e) : undefined}
                  />
                )}

                {d.type === 'rotated_rect' && (() => {
                  const dx = x3 - x2;
                  const dy = y3 - y2;
                  const x4 = x1 + dx;
                  const y4 = y1 + dy;
                  return (
                    <polygon
                      points={`${x1},${y1} ${x2},${y2} ${x3},${y3} ${x4},${y4}`}
                      fill={d.color}
                      fillOpacity={0.14}
                      stroke={d.color}
                      strokeWidth={sw}
                      style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                      onClick={clickable ? (e) => handleClick(d, e) : undefined}
                    />
                  );
                })()}

                {d.type === 'disjoint_channel' && (() => {
                  const dx = x2 - x1;
                  const y4 = y3 + (y1 - y2) * 0.25;
                  return (
                    <>
                      <polygon
                        points={`${x1},${y1} ${x2},${y2} ${x3 + dx},${y4} ${x3},${y3}`}
                        fill={d.color}
                        fillOpacity={0.09}
                        style={clickable ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                        onClick={clickable ? (e) => handleClick(d, e) : undefined}
                      />
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={d.color} strokeWidth={sw} />
                      <line x1={x3} y1={y3} x2={x3 + dx} y2={y4} stroke={d.color} strokeWidth={sw} />
                    </>
                  );
                })()}

                {isSelected && canDrag(d) && (
                  <>
                    {renderAnchor(x1, y1, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, y2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                    {renderAnchor(x3, y3, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p3' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── Freehand Brush / Highlighter ──
          if (d.type === 'brush' || d.type === 'highlighter') {
            if (d.points.length < 2) return null;
            const pathStr = d.points
              .map((pt, i) => {
                const px = mapper.timeToX(pt.time);
                const py = mapper.priceToY(pt.price);
                if (px === null || py === null) return '';
                return `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
              })
              .filter(Boolean)
              .join(' ');
            if (!pathStr) return null;
            return (
              <g key={d.id}>
                <path
                  d={pathStr}
                  fill="none"
                  stroke={d.color}
                  strokeWidth={d.type === 'highlighter' ? 14 : d.lineWidth ?? 2.5}
                  strokeOpacity={d.type === 'highlighter' ? 0.34 : 0.95}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={clickable ? { pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : 'pointer' } : undefined}
                  onClick={clickable ? (e) => handleClick(d, e) : undefined}
                />
              </g>
            );
          }

          // ── Multi-Point Patterns, Polyline & Elliott Waves ──
          if (
            d.type === 'polyline' ||
            d.type === 'xabcd' ||
            d.type === 'abcd' ||
            d.type === 'head_shoulders' ||
            d.type === 'elliott_impulse' ||
            d.type === 'elliott_correction' ||
            d.type === 'triangle_pattern'
          ) {
            const coords = d.points
              .map((pt) => {
                const x = mapper.timeToX(pt.time);
                const y = mapper.priceToY(pt.price);
                return x !== null && y !== null ? { x, y, pt } : null;
              })
              .filter((c): c is { x: number; y: number; pt: ChartPoint } => c !== null);
            if (coords.length < 1) return null;
            const ptsStr = coords.map((c) => `${c.x},${c.y}`).join(' ');
            const labelsByType: Record<string, string[]> = {
              xabcd: ['X', 'A', 'B', 'C', 'D'],
              abcd: ['A', 'B', 'C', 'D'],
              head_shoulders: ['L', 'LS', 'N1', 'H', 'N2', 'RS', 'R'],
              elliott_impulse: ['0', '1', '2', '3', '4', '5'],
              elliott_correction: ['0', 'A', 'B', 'C'],
              triangle_pattern: ['A', 'B', 'C', 'D'],
            };
            const lbls = labelsByType[d.type] || [];

            return (
              <g key={d.id}>
                {d.type === 'xabcd' && coords.length >= 3 && (
                  <polygon points={`${coords[0].x},${coords[0].y} ${coords[1].x},${coords[1].y} ${coords[2].x},${coords[2].y}`} fill={d.color} fillOpacity={0.14} />
                )}
                {d.type === 'xabcd' && coords.length >= 5 && (
                  <polygon points={`${coords[2].x},${coords[2].y} ${coords[3].x},${coords[3].y} ${coords[4].x},${coords[4].y}`} fill={d.color} fillOpacity={0.18} />
                )}
                {d.type === 'head_shoulders' && coords.length >= 5 && (
                  <line x1={coords[2].x} y1={coords[2].y} x2={coords[4].x} y2={coords[4].y} stroke="#F59E0B" strokeWidth={1.4} strokeDasharray="5,3" />
                )}
                {d.type === 'triangle_pattern' && coords.length >= 4 && (
                  <>
                    <line x1={coords[0].x} y1={coords[0].y} x2={coords[2].x} y2={coords[2].y} stroke={d.color} strokeWidth={1.2} strokeDasharray="4,3" />
                    <line x1={coords[1].x} y1={coords[1].y} x2={coords[3].x} y2={coords[3].y} stroke={d.color} strokeWidth={1.2} strokeDasharray="4,3" />
                  </>
                )}
                <polyline
                  points={ptsStr}
                  fill="none"
                  stroke={d.color}
                  strokeWidth={sw}
                  strokeDasharray={strokeDash}
                  style={clickable ? { pointerEvents: 'stroke', cursor: activeTool === 'eraser' ? 'crosshair' : 'pointer' } : undefined}
                  onClick={clickable ? (e) => handleClick(d, e) : undefined}
                />
                {coords.map((c, i) => {
                  const lbl = lbls[i];
                  const isHigh = i > 0 ? c.pt.price >= coords[i - 1].pt.price : false;
                  return lbl ? (
                    <g key={i} transform={`translate(${c.x}, ${c.y + (isHigh ? -13 : 17)})`}>
                      <circle r={8.5} fill="#181C27" stroke={d.color} strokeWidth={1} />
                      <text textAnchor="middle" y={3.5} fill={d.color} fontSize={9} fontFamily="monospace" fontWeight={700}>
                        {lbl}
                      </text>
                    </g>
                  ) : null;
                })}
                {/* Real harmonic ratios on XABCD / ABCD */}
                {d.type === 'xabcd' && d.points.length >= 4 && (() => {
                  const xa = Math.abs(d.points[1].price - d.points[0].price) || 1;
                  const ab = Math.abs(d.points[2].price - d.points[1].price) || 1;
                  const bRatio = ab / xa;
                  return (
                    <text x={(coords[0].x + coords[2].x) / 2} y={(coords[0].y + coords[2].y) / 2 - 4} textAnchor="middle" fill="#93C5FD" fontSize={9} fontFamily="monospace" fontWeight={700}>
                      {bRatio.toFixed(3)}
                    </text>
                  );
                })()}
                {isSelected && canDrag(d) && coords.map((c, i) =>
                  renderAnchor(c.x, c.y, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'pt', ptIndex: i }, e), `Drag point ${i + 1}`, i)
                )}
              </g>
            );
          }

          // ── Cyclic Lines ──
          if (d.type === 'cyclic_lines') {
            const x1 = mapper.timeToX(d.p1.time);
            const x2 = mapper.timeToX(d.p2.time);
            if (x1 === null || x2 === null) return null;
            const dt = Math.max(60, Math.abs(d.p2.time - d.p1.time));
            const lines: React.ReactNode[] = [];
            for (let k = -2; k <= 12; k++) {
              const lx = mapper.timeToX(d.p1.time + k * dt);
              if (lx === null || lx < -5 || lx > mapper.plotWidth + 5) continue;
              lines.push(
                <line key={k} x1={lx} y1={0} x2={lx} y2={mapper.height - 26} stroke={d.color} strokeWidth={1} strokeDasharray="4,4" strokeOpacity={k === 0 || k === 1 ? 0.95 : 0.55} style={clickable ? { pointerEvents: 'stroke', cursor: 'pointer' } : undefined} onClick={clickable ? (e) => handleClick(d, e) : undefined} />
              );
            }
            return (
              <g key={d.id}>
                {lines}
                {isSelected && canDrag(d) && (
                  <>
                    {renderAnchor(x1, mapper.height / 2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p1' }, e))}
                    {renderAnchor(x2, mapper.height / 2, d.color, (e) => onStartHandleDrag({ drawingId: d.id, handle: 'p2' }, e))}
                  </>
                )}
              </g>
            );
          }

          // ── Long / Short Position (TP/SL/R:R) ──
          if (d.type === 'position_long' || d.type === 'position_short') {
            const pos = d as PositionDrawing;
            const x1 = mapper.timeToX(pos.entryTime);
            const x2Raw = mapper.timeToX(pos.endTime);
            const yEntry = mapper.priceToY(pos.entryPrice);
            const ySL = mapper.priceToY(pos.stopLoss);
            const yTP = mapper.priceToY(pos.takeProfit);
            if (x1 === null || yEntry === null || ySL === null || yTP === null) return null;
            const x2 = x2Raw !== null && x2Raw > x1 + 40 ? x2Raw : Math.min(mapper.plotWidth - 6, x1 + 140);
            const w = Math.max(60, x2 - x1);

            const isLong = pos.type === 'position_long';
            const riskAbs = Math.abs(pos.entryPrice - pos.stopLoss);
            const rewardAbs = Math.abs(pos.takeProfit - pos.entryPrice);
            const riskPct = pos.entryPrice > 0 ? (riskAbs / pos.entryPrice) * 100 : 0;
            const rewardPct = pos.entryPrice > 0 ? (rewardAbs / pos.entryPrice) * 100 : 0;
            const rr = riskAbs > 0 ? rewardAbs / riskAbs : 0;

            const tpTop = Math.min(yEntry, yTP);
            const tpH = Math.max(2, Math.abs(yTP - yEntry));
            const slTop = Math.min(yEntry, ySL);
            const slH = Math.max(2, Math.abs(ySL - yEntry));

            const startPosDrag = (handle: HandleDragPayload['handle'], e: React.MouseEvent) => {
              if (!canDrag(d)) return;
              e.preventDefault();
              e.stopPropagation();
              onSelectDrawing(d.id, e);
              onStartHandleDrag({ drawingId: d.id, handle }, e);
            };

            const entryP = isAnimating ? Math.max(0, Math.min(1, p / 0.45)) : 1;
            const boxP = isAnimating ? Math.max(0, Math.min(1, (p - 0.25) / 0.65)) : 1;
            const curW = w * entryP;
            const curTpH = tpH * boxP;
            const curTpTop = isLong ? yEntry - curTpH : yEntry;
            const curSlH = slH * boxP;
            const curSlTop = isLong ? yEntry : yEntry - curSlH;
            const badgeOpacity = isAnimating ? Math.max(0, Math.min(1, (p - 0.62) / 0.35)) : 1;

            return (
              <g key={d.id}>
                {boxP > 0.01 && (
                  <>
                    <rect x={x1} y={curTpTop} width={curW} height={curTpH} fill="#089981" fillOpacity={0.22 * boxP} stroke="#089981" strokeWidth={isSelected ? 1.8 : 1} style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined} />
                    <rect x={x1} y={curSlTop} width={curW} height={curSlH} fill="#F23645" fillOpacity={0.22 * boxP} stroke="#F23645" strokeWidth={isSelected ? 1.8 : 1} style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined} onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined} />
                  </>
                )}
                <line x1={x1} y1={yEntry} x2={x1 + curW} y2={yEntry} stroke="#F0F3FA" strokeWidth={isSelected || isAnimating ? 1.8 : 1.3} />

                {/* Full-edge drag strips for direct TP / SL / Entry / Width adjustment */}
                {canDrag(d) && !isAnimating && (
                  <>
                    <line
                      x1={x1}
                      y1={yTP}
                      x2={x1 + w}
                      y2={yTP}
                      stroke="transparent"
                      strokeWidth={12}
                      style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
                      onMouseDown={(e) => startPosDrag('tp', e)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <title>Drag to adjust Take Profit</title>
                    </line>
                    <line
                      x1={x1}
                      y1={ySL}
                      x2={x1 + w}
                      y2={ySL}
                      stroke="transparent"
                      strokeWidth={12}
                      style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
                      onMouseDown={(e) => startPosDrag('sl', e)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <title>Drag to adjust Stop Loss</title>
                    </line>
                    <line
                      x1={x1}
                      y1={yEntry}
                      x2={x1 + w}
                      y2={yEntry}
                      stroke="transparent"
                      strokeWidth={10}
                      style={{ pointerEvents: 'stroke', cursor: 'move' }}
                      onMouseDown={(e) => startPosDrag('entry', e)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <title>Drag to move Entry</title>
                    </line>
                    <line
                      x1={x1 + w}
                      y1={Math.min(tpTop, slTop)}
                      x2={x1 + w}
                      y2={Math.max(tpTop + tpH, slTop + slH)}
                      stroke="transparent"
                      strokeWidth={10}
                      style={{ pointerEvents: 'stroke', cursor: 'ew-resize' }}
                      onMouseDown={(e) => startPosDrag('endTime', e)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <title>Drag to resize width</title>
                    </line>
                  </>
                )}

                <g
                  opacity={badgeOpacity}
                  style={canDrag(d) && !isAnimating ? { pointerEvents: 'all', cursor: 'ns-resize' } : { pointerEvents: 'none' }}
                  onMouseDown={canDrag(d) && !isAnimating ? (e) => startPosDrag('tp', e) : undefined}
                  onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                >
                  <title>Drag to adjust Take Profit</title>
                  <rect x={x1 + 4} y={isLong ? tpTop + 3 : tpTop + tpH - 18} width={Math.min(w - 8, 174)} height={15} rx={3} fill="#089981" fillOpacity={0.94} />
                  <text x={x1 + 9} y={isLong ? tpTop + 13.5 : tpTop + tpH - 7.5} fill="#ffffff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    TP {fmtChartPrice(pos.takeProfit)} ({rewardPct.toFixed(1)}%)
                  </text>
                </g>
                <g
                  opacity={badgeOpacity}
                  style={canDrag(d) && !isAnimating ? { pointerEvents: 'all', cursor: 'ns-resize' } : { pointerEvents: 'none' }}
                  onMouseDown={canDrag(d) && !isAnimating ? (e) => startPosDrag('sl', e) : undefined}
                  onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                >
                  <title>Drag to adjust Stop Loss</title>
                  <rect x={x1 + 4} y={isLong ? slTop + slH - 18 : slTop + 3} width={Math.min(w - 8, 168)} height={15} rx={3} fill="#F23645" fillOpacity={0.94} />
                  <text x={x1 + 9} y={isLong ? slTop + slH - 7.5 : slTop + 13.5} fill="#ffffff" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    SL {fmtChartPrice(pos.stopLoss)} ({riskPct.toFixed(1)}%)
                  </text>
                </g>
                <g
                  opacity={badgeOpacity}
                  style={canDrag(d) && !isAnimating ? { pointerEvents: 'all', cursor: 'move' } : { pointerEvents: 'none' }}
                  onMouseDown={canDrag(d) && !isAnimating ? (e) => startPosDrag('entry', e) : undefined}
                  onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                >
                  <rect x={x1 + w / 2 - 58} y={yEntry - 9} width={116} height={18} rx={3} fill="#1E222D" stroke="#F0F3FA" strokeOpacity={0.5} strokeWidth={1} />
                  <text x={x1 + w / 2} y={yEntry + 3.5} textAnchor="middle" fill="#F0F3FA" fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                    {isLong ? 'LONG' : 'SHORT'} · R:R {rr.toFixed(2)}
                  </text>
                </g>
                {pos.label && (
                  <text x={x1} y={Math.min(tpTop, slTop) - 6} fill="#D1D4DC" fontSize={10} fontFamily="monospace" fontWeight={600} opacity={badgeOpacity} style={{ pointerEvents: 'none' }}>
                    {pos.label}
                  </text>
                )}
                {isAnimating && renderAiPenCursor(
                  x1 + curW,
                  entryP < 1 ? yEntry : isLong ? yEntry - curTpH : yEntry + curTpH,
                  isLong ? '#089981' : '#F23645',
                  pos.label || (isLong ? 'Long Setup' : 'Short Setup')
                )}
                {isSelected && canDrag(d) && !isAnimating && (
                  <>
                    {renderAnchor(x1, yEntry, '#F0F3FA', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'entry' }, e), 'Drag entry', 'entry', 'move')}
                    {renderAnchor(x1, yTP, '#089981', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'tp' }, e), 'Drag Take Profit', 'tp-l', 'ns-resize')}
                    {renderAnchor(x1 + w, yTP, '#089981', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'tp' }, e), 'Drag Take Profit', 'tp-r', 'ns-resize')}
                    {renderAnchor(x1, ySL, '#F23645', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'sl' }, e), 'Drag Stop Loss', 'sl-l', 'ns-resize')}
                    {renderAnchor(x1 + w, ySL, '#F23645', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'sl' }, e), 'Drag Stop Loss', 'sl-r', 'ns-resize')}
                    {renderAnchor(x1 + w, yEntry, '#2962FF', (e) => onStartHandleDrag({ drawingId: d.id, handle: 'endTime' }, e), 'Resize width', 'end', 'ew-resize')}
                  </>
                )}
              </g>
            );
          }

          // ── Event / Reversal Marker ──
          if (d.type === 'marker') {
            const x = mapper.timeToX(d.time);
            const yBase = mapper.priceToY(d.price);
            if (x === null || yBase === null) return null;
            const dy = d.position === 'aboveBar' ? -18 : d.position === 'belowBar' ? 18 : 0;
            const y = yBase + dy;
            const textY = d.position === 'aboveBar' ? y - 10 : d.position === 'belowBar' ? y + 17 : y - 10;
            const popScale = isAnimating ? 0.45 + 0.55 * Math.min(1, p * 1.15) : 1;
            const popOpacity = isAnimating ? Math.min(1, p * 1.6) : 1;
            return (
              <g
                key={d.id}
                opacity={popOpacity}
                transform={isAnimating ? `translate(${x}, ${y}) scale(${popScale}) translate(${-x}, ${-y})` : undefined}
                style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: 'pointer' } : undefined}
                onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
              >
                {isAnimating && (
                  <circle cx={x} cy={y} r={8 + p * 16} fill="none" stroke={d.color} strokeWidth={1.6} strokeOpacity={Math.max(0, 1 - p)} />
                )}
                {d.shape === 'arrowUp' && <polygon points={`${x},${y - 8} ${x - 7},${y + 5} ${x + 7},${y + 5}`} fill={d.color} stroke="#131722" strokeWidth={1} />}
                {d.shape === 'arrowDown' && <polygon points={`${x},${y + 8} ${x - 7},${y - 5} ${x + 7},${y - 5}`} fill={d.color} stroke="#131722" strokeWidth={1} />}
                {d.shape === 'circle' && <circle cx={x} cy={y} r={6} fill={d.color} stroke="#131722" strokeWidth={1.2} />}
                {d.shape === 'square' && <rect x={x - 5.5} y={y - 5.5} width={11} height={11} rx={2} fill={d.color} stroke="#131722" strokeWidth={1.2} />}
                {d.text && (
                  <g>
                    <rect x={x - Math.max(20, d.text.length * 3.5 + 6)} y={textY - 10} width={Math.max(40, d.text.length * 7 + 12)} height={14} rx={3} fill="#181C27" fillOpacity={0.92} stroke={d.color} strokeOpacity={0.65} strokeWidth={0.9} />
                    <text x={x} y={textY} textAnchor="middle" fill={d.color} fontSize={9.5} fontFamily="monospace" fontWeight={700}>
                      {d.text}
                    </text>
                  </g>
                )}
                {isSelected && <circle cx={x} cy={y} r={11} fill="none" stroke="#F0F3FA" strokeWidth={1} strokeDasharray="3,2" />}
              </g>
            );
          }

          // ── Text / Callout / Price Label / Flag / Anchored Note ──
          if (d.type === 'text' || d.type === 'callout' || d.type === 'price_label' || d.type === 'flag' || d.type === 'anchored_note') {
            const x = mapper.timeToX(d.time);
            const y = mapper.priceToY(d.price);
            if (x === null || y === null) return null;
            const displayTxt = d.type === 'price_label' ? fmtChartPrice(d.price) : d.text;
            const w = Math.max(54, displayTxt.length * 6.8 + 16);
            const txtOpacity = isAnimating ? Math.min(1, p * 1.6) : 1;
            const txtScale = isAnimating ? 0.72 + 0.28 * Math.min(1, p * 1.15) : 1;
            return (
              <g
                key={d.id}
                opacity={txtOpacity}
                transform={isAnimating ? `translate(${x}, ${y}) scale(${txtScale}) translate(${-x}, ${-y})` : undefined}
                style={clickable && !isAnimating ? { pointerEvents: 'all', cursor: canDrag(d) ? 'grab' : 'pointer' } : undefined}
                onClick={clickable && !isAnimating ? (e) => handleClick(d, e) : undefined}
                onMouseDown={(e) => {
                  if (canDrag(d) && !isAnimating) {
                    e.stopPropagation();
                    onSelectDrawing(d.id, e);
                    onStartHandleDrag({ drawingId: d.id, handle: 'pos' }, e);
                  }
                }}
              >
                {d.type === 'callout' && (
                  <>
                    <line x1={x} y1={y} x2={x + 16} y2={y - 22} stroke={d.color} strokeWidth={1.3} />
                    <circle cx={x} cy={y} r={3.5} fill={d.color} />
                    <rect x={x + 14} y={y - 38} width={w} height={20} rx={4} fill="#181C27" fillOpacity={0.95} stroke={d.color} strokeWidth={1.1} />
                    <text x={x + 21} y={y - 24.5} fill={d.color} fontSize={10.5} fontWeight={600}>{displayTxt}</text>
                  </>
                )}
                {d.type === 'price_label' && (
                  <>
                    <polygon points={`${x},${y} ${x + 9},${y - 9} ${x + w + 4},${y - 9} ${x + w + 4},${y + 9} ${x + 9},${y + 9}`} fill={d.color} />
                    <text x={x + 13} y={y + 3.5} fill="#fff" fontSize={10} fontFamily="monospace" fontWeight={700}>{displayTxt}</text>
                  </>
                )}
                {d.type === 'flag' && (
                  <>
                    <line x1={x} y1={y} x2={x} y2={y - 28} stroke={d.color} strokeWidth={2} />
                    <polygon points={`${x},${y - 28} ${x + Math.max(24, w - 10)},${y - 28} ${x + Math.max(18, w - 18)},${y - 19} ${x + Math.max(24, w - 10)},${y - 10} ${x},${y - 10}`} fill={d.color} fillOpacity={0.92} />
                    <text x={x + 5} y={y - 15.5} fill="#131722" fontSize={9.5} fontWeight={700}>{displayTxt}</text>
                  </>
                )}
                {d.type === 'anchored_note' && (
                  <>
                    <rect x={x - 6} y={y - 22} width={Math.max(w, 72)} height={26} rx={4} fill="#2E1065" fillOpacity={0.94} stroke={d.color} strokeWidth={1.2} />
                    <circle cx={x + 2} cy={y - 14} r={2.5} fill={d.color} />
                    <text x={x + 10} y={y - 6} fill="#F5F3FF" fontSize={10} fontWeight={600}>{displayTxt}</text>
                  </>
                )}
                {d.type === 'text' && (
                  <>
                    <rect x={x - 6} y={y - 13} width={w} height={19} rx={4} fill="#181C27" fillOpacity={0.94} stroke={isSelected ? '#2962FF' : d.color} strokeWidth={isSelected ? 1.5 : 1} />
                    <text x={x + 1} y={y} fill={d.color} fontSize={10.5} fontFamily="sans-serif" fontWeight={600}>{displayTxt}</text>
                  </>
                )}
              </g>
            );
          }

          return null;
        })}
      </g>
    </svg>
  );
};

export function snapPointToCandle(
  pt: ChartPoint,
  candles: Array<{ time: number; open: number; high: number; low: number; close: number }>,
  magnetEnabled: boolean
): ChartPoint {
  if (!magnetEnabled || candles.length === 0) return pt;
  let closest = candles[0];
  let bestDt = Math.abs(candles[0].time - pt.time);
  for (let i = 1; i < candles.length; i++) {
    const dt = Math.abs(candles[i].time - pt.time);
    if (dt < bestDt) {
      bestDt = dt;
      closest = candles[i];
    }
  }
  const vals = [closest.open, closest.high, closest.low, closest.close];
  let bestPrice = pt.price;
  let bestDp = Infinity;
  for (const v of vals) {
    const dp = Math.abs(v - pt.price);
    if (dp < bestDp) {
      bestDp = dp;
      bestPrice = v;
    }
  }
  return { time: closest.time, price: bestPrice };
}
