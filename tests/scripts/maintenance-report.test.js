import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  buildMaintenanceReport,
  formatMaintenanceMarkdown,
} from '../../scripts/maintenance-report.js';

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'dark-factory-maintenance-'));
  mkdirSync(join(root, 'specs'), { recursive: true });
  mkdirSync(join(root, 'holdout'), { recursive: true });
  return root;
}

function writeSpec(root, name, { status = 'draft', issue = '""' } = {}) {
  mkdirSync(join(root, 'specs', name), { recursive: true });
  writeFileSync(join(root, 'specs', name, 'spec.md'), [
    '---',
    `holdout: ${name}`,
    `status: ${status}`,
    `issue: ${issue}`,
    '---',
    '',
    `# ${name}`,
  ].join('\n'));
}

function writeHoldout(root, name) {
  mkdirSync(join(root, 'holdout', name, 'tests'), { recursive: true });
  writeFileSync(join(root, 'holdout', name, 'tests', 'run.js'), 'console.log("{}")\n');
}

function touchOld(path, now, days) {
  const date = new Date(now.getTime() - days * 86400000);
  utimesSync(path, date, date);
}

test('reports no findings for valid draft-only repo', () => {
  const root = makeRepo();
  writeSpec(root, 'feature-a');

  const report = buildMaintenanceReport({
    rootDir: root,
    now: new Date('2026-05-28T00:00:00Z'),
  });

  assert.equal(report.repo_valid, true);
  assert.equal(report.has_findings, false);
  assert.equal(report.specs.by_status.draft, 1);
});

test('reports ready specs without issue and stale active specs', () => {
  const root = makeRepo();
  const now = new Date('2026-05-28T00:00:00Z');
  writeSpec(root, 'feature-a', { status: 'ready' });
  writeHoldout(root, 'feature-a');
  touchOld(join(root, 'specs', 'feature-a', 'spec.md'), now, 20);

  const report = buildMaintenanceReport({
    rootDir: root,
    now,
    staleDays: 14,
  });

  assert.equal(report.has_findings, true);
  assert.deepEqual(report.specs.ready_without_issue, ['feature-a']);
  assert.equal(report.specs.stale[0].name, 'feature-a');
  assert.match(formatMaintenanceMarkdown(report), /Stale spec: feature-a/);
});

test('reports stale worktrees', () => {
  const root = makeRepo();
  const now = new Date('2026-05-28T00:00:00Z');
  writeSpec(root, 'feature-a');
  mkdirSync(join(root, '.worktrees', 'feature-a'), { recursive: true });
  touchOld(join(root, '.worktrees', 'feature-a'), now, 30);

  const report = buildMaintenanceReport({
    rootDir: root,
    now,
    staleDays: 14,
  });

  assert.equal(report.has_findings, true);
  assert.equal(report.worktrees.stale[0].name, 'feature-a');
});
