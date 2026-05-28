#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, '');
}

function required(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function authHeaders(token) {
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function fetchJson(url, { fetchImpl = fetch, headers = {}, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(timeoutMs));
  let response;
  try {
    response = await fetchImpl(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`request failed (${response.status}): ${body || response.statusText}`);
  }
  return response.json();
}

export function buildLogqlUrl({ baseUrl, query, limit = 100, start, end }) {
  const url = new URL(`${trimTrailingSlash(required(baseUrl, 'baseUrl'))}/loki/api/v1/query_range`);
  url.searchParams.set('query', required(query, 'query'));
  url.searchParams.set('limit', String(limit));
  if (start) url.searchParams.set('start', start);
  if (end) url.searchParams.set('end', end);
  return url;
}

export function normalizeLoki(data) {
  const streams = data?.data?.result ?? [];
  const lines = [];
  for (const stream of streams) {
    for (const [timestamp, line] of stream.values ?? []) {
      lines.push({
        timestamp,
        labels: stream.stream ?? {},
        line,
      });
    }
  }
  return {
    kind: 'logql',
    status: data?.status ?? 'unknown',
    streams: streams.length,
    lines,
  };
}

export async function queryLogql(options) {
  const url = buildLogqlUrl(options);
  const data = await fetchJson(url, {
    fetchImpl: options.fetchImpl,
    headers: authHeaders(options.token),
    timeoutMs: options.timeoutMs,
  });
  return normalizeLoki(data);
}

export function buildPromqlUrl({ baseUrl, query, time }) {
  const url = new URL(`${trimTrailingSlash(required(baseUrl, 'baseUrl'))}/api/v1/query`);
  url.searchParams.set('query', required(query, 'query'));
  if (time) url.searchParams.set('time', time);
  return url;
}

export function normalizePrometheus(data) {
  const result = data?.data?.result ?? [];
  return {
    kind: 'promql',
    status: data?.status ?? 'unknown',
    resultType: data?.data?.resultType ?? 'unknown',
    series: result.map(item => ({
      metric: item.metric ?? {},
      value: item.value ?? null,
      values: item.values ?? null,
    })),
  };
}

export async function queryPromql(options) {
  const url = buildPromqlUrl(options);
  const data = await fetchJson(url, {
    fetchImpl: options.fetchImpl,
    headers: authHeaders(options.token),
    timeoutMs: options.timeoutMs,
  });
  return normalizePrometheus(data);
}

export function chromeListUrl(baseUrl) {
  return new URL(`${trimTrailingSlash(required(baseUrl, 'baseUrl'))}/json/list`);
}

export async function listChromeTargets({ baseUrl, fetchImpl = fetch, timeoutMs } = {}) {
  const targets = await fetchJson(chromeListUrl(baseUrl), { fetchImpl, timeoutMs });
  return {
    kind: 'chrome-targets',
    targets: targets.map(target => ({
      id: target.id,
      type: target.type,
      title: target.title,
      url: target.url,
      webSocketDebuggerUrl: target.webSocketDebuggerUrl,
    })),
  };
}

function findChromeTarget(targets, { targetId, urlPattern, titlePattern }) {
  if (targetId) return targets.find(target => target.id === targetId);
  if (urlPattern) {
    const pattern = new RegExp(urlPattern);
    return targets.find(target => pattern.test(target.url ?? ''));
  }
  if (titlePattern) {
    const pattern = new RegExp(titlePattern);
    return targets.find(target => pattern.test(target.title ?? ''));
  }
  return targets.find(target => target.type === 'page') ?? targets[0];
}

export async function evaluateChromeExpression(options) {
  const expression = required(options.expression, 'expression');
  const listed = await listChromeTargets(options);
  const target = findChromeTarget(listed.targets, options);
  if (!target) throw new Error('no matching Chrome DevTools target found');
  if (!target.webSocketDebuggerUrl) {
    throw new Error('matching Chrome target has no webSocketDebuggerUrl');
  }

  const websocket = new WebSocket(target.webSocketDebuggerUrl);
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      websocket.close();
      reject(new Error('Chrome DevTools evaluation timed out'));
    }, Number(options.timeoutMs ?? 5000));

    websocket.once('open', () => {
      websocket.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true,
        },
      }));
    });
    websocket.once('message', data => {
      clearTimeout(timer);
      websocket.close();
      resolve(JSON.parse(data.toString()));
    });
    websocket.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });

  return {
    kind: 'chrome-eval',
    target: {
      id: target.id,
      title: target.title,
      url: target.url,
    },
    result: response.result?.result ?? null,
    exceptionDetails: response.result?.exceptionDetails ?? null,
  };
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function main(argv = process.argv.slice(2)) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      query: { type: 'string' },
      limit: { type: 'string', default: '100' },
      start: { type: 'string' },
      end: { type: 'string' },
      time: { type: 'string' },
      'base-url': { type: 'string' },
      token: { type: 'string' },
      expression: { type: 'string' },
      'target-id': { type: 'string' },
      'url-pattern': { type: 'string' },
      'title-pattern': { type: 'string' },
      'timeout-ms': { type: 'string', default: '5000' },
    },
  });

  const command = positionals[0];
  if (command === 'logql') {
    printJson(await queryLogql({
      baseUrl: values['base-url'] ?? process.env.LOKI_BASE_URL ?? process.env.LOGQL_BASE_URL,
      query: values.query,
      limit: values.limit,
      start: values.start,
      end: values.end,
      token: values.token ?? process.env.LOKI_TOKEN ?? process.env.LOGQL_TOKEN,
      timeoutMs: values['timeout-ms'],
    }));
  } else if (command === 'promql') {
    printJson(await queryPromql({
      baseUrl: values['base-url'] ?? process.env.PROMETHEUS_BASE_URL ?? process.env.PROMQL_BASE_URL,
      query: values.query,
      time: values.time,
      token: values.token ?? process.env.PROMETHEUS_TOKEN ?? process.env.PROMQL_TOKEN,
      timeoutMs: values['timeout-ms'],
    }));
  } else if (command === 'chrome-list') {
    printJson(await listChromeTargets({
      baseUrl: values['base-url'] ?? process.env.CHROME_DEVTOOLS_URL ?? 'http://127.0.0.1:9222',
      timeoutMs: values['timeout-ms'],
    }));
  } else if (command === 'chrome-eval') {
    printJson(await evaluateChromeExpression({
      baseUrl: values['base-url'] ?? process.env.CHROME_DEVTOOLS_URL ?? 'http://127.0.0.1:9222',
      expression: values.expression,
      targetId: values['target-id'],
      urlPattern: values['url-pattern'],
      titlePattern: values['title-pattern'],
      timeoutMs: values['timeout-ms'],
    }));
  } else {
    throw new Error(
      'Usage: observe.js <logql|promql|chrome-list|chrome-eval> [--query QUERY] [--base-url URL]'
    );
  }
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(error => {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  });
}
