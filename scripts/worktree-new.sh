#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: scripts/worktree-new.sh <task-name>" >&2
  exit 1
fi

TASK="$1"
ROOT="$(git rev-parse --show-toplevel)"
WORKTREE="$ROOT/.worktrees/$TASK"
source "$ROOT/scripts/worktree-env.sh"

if [ -d "$WORKTREE" ]; then
  echo "Error: worktree already exists at $WORKTREE" >&2
  exit 1
fi

# Create worktree on a new branch
git worktree add "$WORKTREE" -b "task/$TASK"

# Non-cone mode required — cone mode does not support negation patterns
# '/*' includes everything; '!holdout/' excludes the holdout directory
git -C "$WORKTREE" sparse-checkout init
git -C "$WORKTREE" sparse-checkout set --no-cone '/*' '!holdout/'

if ! dark_factory_run_env_hook "$ROOT" setup "$TASK" "$WORKTREE" agent; then
  git worktree remove "$WORKTREE" --force 2>/dev/null || true
  git branch -D "task/$TASK" 2>/dev/null || true
  exit 1
fi

echo "Worktree ready: $WORKTREE"
echo "Branch: task/$TASK"
