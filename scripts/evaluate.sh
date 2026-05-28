#!/usr/bin/env bash
set -euo pipefail

# Usage: scripts/evaluate.sh <task-name> [--llm]
#
# Environment variables:
#   EVAL_THRESHOLD  — pass rate 0-100, default 90
#   EVAL_TIMEOUT_SEC — traditional test timeout in seconds, default 600
#   TEST_CMD        — test runner command, default: npm test
#                     Runs from inside the evaluation worktree root
#   LLM_API_KEY     — required only with --llm
#   LLM_MODEL       — LLM model override

if [ $# -lt 1 ]; then
  echo "Usage: scripts/evaluate.sh <task-name> [--llm]" >&2
  exit 1
fi

TASK="$1"
LLM_EVAL=false
[[ "${2:-}" == "--llm" ]] && LLM_EVAL=true

THRESHOLD="${EVAL_THRESHOLD:-90}"
TIMEOUT_SEC="${EVAL_TIMEOUT_SEC:-600}"
ROOT="$(git rev-parse --show-toplevel)"
EVAL_WORKTREE="$ROOT/.worktrees/eval-$TASK"
RESULTS="$ROOT/.worktrees/results-$TASK.json"
TRADITIONAL_JSON="$ROOT/.worktrees/traditional-$TASK.json"
LLM_JSON="$ROOT/.worktrees/llm-$TASK.json"
source "$ROOT/scripts/worktree-env.sh"

if ! git show-ref --verify --quiet "refs/heads/task/$TASK"; then
  echo "Error: task/$TASK branch not found. Run scripts/worktree-new.sh $TASK before evaluating." >&2
  exit 1
fi

mkdir -p "$ROOT/.worktrees"

if [ -z "${NODE_BIN:-}" ]; then
  if command -v node >/dev/null 2>&1; then
    NODE_BIN="node"
  elif command -v node.exe >/dev/null 2>&1; then
    NODE_BIN="node.exe"
  else
    echo "Error: node is required but was not found on PATH" >&2
    exit 1
  fi
fi

node_path() {
  case "$NODE_BIN" in
    *node.exe)
      if command -v wslpath >/dev/null 2>&1; then
        wslpath -w "$1"
      elif command -v cygpath >/dev/null 2>&1; then
        cygpath -w "$1"
      else
        printf '%s\n' "$1"
      fi
      ;;
    *)
      printf '%s\n' "$1"
      ;;
  esac
}

# Full-checkout evaluation worktree on the agent's branch — holdout/ is present
# Use --detach so we can check out the same commit as the agent worktree (which
# already has task/$TASK checked out) without git refusing a double checkout.
git worktree add --detach "$EVAL_WORKTREE" "task/$TASK"

cleanup() {
  if ! dark_factory_run_env_hook "$ROOT" teardown "$TASK" "$EVAL_WORKTREE" eval; then
    echo "Warning: environment teardown hook failed for eval-$TASK" >&2
  fi
  git worktree remove "$EVAL_WORKTREE" --force 2>/dev/null || true
}
trap cleanup EXIT

dark_factory_run_env_hook "$ROOT" setup "$TASK" "$EVAL_WORKTREE" eval

# Layer 1: traditional tests (always runs)
# TEST_CMD must output JSON: { "passed": N, "failed": N }
TEST_CMD_BIN="${TEST_CMD:-npm test}"

TEST_STATUS=0
"$NODE_BIN" "$(node_path "$ROOT/scripts/run-command.js")" \
  --command "$TEST_CMD_BIN" \
  --cwd "$(node_path "$EVAL_WORKTREE")" \
  --out "$(node_path "$TRADITIONAL_JSON")" \
  --timeout-sec "$TIMEOUT_SEC" || TEST_STATUS=$?

if [ "$TEST_STATUS" -eq 124 ] || [ "$TEST_STATUS" -eq 137 ]; then
  echo "Warning: TEST_CMD timed out after ${TIMEOUT_SEC}s — treating as total failure" >&2
  printf '%s\n' "{\"passed\":0,\"failed\":1,\"error\":\"timeout\",\"timeout_sec\":$TIMEOUT_SEC}" > "$TRADITIONAL_JSON"
fi

# Validate TEST_OUTPUT is parseable JSON; fall back to failure shape
if ! "$NODE_BIN" -e "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))" "$(node_path "$TRADITIONAL_JSON")" 2>/dev/null; then
  echo "Warning: TEST_CMD did not produce valid JSON — treating as total failure" >&2
  printf '%s\n' '{"passed":0,"failed":1}' > "$TRADITIONAL_JSON"
fi

# Layer 2: LLM evaluation (compute-gated)
if [ "$LLM_EVAL" = true ]; then
  bash "$ROOT/scripts/evaluate-llm.sh" "$TASK" "$EVAL_WORKTREE" > "$LLM_JSON"
else
  printf '%s\n' '{}' > "$LLM_JSON"
fi

# Merge results and write structured output
"$NODE_BIN" "$(node_path "$ROOT/scripts/evaluate-merge.js")" \
  --task "$TASK" \
  --traditional-file "$(node_path "$TRADITIONAL_JSON")" \
  --llm-file "$(node_path "$LLM_JSON")" \
  --threshold "$THRESHOLD" \
  --out "$(node_path "$RESULTS")"

echo "Results: $RESULTS"
cat "$RESULTS"

# Exit code drives CI merge gate
"$NODE_BIN" -e "
const r = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
process.exit(r.merge_eligible ? 0 : 1);
" "$(node_path "$RESULTS")"
