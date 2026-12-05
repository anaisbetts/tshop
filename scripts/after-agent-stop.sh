#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
json=0
if [[ "${1:-}" == "--json" ]]; then
  json=1
fi

run() {
  cd "$root/server"
  bun fmt
  bun typecheck
}

if [[ "$json" -eq 1 ]]; then
  run >&2
  printf '%s\n' '{"decision":""}'
else
  run
fi
