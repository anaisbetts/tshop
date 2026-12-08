# tShop Production Deployment & Promotion Architecture

> End-to-end production deployment strategy for `tshop.dev` across three
> decoupled planes: **Server & `/demo` promotion**, **Android Client releases**,
> and **Staging → Production catalog data sync**.

This specification builds on [05-server-architecture.md](05-server-architecture.md),
[06-client-channels-and-releases.md](06-client-channels-and-releases.md), and
[07-admin-console.md](07-admin-console.md). While `main` continuously deploys to
`staging.tshop.dev`, production (`tshop.dev`) separates code promotion, client
releases, and catalog content updates so each moves at its natural cadence
without coupling or ceremony.

---

## Goals & invariants

1. **Three independent release planes:**
   - **Server & `/demo` Worker code** promotes manually via GitHub Actions
     `workflow_dispatch`, defaulting to the latest commit already verified on
     `staging.tshop.dev`.
   - **Android Release client (`dev.anais.tshop`)** ships explicitly via GitHub
     Release (`vX.Y.Z` tag + version bump), completely decoupled from server
     deploys.
   - **Catalog data (apps, releases, artwork, APKs)** syncs automatically from
     staging to production via an hourly cron job on a persistent local machine
     using incremental `store dump` + `store restore --catalog-only`.
2. **Staging-verified by default, break-glass when needed:** Production server
   deploys default to the exact `main` commit SHA that last passed
   `deploy-staging`, eliminating the "merged something broken 5 minutes ago"
   race. An explicit `ref` + `skip_staging_check` override remains available for
   emergencies.
3. **Zero data loss on catalog sync:** Promoting catalog data from staging to
   production must **never** overwrite production `client_releases`,
   `client/current.json` (`/tshop.apk`), `store_settings`, or `ANALYTICS_DB`
   (`completions`, `install_failures`).
4. **Backward-compatible D1 migrations & instant Worker rollback:** Every D1
   migration follows expand-and-contract so a Worker rollback never crashes on
   the new schema. Failed post-deploy smoke checks trigger an automatic
   `wrangler rollback`.
5. **Solo-maintainer ergonomics with strict secret boundaries:** No self-review
   approval gates on `environment: production`. Instead, GitHub Environment
   deployment branch/tag rules restrict production secrets strictly to `main`
   and `v*` tags, while dedicated production Cloudflare tokens, Ed25519 signing
   keys, and scoped Worker tokens isolate prod from staging and dev.

---

## Topology overview

```mermaid
flowchart TB
  subgraph Main["GitHub main branch"]
    pushMain["Push to main"] --> ciStaging["ci.yml -> deploy-staging.yml"]
    ciStaging --> stagingEnv["staging.tshop.dev\n(Worker + /demo + Staging APK)"]
  end

  subgraph Plane1["Plane 1: Server & /demo (Manual)"]
    dispatch["workflow_dispatch\ndeploy-production.yml"] --> resolveSha["Resolve latest staging-verified\nmain SHA (or explicit ref)"]
    resolveSha --> buildProd["Build Void server +\nFlutter web /demo (release)"]
    buildProd --> d1Mig["Capture D1 Time Travel bookmarks\n+ Apply prod D1 migrations"]
    d1Mig --> deployProd["wrangler deploy -> tshop.dev"]
    deployProd --> smoke["Smoke checks\n(assert live commit SHA)"]
    smoke -->|"fail"| rollback["Auto wrangler rollback"]
  end

  subgraph Plane2["Plane 2: Client Release (GitHub Release)"]
    ghRel["GitHub Release published\n(tag vX.Y.Z)"] --> buildApk["Build release APK\n(shared Android keystore)"]
    buildApk --> attachApk["Attach tshop-vX.Y.Z.apk\nto GitHub Release"]
    attachApk --> regClient["tshop store client add --set-current\n(upstreamUrl = GH Release URL)"]
    regClient --> pubRel["tshop publish (prod Ed25519 key)\n-> tshop.dev/pointer.json"]
  end

  subgraph Plane3["Plane 3: Catalog Sync (Hourly Local Cron)"]
    cron["Hourly cron on persistent host"] --> pollHash["Hash staging catalog.json\n(strip client + generatedAt)"]
    pollHash -->|"unchanged"| exitOk["No-op exit 0"]
    pollHash -->|"changed"| dumpStg["tshop --url staging store dump\n<cache-dir> --prune"]
    dumpStg --> restoreProd["tshop --url prod store restore\n--force --catalog-only"]
    restoreProd --> pubSync["tshop --url prod publish\n(prod Ed25519 key)"]
  end

  stagingEnv -.->|"verified SHA"| resolveSha
  stagingEnv -.->|"catalog content"| pollHash
```

---

## Environment matrix

| Resource / Setting | Dev (`dev`) | Staging (`staging`) | Production (`production`) |
| --- | --- | --- | --- |
| Worker name | Local `vp dev` | `tshop-staging` | `tshop-prod` |
| Wrangler config | `.void-wrangler.jsonc` | `server/wrangler.staging.jsonc` | `server/wrangler.prod.jsonc` |
| Origin | `http://127.0.0.1:8787` | `https://staging.tshop.dev` | `https://tshop.dev` |
| `CATALOG_DB` | Local D1 | `tshop-catalog-staging` | `tshop-catalog-prod` |
| `ANALYTICS_DB` | Local D1 | `tshop-analytics-staging` | `tshop-analytics-prod` |
| `APKS_BUCKET` | Local R2 | `tshop-apks-staging` | `tshop-apks-prod` |
| `ASSETS_BUCKET` | Local R2 | `tshop-assets-staging` | `tshop-assets-prod` |
| CF Access app (`/auth/cli`) | Disabled (`DEV_AUTH_MODE=1`) | Staging Access app (`CF_ACCESS_AUD`) | Dedicated Prod Access app (`CF_ACCESS_AUD`) |
| Ed25519 signing key | `tshop-dev-1` | `tshop-2026-11-30` | Dedicated prod key (e.g. `tshop-prod-2026-12`) |
| Android APK keystore | Debug keystore | Shared release keystore (`ANDROID_KEYSTORE_*`) | Shared release keystore (`ANDROID_KEYSTORE_*`) |
| Observability sampling | N/A | `0.1` (10%) | `0.1` (10% logs & traces; raise during incidents) |
| GitHub Environment | None | `staging` | `production` (no required reviewer; branch/tag policy: `main`, `v*`) |
| Server deploy trigger | Local dev | Auto on push to `main` | Manual `workflow_dispatch` (`deploy-production.yml`) |
| `/demo` build source | Local Flutter web | Push to `main` (cached in R2) | Built by `deploy-production.yml` (`TSHOP_CHANNEL=release`) |
| Client APK publish | None | Auto on push to `main` | GitHub Release `published` (`release-client.yml`) |

> **Note on shared Android keystore:** Staging (`dev.anais.tshop.staging`) and
> Release (`dev.anais.tshop`) already install side-by-side via distinct
> `applicationId`s (see [06-client-channels-and-releases.md](06-client-channels-and-releases.md)).
> Reusing the existing Android release keystore across staging and release avoids
> maintaining a second keystore while preserving signing continuity. Cryptographic
> trust isolation between channels is strictly enforced by separate Ed25519
> catalog signing keys.

---

## Plane 1: Server & `/demo` production promotion

### Workflow: `.github/workflows/deploy-production.yml`

Triggered exclusively via `workflow_dispatch` (via GitHub Actions UI or
`gh workflow run deploy-production.yml`).

#### Inputs

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `ref` | `string` | `""` | Optional commit SHA or ref to deploy. When empty, automatically resolves to the latest `main` commit that succeeded in `staging`. |
| `dry_run` | `boolean` | `false` | Resolve target SHA, print commit diff and pending D1 migrations to the job summary, and exit without deploying. |
| `skip_staging_check` | `boolean` | `false` | Break-glass emergency bypass allowing a commit/ref that has not passed `deploy-staging`. |
| `run_migrations` | `boolean` | `true` | Apply pending D1 migrations before deploying the Worker. |
| `rollback` | `boolean` | `false` | Roll back `tshop-prod` to its previous Cloudflare Worker version (`wrangler rollback`) instead of deploying a new build. |

#### Concurrency & permissions

- Concurrency group: `deploy-production` with `cancel-in-progress: false` so two
  promotions can never race on D1 migrations or Worker deploys.
- Uses GitHub `environment: production` (restricted by GitHub Environment
  deployment rules to `main` and `v*` tags; no required reviewer).
- Permissions: `contents: read`, `deployments: read`, `actions: read`.

#### Step 1: Target commit resolution & staging gate

1. **Query live production state:** Fetch `https://tshop.dev/health` (tolerating
   initial bootstrap failures or older Workers that don't yet return `commit`) to
   determine `live_prod_sha`.
2. **Resolve target SHA:**
   - If `inputs.ref` is empty: query GitHub's Deployments API for the `staging`
     environment (`GET /repos/{owner}/{repo}/deployments?environment=staging&per_page=20`),
     find the most recent deployment whose latest status is `success` and whose
     `sha` is an ancestor of `origin/main`, and select that exact `sha`. Fail
     loudly if no green staging deployment is found.
   - If `inputs.ref` is provided: resolve it to a full 40-char SHA (`git rev-parse`).
     Unless `inputs.skip_staging_check == true`, verify that this SHA has a
     `success` deployment status in the `staging` environment (or fail with a
     clear message instructing either to let staging finish or pass
     `skip_staging_check=true`).
3. **Render deploy plan in `$GITHUB_STEP_SUMMARY`:**
   - Target SHA + commit subject, live prod SHA, staging verification status
     (or explicit warning banner if `skip_staging_check=true`).
   - `git log --oneline <live_prod_sha>..<target_sha>` (when `live_prod_sha` is
     known).
   - Pending migration files: `git diff --name-status <live_prod_sha>..<target_sha> -- server/migrations/`.
   - If `inputs.dry_run == true`, stop here and exit 0.

#### Step 2: Build verification, server build, & `/demo` build

Checking out `target_sha` directly:

1. **Server checks & build** (on `boat` runner):
   - `bun install --frozen-lockfile`
   - `bun run --cwd server prepare:void`
   - `bun run check && bun run typecheck && bun run test`
   - `bun run --cwd server build`
2. **Release `/demo` web build** (in parallel on `boat/from=<BOAT_CI_SNAPSHOT>`):
   - Runs `client/scripts/build-release.sh web --no-pub`, which compiles Flutter
     web with `--base-href /demo/ --dart-define=TSHOP_CHANNEL=release` (using
     the production Ed25519 public key burned into
     [`catalog_verifier.dart`](../client/lib/src/catalog/catalog_verifier.dart),
     plus optional `TSHOP_PROD_TRUSTED_KEY_ID` / `TSHOP_PROD_TRUSTED_PUBLIC_KEY`
     repo/env vars for zero-downtime key rotation).
   - Uploads ephemeral `tshop-prod-web` artifact consumed by the deploy job
     (retention 1 day; no R2 caching needed because `deploy-production` always
     builds `/demo` fresh for the promoted SHA).
3. **Asset assembly:**
   - Assembles Void Worker bundle + static assets + `client/build/web` under
     `/demo/` into `.prod-bundle` and `.prod-assets` (generalizing
     [`server/scripts/assemble-staging-assets.ts`](../server/scripts/assemble-staging-assets.ts)
     into a shared script parameterized by `--target staging|prod --require-demo`).

#### Step 3: Health provenance (`GET /health`)

Update [`server/routes/health.ts`](../server/routes/health.ts) to expose runtime
provenance from Worker bindings (`TSHOP_ENV`, `TSHOP_COMMIT`, `TSHOP_DEPLOYED_AT`,
with sensible local defaults):

```json
{
  "ok": true,
  "service": "tshop-prod",
  "env": "production",
  "commit": "a1b2c3d4e5f6...",
  "deployedAt": "2026-12-08T10:30:00Z"
}
```

`deploy-staging.yml` and `deploy-production.yml` pass
`--var TSHOP_COMMIT:<sha> --var TSHOP_DEPLOYED_AT:<iso>` at `wrangler deploy`
time (keeping `wrangler.*.jsonc` clean of mutable build metadata).

#### Step 4: D1 migrations & Time Travel safety

1. **Expand-and-contract invariant (mandatory for all migrations):**
   - Any migration deployed to production **must** remain backward-compatible
     with the currently live Worker version so an immediate `wrangler rollback`
     cannot break queries.
   - Safe in one deploy: `CREATE TABLE`, `CREATE INDEX`, additive nullable
     columns or columns with `DEFAULT`, new `CHECK` values that are a superset.
   - Destructive changes (column drops, renames, narrowing `CHECK` constraints)
     require two separate production deploys: deploy code that stops reading/writing
     the old column first, then drop it in a subsequent release.
2. **Pre-migration Time Travel bookmarks:**
   Before running `bun run --cwd server db:migrate:prod`, the workflow runs:
   ```bash
   bun run --cwd server -- wrangler d1 time-travel info tshop-catalog-prod --config wrangler.prod.jsonc
   bun run --cwd server -- wrangler d1 time-travel info tshop-analytics-prod --config wrangler.prod.jsonc
   ```
   and writes both bookmarks into `$GITHUB_STEP_SUMMARY` so an exact pre-deploy
   point-in-time restore bookmark is always recorded in the run log.
3. **Apply migrations:**
   ```bash
   bun run --cwd server db:migrate:prod
   ```
   (`wrangler d1 migrations apply tshop-catalog-prod --remote --config wrangler.prod.jsonc && wrangler d1 migrations apply tshop-analytics-prod --remote --config wrangler.prod.jsonc`).

#### Step 5: Atomic deploy, smoke checks, & automatic rollback

1. **Check for prior deployment:** Run
   `wrangler deployments list --config wrangler.prod.jsonc --json` before
   deploying to record `has_prior_version` (guards the very first bootstrap
   deploy from attempting a rollback with no prior version).
2. **Deploy Worker:**
   ```bash
   bun run --cwd server -- wrangler deploy \
     --config wrangler.prod.jsonc \
     --var "TSHOP_COMMIT:${TARGET_SHA}" \
     --var "TSHOP_DEPLOYED_AT:${DEPLOYED_AT}"
   ```
3. **Post-deploy smoke checks against `https://tshop.dev`** (5 retries, 3s backoff):
   - `GET /health` -> HTTP `200`, JSON contains `"ok":true`,
     `"env":"production"`, and `"commit":"<TARGET_SHA>"`.
   - `GET /` -> HTTP `200`, contains `<div id="app">` and `/assets/pages-client-`.
   - `GET /admin` -> HTTP `404` (hosted admin UI disabled).
   - `GET /auth/cli` -> HTTP `302` or `401` (Cloudflare Access gate active).
   - `GET /api/auth/whoami` -> HTTP `401` (Bearer auth gate from Worker).
   - `GET /demo` -> HTTP `200`, contains `<base href="/demo/">` and
     `flutter_bootstrap.js`.
   - `GET /pointer.json` -> HTTP `200` (or `404` tolerated *only* before first
     catalog publish; never `5xx`).
4. **Automatic rollback on smoke-check failure:**
   If any smoke check fails and `has_prior_version == true`:
   - Execute `wrangler rollback --config wrangler.prod.jsonc --yes --message "Auto-rollback: failed smoke checks for ${TARGET_SHA}"`.
   - Re-check `GET https://tshop.dev/health` and log the restored commit SHA in
     `$GITHUB_STEP_SUMMARY`.
   - Fail the workflow run loudly so the incident is visible.
5. **Manual rollback:**
   - Trigger `deploy-production.yml` with `rollback: true` (or run
     `bun run --cwd server -- wrangler rollback --config wrangler.prod.jsonc`
     locally).
   - If D1 data itself was corrupted (rare), restore from the pre-migration
     bookmark recorded in `$GITHUB_STEP_SUMMARY`:
     `wrangler d1 time-travel restore tshop-catalog-prod --bookmark=<bookmark> --config wrangler.prod.jsonc`.

---

## Plane 2: Android client releases

### Workflow: `.github/workflows/release-client.yml`

Activates the Release pipeline sketched in
[06-client-channels-and-releases.md](06-client-channels-and-releases.md#release-pipeline-future--activate-when-tshopdev-launches).

#### Triggers & concurrency

- `on: release: types: [published]` — skips `draft` and `prerelease` releases.
- Optional `workflow_dispatch` with a `tag` input for re-running or recovering a
  release without deleting/recreating the GitHub Release.
- Concurrency group: `publish-production-client` (`cancel-in-progress: false`).
- Uses `environment: production` (branch/tag policy allows `v*` tags).
- Permissions: `contents: write` (to attach the APK asset to the GitHub Release).

#### Pipeline steps

1. **Tag & version validation:**
   - Verify the tag matches `v<semver>` and matches root `package.json`'s
     `"version"` field (`v0.4.0` == `"0.4.0"`).
   - **Server drift note (informational only — never blocks):** Fetch
     `https://tshop.dev/health` and, if `server/` or `shared/` has commits
     between `live_prod_sha` and the release tag, print a visible notice in
     `$GITHUB_STEP_SUMMARY` so you know if server promotion is still pending.
2. **Build & sign Release APK** (on `boat-large/from=<BOAT_CI_SNAPSHOT>`):
   - Checkout tag with `fetch-depth: 0` (so `versionCode = git rev-list --count HEAD`
     stays strictly monotonic).
   - Decode the shared Android release keystore (`ANDROID_KEYSTORE_*`).
   - Run `client/scripts/build-release.sh apk --no-pub`
     (`--dart-define=TSHOP_CHANNEL=release`).
   - Clean up keystore in `if: always()`.
3. **Upload APK to GitHub Release:**
   - Rename artifact to `tshop-<tag>.apk`.
   - Attach to the GitHub Release via `gh release upload <tag> tshop-<tag>.apk --clobber`.
   - Resulting immutable download URL (used for Privacy Mode `upstreamUrl`):
     `https://github.com/<owner>/<repo>/releases/download/<tag>/tshop-<tag>.apk`.
4. **Register & publish on `https://tshop.dev`:**
   - Authenticate with `TSHOP_PROD_CI_TOKEN` (`CI_CLIENT_RELEASE_TOKEN` Worker
     secret on `tshop-prod`).
   - Register the APK (idempotent on identical `versionCode` + `sha256` + `sizeBytes`):
     ```bash
     bun run cli/src/bin.ts store client add "tshop-${TAG}.apk" \
       --upstream-url "https://github.com/${GITHUB_REPOSITORY}/releases/download/${TAG}/tshop-${TAG}.apk" \
       --min-supported "${PROD_MIN_CLIENT_VERSION_CODE:-1}" \
       --notes "${RELEASE_NOTES_SUMMARY}" \
       --set-current
     ```
   - Publish the updated production catalog and signed `pointer.json`:
     ```bash
     bun run cli/src/bin.ts publish \
       --key-id "$TSHOP_PROD_SIGNING_KEY_ID"
     ```
     (reading `TSHOP_SIGNING_PRIVATE_KEY` from `TSHOP_PROD_SIGNING_PRIVATE_KEY`).
   - Verify end-to-end:
     - `tshop publish keys verify https://tshop.dev/pointer.json --pubkey "$pubkey"`
     - `curl -fsSI https://tshop.dev/tshop.apk` asserts `X-Tshop-Client-Sha256`
       matches the uploaded APK's SHA-256.

---

## Plane 3: Staging → Production catalog data sync

Rather than manually re-curating apps in production or running heavy full-catalog
transfers inside ephemeral CI runners, catalog content flows from
`staging.tshop.dev` → `tshop.dev` via an **hourly cron job on a persistent local
machine** that keeps the local `store dump` blob cache warm across runs.

### Why `store restore` needs `--catalog-only`

Today, [`cli/src/commands/dump.ts`](../cli/src/commands/dump.ts) and
[`server/src/admin/routes/dump.ts`](../server/src/admin/routes/dump.ts) already
perform **incremental blob syncing**: `POST /api/admin/restore/check-blobs`
`HEAD`s every blob in target R2 buckets in batches of 40 and skips any APK or
artwork blob where `exists && sizeMatches`.

However, full `store restore` is designed for disaster recovery and currently:
1. Deletes and replaces `ANALYTICS_DB` (`completions`, `install_failures`),
   which would wipe production user analytics.
2. Deletes and replaces `client_releases` and rewrites `client/current.json` in
   R2, which would temporarily point `https://tshop.dev/tshop.apk` at a staging
   APK (`dev.anais.tshop.staging`), erase prod's `client_releases` history, and
   upload staging client APKs into prod R2.

### Required CLI & Server additions

#### 1. `store restore --catalog-only`

Add a `--catalog-only` flag to `tshop store restore` (corresponding to
`catalogOnly?: boolean` in `CatalogRestoreRequest` on `POST /api/admin/restore`):

- **Server (`server/src/admin/routes/dump.ts`):**
  When `restore.catalogOnly === true`:
  - Reject if `restore.includeSettings === true` (`400 validation_failed` —
    `catalogOnly` always preserves target environment settings).
  - Do **not** delete or insert `client_releases`, and do **not** call
    `syncCurrentClientPointer` (preserving `client/current.json` and `/tshop.apk`).
  - Do **not** run `buildAnalyticsRestoreStatements` (preserving `completions`
    and `install_failures` in `ANALYTICS_DB`).
  - Do **not** delete or insert `store_settings`.
  - Replace only catalog content tables: `categories`, `capability_tags`,
    `apps`, `app_certs`, `releases`, `release_variants`, `app_assets` (and clear
    `source_state` / null out FK refs as existing restore does).
  - Record `catalogOnly: true` in the `store.restore` audit log entry and
    `CatalogRestoreResponse`.
- **CLI (`cli/src/commands/dump.ts`):**
  When `--catalog-only` is passed:
  - Collect the set of APK `r2Key`s referenced by `release_variants` (excluding
    APKs referenced *only* by `client_releases`).
  - Only check and upload `release_variants` APKs + `art`/`raw` blobs, skipping
    staging client APKs entirely.
  - Omit `client_releases`, `store_settings`, and analytics tables from the
    restore payload (or send empty arrays ignored by `catalogOnly: true`).

#### 2. Non-expiring scoped `CATALOG_SYNC_TOKEN`

Interactive `cli_tokens` expire every 30 days ([`CLI_TOKEN_TTL_MS`](../server/src/admin/auth.ts#L30)),
and `CI_CLIENT_RELEASE_TOKEN` intentionally excludes dump/restore endpoints.
Just like `CI_CLIENT_RELEASE_TOKEN`, `CATALOG_SYNC_TOKEN` is **not** stored in
D1 or issued via OAuth — it is a single 32-byte cryptographically random shared
secret set on both `tshop-staging` and `tshop-prod` as a Cloudflare Worker
secret and verified on each request via constant-time SHA-256 comparison
(`expiresAt: null`; see
[Generating, provisioning, rotating, and revoking static service tokens](#3-generating-provisioning-rotating-and-revoking-static-service-tokens)):

- Authenticated identity: `{ actor: "sync:catalog", authKind: "catalog_sync", expiresAt: null }` (scope `"catalog_sync"`).
- Allowed routes:
  - `GET /api/auth/whoami`
  - Dump: `GET /api/admin/dump`, `GET /api/admin/dump/apk/:sha256`,
    `GET /api/admin/dump/asset/*`
  - Restore & uploads: `POST /api/admin/restore/check-blobs`,
    `POST /api/admin/restore`, `/api/admin/uploads/apk/*`,
    `PUT /api/admin/assets/*`
  - Publish: `/api/admin/publish/*`, `GET /api/admin/assets/art/:filename`
- **Server-enforced invariant:** When authenticated as `catalog_sync`,
  `POST /api/admin/restore` **must** require `catalogOnly === true` (returning
  `403 forbidden` if omitted or `false`), so it can never overwrite
  `client_releases`, `/tshop.apk`, analytics, or `store_settings`. All other
  admin routes (`/api/admin/apps/*`, certs, releases, GC, settings, crashes)
  return `403 forbidden`.

#### 3. Content-hash change detection (avoiding false triggers)

Staging's `pointer.json` (`generatedAt` and `catalogSha256`) changes on **every
push to `main`** because CI publishes a new staging client APK inside
`catalog.json`. Polling `pointer.json` alone would trigger pointless hourly
syncs whenever code changes without any app catalog edits.

Instead, the sync script computes a deterministic **catalog content fingerprint**
from staging's public endpoints (zero auth required to poll):

1. Fetch `https://staging.tshop.dev/pointer.json`.
2. Fetch the referenced `catalogUrl` (`https://staging.tshop.dev/catalog/catalog-<sha256>.json`).
3. Parse JSON, remove top-level `generatedAt` and `client`, serialize
   deterministically (sorted keys), and compute SHA-256 (`contentHash`).
4. Compare `contentHash` against `<state-dir>/last-synced-content-sha256`.
   If identical, exit `0` immediately.

### Hourly cron execution flow

Script: `scripts/sync-staging-catalog-to-prod.sh` (invoked hourly via `systemd`
timer or `crontab` on the persistent host, wrapped in `flock -n` to prevent
overlapping executions):

1. **Change check:** Compute staging `contentHash`; exit `0` if it matches
   `<state-dir>/last-synced-content-sha256`.
2. **Incremental dump from staging:**
   ```bash
   TSHOP_URL=https://staging.tshop.dev \
   TSHOP_TOKEN="$TSHOP_CATALOG_SYNC_TOKEN" \
     bun run cli/src/bin.ts store dump "$CACHE_DIR" --prune
   ```
   Reuses all already-cached APKs/art on local disk; downloads only new blobs
   and prunes retired ones.
3. **Incremental catalog-only restore to prod:**
   ```bash
   TSHOP_URL=https://tshop.dev \
   TSHOP_TOKEN="$TSHOP_CATALOG_SYNC_TOKEN" \
     bun run cli/src/bin.ts store restore "$CACHE_DIR" \
       --force \
       --catalog-only \
       --reason "Hourly catalog sync from staging (${contentHash:0:12})"
   ```
   Uploads only blobs missing from `tshop-apks-prod` / `tshop-assets-prod`;
   preserves prod `client_releases`, `client/current.json`, `store_settings`,
   and `ANALYTICS_DB`.
4. **Publish signed production catalog:**
   ```bash
   TSHOP_URL=https://tshop.dev \
   TSHOP_TOKEN="$TSHOP_CATALOG_SYNC_TOKEN" \
   TSHOP_SIGNING_PRIVATE_KEY="$TSHOP_PROD_SIGNING_PRIVATE_KEY" \
     bun run cli/src/bin.ts publish \
       --key-id "$TSHOP_PROD_SIGNING_KEY_ID"
   ```
   Compiles the newly restored apps together with prod's *existing*
   `client_releases` row, signs `pointer.json` with the production Ed25519 key,
   and publishes to `tshop-assets-prod`.
5. **Verify published pointer:**
   ```bash
   pubkey="$(TSHOP_SIGNING_PRIVATE_KEY="$TSHOP_PROD_SIGNING_PRIVATE_KEY" bun run cli/src/bin.ts publish keys pubkey)"
   bun run cli/src/bin.ts publish keys verify https://tshop.dev/pointer.json --pubkey "$pubkey"
   ```
6. **Persist state:** Atomically write `contentHash` to
   `<state-dir>/last-synced-content-sha256` only after verification succeeds.

#### Concurrency with Plane 2 (`release-client.yml`)

- Because `--catalog-only` never touches `client_releases`, D1 writes from the
  hourly sync and a concurrent client release cannot clobber each other.
- If both call `tshop publish` in the same second, `tshop publish` enforces
  strictly monotonic `generatedAt` timestamps; at worst one publish fails loudly
  without leaving a corrupt `pointer.json`, and the next hourly tick (or
  workflow re-run) converges cleanly with both the updated apps and the new
  client release.

#### Local host secret handling

Keep credentials off the shell history and world-readable files:
- Prefer `systemd` `EnvironmentFile=` (`chmod 600`) or `LoadCredential=` (or a
  1Password Service Account via `OP_SERVICE_ACCOUNT_TOKEN` + `op read`).
- Never store full Cloudflare API tokens or interactive admin tokens on the cron
  host — only `TSHOP_CATALOG_SYNC_TOKEN`, `TSHOP_PROD_SIGNING_KEY_ID`, and
  `TSHOP_PROD_SIGNING_PRIVATE_KEY`.

---

## Secrets & configuration inventory

### 1. Cloudflare Workers secrets (`tshop-prod` & `tshop-staging`)

| Worker | Secret | Purpose |
| --- | --- | --- |
| `tshop-prod` | `CI_CLIENT_RELEASE_TOKEN` | Used by `release-client.yml` (`client_release` + `publish` scopes) |
| `tshop-prod` | `CATALOG_SYNC_TOKEN` | Used by local hourly cron (`catalog_sync` scope, enforces `catalogOnly: true`) |
| `tshop-staging` | `CI_CLIENT_RELEASE_TOKEN` | Already configured (used by `deploy-staging.yml`) |
| `tshop-staging` | `CATALOG_SYNC_TOKEN` | Same shared token as prod, used by local hourly cron for `store dump` |

### 2. GitHub `environment: production`

Configure deployment branch/tag policy to allow **`main`** and **`v*`** tags
only, with **no required reviewers**.

| Kind | Name | Purpose |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Scoped Cloudflare API token for `tshop-prod` Worker, prod D1s, and prod R2s (separate from staging token) |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Secret | `TSHOP_PROD_CI_TOKEN` | Matches `CI_CLIENT_RELEASE_TOKEN` on `tshop-prod` |
| Secret | `TSHOP_PROD_SIGNING_KEY_ID` | Production Ed25519 key ID (e.g. `tshop-prod-2026-12`) |
| Secret | `TSHOP_PROD_SIGNING_PRIVATE_KEY` | Base64 32-byte Ed25519 production private seed (stored in 1Password `"tShop Signing Key (tshop.dev)"`) |
| Secret | `ANDROID_KEYSTORE_BASE64` | Shared release Android keystore (can stay repo-level if already shared with `staging`) |
| Secret | `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| Secret | `ANDROID_KEY_ALIAS` | Key alias |
| Secret | `ANDROID_KEY_PASSWORD` | Key password |
| Variable | `PROD_MIN_CLIENT_VERSION_CODE` | Optional floor for `minClientVersionCode` (defaults to `1`) |
| Variable | `TSHOP_PROD_TRUSTED_KEY_ID` | Optional extra Ed25519 key ID during key rotation |
| Variable | `TSHOP_PROD_TRUSTED_PUBLIC_KEY` | Optional extra Ed25519 public key during key rotation |

### 3. Generating, provisioning, rotating, and revoking static service tokens

Both non-expiring service tokens (`CI_CLIENT_RELEASE_TOKEN` and
`CATALOG_SYNC_TOKEN`) work the exact same way as staging's existing
`CI_CLIENT_RELEASE_TOKEN` in [`server/src/admin/auth.ts`](../server/src/admin/auth.ts):

- **No database registration or JWT minting is needed.** Each token is simply a
  random 32-byte (256-bit) string stored as a Cloudflare Worker secret and in
  the caller's secret store (GitHub Environment or local cron host).
- When a request arrives with `Authorization: Bearer <token>`, the Worker hashes
  both the presented token and its configured Wrangler secret with SHA-256 and
  compares the digests in constant time (`constantTimeHexEqual`), authenticating
  the request with `expiresAt: null` and enforcing the token's narrow route
  scope.

#### Generate & provision

Generate a random 32-byte token for each purpose and save a copy in 1Password:

```bash
# 1. Production CI client-release token (tshop-prod <-> GitHub production env)
PROD_CI_TOKEN="$(openssl rand -base64 32 | tr -d '\n')"
printf '%s' "$PROD_CI_TOKEN" | bun run --cwd server -- \
  wrangler secret put CI_CLIENT_RELEASE_TOKEN --config wrangler.prod.jsonc
printf '%s' "$PROD_CI_TOKEN" | gh secret set TSHOP_PROD_CI_TOKEN --env production

# 2. Shared catalog sync token (tshop-staging + tshop-prod <-> local cron host)
CATALOG_SYNC_TOKEN="$(openssl rand -base64 32 | tr -d '\n')"
printf '%s' "$CATALOG_SYNC_TOKEN" | bun run --cwd server -- \
  wrangler secret put CATALOG_SYNC_TOKEN --config wrangler.staging.jsonc
printf '%s' "$CATALOG_SYNC_TOKEN" | bun run --cwd server -- \
  wrangler secret put CATALOG_SYNC_TOKEN --config wrangler.prod.jsonc
```

Save both values in 1Password, and put `CATALOG_SYNC_TOKEN` into the local cron
host's `chmod 600` env file as `TSHOP_CATALOG_SYNC_TOKEN` (or retrieve it via
1Password Service Account). Clear the shell variables (`unset PROD_CI_TOKEN
CATALOG_SYNC_TOKEN`) when done.

#### Verify a token & its scope

`GET /api/auth/whoami` is allowed for every service token and returns the
authenticated actor, `authKind`, and `expiresAt: null`:

```bash
# Should succeed on both staging and prod, reporting actor: "sync:catalog", expiresAt: null
TSHOP_URL=https://staging.tshop.dev TSHOP_TOKEN="$CATALOG_SYNC_TOKEN" \
  bun run cli/src/bin.ts auth whoami
TSHOP_URL=https://tshop.dev TSHOP_TOKEN="$CATALOG_SYNC_TOKEN" \
  bun run cli/src/bin.ts auth whoami

# Optional negative check: full admin routes must return 403 forbidden
curl -i -H "Authorization: Bearer $CATALOG_SYNC_TOKEN" \
  https://tshop.dev/api/admin/apps
```

#### Rotate or revoke

- **Rotate:** Generate a new value with `openssl rand -base64 32 | tr -d '\n'`,
  run `wrangler secret put <SECRET_NAME> --config wrangler.<env>.jsonc` (for
  `CATALOG_SYNC_TOKEN`, push to both `wrangler.staging.jsonc` and
  `wrangler.prod.jsonc`), and update the corresponding GitHub Environment secret
  or local cron env file (and 1Password). The old value stops working immediately
  on the next request.
- **Revoke immediately:** Delete the secret from the Worker —
  `bun run --cwd server -- wrangler secret delete <SECRET_NAME> --config wrangler.<env>.jsonc`.
  An unset Wrangler secret disables that auth path completely.

---

## Initial production bootstrap runbook

Execute once in order when bringing `tshop.dev` online:

1. **Generate dedicated production Ed25519 signing key:**
   - Generate via `tshop publish keys generate`, save to 1Password item
     `"tShop Signing Key (tshop.dev)"` (e.g. `keyId`: `tshop-prod-2026-12`).
   - Commit the public key into `releaseSigningKeyId` / `releaseSigningPublicKeyBase64`
     in [`client/lib/src/catalog/catalog_verifier.dart`](../client/lib/src/catalog/catalog_verifier.dart)
     and merge to `main` (so `TSHOP_CHANNEL=release` builds verify `tshop.dev/pointer.json`).
2. **Provision Cloudflare production resources:**
   - Create D1 databases: `tshop-catalog-prod` and `tshop-analytics-prod`.
   - Create R2 buckets: `tshop-apks-prod` and `tshop-assets-prod`.
   - Create Cloudflare Access application protecting `tshop.dev/auth/cli` only
     (matching staging's Access policy); record its `CF_ACCESS_AUD`.
   - Commit `server/wrangler.prod.jsonc` referencing the new D1 IDs, R2 bucket
     names, custom domain `tshop.dev`, and prod `CF_ACCESS_AUD`.
   - Create a scoped Cloudflare API token for production Worker/D1/R2 deploys.
3. **Configure GitHub `environment: production`:**
   - Set branch/tag deployment rule: `main` and `v*` tags.
   - Populate all secrets/variables from the inventory table above.
4. **First production server deploy:**
   - Merge `wrangler.prod.jsonc` and workflow files to `main` and let
     `deploy-staging` go green.
   - Trigger `deploy-production.yml` (with `dry_run: true` first to verify plan,
     then `dry_run: false`).
   - Verify `https://tshop.dev/health` returns `env: "production"` and the
     promoted commit SHA.
5. **Set Worker runtime secrets:**
   - Generate random 32-byte tokens (`openssl rand -base64 32 | tr -d '\n'`) and
     save them in 1Password:
     - `CI_CLIENT_RELEASE_TOKEN` -> `wrangler secret put` on `tshop-prod`
       (and GitHub `production` secret `TSHOP_PROD_CI_TOKEN`).
     - `CATALOG_SYNC_TOKEN` -> `wrangler secret put` on both `tshop-staging` and
       `tshop-prod`.
6. **Seed production catalog & first client release:**
   - Run `scripts/sync-staging-catalog-to-prod.sh` once manually on the
     persistent host to perform the initial catalog dump/restore/publish to
     `https://tshop.dev` and confirm `https://tshop.dev/pointer.json` verifies.
   - Tag and publish the first GitHub Release (`v0.X.0`) to trigger
     `release-client.yml`, confirming `tshop-v0.X.0.apk` attaches to the GitHub
     Release, `https://tshop.dev/tshop.apk` serves it, and `tshop.dev/demo`
     loads the live production catalog.
7. **Enable hourly catalog sync timer:**
   - Install the `systemd` timer (or `crontab` entry) for
     `scripts/sync-staging-catalog-to-prod.sh` on the persistent host and verify
     an idle hourly run exits 0 as a fast no-op.

---

## Implementation checklist

Concrete deliverables derived from this spec:

- [ ] **Health provenance:** Add `TSHOP_ENV`, `TSHOP_COMMIT`, `TSHOP_DEPLOYED_AT`
      to [`server/routes/health.ts`](../server/routes/health.ts) and pass them
      from `deploy-staging.yml` and `deploy-production.yml`.
- [ ] **Production Wrangler & asset assembly:**
  - Add `server/wrangler.prod.jsonc` and `db:migrate:prod` / `build:prod`
    scripts in [`server/package.json`](../server/package.json).
  - Generalize [`server/scripts/assemble-staging-assets.ts`](../server/scripts/assemble-staging-assets.ts)
    to support both `staging` and `prod` output directories.
- [ ] **Release client build script:** Add `client/scripts/build-release.sh`
      (mirroring [`client/scripts/build-staging.sh`](../client/scripts/build-staging.sh)
      with `TSHOP_CHANNEL=release`).
- [ ] **Prod Ed25519 public key:** Burn production public key into
      [`client/lib/src/catalog/catalog_verifier.dart`](../client/lib/src/catalog/catalog_verifier.dart)
      for `TshopChannel.release`.
- [ ] **Catalog-only restore & sync token:**
  - Add `catalogOnly` support to `CatalogRestoreRequest` in `shared/`,
    [`server/src/admin/routes/dump.ts`](../server/src/admin/routes/dump.ts), and
    `--catalog-only` flag in [`cli/src/commands/dump.ts`](../cli/src/commands/dump.ts)
    (with unit tests verifying `client_releases`, `client/current.json`,
    `store_settings`, and `ANALYTICS_DB` are preserved, and client-only APKs are
    skipped).
  - Add `CATALOG_SYNC_TOKEN` (actor `sync:catalog`, scope `catalog_sync`,
    server-enforcing `catalogOnly: true` on restore) in
    [`server/src/admin/auth.ts`](../server/src/admin/auth.ts) and router scope
    mappings.
- [ ] **GitHub Actions workflows:**
  - `.github/workflows/deploy-production.yml` (manual promotion, staging gate,
    `dry_run`, D1 Time Travel bookmarks, migrations, atomic deploy, smoke
    checks, auto-rollback, manual `rollback`).
  - `.github/workflows/release-client.yml` (`release: [published]`, tag/version
    check, informational server drift note, release APK build, GH Release asset
    upload, `store client add`, `publish`, verification).
- [ ] **Local catalog sync script:** `scripts/sync-staging-catalog-to-prod.sh`
      with content-hash polling, `flock` locking, incremental dump/restore, and
      pointer verification.
