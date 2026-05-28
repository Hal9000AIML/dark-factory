#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const task = process.argv[2] ?? 'smoke-tests';

function run(command, args, options = {}) {
  const env = { ...process.env, ...options.env };
  const pathValue = env.PATH ?? env.Path ?? env.path;
  if (pathValue) {
    env.PATH = pathValue;
    env.Path = pathValue;
  }

  const result = spawnSync(command, args, {
    cwd: root,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env,
    windowsHide: true,
  });

  if (result.status !== 0) {
    const message = options.capture
      ? `${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`
      : `${command} ${args.join(' ')} failed`;
    throw new Error(message.trim());
  }

  return result.stdout?.trim() ?? '';
}

const rootResult = spawnSync('git', ['rev-parse', '--show-toplevel'], {
  encoding: 'utf8',
  windowsHide: true,
});

if (rootResult.status !== 0) {
  console.error('Error: smoke must run inside a git repository');
  process.exit(1);
}

const root = rootResult.stdout.trim();
const worktreeDir = path.join(root, '.worktrees', task);
const resultsFile = path.join(root, '.worktrees', `results-${task}.json`);
const transientFiles = [
  resultsFile,
  path.join(root, '.worktrees', `traditional-${task}.json`),
  path.join(root, '.worktrees', `llm-${task}.json`),
];

let worktreeCreated = false;

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

try {
  run('bash', ['scripts/worktree-new.sh', task], { capture: true });
  worktreeCreated = true;

  const holdoutPath = path.join(worktreeDir, 'holdout');
  if (existsSync(holdoutPath)) {
    throw new Error(`holdout/ is visible in agent worktree: ${holdoutPath}`);
  }

  run('bash', [
    '-lc',
    `TEST_CMD='node holdout/smoke-tests/tests/run.js' bash scripts/evaluate.sh ${shellQuote(task)}`,
  ], { capture: true });

  const results = JSON.parse(readFileSync(resultsFile, 'utf8'));
  if (!results.merge_eligible) {
    throw new Error(`smoke evaluation was not merge eligible: ${JSON.stringify(results)}`);
  }

  console.log(JSON.stringify({
    task,
    holdout_visible_in_agent_worktree: false,
    result: results,
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (worktreeCreated) {
    spawnSync('bash', ['scripts/worktree-teardown.sh', task], {
      cwd: root,
      stdio: process.exitCode ? 'inherit' : 'ignore',
      windowsHide: true,
    });
  }

  if (!process.exitCode) {
    for (const file of transientFiles) {
      rmSync(file, { force: true });
    }
  }
}
