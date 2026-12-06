---
name: tshop-update-apps
description: Check all rehosted tShop catalog entries against upstream releases (GitHub and non-GitHub sources), download and inspect updated APKs, handle validation gates and quarantines (including version_retag, cert rotation, and archive containers), promote new releases, fix drifted sourceConfig entries, publish the signed catalog once per sweep, and verify every live URL. Use when asked to check for app updates, refresh/update store entries, or run a catalog update sweep against local, staging, or production tShop.
---

# Update apps in tShop

End-to-end playbook for checking every rehosted catalog entry against upstream,
validating and promoting newer releases, publishing the updated catalog once,
and verifying the live result.

Supporting material:

| Path | Contents |
|---|---|
| `scripts/check-updates.ts` | Check all rehosted listings against GitHub releases; report out-of-date, non-GitHub, and error entries |
| `../tshop-onboard-app/scripts/verify_publish.py` | HEAD every art and APK URL in the live catalog and verify byte sizes |
| `../tshop-onboard-app/references/publish-and-recovery.md` | Signing key ids, quarantine overrides, rollback, and GC behavior |

## Prerequisites

1. **CLI invocation.** From the repo root use `./tshop` (a bash wrapper — never
   run `bun ./tshop`). Targets: `https://staging.tshop.dev` (active staging,
   key id `tshop-2026-11-30`), `http://127.0.0.1:8787` (local dev, key id
   `tshop-dev-1`), `https://tshop.dev` (production).

2. **Check auth before making changes:**
   ```bash
   ./tshop --url <ADMIN_URL> whoami
   gh auth status
   ```
   `check-updates.ts` uses the same tShop credentials as `./tshop` and calls
   `gh api` for GitHub lookups so rate limits stay out of the way.

3. **Android build-tools** (`aapt2`, `apksigner` >= 30 and != 33.x) are required
   for `apps releases inspect` and `apps releases add`. If `ANDROID_HOME` is not
   exported in your shell, prefix those commands with
   `ANDROID_HOME=$HOME/Android/Sdk`.

4. **Scratch space, never the repo.** Download candidate APKs and checksums into
   `/tmp/tshop-update-<slug>/` and delete them when finished.

## Step 1: Run the update checker

```bash
bun worker-skills/tshop-update-apps/scripts/check-updates.ts --url <ADMIN_URL>
```

Useful flags:

- `--all` — also prints up-to-date apps and any `note:` lines (this is how you
  catch drifted `sourceConfig.assetRegex` patterns or prerelease-only repos).
- `--json` — emits full structured JSON including each non-GitHub app's
  `sourceConfig` and each approved release's installed variant metadata.
- `--status <published|draft|delisted|all>` — defaults to `published`.

What the checker inspects:

- Includes only `rehostMode === "rehost"` apps (`landing` entries link out and
  host no binaries, so they are skipped).
- Flags GitHub-backed entries as out-of-date for four reasons:
  `no_approved_release`, `newer_tag`, `newer_release`, and
  `rolling_asset_updated` (same tag whose APK digest/size or container
  `updated_at` changed after ingestion).
- Lists non-GitHub apps separately for Step 2, and surfaces any GitHub lookup
  errors (renamed/deleted repos, missing releases, API failures).

## Step 2: Check every non-GitHub listing

Every entry under `=== Not backed by GitHub ===` must be checked manually before
you declare a sweep clean.

**Never judge freshness from `versionName` alone.** Some APKs embed a git commit
hash or stale string in `AndroidManifest.xml` (for example, Eden's manifest
reports `1f6734c` for `v0.2.1`). Always inspect the store record first and
compare the approved variant's `sha256`, `sizeBytes`, and `upstreamUrl`:

```bash
./tshop --url <ADMIN_URL> apps get <pkg> --json
```

Known non-GitHub source patterns in the catalog:

| Pattern | Example entry | How to check upstream |
|---|---|---|
| `json_feed` | **Eden** (`dev.eden.eden_emulator`) | `curl -fsSL <sourceConfig.url>` (`https://stable.eden-emu.dev/latest/release.json`). Uses the GitHub release JSON shape (`tag_name`, `published_at`, `body`, `assets[].{name, size, digest, browser_download_url}`). Filter assets with `sourceConfig.assetRegex` and compare `digest` (`sha256:...`) and URL against the approved variant. |
| `custom` with update API | **Dolphin Emulator** (`org.dolphinemu.dolphinemu`) | `curl -fsSL https://dolphin-emu.org/update/latest/dev/` (recorded in `sourceConfig.updateApi`). Returns clean JSON with `shortrev`, `date`, `changelog_html`, and `artifacts` (select `system == "Android"`). Compare `shortrev` and the `dl.dolphin-emu.org` APK URL. Do **not** scrape `dolphin-emu.org/download/` (behind a JS challenge). |
| `direct_url` (website + GitHub) | **PPSSPP** (`org.ppsspp.ppsspp`) | Check `gh api repos/hrydgard/ppsspp/releases?per_page=3` and `curl -fsSL https://www.ppsspp.org/download/` (JSON-LD `softwareVersion` and Android APK link `https://www.ppsspp.org/files/<ver>/ppsspp.apk`). |
| `direct_url` (buildbot index) | **RetroArch (AArch64)** (`com.retroarch.aarch64`) | Check `curl -fsSL https://buildbot.libretro.com/stable/` for the newest version directory (confirm `android/RetroArch_aarch64.apk` exists inside it) and cross-check `gh api repos/libretro/RetroArch/releases?per_page=3`. |

When a `direct_url` app updates, also update its `sourceConfig.url` via
`apps set` in Step 5 so the stored URL stays current.

## Step 3: Download, verify, and inspect each candidate APK

Before downloading, inspect the current store entry with
`./tshop --url <ADMIN_URL> apps get <pkg> --json` and note:

- Active signing cert SHA-256(s).
- Approved `versionCode`, `versionName`, and permissions list.
- Variant shape: single APK vs multi-variant (`variantsAreUserChoice`,
  `--variant-label`, `--variant-note`) so the new release preserves the same
  variant structure.
- Whether upstream ships a direct `.apk` or wraps it in `.zip` / `.7z` /
  `.tar.gz`.

Then fetch release notes and download the asset(s) into scratch space:

```bash
mkdir -p /tmp/tshop-update-<slug>

# GitHub release (also fetch .sha256 if published)
gh api repos/<owner>/<repo>/releases/tags/<tag>
gh release download <tag> --repo <owner>/<repo> \
  --pattern "<asset>" --dir /tmp/tshop-update-<slug> --clobber

# Non-GitHub direct/feed URL
curl -fSL -o /tmp/tshop-update-<slug>/<file>.apk "<official_url>"
```

If upstream distributes an archive (`.zip`, `.7z`, `.tar.gz`), extract the
Android APK(s) into `/tmp/tshop-update-<slug>/` and pass the **published archive
URL** as `--upstream-url`.

Verify integrity and inspect locally **before** uploading:

```bash
# If upstream provides a .sha256 file or API digest
(cd /tmp/tshop-update-<slug> && sha256sum -c <asset>.sha256)

# Inspect manifest, signature, cert fingerprint, ABIs, and signing block
ANDROID_HOME=$HOME/Android/Sdk ./tshop apps releases inspect \
  /tmp/tshop-update-<slug>/<file>.apk
```

Confirm from the inspection output:

1. **Package** matches `<pkg>` exactly.
2. **Version** — compare `versionCode` against the approved release (strictly
   higher is clean; equal triggers `version_retag`; lower triggers
   `version_regression`).
3. **Cert SHA-256** matches an active cert on the app record.
4. **Signing Blk** is `clean` (or only carries known Play metadata; see Step 4).
5. **SDK / ABIs** include `arm64-v8a` (or universal/pure-Java) and
   `targetSdk >= 24`.
6. **Permissions** — if you expect any quarantine, compare
   `aapt2 dump badging <apk> | grep uses-permission` against the approved
   release's `validationReport.permissions` so you know no unexpected sensitive
   capability appeared.

## Step 4: Handle validation gates and quarantines

`apps releases add` runs 11 validation gates before uploading. Treat every
non-`pass` outcome deliberately — never override a quarantine just to get
unblocked:

| Outcome / Quarantine reason | Meaning | What to do |
|---|---|---|
| `noop` | Identical `versionCode` and identical APK SHA-256(s) already approved | Nothing to do; skip. |
| `version_retag` | `versionCode == approved.versionCode` with a different SHA-256 (common when upstream bumps `versionName` or rebuilds a rolling release without bumping `versionCode`) | Verify the APK is authentic (matches upstream URL/digest, signed by the existing trusted cert, clean permissions/signing block). If confirmed, override with `--override-quarantine --reason "..."` noting that upstream kept `versionCode N`, checksum + cert were verified, and new installs get the update while existing installs on `versionCode N` will not auto-prompt in tShop until upstream bumps `versionCode`. |
| `version_regression` | `versionCode < approved.versionCode` | **Stop and ask the operator.** Android rejects in-place downgrades. |
| `untrusted_signing_cert` | Signed by a cert not in `app_certs` | **Stop and confirm with the operator.** Verify from upstream announcements that a key rotation actually happened — Android cannot upgrade in-place across different signing keys without uninstalling. Never pass `--allow-add-cert` blindly. |
| `unknown_signing_block_id`, `sensitive_service_declared`, `new_dangerous_permission` | Flagged APK signing block or manifest capability | Compare against the previous approved release's `validationReport`. If it is a known benign block (e.g. Play Dependency Metadata/Frosting) or an already-justified service (see `../tshop-onboard-app/references/publish-and-recovery.md`), document why in `--reason`; if genuinely new, investigate or ask the operator. |

## Step 5: Submit, promote, and fix drifted `sourceConfig`

Distill upstream release notes into **3–6 crisp, plain-text, user-facing
bullets** (no Markdown, PR links, `@handles`, or commit hashes; focus on Android
and cross-platform changes).

Submit and promote the release:

```bash
ANDROID_HOME=$HOME/Android/Sdk ./tshop --url <ADMIN_URL> apps releases add <pkg> \
  /tmp/tshop-update-<slug>/<file>.apk \
  --upstream-url "<official download url>" \
  --released-at "<ISO-8601 upstream published_at>" \
  --changelog "<bullet 1>" \
  --changelog "<bullet 2>" \
  --changelog "<bullet 3>" \
  --promote
```

- **Quarantine override** (only after Step 4 verification): append
  `--override-quarantine --reason "<detailed audit trail>"`.
- **Multi-variant releases:** pass one `--upstream-url` per APK in matching
  order, plus matching `--variant-label` / `--variant-note` and `--user-choice`
  if the existing release uses them.
- **Large APKs (> 50 MB):** uploaded via chunked multipart; allow generous
  command timeouts.
- **No `apps publish <pkg>` needed:** the app is already `published`, and
  `--promote` immediately updates `approvedReleaseId` (moving the prior release
  to `previousReleaseId`).

If the sweep revealed `sourceConfig` drift — for example a renamed upstream
asset that broke `assetRegex`, a new `direct_url`, or a better machine-readable
endpoint — fix it with `apps set`:

```bash
./tshop --url <ADMIN_URL> apps set <pkg> \
  --source-config '<full updated JSON object>' \
  --reason "<why sourceConfig changed>"
```

`--source-config` replaces the entire JSON object, so include all existing keys
from `apps get <pkg> --json`.

## Step 6: Re-check, publish once, and verify

1. **Re-run the checker** and confirm `0 out-of-date`, `0 error(s)`, and no
   unexpected `assetRegex` notes:
   ```bash
   bun worker-skills/tshop-update-apps/scripts/check-updates.ts --url <ADMIN_URL> --all
   ```

2. **Publish once for the entire update sweep** (not per app):
   ```bash
   # Dry-run all 6 hard invariants first (always pass --key-id)
   ./tshop --url <ADMIN_URL> publish --dry-run --key-id <KEY_ID>

   # Sign and deploy (add --op if TSHOP_SIGNING_PRIVATE_KEY is not set)
   ./tshop --url <ADMIN_URL> publish --key-id <KEY_ID>
   ```
   Key ids: `tshop-2026-11-30` for `https://staging.tshop.dev`, `tshop-dev-1`
   for `http://127.0.0.1:8787`. If `--op` triggers a 1Password prompt that times
   out, hand the operator the exact publish command instead of retrying in a
   loop.

3. **Verify every live URL in the published catalog:**
   ```bash
   python3 worker-skills/tshop-onboard-app/scripts/verify_publish.py <ADMIN_URL>
   ```
   Expect `all URLs resolve` with exit code `0`.

4. **Clean up scratch files:**
   ```bash
   rm -rf /tmp/tshop-update-*
   ```

5. **Do not run `store gc` automatically.** Checking `store gc --dry-run` is
   safe, but running `store gc` also prunes client builds beyond the last 10
   (which can break update checks for testers on older builds). Only run GC when
   the operator asks for it.

## Common pitfalls

| Symptom | Cause and fix |
|---|---|
| Non-GitHub app looks stale because `versionName` doesn't match upstream tag | Manifest `versionName` is a commit hash or custom string (e.g. Eden `1f6734c` = `v0.2.1`). Always compare approved variant `sha256` and `upstreamUrl` from `apps get <pkg> --json` |
| `Quarantined (APKs not uploaded): version_retag` | Upstream released a new APK without bumping `versionCode` (e.g. SMZ3 Universe `v0.18.3` staying at `252`). Verify digest + trusted cert + permissions, then re-run with `--override-quarantine --reason "..."` and note that existing installs won't auto-prompt until `versionCode` increments |
| `Error: Missing signing key ID` on `publish --dry-run` | Even `--dry-run` requires `--key-id <id>` (or `TSHOP_SIGNING_KEY_ID`) |
| `note: Latest release ... has APK asset(s) that do not match assetRegex` in `--all` | Upstream renamed its APK (e.g. `gametwin-` → `gametwin_`). Update `sourceConfig.assetRegex` via `apps set` so future updates match |
| Dolphin download page returns a JS challenge | Query `https://dolphin-emu.org/update/latest/dev/` directly instead of `dolphin-emu.org/download/` |
| `Unknown flag "--note"` on `apps releases add` | Use repeatable `--changelog "<bullet>"`; there is no `--note` flag |
| `build_tools_error` | Prefix with `ANDROID_HOME=$HOME/Android/Sdk` (needs build-tools >= 30, != 33.x) |
| `untrusted_signing_cert` on an update | Upstream changed signing keys; stop and confirm with the operator before adding a cert — Android blocks in-place upgrades across keys |
