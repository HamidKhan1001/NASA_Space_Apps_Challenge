import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../../api/ai/rate-limit.js';

test('limits requests per client and returns Retry-After', () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
  assert.deepEqual(limiter.check('203.0.113.10'), { allowed: true, retryAfter: 0, remaining: 1 });
  assert.deepEqual(limiter.check('203.0.113.10'), { allowed: true, retryAfter: 0, remaining: 0 });
  const blocked = limiter.check('203.0.113.10');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 60);
});

test('refills after the window and isolates clients', () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now });
  assert.equal(limiter.check('a').allowed, true);
  assert.equal(limiter.check('a').allowed, false);
  assert.equal(limiter.check('b').allowed, true);
  now = 1000;
  assert.equal(limiter.check('a').allowed, true);
});

test('logs a fingerprint, never the raw IP', () => {
  const logs = [];
  const limiter = createRateLimiter({ limit: 0, now: () => 0, log: (entry) => logs.push(entry) });
  limiter.check('198.51.100.77');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, 'ai_rate_limited');
  assert.ok(logs[0].clientFingerprint);
  assert.ok(!JSON.stringify(logs).includes('198.51.100.77'));
});
