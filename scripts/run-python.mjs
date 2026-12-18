#!/usr/bin/env node
// Cross-platform Python launcher for npm scripts. Prefer an installed Python
// on Windows because the `py` launcher can exist without a registered runtime.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const candidates = process.platform === 'win32'
  ? [['python'], ['py', '-3'], ['python3']]
  : [['python3'], ['python']];

let lastError = null;
for (const [command, ...prefix] of candidates) {
  const result = spawnSync(command, [...prefix, ...args], { stdio: 'inherit' });
  if (result.error) {
    lastError = result.error;
    continue;
  }
  process.exit(result.status ?? 1);
}

console.error(`No Python interpreter found: ${lastError?.message || 'unknown error'}`);
process.exit(127);
