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

const timeoutMs = Number(values['timeout-sec']) * 1000;
const child = spawn(values.command, {
  cwd: values.cwd,
  shell: process.platform === 'win32' ? 'bash.exe' : true,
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
