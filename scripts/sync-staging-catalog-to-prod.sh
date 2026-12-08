#!/usr/bin/env bash
set -euo pipefail

# Hourly Staging -> Production catalog data sync for tShop (Plane 3).
#
# Polls staging.tshop.dev's public pointer/catalog, strips volatile metadata
# (`generatedAt` and `client`), hashes the remaining catalog content, and only
# runs incremental `store dump` -> `store restore --catalog-only` -> `publish`
# when app catalog content has actually changed.
#
# Required environment variables (only read when a sync is needed):
#   TSHOP_CATALOG_SYNC_TOKEN       Shared CATALOG_SYNC_TOKEN (raw or op:// ref)
#   TSHOP_PROD_SIGNING_PRIVATE_KEY Prod Ed25519 private seed (raw base64 or op:// ref)
#   TSHOP_PROD_SIGNING_KEY_ID      Prod Ed25519 key ID (optional if op:// ref has sibling key_id)
#
# Optional environment variables:
#   STAGING_URL   default: https://staging.tshop.dev
#   PROD_URL      default: https://tshop.dev
#   STATE_DIR     default: ${XDG_STATE_HOME:-$HOME/.local/state}/tshop-catalog-sync
#   CACHE_DIR     default: ${XDG_CACHE_HOME:-$HOME/.cache}/tshop-catalog-sync/staging-dump
#   FORCE_SYNC    set to 1 to bypass content-hash change detection

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CLI_BIN="${REPO_ROOT}/cli/src/bin.ts"

STAGING_URL="${STAGING_URL:-https://staging.tshop.dev}"
PROD_URL="${PROD_URL:-https://tshop.dev}"
STATE_DIR="${STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/tshop-catalog-sync}"
CACHE_DIR="${CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/tshop-catalog-sync/staging-dump}"
FORCE_SYNC="${FORCE_SYNC:-0}"

mkdir -p "$STATE_DIR" "$CACHE_DIR"

LOCK_FILE="${STATE_DIR}/sync.lock"
STATE_FILE="${STATE_DIR}/last-synced-content-sha256"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Another catalog sync is already running (${LOCK_FILE}); exiting." >&2
  exit 0
fi

compute_staging_content_hash() {
  STAGING_URL="$STAGING_URL" bun -e '
    import { createHash } from "node:crypto";

    const stagingUrl = process.env.STAGING_URL.replace(/\/+$/, "");
    const pointerRes = await fetch(`${stagingUrl}/pointer.json`, {
      headers: { Accept: "application/json" },
    });
    if (!pointerRes.ok) {
      throw new Error(`Failed to fetch ${stagingUrl}/pointer.json: HTTP ${pointerRes.status}`);
    }
    const pointer = await pointerRes.json();
    if (!pointer || typeof pointer.catalogUrl !== "string") {
      throw new Error("pointer.json missing catalogUrl");
    }

    const catalogUrl = new URL(pointer.catalogUrl, `${stagingUrl}/`).toString();
    const catalogRes = await fetch(catalogUrl, {
      headers: { Accept: "application/json" },
    });
    if (!catalogRes.ok) {
      throw new Error(`Failed to fetch ${catalogUrl}: HTTP ${catalogRes.status}`);
    }
    const catalog = await catalogRes.json();
    if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
      throw new Error("Invalid catalog JSON payload");
    }

    delete catalog.generatedAt;
    delete catalog.client;

    const canonicalize = (value) => {
      if (Array.isArray(value)) {
        return value.map(canonicalize);
      }
      if (value !== null && typeof value === "object") {
        const sorted = {};
        for (const key of Object.keys(value).sort()) {
          sorted[key] = canonicalize(value[key]);
        }
        return sorted;
      }
      return value;
    };

    const hash = createHash("sha256")
      .update(JSON.stringify(canonicalize(catalog)))
      .digest("hex");
    process.stdout.write(hash);
  '
}

content_hash="$(compute_staging_content_hash)"
if [[ -z "$content_hash" ]]; then
  echo "Failed to compute staging catalog content hash." >&2
  exit 1
fi

last_hash=""
if [[ -f "$STATE_FILE" ]]; then
  last_hash="$(tr -d '[:space:]' < "$STATE_FILE")"
fi

if [[ "$FORCE_SYNC" != "1" && "$content_hash" == "$last_hash" ]]; then
  echo "Staging catalog content unchanged (${content_hash:0:12}); nothing to sync."
  exit 0
fi

if [[ -z "${TSHOP_CATALOG_SYNC_TOKEN:-}" ]]; then
  echo "TSHOP_CATALOG_SYNC_TOKEN is required to sync catalog changes." >&2
  exit 1
fi
if [[ -z "${TSHOP_PROD_SIGNING_PRIVATE_KEY:-}" ]]; then
  echo "TSHOP_PROD_SIGNING_PRIVATE_KEY is required to publish production catalog." >&2
  exit 1
fi
if [[ -z "${TSHOP_PROD_SIGNING_KEY_ID:-}" && "${TSHOP_PROD_SIGNING_PRIVATE_KEY}" != op://* ]]; then
  echo "TSHOP_PROD_SIGNING_KEY_ID is required unless TSHOP_PROD_SIGNING_PRIVATE_KEY is an op:// reference with a sibling key_id field." >&2
  exit 1
fi

sync_token="$TSHOP_CATALOG_SYNC_TOKEN"
if [[ "$sync_token" == op://* ]]; then
  sync_token="$(op read --no-newline "$sync_token")"
fi

echo "Staging catalog content changed (${last_hash:0:12} -> ${content_hash:0:12}); starting sync..."

echo "1/4 Incremental dump from ${STAGING_URL} into ${CACHE_DIR}..."
TSHOP_URL="$STAGING_URL" \
TSHOP_TOKEN="$sync_token" \
  bun run "$CLI_BIN" store dump "$CACHE_DIR" --prune

echo "2/4 Incremental catalog-only restore into ${PROD_URL}..."
TSHOP_URL="$PROD_URL" \
TSHOP_TOKEN="$sync_token" \
  bun run "$CLI_BIN" store restore "$CACHE_DIR" \
    --force \
    --catalog-only \
    --reason "Hourly catalog sync from staging (${content_hash:0:12})"

echo "3/4 Publishing signed production catalog on ${PROD_URL}..."
publish_args=()
if [[ -n "${TSHOP_PROD_SIGNING_KEY_ID:-}" ]]; then
  publish_args+=(--key-id "$TSHOP_PROD_SIGNING_KEY_ID")
fi
TSHOP_URL="$PROD_URL" \
TSHOP_TOKEN="$sync_token" \
TSHOP_SIGNING_PRIVATE_KEY="$TSHOP_PROD_SIGNING_PRIVATE_KEY" \
  bun run "$CLI_BIN" publish "${publish_args[@]}"

echo "4/4 Verifying ${PROD_URL}/pointer.json..."
pubkey="$(TSHOP_SIGNING_PRIVATE_KEY="$TSHOP_PROD_SIGNING_PRIVATE_KEY" bun run "$CLI_BIN" publish keys pubkey)"
bun run "$CLI_BIN" publish keys verify "${PROD_URL}/pointer.json" --pubkey "$pubkey"

tmp_state="${STATE_FILE}.tmp.$$"
printf '%s\n' "$content_hash" > "$tmp_state"
mv -f "$tmp_state" "$STATE_FILE"

echo "Catalog sync complete (${content_hash:0:12})."
