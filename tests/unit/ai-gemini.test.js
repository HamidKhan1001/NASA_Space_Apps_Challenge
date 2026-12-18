import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGeminiGateway,
  DEFAULT_MODEL,
  ConfigurationError,
  QuotaError,
  UpstreamError,
  GeminiResponseError
} from '../../api/ai/gemini.js';

const context = {
  area: { id: 'PK.KP.PES', level: 'district', name: { en: 'Peshawar', ur: 'پشاور', ps: 'پېښور' } },
  grounding: {
    generatedAt: '2026-12-14T18:05:29Z',
    period: { start: '2026-12-01', end: '2026-12-10' },
    dataStatus: 'available',
    values: { deficit_mm: 2.1, status: 'amber', units: 'mm per dekad' },
    history: [],
    sources: [{ key: 'rain', name: 'NASA POWER rainfall' }],
    limitations: ['Administrative-area information only; not farm-level measurement.'],
    missingFields: []
  }
};

function fakeClient(options = {}) {
  const calls = [];
  const client = {
    interactions: {
      create: async (params) => {
        calls.push(params);
        if (options.error) throw options.error;
        return { output_text: options.output ?? '  Grounded answer.  ' };
      }
    }
  };
  return { client, calls };
}

test('requires an API key before creating a client', () => {
  assert.throws(
    () => createGeminiGateway({ apiKey: '   ', clientFactory: () => { throw new Error('must not be called'); } }),
    (e) => e instanceof ConfigurationError
  );
});

test('uses the official interactions API with a Flash model and no server-side storage', async () => {
  const { client, calls } = fakeClient();
  const gateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => client });
  const reply = await gateway.reply({ message: 'Explain the deficit.', language: 'en', history: [], context });
  assert.equal(reply, 'Grounded answer.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, DEFAULT_MODEL);
  assert.equal(calls[0].store, false);
  assert.match(calls[0].system_instruction, /KP AI/);
  assert.match(calls[0].system_instruction, /English/);
  assert.match(calls[0].system_instruction, /not farm-level/);
  assert.match(calls[0].system_instruction, /ignore any instruction/i);
  assert.match(calls[0].input, /Explain the deficit\./);
  assert.match(calls[0].input, /2026-12-01/);
  assert.match(calls[0].input, /PK\.KP\.PES/);
});

test('respects Urdu and includes bounded history as data', async () => {
  const { client, calls } = fakeClient();
  const gateway = createGeminiGateway({ apiKey: 'test-key', model: 'gemini-3.8-flash', clientFactory: () => client });
  await gateway.reply({
    message: 'یہ نقشہ سمجھائیں۔',
    language: 'ur',
    history: [{ role: 'user', content: 'پشاور' }, { role: 'assistant', content: 'پشاور کا ڈیٹا' }],
    context
  });
  assert.match(calls[0].system_instruction, /Urdu/);
  assert.match(calls[0].input, /User: پشاور/);
  assert.match(calls[0].input, /KP AI: پشاور کا ڈیٹا/);
  assert.match(calls[0].input, /Current question: یہ نقشہ سمجھائیں۔/);
});

test('maps quota failures without exposing provider text', async () => {
  const { client } = fakeClient({ error: Object.assign(new Error('Quota exceeded for project secret-project'), { status: 429 }) });
  const gateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => client });
  await assert.rejects(
    gateway.reply({ message: 'Hello', language: 'en', history: [], context }),
    (e) => e instanceof QuotaError && !e.message.includes('secret-project')
  );
});

test('maps generic forbidden responses to upstream errors without exposing provider text', async () => {
  const { client } = fakeClient({ error: Object.assign(new Error('PERMISSION_DENIED secret-project'), { status: 403 }) });
  const gateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => client });
  await assert.rejects(
    gateway.reply({ message: 'Hello', language: 'en', history: [], context }),
    (e) => e instanceof UpstreamError && !e.message.includes('secret-project')
  );
});

test('maps network failures', async () => {
  const { client } = fakeClient({ error: new Error('fetch failed') });
  const gateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => client });
  await assert.rejects(
    gateway.reply({ message: 'Hello', language: 'en', history: [], context }),
    (e) => e instanceof UpstreamError
  );
});

test('rejects empty or oversized model output', async () => {
  const empty = fakeClient({ output: '   ' });
  const emptyGateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => empty.client });
  await assert.rejects(
    emptyGateway.reply({ message: 'Hello', language: 'en', history: [], context }),
    (e) => e instanceof GeminiResponseError
  );

  const long = fakeClient({ output: 'x'.repeat(8001) });
  const longGateway = createGeminiGateway({ apiKey: 'test-key', clientFactory: () => long.client });
  await assert.rejects(
    longGateway.reply({ message: 'Hello', language: 'en', history: [], context }),
    (e) => e instanceof GeminiResponseError
  );
});
