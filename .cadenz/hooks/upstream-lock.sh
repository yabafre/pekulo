#!/usr/bin/env bash
# Cadenz Upstream Lock — PreToolUse hook
# Denies Write/Edit on upstream docs (PRD, architecture, UX, product-brief)
# while any story is "in-progress" in state.yaml. Exception: cadenz-course
# sets `scope_change_active: true` in state.yaml to unlock temporarily.
#
# stdin:  JSON with tool_name + tool_input.file_path
# stdout: PreToolUse JSON (permissionDecision=deny) on block; empty on allow.
# exit 0 always.

set -u
set -o pipefail

INPUT=""
IFS= read -r -t 2 INPUT || exit 0

# Extract tool_name and file_path (jq → node → bail).
if command -v jq >/dev/null 2>&1; then
  TOOL_NAME=$(printf '%s' "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null || true)
  FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // empty' 2>/dev/null || true)
elif command -v node >/dev/null 2>&1; then
  TOOL_NAME=$(CADENZ_I="$INPUT" node -e 'try{const o=JSON.parse(process.env.CADENZ_I);process.stdout.write(o.tool_name||"")}catch{}' 2>/dev/null || true)
  FILE_PATH=$(CADENZ_I="$INPUT" node -e 'try{const o=JSON.parse(process.env.CADENZ_I);process.stdout.write((o.tool_input&&o.tool_input.file_path)||"")}catch{}' 2>/dev/null || true)
else
  exit 0
fi

# Only Write/Edit/NotebookEdit are relevant.
case "${TOOL_NAME:-}" in
  Write|Edit|NotebookEdit) ;;
  *) exit 0 ;;
esac

[[ -n "${FILE_PATH:-}" ]] || exit 0

PROJECT_ROOT="${CLAUDE_PROJECT_DIR:-}"
if [[ -z "$PROJECT_ROOT" ]]; then
  PROJECT_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
fi
if [[ -f "$PROJECT_ROOT/.cadenz/scripts/lib-output-path.sh" ]]; then
  # shellcheck disable=SC1091
  source "$PROJECT_ROOT/.cadenz/scripts/lib-output-path.sh"
  OUTPUT_PATH=$(cadenz_resolve_output_path "$PROJECT_ROOT" "docs")
else
  OUTPUT_PATH="docs"
  if [[ -f "$PROJECT_ROOT/.cadenz/config.yaml" ]]; then
    _cadenz_op=$(sed -n 's/^[[:space:]]*output_path:[[:space:]]*//p' "$PROJECT_ROOT/.cadenz/config.yaml" 2>/dev/null | head -n 1 | sed 's/[[:space:]]*#.*$//' | tr -d "\"'[:space:]")
    _cadenz_op="${_cadenz_op%/}"
    [[ -n "$_cadenz_op" ]] && OUTPUT_PATH="$_cadenz_op"
  fi
fi
STATE_FILE="$PROJECT_ROOT/$OUTPUT_PATH/state.yaml"
OUTPUT_DIR="$PROJECT_ROOT/$OUTPUT_PATH"

# Normalise FILE_PATH to absolute (defensive — tool usually passes absolute already).
case "$FILE_PATH" in
  /*) ABS_PATH="$FILE_PATH" ;;
  *)  ABS_PATH="$PROJECT_ROOT/$FILE_PATH" ;;
esac

# Target only upstream docs.
IS_UPSTREAM=false
case "$ABS_PATH" in
  "$OUTPUT_DIR"/prd.md|"$OUTPUT_DIR"/architecture.md|"$OUTPUT_DIR"/product-brief.md)
    IS_UPSTREAM=true ;;
  "$OUTPUT_DIR"/ux/*)
    IS_UPSTREAM=true ;;
esac

[[ "$IS_UPSTREAM" == "true" ]] || exit 0

# No state.yaml → no sprint → allow.
[[ -f "$STATE_FILE" ]] || exit 0

# Any story under sprint.stories in-progress?
# Scope strictly to sprint.stories (ignore comment lines and pipeline.phases.*
# so fresh scaffolds and in-progress phases like cadenz-arch never self-lock).
HAS_STORY_IN_PROGRESS=false
if command -v yq >/dev/null 2>&1; then
  IN_PROG_COUNT=$(yq eval '[.sprint.stories // {} | to_entries[] | select(.value.status == "in-progress")] | length' "$STATE_FILE" 2>/dev/null || echo "0")
  if [[ "$IN_PROG_COUNT" =~ ^[0-9]+$ ]] && (( IN_PROG_COUNT > 0 )); then
    HAS_STORY_IN_PROGRESS=true
  fi
else
  if awk '
    /^[[:space:]]*#/ { next }
    /^sprint:[[:space:]]*$/ { in_sprint=1; in_stories=0; next }
    /^[^[:space:]#]/ { in_sprint=0; in_stories=0; next }
    in_sprint && /^  stories:[[:space:]]*(\{\})?[[:space:]]*(#.*)?$/ {
      in_stories = ($0 ~ /\{\}/) ? 0 : 1
      next
    }
    in_sprint && /^  [^[:space:]#]/ { in_stories=0; next }
    in_stories && /^[[:space:]]+status:[[:space:]]*["\047]?in-progress["\047]?[[:space:]]*(#.*)?$/ {
      found=1; exit 0
    }
    END { exit (found ? 0 : 1) }
  ' "$STATE_FILE" 2>/dev/null; then
    HAS_STORY_IN_PROGRESS=true
  fi
fi

if [[ "$HAS_STORY_IN_PROGRESS" != "true" ]]; then
  exit 0
fi

# cadenz-course unlocked writes? (ignore comment lines)
if grep -v '^[[:space:]]*#' "$STATE_FILE" 2>/dev/null | grep -q 'scope_change_active:[[:space:]]*true'; then
  exit 0
fi

# ── Block ──────────────────────────────────────────────────────────────────
REASON="Upstream doc write blocked.

Stories are in-progress (see ${STATE_FILE#$PROJECT_ROOT/}) and modifying ${ABS_PATH#$PROJECT_ROOT/} now would invalidate epic-context caches and confuse running worktrees.

Run cadenz-course to go through the coordinated scope-change workflow: it notifies active worktrees via ticket comments, then unlocks upstream writes for the duration of the change."

if command -v jq >/dev/null 2>&1; then
  REASON_ENC=$(printf '%s' "$REASON" | jq -Rs '.')
elif command -v node >/dev/null 2>&1; then
  REASON_ENC=$(CADENZ_R="$REASON" node -e 'process.stdout.write(JSON.stringify(process.env.CADENZ_R))')
else
  # No safe encoder — fall through without blocking.
  exit 0
fi

printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":%s}}\n' "$REASON_ENC"
exit 0
