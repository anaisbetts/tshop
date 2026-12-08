#!/usr/bin/env bash
set -euo pipefail

target="${1:-}"
if [[ "$target" != "web" && "$target" != "apk" ]]; then
  echo "Usage: $0 <web|apk> [extra flutter build args...]" >&2
  exit 1
fi
shift

client_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$client_dir"

defines=(--dart-define=TSHOP_CHANNEL=release)
if [[ -n "${TSHOP_TRUSTED_KEY_ID:-}" && -n "${TSHOP_TRUSTED_PUBLIC_KEY:-}" ]]; then
  defines+=(
    "--dart-define=TSHOP_TRUSTED_KEY_ID=${TSHOP_TRUSTED_KEY_ID}"
    "--dart-define=TSHOP_TRUSTED_PUBLIC_KEY=${TSHOP_TRUSTED_PUBLIC_KEY}"
  )
fi

case "$target" in
  web)
    ./flutterw build web --no-wasm-dry-run --base-href /demo/ "${defines[@]}" "$@"
    rm -f build/web/.last_build_id
    ;;
  apk)
    ./flutterw build apk --release "${defines[@]}" "$@"
    ;;
esac
