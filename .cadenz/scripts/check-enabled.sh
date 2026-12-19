#!/usr/bin/env bash
# Activation guard for Cadenz skills (6.2.0; local-override added 6.3.3).
# Exit 0  → Cadenz is enabled, skill body should proceed.
# Exit 1  → Cadenz is disabled, skill body should HALT silently with the
#          one-liner: "Cadenz disabled — run cadenz enable".
#
# Three short-circuits, in order:
#   1. ${CADENZ_DIR}/.DISABLED marker file present  → disabled.
#   2. ${CADENZ_DIR}/config.local.yaml has `cadenz.enabled: false` →
#      disabled. (6.3.3 — gitignored per-developer override written by
#      `cadenz disable --local`. Takes precedence over config.yaml.)
#   3. ${CADENZ_DIR}/config.yaml has `cadenz.enabled: false` → disabled.
# Anything else → enabled (the default for fresh installs).

set -euo pipefail

# Resolve CADENZ_DIR robustly. Skill bodies pass {{CADENZ_DIR}} as an arg or
# via env; if neither is provided, fall back to .cadenz relative to PWD.
CADENZ_DIR="${CADENZ_DIR:-${1:-.cadenz}}"

if [[ -f "${CADENZ_DIR}/.DISABLED" ]]; then
  exit 1
fi

# Reusable matcher — searches for an `cadenz:` block followed (within ~6
# lines) by `enabled: false`. Returns 0 (match) / 1 (no match).
_cadenz_disabled_in_yaml() {
  local file="$1"
  [[ -f "$file" ]] || return 1
  awk '
    /^cadenz:[[:space:]]*$/ { in_block=1; lines=0; next }
    in_block && /^[^[:space:]]/ { in_block=0 }
    in_block {
      lines++
      if (lines > 6) { in_block=0; next }
      if ($0 ~ /^[[:space:]]+enabled:[[:space:]]*false([[:space:]]|#|$)/) {
        print "DISABLED"; exit
      }
    }
  ' "$file" | { grep -q DISABLED || return 1; }
}

# 6.3.3 — local override takes precedence over the team-shared config.yaml.
if _cadenz_disabled_in_yaml "${CADENZ_DIR}/config.local.yaml"; then
  exit 1
fi

if _cadenz_disabled_in_yaml "${CADENZ_DIR}/config.yaml"; then
  exit 1
fi

exit 0
