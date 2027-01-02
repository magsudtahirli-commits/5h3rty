import React from 'react';
import {
  Activity,
  ArrowUpRight,
  BellRing,
  ExternalLink,
  FileText,
  Newspaper,
  Sparkles,
  X,
} from 'lucide-react';
import { PriceAlertItem } from '../types/aiMemory';
import { formatPrice } from '../engine/indicators';
import { sanitizeHttpUrl } from '../engine/liveNewsFeed';

interface AlertSignalBannerProps {
  alerts: PriceAlertItem[];
  onDismiss: (id: string) => void;
  onOpenChart: (symbol: string, holdDays: number) => void;
  onAskAi: (alert: PriceAlertItem) => void;
}

function sigPillColor(signal?: string): string {
  if (!signal) return 'bg-[#2A2E39] text-[#F0F3FA] border-[#363A45]';
  if (signal.includes('STRONG BUY')) return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60';
  if (signal.includes('BUY')) return 'bg-[#089981]/20 text-[#34D399] border-[#089981]/50';
  if (signal.includes('STRONG SELL')) return 'bg-rose-500/25 text-rose-200 border-rose-400/60';
  if (signal.includes('SELL')) return 'bg-[#F23645]/20 text-[#FB7185] border-[#F23645]/50';
  return 'bg-[#F59E0B]/20 text-[#FCD34D] border-[#F59E0B]/50';
}

function sentimentBadgeClass(sentiment?: string): string {
  if (sentiment === 'BULLISH') return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45';
  if (sentiment === 'BEARISH') return 'bg-rose-500/20 text-rose-300 border-rose-500/45';
  return 'bg-[#2A2E39] text-[#D1D4DC] border-[#363A45]';
}

export const AlertSignalBanner: React.FC<AlertSignalBannerProps> = ({
  alerts,
  onDismiss,
  onOpenChart,
  onAskAi,
}) => {
  if (alerts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 w-[min(390px,calc(100vw-2rem))] space-y-2.5 pointer-events-none"
      role="status"
      aria-live="assertive"
    >
      {alerts.slice(0, 3).map((alert) => {
        const isTest = alert.id.startsWith('test-');
        const sig = alert.triggeredSignal;
        const ev = alert.triggeredEvent;
        const kind = alert.kind || 'PRICE';
        const isNews = kind === 'NEWS' || kind === 'EARNINGS';
        const safeLink = ev?.link ? sanitizeHttpUrl(ev.link) : '';

        const headerBorder = isTest
          ? 'border-[#2962FF]/70'
          : ev?.sentiment === 'BULLISH'
          ? 'border-emerald-500/55'
          : ev?.sentiment === 'BEARISH'
          ? 'border-rose-500/55'
          : 'border-[#F59E0B]/60';

        return (
          <div
            key={alert.id}
            className={`pointer-events-auto rounded-xl bg-[#181C27] border ${headerBorder} shadow-2xl p-3.5 space-y-2`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-md bg-[#2A2E39] border border-[#363A45] flex items-center justify-center shrink-0">
                  {isTest ? (
                    <BellRing className="w-4 h-4 text-[#60A5FA]" />
                  ) : kind === 'EARNINGS' ? (
                    <FileText className="w-4 h-4 text-cyan-300" />
                  ) : kind === 'NEWS' ? (
                    <Newspaper className="w-4 h-4 text-[#60A5FA]" />
                  ) : kind === 'SIGNAL' ? (
                    <Activity className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <BellRing className="w-4 h-4 text-[#FCD34D]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isTest && (
                      <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider rounded bg-[#2962FF]/20 text-[#93C5FD] border border-[#2962FF]/45 shrink-0">
                        Test
                      </span>
                    )}
                    <div className="text-[12.5px] font-bold text-[#F0F3FA] font-mono truncate">
                      {isTest
                        ? alert.triggeredPrice && alert.triggeredPrice > 0
                          ? `${alert.symbol} Test Alert · ${formatPrice(alert.triggeredPrice)}`
                          : `${alert.symbol} Test Alert`
                        : kind === 'EARNINGS'
                        ? `${alert.symbol} Quarterly Report`
                        : kind === 'NEWS'
                        ? `${alert.symbol} News Alert`
                        : kind === 'SIGNAL'
                        ? `${alert.symbol} Signal Alert`
                        : `${alert.symbol} Alert · ${formatPrice(alert.triggeredPrice ?? alert.targetPrice)}`}
                    </div>
                  </div>
                  <div className="text-[10.5px] text-[#B2B5BE] truncate">
                    {isTest
                      ? alert.note || 'Alert delivery check complete.'
                      : isNews
                      ? `${ev?.publisher || ev?.sourceFeed || 'Live Feed'}${
                          alert.triggeredPrice ? ` · Live ${formatPrice(alert.triggeredPrice)}` : ''
                        }`
                      : kind === 'SIGNAL'
                      ? `${alert.timeframe}${
                          alert.triggeredPrice ? ` · Live ${formatPrice(alert.triggeredPrice)}` : ''
                        }`
                      : `Target ${formatPrice(alert.targetPrice)} hit${alert.note ? ` · ${alert.note}` : ''}`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(alert.id)}
                className="p-1 text-[#868993] hover:text-[#F0F3FA] cursor-pointer shrink-0"
                aria-label="Dismiss alert"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {isNews && ev && (
              <div className="p-2.5 rounded-lg bg-[#131722] border border-[#2A2E39] space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ev.sentiment && (
                    <span
                      className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded border ${sentimentBadgeClass(
                        ev.sentiment
                      )}`}
                    >
                      {ev.sentiment}
                    </span>
                  )}
                  {ev.catalystType && (
                    <span className="px-1.5 py-0.5 text-[9.5px] font-mono rounded bg-[#2A2E39] text-[#D1D4DC]">
                      {ev.catalystType}
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] font-medium text-[#F0F3FA] leading-snug line-clamp-2">
                  {ev.title}
                </div>
                {safeLink && (
                  <a
                    href={safeLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[10.5px] text-[#60A5FA] hover:text-[#93C5FD]"
                  >
                    <span>Read source</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            {sig ? (
              <div className="p-2 rounded-lg bg-[#131722] border border-[#2A2E39] space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-bold rounded border ${sigPillColor(
                      sig.signal
                    )}`}
                  >
                    {sig.signal}
                  </span>
                  <span className="text-[11px] font-mono text-[#D1D4DC]">
                    {sig.confidence}% conf · Score {sig.score} · {sig.timeframe}
                  </span>
                </div>
                <div className="text-[10.5px] font-mono text-[#B2B5BE] flex flex-wrap gap-x-2.5">
                  {sig.entryZone && <span>Entry {sig.entryZone}</span>}
                  {sig.stopLoss != null && <span>SL {formatPrice(sig.stopLoss)}</span>}
                  {sig.takeProfit != null && <span>TP {formatPrice(sig.takeProfit)}</span>}
                </div>
              </div>
            ) : !isNews ? (
              <div className="text-[11px] text-[#D1D4DC]">
                {isTest
                  ? 'Alerts are ready. Dismiss this banner anytime.'
                  : 'Condition triggered. Open the chart to inspect the latest setup.'}
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onOpenChart(alert.symbol, alert.holdDays);
                  onDismiss(alert.id);
                }}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <span>Open Chart</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onAskAi(alert);
                  onDismiss(alert.id);
                }}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-[#089981]/20 hover:bg-[#089981]/30 border border-[#089981]/45 text-[#34D399] text-[11.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask AI</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
