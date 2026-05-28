import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLogqlUrl,
  buildPromqlUrl,
  chromeListUrl,
  listChromeTargets,
  normalizeLoki,
  normalizePrometheus,
  queryLogql,
  queryPromql,
} from '../../scripts/observe.js';

function okJson(payload, seen) {
  return async (url, options) => {
    seen?.push({ url, options });
    return {
      ok: true,
      json: async () => payload,
    };
  };
}

test('builds Loki query_range URL with encoded LogQL', () => {
  const url = buildLogqlUrl({
    baseUrl: 'https://loki.example/',
    query: '{app="api"} |= "error"',
    limit: 25,
    start: '1',
    end: '2',
  });

  assert.equal(url.origin, 'https://loki.example');
  assert.equal(url.pathname, '/loki/api/v1/query_range');
  assert.equal(url.searchParams.get('query'), '{app="api"} |= "error"');
  assert.equal(url.searchParams.get('limit'), '25');
  assert.equal(url.searchParams.get('start'), '1');
  assert.equal(url.searchParams.get('end'), '2');
});

test('normalizes Loki stream values into log lines', () => {
  const result = normalizeLoki({
    status: 'success',
    data: {
      result: [
        {
          stream: { app: 'api' },
          values: [['100', 'first'], ['200', 'second']],
        },
      ],
    },
  });

  assert.equal(result.kind, 'logql');
  assert.equal(result.streams, 1);
  assert.deepEqual(result.lines[0], {
    timestamp: '100',
    labels: { app: 'api' },
    line: 'first',
  });
});

test('passes bearer token to Loki fetch', async () => {
  const seen = [];
  await queryLogql({
    baseUrl: 'https://loki.example',
    query: '{app="api"}',
    token: 'secret',
    fetchImpl: okJson({ status: 'success', data: { result: [] } }, seen),
  });

  assert.equal(seen[0].options.headers.authorization, 'Bearer secret');
  assert.ok(seen[0].options.signal);
});

test('builds Prometheus query URL', () => {
  const url = buildPromqlUrl({
    baseUrl: 'https://prom.example/',
    query: 'up == 0',
    time: '1234',
  });

  assert.equal(url.origin, 'https://prom.example');
  assert.equal(url.pathname, '/api/v1/query');
  assert.equal(url.searchParams.get('query'), 'up == 0');
  assert.equal(url.searchParams.get('time'), '1234');
});

test('normalizes Prometheus vector results', async () => {
  const result = await queryPromql({
    baseUrl: 'https://prom.example',
    query: 'up',
    fetchImpl: okJson({
      status: 'success',
      data: {
        resultType: 'vector',
        result: [{ metric: { job: 'api' }, value: [1, '1'] }],
      },
    }),
  });

  assert.deepEqual(result, {
    kind: 'promql',
    status: 'success',
    resultType: 'vector',
    series: [{ metric: { job: 'api' }, value: [1, '1'], values: null }],
  });
});

test('normalizes Prometheus data directly', () => {
  const result = normalizePrometheus({
    status: 'success',
    data: { resultType: 'scalar', result: [] },
  });

  assert.equal(result.kind, 'promql');
  assert.equal(result.resultType, 'scalar');
});

test('lists Chrome DevTools targets', async () => {
  const result = await listChromeTargets({
    baseUrl: 'http://127.0.0.1:9222/',
    fetchImpl: okJson([
      {
        id: 'page-1',
        type: 'page',
        title: 'App',
        url: 'http://localhost:3000',
        webSocketDebuggerUrl: 'ws://localhost/devtools/page/page-1',
      },
    ]),
  });

  assert.equal(chromeListUrl('http://127.0.0.1:9222/').pathname, '/json/list');
  assert.deepEqual(result.targets[0], {
    id: 'page-1',
    type: 'page',
    title: 'App',
    url: 'http://localhost:3000',
    webSocketDebuggerUrl: 'ws://localhost/devtools/page/page-1',
  });
});
