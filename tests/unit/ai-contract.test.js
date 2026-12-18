import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const contract = JSON.parse(readFileSync('api/ai/contract.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));

test('canonical contract pins the endpoint, languages and error codes', () => {
  assert.equal(contract.endpoint, '/api/ai/chat');
  assert.equal(contract.method, 'POST');
  assert.deepEqual(contract.request.required, ['message', 'language']);
  assert.deepEqual(contract.request.fields.language.enum, ['en', 'ur', 'ps']);
  assert.ok(contract.errors.codes.some((entry) => entry.code === 'rate_limited' && entry.status === 429));
  assert.ok(contract.errors.codes.some((entry) => entry.code === 'configuration' && entry.status === 503));
  assert.ok(contract.grounding.requiredFacts.includes('generation date'));
  assert.ok(contract.grounding.rules.some((rule) => rule.includes('null')));
});

test('runtime and dependency pins are recorded in package files', () => {
  assert.equal(pkg.engines.node, '22.x');
  assert.equal(pkg.dependencies['@google/genai'], '3.11.1');
  assert.equal(lock.packages[''].engines.node, '22.x');
  assert.equal(lock.packages[''].dependencies['@google/genai'], '3.11.1');
  assert.equal(pkg.scripts.build, 'node scripts/build-site.mjs');
});

test('cross-platform build keeps the original shell script and adds no secret file', () => {
  assert.ok(existsSync('scripts/build-site.sh'));
  assert.ok(existsSync('scripts/build-site.mjs'));
  assert.ok(existsSync('scripts/run-python.mjs'));
  const envExample = readFileSync('.env.example', 'utf8');
  assert.match(envExample, /^GEMINI_API_KEY=$/m);
  assert.match(envExample, /^GEMINI_MODEL=gemini-3\.8-flash$/m);
});
