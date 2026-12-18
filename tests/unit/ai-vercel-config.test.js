import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

function expandBraces(value) {
  const match = /^\{(.*)\}$/.exec(value);
  return match ? match[1].split(',') : [value];
}

function globToRegExp(glob) {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${body}$`);
}

function dataFiles(directory, suffix) {
  return readdirSync(directory)
    .filter((name) => name.endsWith(suffix))
    .map((name) => join(directory, name).replace(/\\/g, '/'));
}

const requiredFiles = [
  'api/ai/chat.js',
  'api/ai/validate.js',
  'api/ai/rate-limit.js',
  'api/ai/grounding.js',
  'api/ai/gemini.js',
  'data/meta.json',
  'data/districts.geojson',
  ...dataFiles('data/ucs', '.geojson'),
  ...dataFiles('data/series', '.json')
];

test('Vercel config uses repository-root static output and the pinned Node 22 package', () => {
  assert.equal(vercel.framework, null);
  assert.equal(vercel.buildCommand, 'npm run build');
  assert.equal(vercel.outputDirectory, '_site');
  assert.equal(pkg.engines.node, '22.x');
  assert.deepEqual(Object.keys(vercel.functions), ['api/ai/chat.js']);
  assert.equal(vercel.functions['api/ai/chat.js'].runtime, undefined);
});

test('AI function bundle includes every committed file used for grounding', () => {
  const includeFiles = vercel.functions['api/ai/chat.js'].includeFiles;
  assert.ok(typeof includeFiles === 'string');
  assert.ok(includeFiles.length <= 256);
  const patterns = expandBraces(includeFiles).map(globToRegExp);
  for (const file of requiredFiles) {
    assert.ok(existsSync(file), `${file} is missing`);
    assert.ok(patterns.some((pattern) => pattern.test(file)), `${file} is not covered by includeFiles`);
  }
  assert.ok(!includeFiles.includes('.env'));
});
