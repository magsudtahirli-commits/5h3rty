import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_KEY_COOLDOWN_MS,
  KeyHealthPool,
  RATE_LIMIT_KEY_COOLDOWN_MS,
  classifyKeyCooldownMs,
  collectEnvApiKeys,
  extractErrorStatusAndMessage,
  isAccountOrAuthKeyError,
  isModelOnlyLockError,
  isRateLimitOrQuotaError,
} from './apiKeyFailover';

test('collectEnvApiKeys discovers primary, numbered, backup, and comma-separated keys in priority order', () => {
  const env = {
    XPL_API_KEYS: 'xpl_list_one_123456, xpl_list_two_123456',
    XPL_API_KEY_10: 'xpl_key_ten_1234567',
    XPL_API_KEY_2: 'xpl_key_two_1234567',
    XPL_BACKUP_API_KEY: 'xpl_backup_12345678',
    XPL_API_KEY: 'xpl_primary_1234567',
    XPL_MODEL: 'gemma-4-31b-it',
    XPL_API_KEY_3: 'xpl_primary_1234567', // duplicate should be deduped
  };

  const keys = collectEnvApiKeys(
    env,
    /^XPL_(?:BACKUP_)?API_KEY(?:S|_\d+)?$/i,
    (k): k is string => Boolean(k && /^xpl_[A-Za-z0-9_-]{12,}$/.test(k))
  );

  assert.deepEqual(keys, [
    'xpl_primary_1234567',
    'xpl_key_two_1234567',
    'xpl_key_ten_1234567',
    'xpl_backup_12345678',
    'xpl_list_one_123456',
    'xpl_list_two_123456',
  ]);
});

test('KeyHealthPool moves failing keys behind healthy keys and clears cooldown on success or expiry', () => {
  const pool = new KeyHealthPool();
  const keys = ['k1', 'k2', 'k3'];

  pool.markFailed('k1', 60_000, 1000);
  assert.deepEqual(pool.orderKeys(keys, 2000), ['k2', 'k3', 'k1']);

  pool.markFailed('k2', 30_000, 1000);
  // Healthy first (k3), then earliest-expiring cooled key (k2), then k1
  assert.deepEqual(pool.orderKeys(keys, 2000), ['k3', 'k2', 'k1']);

  // Recovery clears cooldown immediately
  pool.markSucceeded('k1');
  assert.deepEqual(pool.orderKeys(keys, 2000), ['k1', 'k3', 'k2']);

  // Expiry restores natural priority order
  assert.deepEqual(pool.orderKeys(keys, 40_000), ['k1', 'k2', 'k3']);
});

test('classifies payment verification, auth, rate-limit, model-only lock, and gateway DB outage accurately', () => {
  const paymentMsg =
    'Verify with a payment method to unlock your account (a temporary $1 hold, released, not charged): add one at https://platform.experientiallabs.ai/credits?add-card=1';
  assert.equal(isAccountOrAuthKeyError(402, paymentMsg), true);
  assert.equal(isAccountOrAuthKeyError(200, paymentMsg), true);
  assert.equal(isModelOnlyLockError(paymentMsg), false);
  assert.equal(classifyKeyCooldownMs(402, paymentMsg), ACCOUNT_KEY_COOLDOWN_MS);

  const modelLockMsg = 'model_requires_purchase: This model is locked on your account.';
  assert.equal(isModelOnlyLockError(modelLockMsg), true);
  assert.equal(isAccountOrAuthKeyError(400, modelLockMsg), false);

  assert.equal(isRateLimitOrQuotaError(429, 'Too many requests'), true);
  assert.equal(classifyKeyCooldownMs(429, 'Rate limit exceeded'), RATE_LIMIT_KEY_COOLDOWN_MS);

  const dbOutageMsg =
    'The gateway cannot reach its key database; the key has not been rejected. Retry shortly.';
  assert.equal(isAccountOrAuthKeyError(401, dbOutageMsg), false);
  assert.equal(classifyKeyCooldownMs(401, dbOutageMsg), 0);

  assert.deepEqual(extractErrorStatusAndMessage({ message: 'Request failed with status 429 RESOURCE_EXHAUSTED' }), {
    status: 429,
    message: 'Request failed with status 429 RESOURCE_EXHAUSTED',
  });
});
