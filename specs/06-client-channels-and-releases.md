# tShop client release channels

> Build flavors, signing key isolation, self-update behavior, and CI/CD
> publishing for the **Dev**, **Staging**, and **Release** tShop Android client
> channels.

This specification builds on [05-server-architecture.md](05-server-architecture.md)
(specifically `client_releases`, signed `pointer.json`, and
[tShop self-update](05-server-architecture.md#tshop-self-update)) and defines
how the tShop client itself is built, signed, verified, distributed, and
self-updated across three isolated channels.

---

## Goals & invariants

1. **Three isolated channels:** `dev`, `staging`, and `release` can be installed
   **side by side** on the same Android handheld with zero package, cache,
   broadcast, or signing-key overlap.
2. **Single compile-time channel switch:** `--dart-define=TSHOP_CHANNEL=<dev|staging|release>`
   drives both Flutter Dart configuration and Android Gradle (`applicationIdSuffix`,
   launcher label, `versionNameSuffix`). It is impossible to accidentally pair a
   staging package ID with dev or production endpoints/keys.
3. **Strict Ed25519 key isolation:**
   - `dev` trusts only the development signing key (`tshop-dev-1`).
   - `staging` trusts only the staging Ed25519 public key(s) burned into the
     APK — never `tshop-dev-1`, never production keys.
   - `release` trusts only production Ed25519 public key(s) — never `tshop-dev-1`
     or staging keys.
4. **Dev never self-updates:** Dev builds point at the developer's local/Tailscale
   server and explicitly disable client self-update checks and
   `minClientVersionCode` blocking.
5. **Least-privilege CI auth:** GitHub Actions authenticates to the Admin Worker
   using a narrow `CI_CLIENT_RELEASE_TOKEN` scoped strictly to APK uploads,
   `client_releases`, and `publish` endpoints — never full catalog admin access.

---

## Channel matrix

| Property | Dev (`dev`) | Staging (`staging`) | Release (`release`) |
| --- | --- | --- | --- |
| Status | Active | Active | Specified (activate when `tshop.dev` launches) |
| Android `applicationId` | `dev.anais.tshop.dev` | `dev.anais.tshop.staging` | `dev.anais.tshop` |
| Android launcher label | `tShop Dev` | `tShop Staging` | `tShop` |
| `versionCode` | `git rev-list --count HEAD` | `git rev-list --count HEAD` | `git rev-list --count HEAD` |
| `versionName` | `<package.json>` | `<package.json>-staging` | `<package.json>` |
| Default catalog origin | `http://tisiphone.snowy-sole.ts.net:8787` (Android)<br>`http://127.0.0.1:8787` (web/desktop) | `https://staging.tshop.dev` | `https://tshop.dev` |
| Catalog origin override | `--dart-define=TSHOP_CATALOG_BASE_URL=...` | `--dart-define=TSHOP_CATALOG_BASE_URL=...` | `--dart-define=TSHOP_CATALOG_BASE_URL=...` |
| Trusted Ed25519 key(s) | `tshop-dev-1` (`DEV_PUBLIC_KEY_BASE64`) | `tshop-2026-11-30` (`iG11H92PIst5XqlMPa6zhWwmS6esMtZ8yKKGE59FBOo=`) | Production key(s) TBD (isolated from dev & staging) |
| Build-time key injection | Optional (`TSHOP_TRUSTED_KEY_ID` + `TSHOP_TRUSTED_PUBLIC_KEY`) | Optional (merges with burned-in staging key for rotation) | Optional (merges with burned-in release key for rotation) |
| Client self-updates | **Disabled** (`selfUpdateEnabled = false`) | **Enabled** (`selfUpdateEnabled = true`) | **Enabled** (`selfUpdateEnabled = true`) |
| `minClientVersionCode` floor | Ignored | Enforced | Enforced |
| Android APK signing | Debug keystore (local) | Release keystore (`ANDROID_KEYSTORE_*`) | Release keystore (`ANDROID_KEYSTORE_*`) |
| Build trigger | Local `./flutterw run` / `--debug` | GitHub Actions push to `main` (or `workflow_dispatch`) | GitHub Actions `release: [published]` |
| Publish destination | None (developer runs locally) | `https://staging.tshop.dev` (`admin-r2`) | `https://tshop.dev` (Pages / production pipeline) |

---

## Side-by-side coexistence on Android

All three channels coexist safely on the same device:

- **Package identity:** `dev.anais.tshop.dev`, `dev.anais.tshop.staging`, and
  `dev.anais.tshop` are distinct Android packages with separate `/data/data/*`
  app directories, separate catalog/image caches, and separate "Install unknown
  apps" grants.
- **Launcher identity:** `AndroidManifest.xml` uses `android:label="${appLabel}"`
  resolved by Gradle to `tShop Dev`, `tShop Staging`, or `tShop` so handheld
  launchers clearly distinguish installed channels.
- **PackageInstaller broadcasts:** `PackageInstallerBridge.installResultAction`
  scopes the session callback action to `"${context.packageName}.INSTALL_RESULT"`,
  preventing cross-channel broadcast collisions.
- **Runtime self-identification:** `PackageScanner.deviceInfo` reads
  `context.packageName`, `longVersionCode`, and `versionName` directly from
  Android's `PackageManager` and exposes them on Dart's `DeviceInfo`. The client
  never guesses which package ID or version code is running.
- **Signing continuity:** Android requires an in-place self-update APK to match
  the installed APK's signing certificate. Every staging build on `main` must
  therefore be signed with the same persistent release keystore stored in
  `ANDROID_KEYSTORE_BASE64`.

---

## Build & configuration contract

### Compile-time defines

| `--dart-define` key | Purpose | Default |
| --- | --- | --- |
| `TSHOP_CHANNEL` | Selects `dev`, `staging`, or `release`. Read by both Dart (`TshopConfig`) and Gradle (`build.gradle.kts`). | `dev` in debug/profile mode; `release` in `--release` mode |
| `TSHOP_CATALOG_BASE_URL` | Overrides the channel's default catalog base URL. | Channel default from the matrix above |
| `TSHOP_TRUSTED_KEY_ID` | Optional Ed25519 `keyId` added to the channel's trusted key map at build time (must be paired with `TSHOP_TRUSTED_PUBLIC_KEY`). | Empty |
| `TSHOP_TRUSTED_PUBLIC_KEY` | Optional base64 raw 32-byte Ed25519 public key paired with `TSHOP_TRUSTED_KEY_ID`. | Empty |

### Gradle channel resolution

`client/android/app/build.gradle.kts` decodes Flutter's base64-encoded
`dart-defines` Gradle property:

- `debug` build type always keeps `applicationIdSuffix = ".dev"` and
  `manifestPlaceholders["appLabel"] = "tShop Dev"`. Developers run `./flutterw run`
  with zero extra flags.
- `release` build type inspects `TSHOP_CHANNEL`:
  - `staging` -> `applicationIdSuffix = ".staging"`,
    `versionNameSuffix = "-staging"`,
    `manifestPlaceholders["appLabel"] = "tShop Staging"`.
  - `release` (or unset) -> no suffix (`dev.anais.tshop`),
    `manifestPlaceholders["appLabel"] = "tShop"`.
- `versionCode` is computed from `git rev-list --count HEAD`, so CI checkouts
  **must** use `fetch-depth: 0` to keep `versionCode` strictly monotonic on
  `main`.

### Key rotation

`CatalogVerifier` accepts a `Map<String, String>` (`keyId -> base64 pubkey`) per
channel. Rotating a channel's signing key is a zero-downtime, two-step process:

1. Generate the new Ed25519 keypair and add the new `keyId -> publicKey` entry
   alongside the existing key in that channel's trusted map (or inject it via
   `TSHOP_TRUSTED_KEY_ID` / `TSHOP_TRUSTED_PUBLIC_KEY`). Ship a client update so
   devices trust both old and new keys.
2. Switch the publisher (`TSHOP_STAGING_SIGNING_KEY_ID` + private key secret) to
   sign `pointer.json` with the new key. Once old clients are below
   `minClientVersionCode`, retire the old public key from the client map.

---

## Client self-update flow

Per [05-server-architecture.md](05-server-architecture.md#tshop-self-update),
client self-updates are managed separately from catalog apps in D1's
`client_releases` table and delivered inside the signed catalog snapshot:

- `pointer.json` carries `minClientVersionCode`.
- `catalog-<sha256>.json` carries the top-level `client` object
  (`CatalogClientRelease`: `versionCode`, `versionName`, `releasedAt`, `notes`,
  `sha256`, `sizeBytes`, `minSdk`, `upstreamUrl`).

### Evaluation rules

1. **Dev channel opt-out:** When `config.selfUpdateEnabled` is `false` (`dev`),
   the client ignores `catalog.client` and `pointer.minClientVersionCode`.
2. **Normal update available:** When `config.selfUpdateEnabled` is `true`,
   `deviceInfo.appVersionCode > 0`, `deviceInfo.appPackageName` is non-empty,
   and `catalog.client.versionCode > deviceInfo.appVersionCode`:
   - The client synthesizes a Library-only `CatalogEntry` whose `packageName` is
     `deviceInfo.appPackageName` (e.g. `dev.anais.tshop.staging`), with a single
     universal `CatalogVariant` built from `catalog.client` and the bundled tShop
     icon asset (`assets/icons/tshop.png`).
   - That entry **never appears in Browse**.
   - In **Library**, it appears **first** in the **Updates available** shelf
     (immediately after the `Update All` action tile), counts toward the Library
     tab badge, and while downloading/verifying/installing appears in the
     **Queue** shelf.
   - Activating the tShop tile in Library starts (or confirms/retries) the
     self-update directly instead of opening a catalog Detail route.
   - **Update All** includes the self-update entry, and
     `InstallQueueNotifier.updateAll` always enqueues self-updates **last** so
     all other app updates finish before Android restarts tShop to replace
     itself.
3. **Below `minClientVersionCode` floor:** When `config.selfUpdateEnabled` is
   `true` and `pointer.minClientVersionCode > deviceInfo.appVersionCode`:
   - After verifying `pointer.json`'s Ed25519 signature and the catalog payload's
     `catalogSha256`, the client **does not replace** its active catalog entries
     (continuing to display the last verified catalog as if offline, or failing
     cleanly if no prior verified catalog exists yet).
   - It extracts `newCatalog.client` (if newer than `appVersionCode`) onto
     `CatalogState.requiredClientUpdate` so Library surfaces the tShop
     self-update tile with a summary explaining that updating tShop is required
     to load newer catalogs.
4. **APK download & verification:** Self-update downloads use the exact same
   `ApkDownloader` streaming SHA-256 + byte-size verification pipeline and
   respect Privacy Mode (`catalog.client.upstreamUrl` when enabled;
   `${apkBaseUrl}/${sha256}.apk?r=update` otherwise).

---

## CI/CD publishing pipeline

### Scoped CI authentication (`CI_CLIENT_RELEASE_TOKEN`)

`admin.staging.tshop.dev/api/admin/*` runs directly on the Cloudflare Worker
(Cloudflare Access protects `admin.staging.tshop.dev`, with a Bypass policy on
`admin.staging.tshop.dev/api/*` so Bearer tokens reach the Worker). Interactive
`cli_tokens` expire after 30 days, and `job_tokens` are publish-only (blocked on
APK uploads and `client_releases`).

To support unattended, least-privilege CI releases:

- The Admin Worker accepts an optional Wrangler secret `CI_CLIENT_RELEASE_TOKEN`.
- Bearer token verification compares the SHA-256 digest of the incoming token
  against `sha256(CI_CLIENT_RELEASE_TOKEN)` in constant time.
- Authenticated identity is `{ actor: "ci:client-release", authKind: "ci_client_release", expiresAt: null }`.
- Allowed routes (scopes `"client_release"`, `"publish"`, and `"auth"`):
  - `GET /api/auth/whoami`
  - `POST /api/admin/uploads/apk/init`
  - `PUT /api/admin/uploads/apk/:sha256`
  - `PUT /api/admin/uploads/apk/:sha256/parts/:partNumber`
  - `POST /api/admin/uploads/apk/:sha256/complete`
  - `GET/POST /api/admin/client-releases`
  - `POST /api/admin/client-releases/:versionCode/set-current`
  - `POST /api/admin/publish/bundle`, `POST /api/admin/publish/verify-apks`,
    `PUT /api/admin/publish/r2-artifacts`, `POST /api/admin/publish/receipt`,
    `GET /api/admin/assets/art/:filename`
- All other admin routes (`/api/admin/apps/*`, certs, releases, GC, degrade
  settings, capability tags, alerts) return `403 forbidden`.
- `POST /api/admin/client-releases` is **idempotent** when re-submitted for an
  existing `versionCode` with identical `sha256` and `sizeBytes` (ensuring
  `isCurrent` is updated when requested and returning `200`), so GHA workflow
  re-runs on the same commit succeed cleanly. A mismatched `sha256` for the same
  `versionCode` still fails with `409 conflict`.

### Public current-client APK endpoint (`GET /tshop.apk`)

For direct sideloading from a browser or device (without parsing
`pointer.json`), the Worker exposes:

- `GET /tshop.apk` (and alias `GET /apk/tshop.apk`, plus `HEAD`/`OPTIONS`/`Range`)

When a client release is marked current (`POST /api/admin/client-releases` with
`setCurrent: true`, or `POST /api/admin/client-releases/:versionCode/set-current`),
the admin handler writes a small JSON pointer at `client/current.json` in
`APKS_BUCKET` (`{ sha256, versionCode, versionName }`). Both the combined
staging/dev Worker (`server/src/index.ts`) and the isolated download Worker
(`server/src/dl-worker.ts`, preserving Trust Boundary #1 with zero `CATALOG_DB`
binding) stream the current client APK directly with:

- `Content-Type: application/vnd.android.package-archive`
- `Content-Disposition: attachment; filename="tshop-<versionName>.apk"`
- `Cache-Control: public, max-age=60`
- `X-Tshop-Client-Sha256` and `X-Tshop-Client-Version-Code` headers

Example: `https://staging.tshop.dev/tshop.apk` always downloads the latest
published Staging APK.

### Staging pipeline (active — `.github/workflows/client.yml`)

```mermaid
flowchart LR
  prEvent["PR / Push to main"] --> checkBuild["Job: check-and-build\nformat, analyze, test, web,\nbuild staging APK"]
  checkBuild --> artifact["Upload artifact\ntshop-staging-android-apk"]
  artifact -->|"push to main or workflow_dispatch"| pubJob["Job: publish-staging\nenv: staging\nconcurrency: serialized"]
  pubJob --> addClient["tshop store client add\n--set-current"]
  addClient --> pubCat["tshop publish\n--target admin-r2"]
  pubCat --> verifyPtr["tshop publish keys verify\nstaging.tshop.dev/pointer.json"]
```

1. **`check-and-build` (runs on PRs, pushes to `main`, and `workflow_dispatch`):**
   - Checks out with `fetch-depth: 0` so `versionCode` equals the git commit count.
   - Runs `./dartw format --set-exit-if-changed .`, `./flutterw analyze --fatal-infos`,
     `./flutterw test`, and `./flutterw build web --no-wasm-dry-run`.
   - Builds `./flutterw build apk --release --dart-define=TSHOP_CHANNEL=staging`
     signed with `ANDROID_KEYSTORE_*` (falling back to debug signing on fork PRs).
   - Uploads `tshop-staging-android-apk` artifact.
2. **`publish-staging` (runs on `push` to `main` and `workflow_dispatch` only):**
   - Uses GitHub `environment: staging` and a dedicated serialized concurrency
     group (`publish-staging-client`, `cancel-in-progress: false`) so concurrent
     pushes cannot race on `generatedAt` or `is_current`.
   - Installs Bun, JDK 21, and Android SDK `build-tools;35.0.0` (`aapt2` +
     `apksigner` required by `tshop store client add`).
   - Downloads the staging APK, computes its SHA-256, and registers it:
     ```bash
     bun run cli/src/bin.ts \
       --url https://admin.staging.tshop.dev \
       --token "$TSHOP_STAGING_CI_TOKEN" \
       store client add "$APK_PATH" \
       --upstream-url "https://staging.tshop.dev/apk/${APK_SHA256}.apk" \
       --min-supported "${STAGING_MIN_CLIENT_VERSION_CODE:-1}" \
       --notes "Staging build (${SHORT_SHA})" \
       --set-current
     ```
   - Publishes the updated staging catalog and signed `pointer.json` to R2:
     ```bash
     bun run cli/src/bin.ts \
       --url https://admin.staging.tshop.dev \
       --token "$TSHOP_STAGING_CI_TOKEN" \
       publish \
       --target admin-r2 \
       --key-id "$TSHOP_STAGING_SIGNING_KEY_ID"
     ```
     (reading the private seed from `TSHOP_SIGNING_PRIVATE_KEY`).
   - Verifies `https://staging.tshop.dev/pointer.json` end-to-end with
     `tshop publish keys verify`.

### Release pipeline (future — activate when `tshop.dev` launches)

When production `tshop.dev` infrastructure is ready:

1. Generate a dedicated production Ed25519 keypair (completely separate from
   `tshop-dev-1` and staging's `tshop-2026-11-30`) and commit its public key into
   `releaseTrustedCatalogKeys` in `client/lib/src/catalog/catalog_verifier.dart`.
2. Add a release workflow triggered on `on: release: types: [published]` using
   GitHub `environment: production`:
   - Builds `./flutterw build apk --release --dart-define=TSHOP_CHANNEL=release`
     signed with the production release keystore.
   - Uploads the signed APK (`tshop-<tag>.apk`) as a GitHub Release asset so
     `upstreamUrl` points to the immutable GitHub Release download URL (honoring
     Privacy Mode without touching `tshop.dev`).
   - Registers the APK via `tshop store client add --set-current` against
     production Admin API using a production `CI_CLIENT_RELEASE_TOKEN`.
   - Triggers a production catalog publish through the production signing
     pipeline (`tshop-signer` or production publish job — production Ed25519
     private key need not reside in GitHub Actions if `tshop-signer` handles
     production signing).

---

## Provisioning & operations runbook (Staging)

1. **Staging Ed25519 signing key:**
   - Already generated in 1Password item `"tShop Signing Key (staging.tshop.dev)"`
     (`keyId`: `tshop-2026-11-30`, public key:
     `iG11H92PIst5XqlMPa6zhWwmS6esMtZ8yKKGE59FBOo=`).
   - Public key is committed in `client/lib/src/catalog/catalog_verifier.dart`.
2. **Deploy Worker & set scoped CI token secret on Cloudflare:**
   ```bash
   # Generate a 32-byte random token (keep in 1Password and set in both places)
   openssl rand -base64 32 | tr -d '\n'

   # Set on the tshop-staging Worker
   cd server
   bunx wrangler secret put CI_CLIENT_RELEASE_TOKEN --config wrangler.staging.jsonc
   ```
3. **Configure GitHub `staging` environment secrets:**
   - `TSHOP_STAGING_CI_TOKEN` — exact same token set in `CI_CLIENT_RELEASE_TOKEN`
   - `TSHOP_STAGING_SIGNING_KEY_ID` — `tshop-2026-11-30`
   - `TSHOP_STAGING_SIGNING_PRIVATE_KEY` — base64 32-byte Ed25519 private seed
     from 1Password item `"tShop Signing Key (staging.tshop.dev)"`
   - Optional GitHub `staging` environment variable:
     - `STAGING_MIN_CLIENT_VERSION_CODE` (defaults to `1`)
4. **First staging build & verification:**
   - Push to `main` (or trigger `Client` workflow via `workflow_dispatch`).
   - Confirm `https://staging.tshop.dev/pointer.json` returns `200`, verifies
     against `iG11H92PIst5XqlMPa6zhWwmS6esMtZ8yKKGE59FBOo=`, and its catalog's
     `client` block references the uploaded APK.
   - Sideload the first staging APK onto an Android device, confirm launcher
     shows `tShop Staging` (`dev.anais.tshop.staging`) alongside `tShop Dev`
     (`dev.anais.tshop.dev`), and verify subsequent pushes to `main` surface a
     tShop self-update tile in Library's **Updates available** shelf.
