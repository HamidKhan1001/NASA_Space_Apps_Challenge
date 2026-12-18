import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatHandler } from '../../api/ai/chat.js';
import { AreaNotFoundError } from '../../api/ai/grounding.js';
import { QuotaError, UpstreamError } from '../../api/ai/gemini.js';

const unlimited = { check: () => ({ allowed: true, retryAfter: 0, remaining: 1 }) };
const validBody = { message: 'Explain the water conditions in Peshawar.', language: 'en', areaId: 'pk.kp.pes' };

function request({ method = 'POST', headers = {}, body, raw } = {}) {
  return {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body,
    async *[Symbol.asyncIterator]() {
      if (raw !== undefined) yield raw;
    }
  };
}

function response() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    getHeader(name) { return this.headers[name.toLowerCase()]; },
    end(chunk) { this.body = chunk; return this; }
  };
  return res;
}

const data = (res) => JSON.parse(res.body);

test('returns a grounded reply in the requested language with a bounded contract', async () => {
  let observed;
  const handler = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    allowedOrigins: ['https://atlas.test'],
    gatewayFactory: (key) => {
      assert.equal(key, 'test-key');
      return { reply: async (args) => { observed = args; return '  Grounded answer.  '; } };
    }
  });
  const res = response();
  await handler(request({
    headers: { origin: 'https://atlas.test' },
    body: { ...validBody, language: 'ur', history: [{ role: 'user', content: 'Salam' }] }
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.getHeader('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.getHeader('cache-control'), 'no-store');
  assert.equal(res.getHeader('access-control-allow-origin'), 'https://atlas.test');
  assert.equal(res.getHeader('access-control-allow-credentials'), undefined);
  const payload = data(res);
  assert.equal(payload.reply, 'Grounded answer.');
  assert.equal(payload.language, 'ur');
  assert.equal(payload.dir, 'rtl');
  assert.equal(payload.area.id, 'PK.KP.PES');
  assert.equal(payload.grounding.dataStatus, 'available');
  assert.ok(payload.grounding.sources.length > 0);
  assert.ok(!JSON.stringify(payload).includes('test-key'));
  assert.equal(observed.message, validBody.message);
  assert.equal(observed.language, 'ur');
  assert.equal(observed.history.length, 1);
  assert.equal(observed.context.area.id, 'PK.KP.PES');
});

test('accepts province-level questions without an area ID', async () => {
  const handler = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    gatewayFactory: () => ({ reply: async () => 'Province answer.' })
  });
  const res = response();
  await handler(request({ body: { message: 'What are the limitations?', language: 'en' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(data(res).area, null);
});

test('rejects invalid requests, languages and area IDs', async () => {
  const handler = createChatHandler({ apiKey: 'test-key', rateLimiter: unlimited });
  const cases = [
    [{ message: '   ', language: 'en' }, 'invalid_request'],
    [{ message: 'Hello', language: 'fr' }, 'unsupported_language'],
    [{ message: 'Hello', language: 'en', areaId: '../package.json' }, 'invalid_area']
  ];
  for (const [body, code] of cases) {
    const res = response();
    await handler(request({ body }), res);
    assert.equal(res.statusCode, 400);
    assert.equal(data(res).error.code, code);
  }
});

test('rejects oversized request bodies', async () => {
  const handler = createChatHandler({ apiKey: 'test-key', rateLimiter: unlimited });
  const res = response();
  const raw = `{"message":"${'x'.repeat(17_000)}","language":"en"}`;
  await handler(request({ raw }), res);
  assert.equal(res.statusCode, 413);
  assert.equal(data(res).error.code, 'payload_too_large');
});

test('enforces the size limit even when the host pre-parses the JSON body', async () => {
  const handler = createChatHandler({ apiKey: 'test-key', rateLimiter: unlimited });
  const res = response();
  await handler(request({ body: { message: 'x'.repeat(17_000), language: 'en' } }), res);
  assert.equal(res.statusCode, 413);
  assert.equal(data(res).error.code, 'payload_too_large');
});

test('uses the platform forwarded IP before client-supplied IP headers', async () => {
  const seen = [];
  const handler = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: { check: (identifier) => { seen.push(identifier); return { allowed: true, retryAfter: 0, remaining: 1 }; } },
    gatewayFactory: () => ({ reply: async () => 'Answer.' })
  });
  const res = response();
  await handler(request({
    headers: { 'x-vercel-forwarded-for': '203.0.113.9', 'x-forwarded-for': '198.51.100.9' },
    body: validBody
  }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(seen, ['203.0.113.9']);
});

test('returns model text as JSON rather than executable HTML', async () => {
  const hostileReply = '<img src=x onerror=alert(1)>';
  const handler = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    gatewayFactory: () => ({ reply: async () => hostileReply })
  });
  const res = response();
  await handler(request({ body: validBody }), res);
  assert.equal(res.getHeader('content-type'), 'application/json; charset=utf-8');
  assert.equal(data(res).reply, hostileReply);
});

test('returns configuration error without an API key', async () => {
  const handler = createChatHandler({ apiKey: '   ', rateLimiter: unlimited });
  const res = response();
  await handler(request({ body: validBody }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(data(res).error.code, 'configuration');
});

test('enforces rate limits with Retry-After', async () => {
  const handler = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: { check: () => ({ allowed: false, retryAfter: 7, remaining: 0 }) }
  });
  const res = response();
  await handler(request({ body: validBody }), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.getHeader('retry-after'), '7');
  assert.equal(data(res).error.code, 'rate_limited');
});

test('maps unknown areas to 404 and missing data to 503', async () => {
  const notFound = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    getGrounding: async () => { throw new AreaNotFoundError(); }
  });
  const res1 = response();
  await notFound(request({ body: validBody }), res1);
  assert.equal(res1.statusCode, 404);
  assert.equal(data(res1).error.code, 'area_not_found');

  const unavailable = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    getGrounding: async () => { throw new Error('/private/path failed'); }
  });
  const res2 = response();
  await unavailable(request({ body: validBody }), res2);
  assert.equal(res2.statusCode, 503);
  assert.ok(!JSON.stringify(data(res2)).includes('/private/path'));
});

test('maps Gemini quota and upstream failures without provider text', async () => {
  const quota = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    gatewayFactory: () => ({ reply: async () => { throw new QuotaError(); } })
  });
  const res1 = response();
  await quota(request({ body: validBody }), res1);
  assert.equal(res1.statusCode, 429);
  assert.equal(data(res1).error.code, 'quota_exceeded');

  const upstream = createChatHandler({
    apiKey: 'test-key',
    rateLimiter: unlimited,
    gatewayFactory: () => ({ reply: async () => { throw new UpstreamError(); } })
  });
  const res2 = response();
  await upstream(request({ body: validBody }), res2);
  assert.equal(res2.statusCode, 502);
  assert.equal(data(res2).error.code, 'upstream_error');
});

test('handles CORS, preflight and unsupported methods', async () => {
  const handler = createChatHandler({ apiKey: 'test-key', rateLimiter: unlimited, allowedOrigins: ['https://atlas.test'] });
  const denied = response();
  await handler(request({ headers: { origin: 'https://evil.test' }, body: validBody }), denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(data(denied).error.code, 'forbidden_origin');
  assert.equal(denied.getHeader('access-control-allow-origin'), undefined);

  const preflight = response();
  await handler(request({ method: 'OPTIONS', headers: { origin: 'https://atlas.test' } }), preflight);
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.getHeader('allow'), 'POST, OPTIONS');
  assert.equal(preflight.getHeader('access-control-allow-origin'), 'https://atlas.test');

  const get = response();
  await handler(request({ method: 'GET' }), get);
  assert.equal(get.statusCode, 405);
  assert.equal(get.getHeader('allow'), 'POST, OPTIONS');
});
