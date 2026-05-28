#!/usr/bin/env bash

dark_factory_env_hook() {
  local root="$1"
  local kind="$2"
  local override_var="DARK_FACTORY_ENV_${kind^^}"
  local override="${!override_var:-}"

  if [ -n "$override" ]; then
    printf '%s\n' "$override"
    return 0
  fi

  local hook="$root/scripts/worktree-env-${kind}.sh"
  if [ -f "$hook" ]; then
    printf '%s\n' "$hook"
  fi
}

dark_factory_run_env_hook() {
  local root="$1"
  local kind="$2"
  local task="$3"
  local worktree="$4"
  local phase="$5"
  local env_dir="$root/.worktrees/env/$phase-$task"
  local hook

  hook="$(dark_factory_env_hook "$root" "$kind")"
  if [ -z "$hook" ]; then
    if [ "$kind" = "teardown" ]; then
      rm -rf "$env_dir"
    fi
    return 0
  fi

  if [ ! -f "$hook" ]; then
    echo "Error: environment $kind hook not found: $hook" >&2
    exit 1
  fi

  if [ ! -x "$hook" ]; then
    echo "Error: environment $kind hook is not executable: $hook" >&2
    exit 1
  fi

  if [ "$kind" = "setup" ]; then
    mkdir -p "$env_dir"
  fi

  local status=0
  DARK_FACTORY_ROOT="$root" \
  DARK_FACTORY_TASK="$task" \
  DARK_FACTORY_WORKTREE="$worktree" \
  DARK_FACTORY_ENV_DIR="$env_dir" \
  DARK_FACTORY_PHASE="$phase" \
    "$hook" "$task" "$worktree" "$env_dir" "$phase" || status=$?

  if [ "$kind" = "teardown" ]; then
    rm -rf "$env_dir"
  fi

  return "$status"
}
