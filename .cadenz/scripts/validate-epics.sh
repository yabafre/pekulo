#!/usr/bin/env bash
# Validate Cadenz epics.md against the structural schema.
# Usage: validate-epics.sh <epics-file>
# Exit 0 conformant, 1 drift, 2 unreadable schema/target.

set -uo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <epics-file>" >&2
  exit 2
fi

TARGET="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CADENZ_DIR_GUESS="$(cd "$SCRIPT_DIR/.." && pwd)"
SCHEMA="$CADENZ_DIR_GUESS/data/epics.schema.json"
WALKER="$SCRIPT_DIR/lib/markdown-schema-walk.mjs"

if [[ ! -f "$WALKER" ]]; then
  echo "schema: walker not found at $WALKER (validators unavailable)" >&2
  exit 2
fi

exec node "$WALKER" "$SCHEMA" "$TARGET"
