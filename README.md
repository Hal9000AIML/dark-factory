# dark-factory

> *"A pipeline where no human writes code, no human reviews code, and no human manually tests code. Humans write specs and acceptance criteria. That's it."*

A toolkit for building software with fully autonomous coding agents. Inspired by the [Dark Factory Pattern](https://hackernoon.com/the-dark-factory-pattern-moving-from-ai-assisted-to-fully-autonomous-coding) and [OpenAI's harness engineering](https://openai.com/index/harness-engineering/).

---

## What this is

Most teams plateau at **Level 2** — AI writes code, humans review everything. Getting to **Level 3.5+** requires rethinking the quality architecture, not just the tooling.

This repo is the infrastructure layer that makes autonomous coding trustworthy:

| Level | Description |
|-------|-------------|
| 1 | AI assists; humans do everything else |
| 2 | AI writes functions/files; humans review all changes |
| 3 | AI generates from specs; holdout scenarios gate quality |
| **3.5** | **Auto-merge on select services** ← this toolkit targets here |
| 4 | Full dark factory — specs in, tested merged code out |

---

## The critical insight: train/test separation

A generating agent that can see its own acceptance criteria will optimize for passing them — not for satisfying the intent. The wall between **code generation** and **validation** is what makes autonomous merge trustworthy.

```
Humans write specs + holdout criteria
        ↓
Generating agent works in sparse-checkout worktree
  (holdout/ does not exist on disk)
        ↓
Independent evaluation runs holdout against generated code
        ↓
Auto-merge if metrics exceed threshold
```

The agent never sees `holdout/`. Not by convention — by the filesystem.

---

## What's included

### Scripts

| Script | Purpose |
|--------|---------|
| `scripts/worktree-new.sh` | Provision a sparse-checkout agent worktree (excludes `holdout/`) |
| `scripts/worktree-teardown.sh` | Remove worktree + branch |
| `scripts/worktree-env.sh` | Shared optional setup/teardown hook runner for per-worktree environments |
| `scripts/smoke.js` | Run the built-in holdout isolation + evaluation smoke workflow |
| `scripts/evaluate.sh` | Hybrid evaluation runner (traditional tests always, LLM gated) |
| `scripts/evaluate-llm.sh` | Provider-agnostic LLM evaluation layer |
| `scripts/evaluate-merge.js` | Aggregate results → structured JSON |
| `scripts/format-results.js` | Convert common test output into `{ "passed": N, "failed": N }` |
| `scripts/maintenance-report.js` | Report stale specs, stale worktrees, and repository invariant drift |
| `scripts/observe.js` | Query LogQL, PromQL, and Chrome DevTools from agent workflows |
| `scripts/validate-repo.js` | Enforce spec/holdout repository invariants locally and in CI |
| `scripts/spec-new.sh` | Scaffold a new spec with validated name and correct frontmatter |
| `scripts/spec-parse.js` | Parse/update spec frontmatter, find specs ready for dispatch |
| `scripts/spec-dispatch.js` | CI runner — creates GitHub Issues for ready specs, writes back status |

### CI Workflows

| Workflow | Trigger | Purpose |
|----------|---------|---------|
| `repo-invariants.yml` | PRs + push to main | Validates `specs/` + `holdout/` repository invariants |
| `holdout-integrity.yml` | PR to main from `task/*` | Fails if agent modified `holdout/` |
| `holdout-evaluation.yml` | PR to main from `task/*` | Gates merge on ≥90% traditional test pass rate |
| `auto-merge.yml` | Evaluation passes | Arms `gh pr merge --auto --squash` on task PRs |
| `spec-dispatch.yml` | Push to `specs/**` | Creates GitHub Issue when spec status is `ready` |
| `llm-evaluation.yml` | Nightly + manual | LLM qualitative check, opens issue on failure |
| `toolkit-tests.yml` | PRs + push to main | Runs repository validation, Node tests, and Bats shell tests |
| `maintenance.yml` | Weekly + manual | Runs recurring maintenance checks and opens/comments on an issue when findings exist |

### Directory structure

```
holdout/          ← acceptance criteria — NEVER visible to generating agents
  <feature>/
    scenarios.md  ← LLM evaluation criteria (natural language)
    tests/        ← traditional executable test suite
specs/            ← feature specs — fully visible to generating agents
  <feature>/
    spec.md       ← intent, requirements, visible acceptance criteria
                     frontmatter: holdout, status, issue
scripts/          ← evaluation + spec infrastructure
tests/scripts/    ← tests for the infrastructure itself
.github/
  workflows/      ← CI enforcement
```

---

## Adopting this toolkit

### As a GitHub template

```bash
gh repo create myproject --template michaellaws/dark-factory --public
```

### Manually

Copy `scripts/`, `.github/workflows/`, `holdout/`, `specs/` into your project. Add `.worktrees/` to `.gitignore`.

### Host requirements

Local development and CI require:

- Node.js 20+
- Git with worktree and sparse-checkout support
- Bash for the shell entrypoints and Bats tests
- GitHub CLI (`gh`) for spec dispatch and auto-merge workflows
- `curl` for optional LLM evaluation

The LLM evaluator does not require `jq`; it uses Node for JSON construction and parsing. `npm run check` runs on Ubuntu, macOS, and Windows GitHub runners through `toolkit-tests.yml`.

Useful local commands:

```bash
npm run test:fast   # repository validation + Node tests
npm run test:bats   # shell/worktree integration tests with Bats plan verification
npm run smoke       # end-to-end holdout isolation + evaluation smoke test
npm run check       # full local gate
```

### Configuration

Set `vars.TEST_CMD` as a GitHub repository variable pointing to your test runner:

```bash
gh variable set TEST_CMD --body "node holdout/<feature>/tests/run.js"
```

`TEST_CMD` runs from inside the evaluation worktree (a full checkout including `holdout/`). Commands in `PATH` work, and paths relative to the repo root work. The runner must output JSON: `{ "passed": N, "failed": N }`.

```bash
# Example: minimal always-passing runner (holdout/smoke-tests/tests/run.js)
echo '{"passed":1,"failed":0}'

# Example: wrapping an existing test suite
node --test 2>&1 | node scripts/format-results.js
```

### Repository validation

Validate spec/holdout invariants locally before pushing:

```bash
npm run check
```

This enforces the documented cross-reference rules mechanically:
- every `specs/<feature>/spec.md` has required frontmatter
- non-`draft` specs point at a real `holdout/<feature>/`
- every `holdout/<feature>/` has `scenarios.md` or `tests/`
- every holdout directory is referenced by exactly one spec

CI runs the same validator via `repo-invariants.yml` on PRs and pushes to `main`.

### Ephemeral per-worktree environments

`worktree-new.sh`, `worktree-teardown.sh`, and `evaluate.sh` support optional hooks for task-local environment setup. This lets a host project create throwaway databases, ports, containers, temp directories, credentials, or dependency caches per worktree without exposing holdout criteria to the generating agent.

Default hook names:

```bash
scripts/worktree-env-setup.sh
scripts/worktree-env-teardown.sh
```

Override paths with:

```bash
DARK_FACTORY_ENV_SETUP=/absolute/path/to/setup.sh
DARK_FACTORY_ENV_TEARDOWN=/absolute/path/to/teardown.sh
```

Hooks must be executable. They receive both argv and environment variables:

```bash
scripts/worktree-env-setup.sh <task> <worktree> <env-dir> <phase>
```

Environment variables:
- `DARK_FACTORY_ROOT` — repository root
- `DARK_FACTORY_TASK` — task name
- `DARK_FACTORY_WORKTREE` — worktree path
- `DARK_FACTORY_ENV_DIR` — private env directory under `.worktrees/env/`
- `DARK_FACTORY_PHASE` — `agent` for `worktree-new`/`worktree-teardown`, `eval` for `evaluate.sh`

Example setup hook:

```bash
#!/usr/bin/env bash
set -euo pipefail
mkdir -p "$DARK_FACTORY_ENV_DIR"
printf 'PORT=%s\n' "3${RANDOM:0:3}" > "$DARK_FACTORY_ENV_DIR/env"
```

Example teardown hook:

```bash
#!/usr/bin/env bash
set -euo pipefail
rm -rf "$DARK_FACTORY_ENV_DIR"
```

### Auto-merge (Step 3)

Enable GitHub's native auto-merge so evaluation-passing PRs merge without human intervention:

1. **Repo settings → General → Pull Requests → Allow auto-merge** — must be checked. This is separate from branch protection and is required for `gh pr merge --auto` to work.

2. **Branch protection on `main`** — add required status checks:
   - `Verify holdout/ not modified by agent` (from `holdout-integrity.yml`)
   - `Run holdout test suite` (from `holdout-evaluation.yml`)

   Auto-merge only fires when ALL required checks pass. Without branch protection, the merge gate has no teeth.

> **Note:** `auto-merge.yml` always runs the version on `main`, not the PR branch. This is intentional — a task branch cannot modify its own merge gate. Changes to `auto-merge.yml` must land on `main` before they take effect.

### LLM evaluation (optional)

Set `LLM_API_KEY` as a repository secret. Override model with `LLM_MODEL` env var (default: `claude-haiku-4-5-20251001`). To use a different provider, set `LLM_BASE_URL` to any OpenAI-compatible endpoint.

Set `LLM_CONTEXT_DIRS` to control which implementation directories are sent to the LLM evaluator. It defaults to `src .` and excludes `.git/`, `.worktrees/`, `node_modules/`, and `holdout/`.

Set `LLM_TIMEOUT_SEC` to cap the provider request duration (default: 120 seconds). The evaluator retries transient curl failures twice.

### Agent-accessible observability

`scripts/observe.js` gives agents a stable JSON interface for the common runtime inspection surfaces they need during autonomous work.

LogQL:

```bash
LOKI_BASE_URL=https://loki.example.com \
LOKI_TOKEN=<token> \
node scripts/observe.js logql --query '{app="api"} |= "error"' --limit 50
```

PromQL:

```bash
PROMETHEUS_BASE_URL=https://prometheus.example.com \
PROMETHEUS_TOKEN=<token> \
node scripts/observe.js promql --query 'up == 0'
```

Use `--timeout-ms` to bound LogQL, PromQL, Chrome target listing, and Chrome evaluation requests.

Chrome DevTools target discovery:

```bash
CHROME_DEVTOOLS_URL=http://127.0.0.1:9222 \
node scripts/observe.js chrome-list
```

Chrome Runtime evaluation:

```bash
node scripts/observe.js chrome-eval \
  --base-url http://127.0.0.1:9222 \
  --url-pattern localhost:3000 \
  --expression 'document.title'
```

The script outputs normalized JSON only, making it safe for agents and CI steps to consume.

### Recurring maintenance

`scripts/maintenance-report.js` scans for invariant drift, ready specs that have not been dispatched, stale active specs, and stale worktrees.

```bash
npm run maintenance
node scripts/maintenance-report.js --format json --stale-days 14
```

The weekly `maintenance.yml` workflow runs `npm run check`, generates a maintenance report, and opens or comments on a `maintenance` issue when findings exist.

---

## Workflow

### For every agent task

```bash
# 0. Create a spec (visible to agents; status starts as draft)
scripts/spec-new.sh <task-name>
# Edit specs/<task-name>/spec.md, set status: ready, push
# → spec-dispatch.yml creates a GitHub Issue automatically

# 1. Human kicks off agent (intentional gate — guards prompt injection)
#    Agent reads the Issue, sets status: in_progress, provisions worktree:
scripts/worktree-new.sh <task-name>   # holdout/ excluded from agent view

# 2. Agent works in .worktrees/<task-name> — opens PR from task/<task-name>
#    Agent sets status: complete and adds Closes #<issue> to PR body

# 3. CI gates the PR automatically
#    holdout-integrity.yml  → agent didn't touch holdout/
#    holdout-evaluation.yml → tests pass at ≥90%

# 4. Auto-merge fires (no human action required)
#    auto-merge.yml arms GitHub native auto-merge when evaluation passes.
#    The PR merges once all required branch protection checks clear.
#    If the PR shows "Auto-merge enabled" but remains open, there is a
#    merge conflict — rebase the task branch onto main and push to re-trigger.

# 5. Teardown
scripts/worktree-teardown.sh <task-name>
```

### Adding acceptance criteria for a new feature

```bash
# 1. Write the spec (visible to agents)
mkdir -p specs/my-feature
cat > specs/my-feature/spec.md << 'EOF'
---
holdout: my-feature
status: draft
issue: ""
---
# My Feature
## Intent
...
EOF

# 2. Write holdout criteria (never visible to agents)
mkdir -p holdout/my-feature/tests
cat > holdout/my-feature/scenarios.md << 'EOF'
---
feature: my-feature
threshold: 90
---
## Scenario: <name>
<Natural language description of what must be true.>
EOF
```

---

## Principles

This toolkit embodies two axes from `agent-first-engineering`:

**Operate (how agents behave):** Default state is execution. Corrections are cheap; waiting is expensive. Escalate only when genuine human judgment is required.

**Build (how environments are designed):** Repository is the agent's world. Mechanical enforcement over human convention. Validation isolated from generation. Entropy managed continuously.

---

## Status

This is a living toolkit. As the dark factory pattern evolves — spec infrastructure, auto-merge pipelines, mechanical enforcement, observability — new capabilities will land here.

Current: **Step 6 of 6** — Recurring maintenance agents complete.

Roadmap:
- [x] Spec infrastructure (YAML frontmatter pipeline, spec-to-task orchestrator)
- [x] Auto-merge pipeline (metrics-based merge gates)
- [x] Mechanical enforcement layer (repo invariants for specs/holdout + CI gating)
- [x] Ephemeral per-worktree environments
- [x] Agent-accessible observability (LogQL, PromQL, Chrome DevTools)
- [x] Recurring maintenance agents (entropy management)
