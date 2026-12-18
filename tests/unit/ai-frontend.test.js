import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const serviceCode = readFileSync('site/js/services/ai-service.js', 'utf8');
const componentCode = readFileSync('site/js/components/ai-assistant.js', 'utf8');
const configCode = readFileSync('site/js/config.js', 'utf8');
const html = readFileSync('site/index.html', 'utf8');
const contract = JSON.parse(readFileSync('api/ai/contract.json', 'utf8'));
const strings = JSON.parse(readFileSync('site/strings.json', 'utf8'));

function loadService() {
  const sandbox = {
    self: { Atlas: { config: { aiEndpoint: '/api/ai/chat' } } },
    module: { exports: {} },
    console
  };
  vm.runInNewContext(serviceCode, sandbox, { filename: 'ai-service.js' });
  return sandbox.module.exports;
}

function response(status, body, headers = {}, raw = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] || null },
    text: async () => (raw != null ? raw : JSON.stringify(body))
  };
}

test('browser client is configured to the canonical contract endpoint', () => {
  const service = loadService();
  assert.equal(service.endpoint({}), contract.endpoint);
  assert.match(configCode, /aiEndpoint:\s*'\/api\/ai\/chat'/);
  assert.equal(contract.method, 'POST');
});

test('browser client sends only approved request fields with bounded history', async () => {
  const service = loadService();
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return response(200, {
      reply: 'Answer from the Atlas data.', language: 'en', dir: 'ltr', area: null,
      grounding: { dataStatus: 'available', units: 'mm per dekad' }
    });
  };
  const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }));
  const result = await service.send({
    message: '  What does water deficit mean?  ', language: 'en',
    areaId: 'pk.kp.pes', history
  }, { fetch });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, contract.endpoint);
  assert.equal(calls[0].options.method, contract.method);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
  const sent = JSON.parse(calls[0].options.body);
  assert.deepEqual(Object.keys(sent).sort(), ['areaId', 'history', 'language', 'message']);
  assert.equal(sent.message, 'What does water deficit mean?');
  assert.equal(sent.language, 'en');
  assert.equal(sent.areaId, 'PK.KP.PES');
  assert.equal(sent.history.length, contract.request.fields.history.maxItems);
  assert.equal(sent.history[0].content, 'turn 2');
  assert.equal(result.reply, 'Answer from the Atlas data.');
  assert.equal(result.dir, 'ltr');
  assert.equal(result.grounding.units, 'mm per dekad');
});

test('browser client rejects unsupported languages before sending them', async () => {
  const service = loadService();
  let sent;
  await service.send({ message: 'Hello', language: 'fr' }, {
    fetch: async (_url, options) => { sent = JSON.parse(options.body); return response(200, { reply: 'ok' }); }
  });
  assert.equal(sent.language, 'en');
});

test('browser client maps contract errors without exposing raw provider text', async () => {
  const service = loadService();
  await assert.rejects(
    service.send({ message: 'Hello', language: 'en' }, {
      fetch: async () => response(429, { error: { code: 'rate_limited', message: 'secret provider detail', retryAfter: 9 } },
        { 'retry-after': '2' })
    }),
    (error) => error.code === 'rate_limited' && error.status === 429 && error.retryAfter === 2
  );
  await assert.rejects(
    service.send({ message: 'Hello', language: 'en' }, {
      fetch: async () => response(404, null, {}, '<html>Secret host detail</html>')
    }),
    (error) => error.code === 'unavailable' && error.status === 404
  );
  await assert.rejects(
    service.send({ message: 'Hello', language: 'en' }, {
      fetch: async () => response(200, { reply: '   ', language: 'en' })
    }),
    (error) => error.code === 'invalid_response'
  );
});

test('new assistant UI renders with textContent and contains no secrets', () => {
  const uiFiles = [serviceCode, componentCode, html, configCode, readFileSync('site/css/ai.css', 'utf8')];
  for (const code of uiFiles) {
    assert.ok(!/\binnerHTML\b/.test(code), 'assistant UI must not use innerHTML');
    assert.ok(!/GEMINI_API_KEY|AIza[0-9A-Za-z_-]{10,}/.test(code), 'assistant UI must not contain a key');
  }
  assert.match(html, /class="ai-launch" id="aiToggle"[^>]*>[\s\S]*?Ask KP AI/);
  assert.match(html, /id="aiPanel"[^>]*hidden/);
  assert.match(html, /js\/services\/ai-service\.js/);
  assert.match(html, /js\/components\/ai-assistant\.js/);
  assert.match(html, /css\/ai\.css/);
});

test('all assistant strings exist in English, Urdu and Pashto', () => {
  const dynamic = [...componentCode.matchAll(/\bt\(['"](ai_[a-z0-9_]+)['"]/g)]
    .map((m) => m[1]).filter((key) => !key.endsWith('_'));
  const keys = [...new Set([...dynamic, ...[1, 2, 3, 4, 5].map((n) => `ai_suggestion_${n}`)])];
  assert.ok(keys.length >= 20);
  for (const lang of ['en', 'ur', 'ps']) {
    for (const key of keys) {
      assert.equal(typeof strings[lang][key], 'string', `${lang}.${key} is missing`);
      assert.ok(strings[lang][key].trim(), `${lang}.${key} is empty`);
    }
  }
  assert.equal(strings.en.ai_intro,
    "Hello! I'm KP AI, your agricultural intelligence assistant. Ask me about the environmental and agricultural information available in KP Open Farm Atlas.");
});
