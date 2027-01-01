import { isGatewayKeyDatabaseUnavailable } from './xplGateway';

export const ACCOUNT_KEY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes for auth/payment/locked account errors
export const RATE_LIMIT_KEY_COOLDOWN_MS = 60 * 1000; // 60 seconds for 429 / quota errors

export function parseEnvKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * Collect valid API keys from an env dictionary (e.g. process.env or dotenv.parse output),
 * ordered naturally so primary keys come before numbered/backup/list variants.
 */
export function collectEnvApiKeys(
  envSource: Record<string, string | undefined>,
  namePattern: RegExp,
  isValid: (candidate: string | undefined) => candidate is string,
  extraValues: Array<string | undefined> = []
): string[] {
  const matchedNames = Object.keys(envSource)
    .filter((name) => namePattern.test(name))
    .sort((a, b) => {
      const rank = (n: string): [number, number, string] => {
        if (/_API_KEY$/i.test(n) && !/BACKUP/i.test(n)) return [0, 0, n];
        const numMatch = n.match(/_(\d+)$/);
        if (!/BACKUP/i.test(n) && numMatch) return [1, Number(numMatch[1]), n];
        if (/_BACKUP_API_KEY$/i.test(n)) return [2, 0, n];
        if (/BACKUP/i.test(n) && numMatch) return [3, Number(numMatch[1]), n];
        if (/_API_KEYS$/i.test(n)) return [4, 0, n];
        return [5, 0, n];
      };
      const ra = rank(a);
      const rb = rank(b);
      if (ra[0] !== rb[0]) return ra[0] - rb[0];
      if (ra[1] !== rb[1]) return ra[1] - rb[1];
      return ra[2].localeCompare(rb[2]);
    });

  const keys: string[] = [];
  for (const name of matchedNames) {
    for (const item of parseEnvKeyList(envSource[name])) {
      if (isValid(item)) keys.push(item);
    }
  }
  for (const raw of extraValues) {
    for (const item of parseEnvKeyList(raw)) {
      if (isValid(item)) keys.push(item);
    }
  }
  return Array.from(new Set(keys));
}

export function extractErrorStatusAndMessage(err: unknown): { status: number; message: string } {
  if (!err || typeof err !== 'object') {
    return { status: 0, message: String(err ?? '') };
  }
  const obj = err as Record<string, unknown>;
  const rawStatus =
    typeof obj.status === 'number'
      ? obj.status
      : typeof obj.statusCode === 'number'
      ? obj.statusCode
      : typeof obj.code === 'number'
      ? obj.code
      : 0;
  const message =
    typeof obj.message === 'string'
      ? obj.message
      : typeof obj.error === 'string'
      ? obj.error
      : String(err);

  // Some SDKs embed HTTP status codes inside JSON/text error messages
  let status = rawStatus >= 100 && rawStatus < 600 ? rawStatus : 0;
  if (!status) {
    const statusMatch = message.match(/\b(401|402|403|429|500|502|503|504)\b/);
    if (statusMatch) status = Number(statusMatch[1]);
  }
  return { status, message };
}

export function isAccountOrAuthKeyError(status: number, message: string): boolean {
  if (isGatewayKeyDatabaseUnavailable(message)) {
    return false;
  }
  if (status === 401 || status === 402 || status === 403) {
    return true;
  }
  return /verify\s+(?:with\s+)?a?\s*payment\s+method|unlock\s+your\s+account|payment\s+required|insufficient\s+(?:credits?|funds?|balance|quota)|billing(?:\s+not\s+enabled|\s+required|\s+error)?|credits?\s+(?:exhausted|depleted|required)|api[\s_-]*key\s+(?:not\s+found|not\s+valid|invalid|revoked|expired|disabled|suspended)|invalid[\s_-]*api[\s_-]*key|api_key_invalid|unauthorized|authentication\s+failed|account\s+(?:suspended|disabled|locked|unverified|deactivated)|permission[\s_-]*denied|add-card/i.test(
    message
  );
}

export function isRateLimitOrQuotaError(status: number, message: string): boolean {
  if (status === 429) {
    return true;
  }
  return /rate[\s_-]*limit|too\s+many\s+requests|resource[\s_-]*exhausted|quota[\s_-]*exceeded|requests?\s+per\s+(?:day|minute)/i.test(
    message
  );
}

export function isModelOnlyLockError(message: string): boolean {
  if (/verify\s+(?:with\s+)?a?\s*payment\s+method|unlock\s+your\s+account/i.test(message)) {
    return false;
  }
  return /model_requires_purchase|locked on your account|purchase.*unlock/i.test(message);
}

export function classifyKeyCooldownMs(status: number, message: string): number {
  if (isAccountOrAuthKeyError(status, message)) {
    return ACCOUNT_KEY_COOLDOWN_MS;
  }
  if (isRateLimitOrQuotaError(status, message)) {
    return RATE_LIMIT_KEY_COOLDOWN_MS;
  }
  return 0;
}

/**
 * Tracks temporary cooldown windows per API key so dead, locked, or rate-limited keys
 * are deprioritized immediately while healthy backup keys are tried first.
 */
export class KeyHealthPool {
  private readonly cooldowns = new Map<string, number>();

  markFailed(apiKey: string, cooldownMs: number, now: number = Date.now()): void {
    if (!apiKey || cooldownMs <= 0) return;
    const nextExpiry = now + cooldownMs;
    const prevExpiry = this.cooldowns.get(apiKey) ?? 0;
    if (nextExpiry > prevExpiry) {
      this.cooldowns.set(apiKey, nextExpiry);
    }
  }

  markSucceeded(apiKey: string): void {
    if (!apiKey) return;
    this.cooldowns.delete(apiKey);
  }

  isCooledDown(apiKey: string, now: number = Date.now()): boolean {
    const expiry = this.cooldowns.get(apiKey);
    if (!expiry) return false;
    if (now >= expiry) {
      this.cooldowns.delete(apiKey);
      return false;
    }
    return true;
  }

  orderKeys(keys: string[], now: number = Date.now()): string[] {
    if (keys.length <= 1) return keys;
    const healthy: string[] = [];
    const cooled: Array<{ key: string; expiry: number; index: number }> = [];

    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const expiry = this.cooldowns.get(key);
      if (expiry && now < expiry) {
        cooled.push({ key, expiry, index: i });
      } else {
        if (expiry && now >= expiry) {
          this.cooldowns.delete(key);
        }
        healthy.push(key);
      }
    }

    cooled.sort((a, b) => a.expiry - b.expiry || a.index - b.index);
    return [...healthy, ...cooled.map((item) => item.key)];
  }

  clear(): void {
    this.cooldowns.clear();
  }
}
