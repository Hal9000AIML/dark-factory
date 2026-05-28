#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateRepo, ALLOWED_SPEC_STATUSES } from './repo-validate.js';
import { parseSpecFrontmatter } from './spec-parse.js';

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listDirectories(path) {
  try {
    return readdirSync(path).filter(name => isDirectory(join(path, name)));
  } catch {
    return [];
  }
}

function lastTouchedDate(rootDir, path, warnings) {
  try {
    const output = execFileSync(
      'git',
      ['-C', rootDir, 'log', '-1', '--format=%cI', '--', path],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (output) return new Date(output);
  } catch {
    // Fall back for temporary non-git fixtures and untracked runtime paths.
  }
  warnings.push(`${path}: using filesystem mtime for staleness because git history was unavailable`);
  return statSync(path).mtime;
}

function ageDays(rootDir, path, now, warnings) {
  const touched = lastTouchedDate(rootDir, path, warnings);
  return Math.floor((now.getTime() - touched.getTime()) / 86400000);
}

function countByStatus(specs) {
  const counts = Object.fromEntries(Array.from(ALLOWED_SPEC_STATUSES).map(status => [status, 0]));
  for (const spec of specs) {
    const status = spec.frontmatter.status ?? 'unknown';
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

export function buildMaintenanceReport({ rootDir, now = new Date(), staleDays = 14 } = {}) {
  const validation = validateRepo(rootDir);
  const warnings = [...validation.warnings];
  const specs = listDirectories(join(rootDir, 'specs'))
    .map(name => {
      const path = join(rootDir, 'specs', name, 'spec.md');
      try {
        const content = readFileSync(path, 'utf8');
        return {
          name,
          path,
          frontmatter: parseSpecFrontmatter(content),
          age_days: ageDays(rootDir, path, now, warnings),
        };
      } catch {
        return {
          name,
          path,
          frontmatter: {},
          age_days: null,
        };
      }
    });

  const staleSpecs = specs
    .filter(spec => ['ready', 'dispatched', 'in_progress'].includes(spec.frontmatter.status))
    .filter(spec => spec.age_days !== null && spec.age_days >= staleDays)
    .map(spec => ({
      name: spec.name,
      status: spec.frontmatter.status,
      age_days: spec.age_days,
      issue: spec.frontmatter.issue ?? '',
    }));

  const readyWithoutIssue = specs
    .filter(spec => spec.frontmatter.status === 'ready')
    .filter(spec => !spec.frontmatter.issue)
    .map(spec => spec.name);

  const worktreeRoot = join(rootDir, '.worktrees');
  const worktrees = existsSync(worktreeRoot)
    ? listDirectories(worktreeRoot)
      .filter(name => name !== 'env')
      .map(name => ({
        name,
        path: join(worktreeRoot, name),
        age_days: ageDays(rootDir, join(worktreeRoot, name), now, warnings),
      }))
    : [];
  const staleWorktrees = worktrees.filter(worktree => worktree.age_days >= staleDays);

  const recommendations = [];
  if (!validation.valid) {
    recommendations.push('Fix repository invariant violations before dispatching or merging agent work.');
  }
  if (readyWithoutIssue.length > 0) {
    recommendations.push('Run spec dispatch or inspect ready specs that have not been assigned an issue.');
  }
  if (staleSpecs.length > 0) {
    recommendations.push(`Review specs idle for ${staleDays}+ days in ready/dispatched/in_progress states.`);
  }
  if (staleWorktrees.length > 0) {
    recommendations.push(`Remove stale .worktrees entries older than ${staleDays} days.`);
  }

  return {
    generated_at: now.toISOString(),
    stale_days: staleDays,
    repo_valid: validation.valid,
    errors: validation.errors,
    warnings,
    specs: {
      total: specs.length,
      by_status: countByStatus(specs),
      ready_without_issue: readyWithoutIssue,
      stale: staleSpecs,
    },
    worktrees: {
      total: worktrees.length,
      stale: staleWorktrees,
    },
    recommendations,
    has_findings: !validation.valid ||
      readyWithoutIssue.length > 0 ||
      staleSpecs.length > 0 ||
      staleWorktrees.length > 0,
  };
}

export function formatMaintenanceMarkdown(report) {
  const lines = [
    '# Dark Factory Maintenance Report',
    '',
    `Generated: ${report.generated_at}`,
    `Repository valid: ${report.repo_valid ? 'yes' : 'no'}`,
    `Stale threshold: ${report.stale_days} days`,
    '',
    '## Specs',
    '',
    `Total: ${report.specs.total}`,
    '',
  ];

  for (const [status, count] of Object.entries(report.specs.by_status)) {
    lines.push(`- ${status}: ${count}`);
  }

  lines.push('', '## Findings', '');
  if (!report.has_findings) {
    lines.push('No maintenance findings.');
  } else {
    for (const error of report.errors) lines.push(`- Invariant: ${error}`);
    for (const name of report.specs.ready_without_issue) {
      lines.push(`- Ready spec without issue: ${name}`);
    }
    for (const spec of report.specs.stale) {
      lines.push(`- Stale spec: ${spec.name} (${spec.status}, ${spec.age_days} days)`);
    }
    for (const worktree of report.worktrees.stale) {
      lines.push(`- Stale worktree: ${worktree.name} (${worktree.age_days} days)`);
    }
  }

  lines.push('', '## Warnings', '');
  if (report.warnings.length === 0) {
    lines.push('No warnings.');
  } else {
    for (const warning of report.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  lines.push('', '## Recommendations', '');
  if (report.recommendations.length === 0) {
    lines.push('No action required.');
  } else {
    for (const recommendation of report.recommendations) {
      lines.push(`- ${recommendation}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function printReport(report, format) {
  if (format === 'markdown') {
    process.stdout.write(formatMaintenanceMarkdown(report));
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      format: { type: 'string', default: 'json' },
      'stale-days': { type: 'string', default: '14' },
      'fail-on-findings': { type: 'boolean', default: false },
    },
  });

  const report = buildMaintenanceReport({
    rootDir: values.root ? resolve(values.root) : join(__dirname, '..'),
    staleDays: Number(values['stale-days']),
  });
  printReport(report, values.format);
  process.exit(values['fail-on-findings'] && report.has_findings ? 1 : 0);
}
