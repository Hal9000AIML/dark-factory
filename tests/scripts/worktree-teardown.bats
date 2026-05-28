#!/usr/bin/env bats

setup() {
  TEST_REPO=$(mktemp -d)
  git init "$TEST_REPO"
  git -C "$TEST_REPO" config user.email "test@test.com"
  git -C "$TEST_REPO" config user.name "Test"
  git -C "$TEST_REPO" commit --allow-empty -m "initial"
  mkdir -p "$TEST_REPO/holdout/feature-a"
  echo "secret" > "$TEST_REPO/holdout/feature-a/scenarios.md"
  mkdir -p "$TEST_REPO/specs"
  echo "spec" > "$TEST_REPO/specs/README.md"
  git -C "$TEST_REPO" add .
  git -C "$TEST_REPO" commit -m "add structure"
  mkdir -p "$TEST_REPO/scripts"
  cp "$BATS_TEST_DIRNAME/../../scripts/worktree-new.sh" "$TEST_REPO/scripts/"
  cp "$BATS_TEST_DIRNAME/../../scripts/worktree-teardown.sh" "$TEST_REPO/scripts/"
  cp "$BATS_TEST_DIRNAME/../../scripts/worktree-env.sh" "$TEST_REPO/scripts/"
  chmod +x "$TEST_REPO/scripts/worktree-new.sh"
  chmod +x "$TEST_REPO/scripts/worktree-teardown.sh"
  cd "$TEST_REPO"
  TEST_ROOT=$(git rev-parse --show-toplevel)
  bash scripts/worktree-new.sh test-task
}

teardown() {
  cd /
  rm -rf "$TEST_REPO"
}

@test "removes worktree directory" {
  bash scripts/worktree-teardown.sh test-task
  [ ! -d ".worktrees/test-task" ]
}

@test "removes task branch" {
  bash scripts/worktree-teardown.sh test-task
  run git branch --list "task/test-task"
  [ -z "$output" ]
}

@test "runs optional environment teardown hook for agent worktree" {
  cat > scripts/worktree-env-teardown.sh << 'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s|%s|%s|%s\n' "$1" "$2" "$3" "$4" > "$DARK_FACTORY_ROOT/teardown.log"
rm -rf "$DARK_FACTORY_ENV_DIR"
EOF
  chmod +x scripts/worktree-env-teardown.sh
  mkdir -p .worktrees/env/agent-test-task

  bash scripts/worktree-teardown.sh test-task

  [ -f teardown.log ]
  grep -q "test-task|$TEST_ROOT/.worktrees/test-task|$TEST_ROOT/.worktrees/env/agent-test-task|agent" teardown.log
  [ ! -d ".worktrees/env/agent-test-task" ]
}

@test "removes environment directory even without teardown hook" {
  mkdir -p .worktrees/env/agent-test-task
  touch .worktrees/env/agent-test-task/ready

  bash scripts/worktree-teardown.sh test-task

  [ ! -d ".worktrees/env/agent-test-task" ]
}

@test "fails without task name argument" {
  run bash scripts/worktree-teardown.sh
  [ "$status" -ne 0 ]
}

@test "fails if worktree does not exist" {
  run bash scripts/worktree-teardown.sh nonexistent-task
  [ "$status" -ne 0 ]
}
