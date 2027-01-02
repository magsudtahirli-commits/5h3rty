import { PriceAlertItem } from '../types/aiMemory';
import { formatAlertSummaryLabel } from './aiMemoryStore';

function fmtNotifPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const decimals = Math.abs(val) < 1 && val !== 0 ? 4 : 2;
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export type DeviceNotificationPermissionState = NotificationPermission | 'unsupported';

export interface DeviceNotificationResult {
  ok: boolean;
  status: 'sent' | 'denied' | 'dismissed' | 'unsupported' | 'error';
  method?: 'service-worker' | 'window';
  permission: DeviceNotificationPermissionState;
  message: string;
}

export interface DeviceNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

const SW_SCRIPT_URL = '/sw.js';
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function getNotificationPermissionStatus(): DeviceNotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function ensureNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!window.isSecureContext) {
    return Promise.resolve(null);
  }
  if (swRegistrationPromise) return swRegistrationPromise;

  swRegistrationPromise = navigator.serviceWorker
    .register(SW_SCRIPT_URL, { scope: '/' })
    .then(async (reg) => {
      try {
        if (navigator.serviceWorker.ready) {
          const readyReg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<ServiceWorkerRegistration>((resolve) =>
              window.setTimeout(() => resolve(reg), 2000)
            ),
          ]);
          return readyReg;
        }
      } catch {
        // return initial registration
      }
      return reg;
    })
    .catch(() => {
      swRegistrationPromise = null;
      return null;
    });

  return swRegistrationPromise;
}

export async function requestDeviceNotificationPermission(): Promise<DeviceNotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission || 'denied';
  }
}

export function buildAlertNotificationPayload(alert: PriceAlertItem): DeviceNotificationPayload {
  const kind = alert.kind || 'PRICE';
  const ev = alert.triggeredEvent;
  const sig = alert.triggeredSignal;
  const isTriggered = alert.status === 'TRIGGERED';

  if (kind === 'NEWS' || kind === 'EARNINGS') {
    const kindLabel = kind === 'EARNINGS' ? 'Earnings' : 'News';
    const sentLabel = ev?.sentiment
      ? `${ev.sentiment} `
      : alert.newsSentiment && alert.newsSentiment !== 'ANY'
      ? `${alert.newsSentiment} `
      : '';
    const title = isTriggered
      ? `${alert.symbol} ${sentLabel}${kindLabel} Alert`
      : `${alert.symbol} ${sentLabel}${kindLabel} Watch`;
    const bodyParts: string[] = [];
    if (ev?.title) {
      bodyParts.push(ev.title);
    } else {
      bodyParts.push(formatAlertSummaryLabel(alert));
    }
    if (alert.lastCheckedPrice != null && alert.lastCheckedPrice > 0) {
      bodyParts.push(`Live ${fmtNotifPrice(alert.lastCheckedPrice)}`);
    }
    if (alert.note) bodyParts.push(alert.note);
    return {
      title,
      body: bodyParts.join(' · '),
      tag: `maqsud-alert-${alert.id}`,
      url: '/',
    };
  }

  if (kind === 'SIGNAL') {
    const title = isTriggered
      ? `${alert.symbol} Signal Alert (${alert.timeframe})`
      : `${alert.symbol} Signal Watch (${alert.timeframe})`;
    const bodyParts: string[] = [];
    if (sig) {
      bodyParts.push(`${sig.signal} (${sig.confidence}% conf, score ${sig.score})`);
      if (sig.stopLoss != null) bodyParts.push(`SL ${fmtNotifPrice(sig.stopLoss)}`);
      if (sig.takeProfit != null) bodyParts.push(`TP ${fmtNotifPrice(sig.takeProfit)}`);
    } else if (ev?.title) {
      bodyParts.push(ev.title);
    } else {
      bodyParts.push(formatAlertSummaryLabel(alert));
      if (alert.lastSignal) bodyParts.push(`Last: ${alert.lastSignal}`);
    }
    if (alert.note) bodyParts.push(alert.note);
    return {
      title,
      body: bodyParts.join(' · '),
      tag: `maqsud-alert-${alert.id}`,
      url: '/',
    };
  }

  // PRICE alert
  if (isTriggered) {
    const priceLabel = fmtNotifPrice(alert.triggeredPrice ?? alert.targetPrice);
    const sigPart = sig
      ? `${sig.signal} (${sig.confidence}% conf)`
      : `Target ${fmtNotifPrice(alert.targetPrice)} reached`;
    return {
      title: `${alert.symbol} Price Alert · ${priceLabel}`,
      body: alert.note ? `${sigPart} · ${alert.note}` : sigPart,
      tag: `maqsud-alert-${alert.id}`,
      url: '/',
    };
  }

  const parts = [formatAlertSummaryLabel(alert)];
  if (alert.lastCheckedPrice != null && alert.lastCheckedPrice > 0) {
    parts.push(`Live ${fmtNotifPrice(alert.lastCheckedPrice)}`);
  }
  if (alert.note) parts.push(alert.note);
  return {
    title: `${alert.symbol} Price Alert`,
    body: parts.join(' · '),
    tag: `maqsud-alert-${alert.id}`,
    url: '/',
  };
}

export async function sendDeviceNotification(
  payload: DeviceNotificationPayload,
  opts?: { requestPermissionIfNeeded?: boolean }
): Promise<DeviceNotificationResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      status: 'unsupported',
      permission: 'unsupported',
      message: 'This browser does not support device notifications.',
    };
  }

  let perm: NotificationPermission = Notification.permission;
  if (perm === 'default' && opts?.requestPermissionIfNeeded !== false) {
    const requested = await requestDeviceNotificationPermission();
    perm = requested === 'unsupported' ? 'denied' : requested;
  }

  if (perm === 'denied') {
    return {
      ok: false,
      status: 'denied',
      permission: 'denied',
      message:
        'Device notifications are blocked. Allow notifications for this site in your browser settings (or open the app in its own tab).',
    };
  }

  if (perm === 'default') {
    return {
      ok: false,
      status: 'dismissed',
      permission: 'default',
      message: 'Allow notification permission when prompted to send alerts to your device.',
    };
  }

  const icon = `${window.location.origin}/favicon.ico`;
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: payload.body,
    icon,
    badge: icon,
    tag: payload.tag || `maqsud-alert-${Date.now()}`,
    renotify: true,
    vibrate: [180, 80, 180],
    data: { url: payload.url || '/' },
  };

  // Prefer Service Worker showNotification — works on Android Chrome, iOS PWAs, and desktop browsers
  try {
    const reg = await ensureNotificationServiceWorker();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(payload.title, options);
      return {
        ok: true,
        status: 'sent',
        method: 'service-worker',
        permission: 'granted',
        message: 'Notification sent to your device.',
      };
    }
  } catch {
    // Fall through to window Notification API
  }

  try {
    const n = new Notification(payload.title, {
      body: payload.body,
      icon,
      tag: options.tag,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
    };
    return {
      ok: true,
      status: 'sent',
      method: 'window',
      permission: 'granted',
      message: 'Notification sent to your device.',
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'error',
      permission: 'granted',
      message:
        err?.message ||
        'Could not display device notification. Check that browser notifications are enabled on this device.',
    };
  }
}
