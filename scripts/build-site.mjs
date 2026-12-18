#!/usr/bin/env node
// Cross-platform mirror of scripts/build-site.sh for local npm and Playwright.
// The original shell script remains authoritative for CI/Unix deployments.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

function runSnapshot() {
  const result = spawnSync(process.execPath, ['scripts/run-python.mjs', 'pipeline/make_snapshot.py'], { stdio: 'inherit' });
  if (result.status === 0) return;
  console.log('snapshot skipped');
}

function walk(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function directorySize(directory) {
  const bytes = walk(directory).reduce((total, file) => total + statSync(file).size, 0);
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}M` : `${Math.max(1, Math.round(bytes / 1024))}K`;
}

runSnapshot();
rmSync('_site', { recursive: true, force: true });
mkdirSync('_site', { recursive: true });
cpSync('site', '_site', { recursive: true });
for (const name of ['data', 'docs']) {
  const linked = join('_site', name);
  if (existsSync(linked)) rmSync(linked, { recursive: true, force: true });
  cpSync(name, linked, { recursive: true });
}
writeFileSync(join('_site', 'robots.txt'), 'User-agent: *\nAllow: /\n');

const assets = walk('_site').filter((file) => /\.(?:css|js)$/.test(file)).sort();
const digest = createHash('sha1');
for (const asset of assets) digest.update(readFileSync(asset));
const version = digest.digest('hex').slice(0, 8);
const pattern = /(href|src)="((?:css|js)\/[^"?#]+\.(?:css|js))"/g;
for (const page of readdirSync('_site').filter((name) => name.endsWith('.html'))) {
  const path = join('_site', page);
  const text = readFileSync(path, 'utf8');
  const stamped = text.replace(pattern, (_, attribute, url) => `${attribute}="${url}?v=${version}"`);
  if (stamped !== text) writeFileSync(path, stamped);
}
console.log(`stamped ${assets.length} assets as v=${version}`);
console.log(`built _site: ${directorySize('_site')}`);
