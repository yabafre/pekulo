#!/usr/bin/env bash
# APED shared helper — resolve output_path from .aped/config.yaml.
# Falls back to the scaffold-time default when config.yaml or output_path is absent.
# Usage:
#   source "$PROJECT_ROOT/.aped/scripts/lib-output-path.sh"
#   OUTPUT_PATH=$(aped_resolve_output_path "$PROJECT_ROOT" "docs")

aped_resolve_output_path() {
  local root="${1:-.}"
  local fallback="${2:-docs}"
  local cfg="$root/.aped/config.yaml"
  local val=""
  if [[ -f "$cfg" ]]; then
    if command -v yq >/dev/null 2>&1; then
      val=$(yq eval '.output_path // ""' "$cfg" 2>/dev/null || echo "")
      [[ "$val" == "null" ]] && val=""
    fi
    if [[ -z "$val" ]]; then
      val=$(sed -n 's/^[[:space:]]*output_path:[[:space:]]*//p' "$cfg" 2>/dev/null | head -n 1 | sed 's/[[:space:]]*#.*$//' | tr -d "\"'[:space:]")
    fi
  fi
  val="${val%/}"
  [[ -n "$val" ]] || val="${fallback%/}"
  printf '%s' "$val"
}
