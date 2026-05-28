#!/usr/bin/env bash
set -euo pipefail

# Usage: scripts/evaluate-llm.sh <task-name> <eval-worktree-path>
#
# Environment variables:
#   LLM_API_KEY    — required
#   LLM_BASE_URL   — default: https://api.anthropic.com/v1/messages
#   LLM_MODEL      — default: claude-haiku-4-5-20251001
#   LLM_CONTEXT_DIRS — space-separated implementation dirs, default: src .
#   LLM_TIMEOUT_SEC — provider request timeout, default: 120
#
# Output: JSON { "passed": N, "failed": N, "verdicts": [...] }
# If no scenarios.md found, outputs {} and exits 0 (no LLM gate applied)

if [ $# -lt 2 ]; then
  echo "Usage: scripts/evaluate-llm.sh <task-name> <eval-worktree-path>" >&2
  exit 1
fi

TASK="$1"
EVAL_WORKTREE="$2"
SCENARIOS="$EVAL_WORKTREE/holdout/$TASK/scenarios.md"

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

# No scenarios file — return empty result, no LLM gate applied
if [ ! -f "$SCENARIOS" ]; then
  echo "{}"
  exit 0
fi

if [ -z "${LLM_API_KEY:-}" ]; then
  echo "Error: LLM_API_KEY is not set" >&2
  exit 1
fi

SCENARIOS_CONTENT=$(cat "$SCENARIOS")

# Gather implementation context: up to 20KB of source files
IMPL_FILES=""
read -ra CONTEXT_DIRS <<< "${LLM_CONTEXT_DIRS:-src .}"
for dir in "${CONTEXT_DIRS[@]}"; do
  CONTEXT_PATH="$EVAL_WORKTREE/$dir"
  if [ ! -d "$CONTEXT_PATH" ]; then
    continue
  fi
  FOUND=$(find "$CONTEXT_PATH" \
    \( -name "*.ts" -o -name "*.js" -o -name "*.py" -o -name "*.go" -o -name "*.rs" \) \
    ! -path "*/node_modules/*" \
    ! -path "*/.git/*" \
    ! -path "*/.worktrees/*" \
    ! -path "*/holdout/*" \
    -size -64k \
    2>/dev/null | head -20)
  if [ -n "$FOUND" ]; then
    IMPL_FILES="$IMPL_FILES"$'\n'"$FOUND"
  fi
done
IMPL_FILES=$(printf '%s\n' "$IMPL_FILES" | sed '/^$/d' | awk '!seen[$0]++' | head -20)

IMPL_CONTEXT=""
if [ -n "$IMPL_FILES" ]; then
  IMPL_CONTEXT=$(echo "$IMPL_FILES" | xargs head -c 20000 2>/dev/null || true)
fi

PROMPT="You are an acceptance criteria evaluator for software.

Evaluate whether the implementation satisfies each scenario below.
Output ONLY valid JSON — no other text, no markdown fences:

{
  \"passed\": <integer count of passed scenarios>,
  \"failed\": <integer count of failed scenarios>,
  \"verdicts\": [
    { \"scenario\": \"<scenario name>\", \"passed\": true, \"reason\": \"<one sentence>\" }
  ]
}

SCENARIOS:
$SCENARIOS_CONTENT

IMPLEMENTATION:
${IMPL_CONTEXT:-No source files found in configured context dirs.}"

JSON_PAYLOAD=$("$NODE_BIN" -e "
const prompt = process.argv[1];
process.stdout.write(JSON.stringify({
  model: process.env.LLM_MODEL || 'claude-haiku-4-5-20251001',
  max_tokens: 1024,
  messages: [{ role: 'user', content: prompt }],
}));
" "$PROMPT")

RESPONSE=$(curl -sf \
  --connect-timeout 10 \
  --max-time "${LLM_TIMEOUT_SEC:-120}" \
  --retry 2 \
  --retry-delay 1 \
  "${LLM_BASE_URL:-https://api.anthropic.com/v1/messages}" \
  -H "x-api-key: ${LLM_API_KEY}" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d "$JSON_PAYLOAD")

# Extract and validate LLM response
LLM_TEXT=$(printf '%s' "$RESPONSE" | "$NODE_BIN" -e "
let input = '';
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  try {
    const parsed = JSON.parse(input);
    process.stdout.write(parsed.content?.[0]?.text || '');
  } catch {
    process.exit(1);
  }
});
" 2>/dev/null || echo "")

# Validate output is parseable JSON before returning
if ! "$NODE_BIN" -e "JSON.parse(process.argv[1])" -- "$LLM_TEXT" 2>/dev/null; then
  echo "Warning: LLM response was not valid JSON — returning empty result" >&2
  echo "{}"
  exit 0
fi

echo "$LLM_TEXT"
