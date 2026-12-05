---
name: tshop-onboard-app
description: Research an upstream Android app (GitHub repo, homepage, Google Play listing), vet its license/rehost eligibility, collect and visually verify artwork (icon, feature banner, screenshots), inspect APK signatures and metadata, and onboard and publish it to a tShop catalog using the `tshop` CLI. Use when asked to add, onboard, update, or publish an app to tShop (local, staging, or production).
---

# Onboard an App to tShop

End-to-end playbook for researching an Android app and adding it cleanly to a tShop catalog via the `tshop` CLI (`cli/`).

## Prerequisites & Environment

1. **Run the CLI from the repo root** using `./tshop` (do not run `bun tshop` from the repo root — Bun will try to parse the `./tshop` bash wrapper as JavaScript):
   ```bash
   ./tshop --url <ADMIN_URL> <command>
   ```
   Target URLs:
   - Staging (currently active): `https://staging.tshop.dev`
   - Local dev: `http://127.0.0.1:8787`
   - Production (once launched): `https://tshop.dev`
   - Always check `./tshop --help`, `./tshop apps --help`, or `./tshop publish --help` if unsure of flags.

2. **Verify auth and current catalog state first:**
   ```bash
   ./tshop --url <ADMIN_URL> whoami
   ./tshop --url <ADMIN_URL> apps list
   ./tshop --url <ADMIN_URL> store categories list
   ./tshop --url <ADMIN_URL> store tags list
   ```
   - `primaryCategory` must match an existing category slug from `store categories list` (add new categories first with `store categories add <slug> --name "<Name>"`).
   - Never assign a `capabilities` tag that is not returned by `store tags list` — publish invariant #5 (`capability_tags`) rejects unknown tags. Use `[]` when no matching capability tags exist.

3. **Android build-tools** (`aapt2` + `apksigner` >= 30, excluding `33.x`) are required for `apps releases inspect` and rehost `apps releases add` (not needed for `--landing` or metadata/asset commands).
   - If `ANDROID_HOME` is unset in the shell, check `~/Android/Sdk/build-tools` and prefix APK commands with `ANDROID_HOME=$HOME/Android/Sdk` (or set both `TSHOP_AAPT2_PATH` and `TSHOP_APKSIGNER_PATH`).

4. **Keep the git working tree clean:** Download APKs, candidate artwork, and temporary `app.json` files into a temp or scratch directory (e.g. `/tmp/tshop-onboard-<slug>/`), never inside the repository.

---

## Step 1: Investigate the Upstream Project

Inspect all primary upstream sources before writing metadata or downloading APKs:
- **Repository**: `README.md`, `LICENSE`, `THIRD_PARTY_NOTICES` (or similar), `app/build.gradle.kts` / `build.gradle`, `AndroidManifest.xml`, and `https://api.github.com/repos/<owner>/<repo>/releases/latest`.
- **Official website**: homepage, compatibility pages, press/media assets, publisher name.
- **Google Play Store listing** (if the app is on Play): official screenshots, 1024×500 feature graphic, and publisher name.

### Decide `rehost` vs `landing` (Check License First!)

Per `specs/03-hosting-and-bandwidth.md`, **always verify redistribution rights before downloading or uploading an APK**:

- **`"rehostMode": "rehost"`** — Use when the license permits binary redistribution (e.g., `GPL-3.0-only`, `GPL-2.0-only`, `MIT`, `Apache-2.0`, `BSD-3-Clause`, `MPL-2.0`). Record any caveats (such as bundled proprietary shims or third-party notices) in `licenseNotes`.
- **`"rehostMode": "landing"`** — Use when redistribution is prohibited or the app is paid/closed-source (e.g. `CC-BY-NC-ND-4.0`, `PolyForm-Strict-1.0.0`, proprietary/Patreon builds).
  - Set `landingUrl` to the publisher's download/purchase page (distinct from `homepageUrl`).
  - Set `landingReason` to a concise 1-line explanation shown under **Go to Publisher**.
  - Skip APK download and cert registration; register version metadata with `apps releases add <pkg> --landing --version-name <name> [--version-code <int>] --promote`.

### Select Release Channel & APK Variant(s)

- Ship the latest **stable** release. Do not approve nightlies or prereleases as the catalog channel unless the project has no stable releases.
- Check all assets attached to the release. Exclude non-handheld or specialty builds (for example, Quest XR builds like `*-legacy-xr.apk`, debug APKs, or non-APK archives).
- If a release ships multiple valid variants:
  - Distinct ABI splits (`arm64-v8a` vs `armeabi-v7a`) can be passed together with matching `--upstream-url` flags in the same order.
  - User-selectable flavors (e.g. Vulkan vs OpenGL, Turnip vs standard) require `--user-choice` plus matching `--variant-label` and `--variant-note` flags for each APK.
- Set `sourceType` (`github_release`, `json_feed`, `html_links`, `direct_url`, `custom`, or `none`) and `sourceConfig` so automated watchers match only the intended APK(s), e.g.:
  ```json
  "sourceType": "github_release",
  "sourceConfig": {
    "repo": "owner/repo",
    "includePrereleases": false,
    "assetRegex": "^app-v[0-9.]+\\.apk$"
  }
  ```

---

## Step 2: Gather & Visually Verify Artwork

`tshop apps assets add` transcodes locally via `Bun.Image` to WebP q85 and uploads raw + WebP (+ 480px thumb for screenshots) to R2.

**Rule: Visually inspect every downloaded image before uploading.** Never upload uninspected URLs — Play Store pages contain unrelated "similar apps" icons, and GitHub repos often have outdated placeholders or YouTube thumbnails with play-button overlays.

### 1. Icon (`--kind icon`, fit inside 512×512)
Priority order for sourcing:
1. High-res `ic_launcher-playstore.png` (512×512 PNG) in the repo (`app/src/main/ic_launcher-playstore.png`) or on the official site.
2. Highest-density launcher icon (`app/src/main/res/mipmap-xxxhdpi/ic_launcher.*`).

**Tile backdrop & `iconScale`:**
- Check `app/src/main/res/drawable/ic_launcher_background.xml` (or `res/values/ic_launcher_background.xml`) for the app's exact official brand colors and gradient direction! For example, `<gradient android:startX="0" android:startY="0" android:endX="108" android:endY="108">` maps to `backdropAngle: 135` with the start and end hex colors in `backdropColors`.
- Use `iconScale: 1` for full-bleed square icons without baked-in rounded corners. Use `iconScale > 1` (e.g. `1.08–1.15`) only when cropping baked-in rounded corners or padding.
- Note that `backdropColors` + `backdropAngle` also power the Detail screen's blurred backdrop wash fallback when no feature graphic is set.

### 2. Feature Graphic (`--kind feature`, max width 1600px)
Rendered full-bleed (`BoxFit.cover`, ~250dp tall with a dark bottom scrim) as the hero banner on the App Detail screen.
- **Best source**: Official Google Play 1024×500 feature graphic (embedded in the Play Store page's `AF_initDataCallback` `ds:5` block — request full resolution by appending `=s0` to the `play-lh.googleusercontent.com/...` URL and verify dimensions with `file`).
- **Alternatives**: Clean official website hero banner or press kit artwork without video play buttons or heavy text overlays.
- If no clean banner exists, omit `feature` — the Detail screen falls back cleanly to the tile backdrop wash.

### 3. Screenshots (`--kind screenshot`, max width 1920px + 480px thumb)
- **Google Play listing**: Extract `<img>` tags with `alt="Screenshot image"`, deduplicate base `play-lh.googleusercontent.com/<id>` URLs, and download full resolution with `=s0`.
- **GitHub README / website**: Official `user-attachments/assets/...` or `docs/` screenshots.
- Curate **3–6 crisp, non-redundant** screenshots and assign intentional `--order` (`0, 1, 2, ...`):
  1. Main app UI / library / home view
  2. Detail / settings / core workflow view
  3. In-game / active runtime view (e.g. showing HUD, overlay, or emulation)
  4. Secondary features / sign-in / onboarding screen

### Provenance Fields
Every `apps assets add` call requires accurate `--source-url` and `--rights`:
- Repo asset: `--source-url "https://github.com/<owner>/<repo>/blob/<branch>/<path>" --rights "<SPDX> upstream repository (<owner>/<repo>)"`
- Play Store asset: `--source-url "https://play.google.com/store/apps/details?id=<pkg>" --rights "Official <App> Google Play listing feature graphic"` (or `screenshot`)

---

## Step 3: Inspect the APK Locally (Rehost Mode)

Download the release APK(s) to your scratch directory and inspect them before registering the app or certs:

```bash
ANDROID_HOME=$HOME/Android/Sdk ./tshop apps releases inspect /tmp/tshop-onboard-<slug>/<file>.apk --json
```

Verify the ground-truth facts from the binary (never rely solely on READMEs):
- `packageName` — exact Android application ID (must match `app.json`)
- `versionCode` & `versionName`
- `minSdk` & `targetSdk` — Gate 7 quarantines `targetSdk < 24`; mention the Android version corresponding to `minSdk` in `compatNotes`
- `abis` — Gate 8 quarantines APKs missing `arm64-v8a`
- `signature.verified` — must be `true` with `v2` or `v3` enabled (v1-only is rejected)
- `signature.certFingerprints` — **check for multiple certs!** APKs using APK Signature Scheme v3.1 key rotation report **both** the rotated API 33+ cert and the legacy API 24–32 lineage cert. Register **every** verified cert with `apps certs add` (do not rely on `--allow-add-cert`, which only adds a single cert) so both older and newer Android devices match `allowedSigningCerts`.
- `signingBlock.unknownBlockIds` — must be empty (Play Frosting or unrecognized block IDs trigger quarantine)
- `manifest` — `debuggable`, `testOnly`, and `usesCleartextTraffic` must be `false`; check `sensitiveServices` (`VpnService`, `InputMethod`, `AccessibilityService`)

If `inspect` returns unexpected `null` or empty fields on a valid APK, verify directly with `aapt2 dump badging <apk>` and `apksigner verify --verbose --print-certs <apk>` to distinguish an APK issue from a CLI parser gap.

---

## Step 4: Author Metadata & Onboard via CLI

### Category & Writing Guidelines
- `primaryCategory`: lowercase category slug ID from `store categories list` (default seeded IDs: `emulators`, `frontends`, `games`, `utilities`, plus any custom categories such as `recomps`; create new categories with `store categories add <slug> --name "<Name>"`). (PC compatibility layers / runners such as Winlator and GameNative belong in `emulators` unless a dedicated category exists.)
- `summary`: crisp one-liner describing what the app does on an Android handheld.
- `description`: 2–3 clear, factual paragraphs (plain text only — no Markdown or HTML).
- `compatNotes`: 2–4 concise bullets covering minimum Android version (`minSdk`), GPU/driver expectations, and controller/handheld UX.
- `searchTags`: lowercase search terms users actually type (systems, storefronts, engines, upstream/fork names).
- `seedRank`: positive integer controlling initial popularity ordering before live stats accumulate (lower ranks higher; e.g. `10`–`100`).

### Example `app.json`

```json
{
  "packageName": "app.example",
  "slug": "example",
  "rehostMode": "rehost",
  "landingUrl": null,
  "landingReason": null,
  "name": { "en": "Example App" },
  "summary": { "en": "Concise one-line summary for Android handhelds." },
  "description": {
    "en": [
      "First paragraph describing core functionality.",
      "Second paragraph covering handheld/controller UX and key features."
    ]
  },
  "compatNotes": {
    "en": [
      "Requires Android 8.0+ (API 26) and an arm64-v8a device.",
      "Full gamepad navigation supported."
    ]
  },
  "publisher": "Example Team",
  "homepageUrl": "https://example.org",
  "primaryCategory": "emulators",
  "searchTags": ["emulator", "retro", "example"],
  "capabilities": [],
  "backdropColors": ["#D74EE9", "#49D0EE"],
  "backdropAngle": 135,
  "iconScale": 1,
  "seedRank": 100,
  "editorialPin": null,
  "sourceType": "github_release",
  "sourceConfig": {
    "repo": "owner/repo",
    "includePrereleases": false,
    "assetRegex": "^example-v[0-9.]+\\.apk$"
  },
  "licenseSpdx": "GPL-3.0-only",
  "licenseNotes": null
}
```

### Execute the Onboarding Sequence (from the repo root)

1. **Create or update the app record (starts in `draft` status):**
   ```bash
   ./tshop --url <ADMIN_URL> apps apply -f /tmp/tshop-onboard-<slug>/app.json \
     --reason "Initial onboarding of <App>"
   ```

2. **Register all verified signing certificates (rehost mode):**
   ```bash
   ./tshop --url <ADMIN_URL> apps certs add <pkg> <sha256> \
     --label "Official release key" \
     --reason "Verified from official upstream <version> release APK"
   ```
   Repeat for any v3.1 lineage certificate reported by `inspect`.

3. **Upload icon, feature graphic (if available), and ordered screenshots:**
   ```bash
   ./tshop --url <ADMIN_URL> apps assets add <pkg> \
     --kind icon -f /tmp/tshop-onboard-<slug>/icon.png \
     --source-url "<url>" --rights "<rights>"

   ./tshop --url <ADMIN_URL> apps assets add <pkg> \
     --kind feature -f /tmp/tshop-onboard-<slug>/feature.png \
     --source-url "<url>" --rights "<rights>"

   ./tshop --url <ADMIN_URL> apps assets add <pkg> \
     --kind screenshot -f /tmp/tshop-onboard-<slug>/shot0.png --order 0 \
     --source-url "<url>" --rights "<rights>"
   ```

4. **Validate, upload, and promote the release:**
   - **Rehost mode:**
     ```bash
     ANDROID_HOME=$HOME/Android/Sdk ./tshop --url <ADMIN_URL> apps releases add <pkg> \
       /tmp/tshop-onboard-<slug>/<file>.apk \
       --upstream-url "<official-download-url>" \
       --released-at "<ISO-8601-upstream-published_at>" \
       --changelog "Clean user-facing bullet 1" \
       --changelog "Clean user-facing bullet 2" \
       --promote
     ```
     - Distill upstream release notes into 3–6 readable bullets (strip PR links, `@handles`, and HTML).
     - APKs ≥ 50 MB automatically use 25 MB chunked R2 multipart uploads; large APKs (500 MB+) can take 1–2 minutes, so allow sufficient command timeout.
     - If a quarantine gate fires legitimately, inspect the exact reason first and only pass `--override-quarantine --reason "<justification>"` after confirming it is safe.
   - **Landing mode:**
     ```bash
     ./tshop --url <ADMIN_URL> apps releases add <pkg> --landing \
       --version-name "<version>" \
       --released-at "<ISO-8601>" \
       --changelog "Summary of latest upstream release" \
       --promote
     ```

5. **Mark the app as `published`:**
   ```bash
   ./tshop --url <ADMIN_URL> apps publish <pkg> \
     --reason "Launch <App> <version>"
   ```

---

## Step 5: Verify & Publish the Signed Catalog Snapshot

1. **Verify the app's D1/R2 state:**
   ```bash
   ./tshop --url <ADMIN_URL> apps get <pkg>
   ./tshop --url <ADMIN_URL> apps assets list <pkg>
   ./tshop --url <ADMIN_URL> apps certs list <pkg>
   ./tshop --url <ADMIN_URL> apps releases list <pkg>
   ```

2. **Dry-run the catalog publish** to verify all 6 hard invariants (`catalog_schema`, `apk_existence`, `entry_count_drop`, `monotonic_generated_at`, `capability_tags`, `entry_completeness`) without triggering a 1Password prompt:
   ```bash
   ./tshop --url <ADMIN_URL> publish --dry-run --allow-dev-key
   ```
   (Omit `--allow-dev-key` on localhost `http://127.0.0.1:8787`, or pass `--op` instead if you also want to verify 1Password key lookup.)

3. **Publish the signed catalog snapshot:**
   - **Staging (`https://staging.tshop.dev`):**
     ```bash
     ./tshop --url https://staging.tshop.dev publish --op
     ```
   - **Production (`https://tshop.dev`, once launched)** — include `--backup`:
     ```bash
     ./tshop --url https://tshop.dev publish --op --backup
     ```
   - **Local dev** — uses the built-in dev key:
     ```bash
     ./tshop --url http://127.0.0.1:8787 publish
     ```

   > **1Password `--op` note:** `--op` invokes the 1Password CLI and may trigger an interactive desktop/biometric authorization prompt. If it exits with `authorization timeout`, do **not** retry in a loop — stop and give the user the exact publish command to run once they are ready to approve the prompt.

4. **Verify the live `pointer.json` signature** after publish completes (the unified Worker serves `pointer.json` from the same `<ADMIN_URL>` origin):
   ```bash
   PUBKEY=$(./tshop --url <ADMIN_URL> publish keys pubkey --op)
   ./tshop publish keys verify <ADMIN_URL>/pointer.json --pubkey "$PUBKEY"
   ```
   (On localhost `http://127.0.0.1:8787`, omit `--pubkey` — `keys verify` uses the built-in dev public key automatically.)

---

## Common Pitfalls

| Pitfall | Fix |
|---|---|
| Running `bun tshop` from repo root fails with syntax error | Use `./tshop ...` from the repo root (do not invoke the `./tshop` bash wrapper through `bun`) |
| `ENOTFOUND tshop.dev` | Production `https://tshop.dev` is not live yet; target `https://staging.tshop.dev` or `http://127.0.0.1:8787` |
| `build_tools_error` on `inspect` or `releases add` | Prefix with `ANDROID_HOME=$HOME/Android/Sdk` (requires build-tools >= 30, != 33.x) |
| Untrusted cert quarantine on v3.1 key-rotated APK | Register **all** certs shown by `apps releases inspect` via `apps certs add` before `apps releases add` |
| `capability_tags` invariant failure on `publish` | Only use tags returned by `store tags list`; otherwise use `"capabilities": []` |
| Play Store scraper grabs unrelated app icons | Filter strictly for `alt="Screenshot image"`, use `=s0` for full-res, and visually inspect every downloaded file |
| `1Password authorization timeout` during `publish --op` | Stop and hand the exact `publish` command to the user so they can approve the 1Password prompt |
