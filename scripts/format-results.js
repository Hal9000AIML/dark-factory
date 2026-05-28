#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function formatResults(input) {
  const trimmed = input.trim();
  if (!trimmed) return { passed: 0, failed: 1 };

  try {
    const parsed = JSON.parse(trimmed);
    if (
      Number.isFinite(Number(parsed.passed)) &&
      Number.isFinite(Number(parsed.failed))
    ) {
      return {
        passed: Number(parsed.passed),
        failed: Number(parsed.failed),
      };
    }
  } catch {
    // Fall through to text reporter parsing.
  }

  let passed = 0;
  let failed = 0;
  let sawTestLine = false;

  for (const line of input.split(/\r?\n/)) {
    if (/^ok\s+\d+(\s|$)/.test(line)) {
      passed++;
      sawTestLine = true;
    } else if (/^not ok\s+\d+(\s|$)/.test(line)) {
      if (/#\s+TODO\b/.test(line)) {
        passed++;
      } else {
        failed++;
      }
      sawTestLine = true;
    } else if (/^✔\s+/.test(line)) {
      passed++;
      sawTestLine = true;
    } else if (/^✖\s+/.test(line)) {
      failed++;
      sawTestLine = true;
    }
  }

  if (sawTestLine) return { passed, failed };

  const passSummary = input.match(/(?:^|\n)\S*\s*pass\s+(\d+)/i);
  const failSummary = input.match(/(?:^|\n)\S*\s*fail\s+(\d+)/i);
  if (passSummary || failSummary) {
    return {
      passed: passSummary ? Number(passSummary[1]) : 0,
      failed: failSummary ? Number(failSummary[1]) : 0,
    };
  }

  return { passed: 0, failed: 1 };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const input = readFileSync(0, 'utf8');
  process.stdout.write(`${JSON.stringify(formatResults(input))}\n`);
}
