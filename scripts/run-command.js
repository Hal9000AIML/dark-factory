#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    command: { type: 'string' },
    cwd: { type: 'string' },
    out: { type: 'string' },
    'timeout-sec': { type: 'string', default: '600' },
  },
});

if (!values.command) {
  console.error('Usage: run-command.js --command CMD [--cwd DIR] [--out FILE] [--timeout-sec N]');
  process.exit(2);
}

function normalizeWindowsCwd(cwd) {
  if (process.platform !== 'win32' || !cwd) return cwd;

  const wslMatch = cwd.match(/^\/mnt\/([a-zA-Z])(?:\/(.*))?$/);
  if (wslMatch) {
    const [, drive, rest = ''] = wslMatch;
    return `${drive.toUpperCase()}:\\${rest.replaceAll('/', '\\')}`;
  }

  const gitBashMatch = cwd.match(/^\/([a-zA-Z])(?:\/(.*))?$/);
  if (gitBashMatch) {
    const [, drive, rest = ''] = gitBashMatch;
    return `${drive.toUpperCase()}:\\${rest.replaceAll('/', '\\')}`;
  }

  return cwd;
}

const timeoutMs = Number(values['timeout-sec']) * 1000;
const cwd = normalizeWindowsCwd(values.cwd);
const useBash = process.platform === 'win32' && (
  /^\\\\/.test(cwd ?? '') ||
  /^bash(\s|$)/.test(values.command) ||
  /^\//.test(values.command)
);
const child = spawn(values.command, {
  cwd,
  shell: useBash ? 'bash.exe' : true,
  windowsHide: true,
});

const chunks = [];
let timedOut = false;

const timer = setTimeout(() => {
  timedOut = true;
  child.kill('SIGTERM');
  setTimeout(() => child.kill('SIGKILL'), 2000).unref();
}, timeoutMs);

for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', chunk => chunks.push(Buffer.from(chunk)));
}

child.on('error', error => {
  clearTimeout(timer);
  chunks.push(Buffer.from(`${error.stack ?? error.message}\n`));
  const output = Buffer.concat(chunks).toString('utf8');
  if (values.out) {
    writeFileSync(values.out, output);
  } else {
    process.stdout.write(output);
  }
  process.exit(1);
});

child.on('close', code => {
  clearTimeout(timer);
  const output = Buffer.concat(chunks).toString('utf8');
  if (values.out) {
    writeFileSync(values.out, output);
  } else {
    process.stdout.write(output);
  }
  process.exit(timedOut ? 124 : code ?? 1);
});
