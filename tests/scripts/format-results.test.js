import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatResults } from '../../scripts/format-results.js';

test('passes through existing JSON result shape', () => {
  assert.deepEqual(formatResults('{"passed":3,"failed":1}\n'), {
    passed: 3,
    failed: 1,
  });
});

test('parses TAP output', () => {
  const input = [
    'TAP version 13',
    'ok 1 basic behavior',
    'not ok 2 edge case',
    'ok 3 another behavior',
  ].join('\n');

  assert.deepEqual(formatResults(input), {
    passed: 2,
    failed: 1,
  });
});

test('parses node test spec reporter output', () => {
  const input = [
    '✔ first test (1.2ms)',
    '✖ second test (0.7ms)',
    '✔ third test (0.2ms)',
  ].join('\n');

  assert.deepEqual(formatResults(input), {
    passed: 2,
    failed: 1,
  });
});

test('treats unparseable output as one failure', () => {
  assert.deepEqual(formatResults('command not found\n'), {
    passed: 0,
    failed: 1,
  });
});
