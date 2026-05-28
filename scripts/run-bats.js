#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const result = spawnSync('bash', ['node_modules/bats/bin/bats', ...args], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');

const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
const plan = output.match(/^1\.\.(\d+)$/m);
const expected = plan ? Number(plan[1]) : null;
const executed = output
  .split(/\r?\n/)
  .filter(line => /^(ok|not ok)\s+\d+\b/.test(line))
  .length;
const hasPlanMismatch = /bats warning: Executed \d+ instead of expected \d+ tests/.test(output);
const hasForkFailure = /fork: Resource temporarily unavailable/.test(output);

if (result.status !== 0 || hasPlanMismatch || hasForkFailure || (expected !== null && executed !== expected)) {
  if (expected !== null && executed !== expected) {
    console.error(`FAIL: bats executed ${executed} tests but planned ${expected}`);
  }
  process.exit(result.status || 1);
}
