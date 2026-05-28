#!/usr/bin/env node
// scripts/spec-dispatch.js
// Run by CI: finds ready specs, creates GitHub Issues, writes back dispatched status.
// Requires: GH_TOKEN env var, gh CLI installed.
import { findReadySpecs, updateSpecFrontmatter } from './spec-parse.js';
import { validateRepo } from './repo-validate.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const specsDir = join(__dirname, '..', 'specs');

const validation = validateRepo(join(__dirname, '..'));
if (!validation.valid) {
  console.error('FAIL: repository invariant violations found before dispatch');
  for (const error of validation.errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

const specs = findReadySpecs(specsDir);
console.log(`Found ${specs.length} ready spec(s)`);

function runGh(args) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`gh ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

for (const spec of specs) {
  const content = readFileSync(spec.path, 'utf8');
  const taskName = spec.name;
  if (!/^[a-z0-9-]+$/.test(taskName)) {
    throw new Error(`invalid task name for dispatch: ${taskName}`);
  }

  const issueBody = [
    `## Spec ready for implementation: \`${taskName}\``,
    ``,
    `**Spec file:** \`specs/${taskName}/spec.md\``,
    ``,
    `To start work:`,
    `\`\`\`bash`,
    `scripts/worktree-new.sh ${taskName}`,
    `# Open Claude Code in .worktrees/${taskName}`,
    `# Use this issue number in your PR: Closes #<N>`,
    `\`\`\``,
    ``,
    `---`,
    ``,
    content,
  ].join('\n');

  // Write body to a temp file — avoids all shell quoting issues with URLs/special chars
  const tmpFile = join(tmpdir(), `spec-issue-${taskName}.md`);
  writeFileSync(tmpFile, issueBody);

  const title = `Implement: ${taskName}`;
  const existingIssue = runGh([
    'issue',
    'list',
    '--state',
    'open',
    '--search',
    `${title} in:title`,
    '--json',
    'url',
    '--jq',
    '.[0].url',
  ]);
  const issueUrl = existingIssue && existingIssue !== 'null'
    ? existingIssue
    : runGh(['issue', 'create', '--title', title, '--body-file', tmpFile])
      .split('\n')
      .at(-1)
      .trim();

  console.log(`${existingIssue ? 'Using existing issue' : 'Created issue'}: ${issueUrl}`);

  const updated = updateSpecFrontmatter(content, {
    status: 'dispatched',
    issue: `"${issueUrl}"`,
  });
  writeFileSync(spec.path, updated);
  console.log(`Updated spec: ${spec.path}`);
}

if (specs.length === 0) {
  console.log('Nothing to dispatch.');
}
