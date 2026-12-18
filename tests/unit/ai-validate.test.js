import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChatRequest, RequestValidationError, MAX_HISTORY_MESSAGES } from '../../api/ai/validate.js';

test('accepts a valid chat request and keeps language direction', () => {
  const result = validateChatRequest({
    message: '  Explain the water conditions in Peshawar.  ',
    language: 'ur',
    areaId: 'pk.kp.pes',
    history: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Salam' }]
  });
  assert.equal(result.message, 'Explain the water conditions in Peshawar.');
  assert.equal(result.language, 'ur');
  assert.equal(result.dir, 'rtl');
  assert.equal(result.areaId, 'PK.KP.PES');
  assert.equal(result.history.length, 2);
});

test('strips control characters without changing visible text', () => {
  const result = validateChatRequest({ message: 'What\u0000does\u001b this mean?', language: 'en' });
  assert.equal(result.message, 'Whatdoes this mean?');
});

test('rejects missing, empty and oversized messages', () => {
  assert.throws(() => validateChatRequest({ language: 'en' }), (e) => e instanceof RequestValidationError && e.code === 'invalid_request');
  assert.throws(() => validateChatRequest({ message: '   ', language: 'en' }), (e) => e.code === 'invalid_request');
  assert.throws(() => validateChatRequest({ message: 'x'.repeat(1001), language: 'en' }), (e) => e.code === 'invalid_request');
});

test('rejects missing and unsupported languages', () => {
  assert.throws(() => validateChatRequest({ message: 'Hello' }), (e) => e.code === 'unsupported_language');
  for (const language of ['fr', 'EN', '', null]) {
    assert.throws(() => validateChatRequest({ message: 'Hello', language }), (e) => e.code === 'unsupported_language');
  }
});

test('rejects unsafe area IDs', () => {
  for (const areaId of ['../package.json', 'PK.KP.PES.json', 'PK.KP.PES/../../x', 'x'.repeat(81), 42]) {
    assert.throws(() => validateChatRequest({ message: 'Hello', language: 'en', areaId }), (e) => e.code === 'invalid_area');
  }
});

test('bounds and validates history', () => {
  const tooLong = Array.from({ length: MAX_HISTORY_MESSAGES + 1 }, (_, i) => ({ role: 'user', content: `m${i}` }));
  assert.throws(() => validateChatRequest({ message: 'Hello', language: 'en', history: tooLong }), (e) => e.code === 'invalid_request');
  assert.throws(() => validateChatRequest({ message: 'Hello', language: 'en', history: [{ role: 'system', content: 'x' }] }), (e) => e.code === 'invalid_request');
  assert.throws(() => validateChatRequest({ message: 'Hello', language: 'en', history: [{ role: 'user', content: '' }] }), (e) => e.code === 'invalid_request');
});
