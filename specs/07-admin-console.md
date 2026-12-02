# tShop Admin Console, Admin API, and Boat Orchestration

> The Admin Web UI (`admin.tshop...`), single `/api/admin/*` REST API and
> shared TypeScript client, and `boat.dev` sandbox orchestration for APK
> validation, artwork processing, release watching, agent-assisted curation,
> and Ed25519 catalog publishing.

This specification builds on [05-server-architecture.md](05-server-architecture.md)
and [06-client-channels-and-releases.md](06-client-channels-and-releases.md).
The existing `/api/admin/*` REST routes and `tshop` CLI already cover core D1
CRUD and manual publishing. This document specifies the full **Admin Web
Console**, closes the remaining Admin API gaps, promotes the typed REST client
into `@tshop/shared` so the Web UI and CLI share a single API surface, and
defines the concrete `boat.dev` job orchestration contracts so curation,
validation, art transcoding, watching, and publishing all work from the browser
as well as the CLI.

---

## Goals & design principles

1. **One REST API, one typed client:** `/api/admin/*` is the sole API for the
   Admin Web UI, the `tshop` CLI, GitHub Actions CI, and `boat.dev` callbacks.
   The typed `fetch`-based `AdminApiClient` (currently in `cli/src/client.ts`)
   moves into `@tshop/shared`, parameterized only by auth mode (Bearer token
   for CLI/CI vs. `credentials: "same-origin"` for the browser). There is no
   second RPC/GraphQL/Fate API layer to maintain—every new endpoint is
   immediately shared by the Web UI and CLI.
2. **English-only Admin UI, locale-preserving writes:** All Admin UI forms edit
   the `"en"` locale directly as plain inputs—no multi-locale tabs or i18n
   editor chrome in v1. On update, any existing non-`"en"` keys stored in D1
   JSON columns are preserved untouched rather than overwritten.
3. **Off-the-shelf UI primitives:** The Admin Console is built with **Void +
   React 19 + `@tanstack/react-query` + Mantine v8** (`@mantine/core`,
   `@mantine/dropzone`, `@mantine/notifications`, `@tabler/icons-react`) and
   **`@tanstack/react-table`**. Do not hand-roll tables, modals, drawers,
   color/angle pickers, tag inputs, JSON editors, or file dropzones. Storefront
   previews reuse the real props-driven components from
   [design/src/tshop/](../design/src/tshop/) (`Tile`, `Shelf`, `Detail`,
   `ScreenshotViewer`).
4. **Strict trust boundaries preserved:**
   - Single operator role: every authenticated Cloudflare Access user has full
     admin rights, with every mutation attributed in `audit_log.actor`.
   - Browser and Worker never run `aapt2`, `apksigner`, `libvips`, scrapers, or
     AI agents—those run exclusively inside ephemeral `tshop-worker` sandboxes
     on `boat.dev`.
   - Ed25519 catalog signing private keys live exclusively in `tshop-signer` on
     `boat.dev` (never in the Worker, D1, or browser).
   - `tshop-worker` jobs receive a narrow, 15-minute, single-job-scoped
     `worker_job` bearer token that cannot call publish endpoints or mutate
     arbitrary catalog rows directly.
5. **Simple async UX:** No SSE, WebSockets, or Durable Objects. Boat-backed
   operations return a `Job` row immediately; TanStack Query polls every 2
   seconds (`refetchInterval`) while any relevant job is `pending` or `running`.
6. **URL-driven APKs, file-upload artwork:** Browser-initiated rehost releases
   supply upstream APK URL(s) (or run the app's update poller) so `tshop-worker`
   fetches and validates them directly—keeping browser uploads fast and aligned
   with automated release watching. Artwork supports direct local file
   attachment (drag-and-drop raw image upload to R2 → `process_art` on
   `tshop-worker`), plus optional image URL fetch.

---

## System architecture

```mermaid
flowchart TB
    subgraph Browser["Admin Web Console (admin.tshop...)"]
        UI["Void + React 19 + Mantine v8\nTanStack Query & Table · design/src/tshop Previews"]
    end

    subgraph CLI["Operators & CI"]
        TshopCli["tshop CLI / GitHub Actions"]
    end

    subgraph Worker["Admin & Orchestrator Worker (Cloudflare)"]
        AccessGate["Cloudflare Access / Auth Gate\n(DEV_AUTH_MODE=1 on loopback)"]
        AdminPages["Admin Pages (/admin/*)"]
        RestApi["Admin REST API (/api/admin/*)"]
        Dispatcher["JobDispatcher\n(Boat API or Local Dev Runner)"]
        Cron["6-Hour Cron Trigger\n(watch_batch + stale-job reaper)"]
    end

    subgraph Storage["Cloudflare Storage"]
        CatalogD1[("D1: tshop-catalog")]
        AnalyticsD1[("D1: tshop-analytics")]
        ApkR2[("R2: tshop-apks")]
        AssetR2[("R2: tshop-assets")]
    end

    subgraph Boat["boat.dev Sandboxes"]
        WorkerBoat["tshop-worker\naapt2 · apksigner · libvips\nChrome · gh · Adapters · Agent"]
        SignerBoat["tshop-signer (Locked Down)\nMinimal Ubuntu · Bun · Wrangler\nEd25519 Signing Key(s)"]
    end

    UI -- "Shared AdminApiClient\n(same-origin cookie / dev loopback)" --> AccessGate
    TshopCli -- "Shared AdminApiClient\n(Bearer token)" --> AccessGate

    AccessGate --> AdminPages
    AccessGate --> RestApi
    Cron --> RestApi

    RestApi <--> CatalogD1
    RestApi -- "Read counts" --> AnalyticsD1
    RestApi <--> ApkR2
    RestApi <--> AssetR2
    RestApi --> Dispatcher

    Dispatcher -- "BOAT_WORKER_API_TOKEN" --> WorkerBoat
    Dispatcher -- "BOAT_SIGNER_API_TOKEN" --> SignerBoat

    WorkerBoat -- "worker_job token\n(uploads + job callback)" --> RestApi
    SignerBoat -- "publish_job token\n(bundle, verify, artifacts, receipt)" --> RestApi
```

### Authentication & token scope matrix

Every `/api/admin/*` request resolves a typed `AuthContext` in
`server/src/admin/auth.ts`. Two changes are required to existing auth handling:

1. **Browser requests in local dev (`DEV_AUTH_MODE=1`):** `authenticateRequest`
   must accept loopback requests when Cloudflare Access is not configured and
   `DEV_AUTH_MODE=1` (matching `authenticateCfAccessPageRequest`), so browser
   `fetch("/api/admin/...")` calls work seamlessly in local dev without a
   Bearer token. In staging/production, the browser sends the Cloudflare Access
   `CF_Authorization` cookie (and Cloudflare injects `Cf-Access-Jwt-Assertion`),
   which `authenticateRequest` already verifies.
2. **Split job token scopes:** `jobs` tokens must distinguish `worker_job`
   (for `ingest`, `watch_batch`, `validate_app`, `process_art`,
   `repair_adapter`) from `publish_job` (for `publish`), preserving Trust
   Boundary #2 and #3.

| Auth kind | `/admin/*` pages | General `/api/admin/*` | `GET/PUT /api/admin/uploads/asset` | APK uploads (`/uploads/apk/*`) | `client-releases` | `/api/admin/publish/*` & `/assets/art/*` | `POST /api/admin/jobs/:id/callback` |
|---|---|---|---|---|---|---|---|
| `cf_access` (JWT / cookie) | Allow | Allow | Allow | Allow | Allow | Allow | Deny (`403`) |
| `dev` (`DEV_AUTH_MODE=1` on loopback) | Allow | Allow | Allow | Allow | Allow | Allow | Deny (`403`) |
| `cli_token` (`tshop_cli_...`) | Deny (`401`) | Allow | Allow | Allow | Allow | Allow | Deny (`403`) |
| `ci_client_release` | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow | Allow | Allow | Deny (`403`) |
| `worker_job_token` | Deny (`403`) | Deny (`403`) | Allow | Allow | Deny (`403`) | `GET /assets/art/*` only | Own `jobId` only |
| `publish_job_token` | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow | Own `jobId` only |

*Note:* All `/admin/*` and `/api/admin/*` responses carry
`Cache-Control: private, no-store` and `Vary: Cookie, Cf-Access-Jwt-Assertion`
(already enforced by `server/middleware/02.admin-access.ts`). State-changing
browser requests also send a custom header (e.g. `X-Tshop-Requested-By:
admin-ui`) verified when authenticating via cookie to guard against cross-site
CSRF.

---

## Admin Web UI specification

Served by Void at `admin.tshop...` (rewriting `/` → `/admin`, `/apps` →
`/admin/apps`, etc., as already configured in `server/src/admin/access-gate.ts`).
No public storefront routes exist on the admin host. The unused Fate scaffolding
(`server/src/fate/server.ts`, `server/routes/fate.ts`, `VoidFateClient` in
`server/pages/layout.tsx`, and `@nkzw/fate` / `react-fate` / `void-fate`
dependencies) is removed in favor of `QueryClientProvider` + Mantine's
`MantineProvider`.

### Layout & navigation shell

Built with Mantine's `AppShell`:

- **Header (`height: 56`):**
  - Brand mark + environment badge (`DEV`, `STAGING`, `PROD`).
  - **Unpublished Changes** indicator pill (compares latest `audit_log` / `apps`
    / `categories` / `capability_tags` / `client_releases` / `store_settings`
    mutation timestamp against `publish_history[0].generatedAt`).
  - Primary **Publish** button (opens the **Publish Preflight Modal** from any
    screen; disabled with spinner while a `publish` job is active).
  - Active jobs indicator (shown when `runningJobsCount > 0`, clicks through to
    `/jobs`).
  - Open alerts indicator (badge with `openAlertsCount`, colored red if any
    `critical`, yellow if `warning`, clicks through to `/alerts`).
  - Authenticated actor identity (`shared.adminActor`).
- **Sidebar (`AppShell.Navbar`, 4 sections):**
  - **Catalog:** Overview (`/`), Apps (`/apps`), Categories (`/categories`),
    Capability Tags (`/capability-tags`)
  - **Review & Release:** Quarantine (`/quarantine`, badge with quarantined
    count), Publish & Layout (`/publish`)
  - **Operations:** Alerts (`/alerts`), Jobs & Watchers (`/jobs`), Audit Log
    (`/audit`)
  - **System:** Client Releases (`/client-releases`), Runtime & Storage
    (`/system`)

### Screen-by-screen specification

#### 1. Overview (`/`)

Backed by `GET /api/admin/overview`. Operator landing screen answering "what
needs my attention right now?":

- **Status strip (4 metric cards):** Published apps (vs drafts/delisted),
  Quarantined releases, Open alerts (`critical` / `warning`), Active/failed jobs
  in last 24h.
- **Publish status banner:** Last published timestamp, `catalogSha256` prefix,
  entry count, and whether unpublished changes exist, with a **Preflight &
  Publish** action.
- **Attention queues (compact tables, max 5 rows each with "View all"):**
  - Quarantined releases awaiting decision
  - Open ops alerts
  - Failing watchers (`consecutiveFailures > 0`)
  - Running or recently failed Boat jobs
- **Quick actions:** **Ingest App from URL**, **Add App Manually**, **Run
  Watcher Now**.

#### 2. Apps directory (`/apps`)

- **Toolbar:** Search input (matches `name.en`, `packageName`, `slug`,
  `publisher`), select filters for `status` (`all | draft | published |
  delisted`), `primaryCategory`, `rehostMode` (`all | rehost | landing`), and a
  toggle for "Needs attention" (quarantined release or failing watcher).
- **Actions:** **Ingest from URL (Agent)**, **Add App Manually**, and **Preview
  Browse Grid** (opens a full-width drawer rendering all published apps through
  `design/src/tshop/Shelf` + `Tile` in exact preflight rank/pin order).
- **TanStack Table columns:**
  - Live mini `Tile` thumbnail + `name.en` & `packageName` (link to
    `/apps/:packageName`)
  - `primaryCategory`
  - `status` badge (`draft`, `published`, `delisted`)
  - `rehostMode` badge (`rehost`, `landing`)
  - Approved release (`versionName` + `versionCode`, or "None") + amber pill if
    a quarantined release exists
  - Watcher health (`OK`, `N failures`, or `Manual`)
  - `seedRank` / `editorialPin`
  - `updatedAt`

#### 3. New App (`/apps/new` or modal from `/apps`)

Two tabs:

- **Ingest from URL (Agent)** *(default)*:
  - Input: Upstream URL (GitHub repo, project site, or `obtainium://` URL) — or
    a toggle for **Batch mode** (one URL per line for seeding multiple apps).
  - Optional hint text (e.g., `"landing page"`, `"arm64 vulkan only"`,
    `"emulators"`).
  - Submitting calls `POST /api/admin/jobs/ingest` to dispatch `ingest` job(s)
    on `tshop-worker`. For a single URL, the UI shows inline progress (2s poll
    on `GET /api/admin/jobs/:id`) and navigates directly to
    `/apps/:packageName` once the draft is created. For batch mode, it navigates
    to `/jobs` filtered to `kind = ingest`.
- **Create Manually:**
  - Minimal required fields to create a `draft` app via `POST /api/admin/apps`
    (`packageName`, `slug` auto-suggested from name, `name.en`, `summary.en`,
    `description.en`, `publisher`, `homepageUrl`, `primaryCategory`,
    `rehostMode`, `licenseSpdx`, `seedRank`), then redirects to
    `/apps/:packageName` to finish art, certs, and releases.

#### 4. App Detail & Curation Workspace (`/apps/:packageName`)

Persistent header across all tabs:

- Live `Tile` preview, `name.en`, monospace `packageName` + `slug`, `status`
  badge, and `rehostMode` badge.
- Draft review callout banner when `status === 'draft'` showing readiness
  checklist (has icon, has active cert + approved release for `rehost` or
  `landingUrl` + `landingReason` for `landing`, valid category & capability
  tags).
- Header actions:
  - **Preview Storefront** button → opens a full-height Mantine `Drawer`
    showing live `Tile`, `Detail`, and `ScreenshotViewer` previews from
    `design/src/tshop/` with Day/Night toggle.
  - Lifecycle buttons:
    - `draft` or `delisted` → **Mark Published** (`POST .../status`, optional
      reason; reminds that a catalog Publish ships it to devices).
    - `published` → **Delist** (modal requiring written `reason` + checkbox for
      `immediateGc` for DMCA/security takedowns).
    - **Delete App** (`DELETE /api/admin/apps/:pkg`, danger modal requiring
      typed `packageName` confirmation + written `reason`).

Five Mantine `Tabs`:

##### Tab A — Details & Metadata
- **Identity & Copy (English):** `slug`, `name.en`, `summary.en`,
  `description.en` (multiline textarea split on blank lines into paragraph
  strings, with paragraph preview count), `compatNotes.en` (one bullet per
  line), `publisher`, `homepageUrl`.
- **Taxonomy & Discovery:** `primaryCategory` (`Select` populated from
  `categories`), `searchTags` (`TagsInput`), `capabilities` (`MultiSelect`
  populated from `capability_tags`, showing each tag's `minClientVersionCode`).
- **Distribution & Licensing:** `rehostMode` (`SegmentedControl`: `rehost` |
  `landing`; changing it reveals a mandatory `reason` field), `landingUrl` +
  `landingReason.en` (shown when `landing`), `licenseSpdx`, `licenseNotes`.
- **Ranking:** `seedRank` (`NumberInput`, ≥ 1) and `editorialPin` (nullable
  `NumberInput`, ≥ 1, with clear button).
- Sticky bottom save bar showing dirty state, optional `reason` input (required
  when `rehostMode` changed), Discard, and Save (`PATCH /api/admin/apps/:pkg`,
  merging `"en"` into existing localized objects so non-`"en"` keys in D1 are
  preserved untouched).

##### Tab B — Tile & Artwork
Split 2-column layout:

- **Left — Live Tile Compositor (zero round trips):**
  - Live `Tile` rendered at 1× and 2× plus a compact `Detail` hero wash preview.
  - `backdropColors`: 1 or 2 Mantine `ColorInput`s (with "Add 2nd gradient
    stop" / "Single solid color" toggle).
  - `backdropAngle`: Mantine `AngleSlider` + numeric input (`0`–`360`).
  - `iconScale`: Mantine `Slider` (`0.5`–`1.6`, step `0.02`, default `1.0`).
  - **Save Tile Style** button (`PATCH /api/admin/apps/:pkg` with only
    `backdropColors`, `backdropAngle`, `iconScale`).
- **Right — Assets (`icon`, `feature`, `screenshot`):**
  - Three cards: **Icon** (singleton, 512px WebP), **Feature Banner** (singleton,
    ≤ 1600px WebP, optional), **Screenshots** (ordered gallery, ≤ 1920px WebP +
    480px thumb).
  - **Attach Image (`@mantine/dropzone`)** per slot (or "Upload Asset" modal):
    - Accepts local PNG / JPEG / WebP file (or optional "Fetch from image URL"
      tab).
    - Requires `sourceUrl` (defaults to `"operator-upload"` when attaching a
      local file, editable to upstream asset URL) and `rightsBasis` (e.g.
      `"Upstream project repo"`, `"Official press kit"`, `"Screenshot captured
      by tShop"`).
    - Flow for local file: browser sends `PUT /api/admin/uploads/asset?key=raw/<packageName>/<kind>/<timestamp>-<filename>`,
      then calls `POST /api/admin/jobs/process-art` which dispatches a
      `process_art` job on `tshop-worker`.
    - Slot displays an inline "Processing image in Boat…" spinner (2s poll on
      the job) until `process_art` finishes, invalidating the app query so the
      normalized WebP appears immediately.
  - **Screenshot management:** Up/Down reorder buttons calling
    `PATCH /api/admin/apps/:pkg/assets/reorder`, inline edit for `sourceUrl` /
    `rightsBasis`, lightbox preview, and Delete button
    (`DELETE /api/admin/apps/:pkg/assets/:assetId`).

##### Tab C — Releases
- **Top actions:**
  - When `rehostMode === 'rehost'`: **Add Release from URL** button (modal) and
    **Rollback to Previous** button (enabled when `previousReleaseId != null`,
    prompts for mandatory `reason`, calls `POST .../rollback`).
  - When `rehostMode === 'landing'`: **Add Landing Release** button (modal
    creating a metadata-only release directly via `POST .../releases`:
    `versionName`, optional `versionCode`, `releasedAt`, `changelog.en`,
    `promote` toggle).
- **Add Release from URL modal (`rehost`):**
  - Repeatable variant list: each row takes `upstreamUrl` (required) + optional
    `label.en` and `note.en`.
  - Checkbox: `variantsAreUserChoice` (enabled when > 1 variant).
  - Optional `changelog.en` (one bullet per line), `releasedAt` (defaults to
    now), `promote` toggle ("Auto-promote if all 11 gates pass cleanly").
  - Optional `allowAddCert` toggle (requires `certLabel` + `reason`, useful for
    first release or known key rotation).
  - Submitting calls `POST /api/admin/jobs/validate-app`, dispatching
    `validate_app` on `tshop-worker` (downloads APK(s), runs `aapt2` +
    `apksigner` + all 11 gates, uploads passing APKs to `tshop-apks`, and
    registers the release as `approved`, `candidate`, or `quarantined`).
    Modal/banner polls every 2s until complete.
- **Releases table:**
  - Sorted newest first. Badges for `Approved (Active)`, `Previous (Rollback
    Target)`, `Quarantined`, `Candidate`, `Superseded`, `Rejected`,
    `Rolled Back`.
  - Expandable row shows:
    - Variants table (`abis`, `minSdk` / `targetSdk`, `sizeBytes`, copyable
      `sha256`, `upstreamUrl`, `r2Present`, `r2GcAfter`).
    - Full **11-gate `validationReport`** (pass / warn / quarantine / fail pills
      per gate, manifest flags, permission diff, 16 KB alignment note).
    - Sanitized `changelog.en`.
  - Row actions:
    - **Promote** (`POST .../releases/:id/promote`, for `candidate` or
      `superseded`)
    - **Override Quarantine & Promote** (for `quarantined`; modal requires
      written `reason`, plus optional **Add Untrusted Cert & Promote** when gate
      5 flagged an unknown cert)
    - **Reject** (`POST .../releases/:id/reject`, for `candidate` or
      `quarantined`; modal requires written `reason`, marks `state = 'rejected'`
      preserving audit trail)
    - **Delete** (`DELETE .../releases/:id`, only when not `approved_release_id`
      and not `previous_release_id`)

##### Tab D — Signing Certificates (`app_certs`)
- Table of all certs (`active` first, then `revoked`): `label`, monospace
  `sha256Fingerprint` (copy button), status badge, `addedBy`, `addedReason`,
  `createdAt`, `revokedAt`, `revokedReason`.
- **Add Certificate** modal (`POST .../certs`): `sha256Fingerprint` (auto-strips
  colons, spaces, hyphens and lowercases), `label`, mandatory `reason`.
- **Revoke** button per active cert (`POST .../certs/:id/revoke`): modal
  requiring `reason` (displays a clear warning if revoking the last active cert
  on a `published` `rehost` app, which would block catalog publish).

##### Tab E — Update Poller & Audit History
- **Update Poller (`sourceType` + `sourceConfig`):**
  - `Select` for `sourceType` (`github_release`, `json_feed`, `html_links`,
    `direct_url`, `custom`, `none`).
  - Typed helper fields for common adapters (e.g., `repo`, `includePrereleases`,
    variant `assetRegex` rows for `github_release`; `url` for `direct_url`)
    synced with a Mantine `JsonInput` for full `sourceConfig` editing.
  - **Watcher Health card** (from `GET /api/admin/apps/:pkg/source-state`):
    `lastCheckedAt`, `lastSuccessAt`, `consecutiveFailures`, `lastError`.
  - Actions: **Save Source Config**, **Test Adapter** (`POST
    /api/admin/jobs/watch` with `{ packageName, dryRun: true }`, displays
    discovered version/assets without mutating releases), **Check Now** (`POST
    /api/admin/jobs/watch` with `{ packageName }`), and **Repair with Agent**
    (`POST /api/admin/jobs/repair-adapter`; when finished, opens a side-by-side
    JSON diff modal so the operator can test and explicitly apply the proposed
    `sourceConfig`).
- **App Audit Trail:** Compact read-only `audit_log` list from
  `GET /api/admin/audit-log?packageName=:pkg`.

#### 5. Categories (`/categories`)

- Table sorted by `sortOrder ASC, id ASC`: `sortOrder`, `id` (slug), `name.en`,
  `description.en`, app count, `updatedAt`.
- **Create Category** modal (`POST /api/admin/categories`): `id` (lowercase
  slug), `name.en`, optional `description.en`, optional `sortOrder` (defaults to
  `max + 10`).
- **Edit Category** modal (`PATCH /api/admin/categories/:id`): `name.en`,
  `description.en` (clearable), `sortOrder`, optional `reason`.
- **Quick Reorder:** Up/Down buttons swapping `sortOrder` values.
- **Delete Category** (`DELETE /api/admin/categories/:id`): Disabled or returns
  inline `409` list of referencing apps if any app still uses
  `primaryCategory = id`.

#### 6. Capability Tags (`/capability-tags`)

- Table sorted by `tag ASC`: monospace `tag` (e.g. `two-screen`, `camera`,
  `vulkan:1.1`), `label.en`, `minClientVersionCode`, count of referencing apps
  (clickable popover listing apps), `createdAt`.
- **Create Tag** modal (`POST /api/admin/capability-tags`): `tag`
  (`^[a-z0-9][a-z0-9.:_-]{0,63}$`), `label.en`, `minClientVersionCode` (≥ 1,
  with helper text showing current client `minSupportedVersionCode` so the
  operator immediately sees if raising the client floor will be required).
- **Edit Tag** modal (`PATCH /api/admin/capability-tags/:tag`): edit `label.en`
  and `minClientVersionCode`, optional `reason`.
- **Delete Tag** (`DELETE /api/admin/capability-tags/:tag`): Rejected with
  referencing app list (`409`) if still attached to any app.

#### 7. Quarantine Inbox (`/quarantine`)

- Dedicated triage queue backed by `GET /api/admin/releases/quarantined`
  listing every `quarantined` release across all apps (newest first), showing
  app tile + name, `versionName` / `versionCode`, quarantine reason badges, and
  expandable 11-gate validation report.
- Inline actions matching App Detail's Releases tab: **Approve & Promote**
  (mandatory reason), **Approve & Add Cert** (when cert mismatch; label +
  mandatory reason), and **Reject** (mandatory reason).

#### 8. Publish & Layout (`/publish`) + Publish Preflight Modal

Both the `/publish` page and the header **Publish** button share the same
Preflight view backed by `GET /api/admin/publish/preflight`:

- **Preflight Summary** (zero side effects):
  - **6 Hard Invariants Checklist:** `catalog_schema`, `apk_existence`,
    `entry_count_drop`, `monotonic_generated_at`, `capability_tags`,
    `entry_completeness`. Each shows Pass/Fail and exact violation messages
    with direct links to offending apps.
  - **Unpublished Diff:** Entry count (`prev → next`), added/removed apps,
    changed approved releases, active `apkBaseUrl` (highlighting if Degrade Mode
    is on), `minClientVersionCode`, and current client release version.
  - **Computed Browse Order Preview:** Collapsible shelf-by-shelf preview of
    ranked + pinned tiles before publishing.
- **Publish Controls:**
  - Checkbox: `Include D1 backup snapshot` (`includeBackup`, default `false` on
    manual publishes, `true` on daily scheduled publishes).
  - Checkbox (shown only if `entry_count_drop` failed): `Allow entry count drop`
    (`allowEntryDrop`) + mandatory `reason`.
  - **Publish Catalog** button: disabled if any non-overridable invariant failed
    or if another `publish` job is already running. Calls
    `POST /api/admin/publish/trigger`, dispatching a `publish` job to
    `tshop-signer` on `boat.dev`, and polls every 2s until complete.
  - The Admin UI never asks the operator to choose a deployment target
    (`admin-r2` vs `pages`) or signing key—those are environment settings bound
    to the Worker and `tshop-signer`.
- **Publish History Table** (on `/publish`, from
  `GET /api/admin/publish-history`):
  - Columns: `generatedAt`, `entryCount`, `keyId`, `catalogSha256` (copyable),
    `apkBaseUrl`, `minClientVersionCode`, `trigger`, `pagesDeploymentId`.

#### 9. Alerts (`/alerts`)

- Simple filterable table of `ops_alerts` (`GET /api/admin/alerts`): filters
  for `status` (`open | acknowledged | resolved | all`) and `severity`
  (`critical | warning | info | all`).
- Columns: severity badge, `kind`, `packageName` (link if set), `summary`,
  `status`, `createdAt`, `resolvedAt`.
- Expandable row shows formatted `details` JSON.
- Row actions: **Acknowledge** (`open → acknowledged`) and **Resolve**
  (`open | acknowledged → resolved`) via `PATCH /api/admin/alerts/:id`.

#### 10. Jobs & Watchers (`/jobs`)

Two simple tabs:

- **Jobs tab** (`GET /api/admin/jobs`):
  - Filters: `kind`, `status`, `targetPackage`. Auto-polls every 2s via
    TanStack Query `refetchInterval` while any visible job is `pending |
    running`.
  - Columns: `id` (shortened), `kind`, `targetPackage`, `status` badge,
    `createdBy`, `createdAt`, duration / `finishedAt`, `errorMessage`.
  - Expandable row shows `payload` and `result` JSON (plus, for succeeded
    `repair_adapter` jobs, an **Inspect & Apply Config Diff** button).
  - Row actions: **Cancel** (`POST /api/admin/jobs/:id/cancel` for `pending |
    running`) and **Retry** (`POST /api/admin/jobs/:id/retry` for `failed |
    cancelled`, re-dispatches with same payload).
- **Watchers tab** (`GET /api/admin/source-state`):
  - Top button: **Run Watcher Now** (`POST /api/admin/jobs/watch` across all
    pollable apps).
  - Table of all apps with `sourceType != 'none'` joined with `source_state`:
    app name, `sourceType`, `lastCheckedAt`, `lastSuccessAt`,
    `consecutiveFailures` (highlighted if > 0), `lastError`.
  - Row actions: **Check App**, **Test Adapter**, and **Repair with Agent**.

#### 11. Audit Log (`/audit`)

- Simple filterable, paginated table of `audit_log` (`GET /api/admin/audit-log`,
  newest first):
  - Filters: `packageName` (or target ID search), `action`, `actor`.
  - Columns: `createdAt`, `actor`, `action`, `targetType` + `targetId`,
    `reason`.
  - Expandable row shows formatted `diff` JSON.

#### 12. Client Releases (`/client-releases`)

- Table of `client_releases` (`GET /api/admin/client-releases`, sorted by
  `versionCode DESC`): `versionCode`, `versionName`, `isCurrent` badge,
  `minSupportedVersionCode`, `minSdk`, `sizeBytes`, `sha256`, `releasedAt`,
  `changelog.en`.
- Row action: **Set Current** (`POST .../client-releases/:versionCode/set-current`,
  updates `is_current = 1` and refreshes `client/current.json` in `APKS_BUCKET`
  for `/tshop.apk`).
- Note explaining that CI normally publishes staging/release client builds,
  with a secondary **Add Client Release from URL** modal (dispatches
  `validate_app` in client-release mode on `tshop-worker` as a manual
  break-glass path).

#### 13. Runtime & Storage (`/system`)

Three focused cards:

- **Degrade Mode & Runtime Settings** (`GET/PUT /api/admin/settings/degrade`):
  - Current `mode` (`normal` vs `degrade`) and resolved `activeApkBaseUrl`.
  - Form for `mode`, `normalApkBaseUrl`, `degradeApkBaseUrl`, `statsUrl`,
    `pagesProject`, and mandatory `reason`.
  - Clear banner after saving: "Runtime settings updated. Run **Publish** for
    clients to receive the new `apkBaseUrl`."
- **R2 APK Garbage Collection** (`POST /api/admin/gc`):
  - **Preview Eligible Objects (Dry Run)** button → populates table of
    `GcCandidate[]` (`packageName`, `releaseId`, `sha256`, `r2Key`,
    `r2GcAfter`).
  - **Run Garbage Collection** button (confirmation modal showing exact count) →
    deletes expired unreferenced objects and reports `deletedCount`.
- **CLI Sessions (`cli_tokens`)** (`GET /api/admin/tokens`, `DELETE
  /api/admin/tokens/:id`):
  - Table of non-revoked (and optionally recently revoked) `cli_tokens`:
    `actor`, `label`, `createdAt`, `lastUsedAt`, `expiresAt`, status badge.
  - Row action: **Revoke** (confirmation modal; immediately invalidates the
    bearer token and writes an `audit_log` row).

---

## Storefront preview integration & CSS isolation

The Admin UI imports `Tile`, `Shelf`, `Detail`, and `ScreenshotViewer` directly
from `design/src/tshop/` (exposed via workspace alias so `server` typechecks
and bundles them cleanly):

- **Draft-to-preview adapter (`server/src/admin/ui/preview-adapter.ts`):**
  - Converts `AdminApp` + `AdminAppAsset[]` + active/selected
    `AdminReleaseWithVariants | null` + `AdminCapabilityTag[]` into `design`'s
    `Entry` and `DetailArt`.
  - `backdrop`: single hex color for 1-element `backdropColors`;
    `linear-gradient(<backdropAngle>deg, <c1> 0%, <c2> 100%)` for 2-element
    `backdropColors`.
  - Asset URLs resolve to `/api/admin/assets/art/<webpSha256>.webp` (and
    `<thumbWebpSha256>.webp` for screenshot thumbs) so unpublished draft assets
    preview immediately from `ASSETS_BUCKET` without waiting for a catalog
    publish.
  - Device-only fields are fixed for previews: `status: 'available'`, no
    installed version/progress, and `unmet` lists every assigned capability
    tag's `label.en` so the curator inspects the worst-case layout.
- **CSS isolation:** Mantine styles live at the Admin app root; `design`'s
  `tokens.css` and `theme.css` (all classes prefixed `.ts-*`) are scoped under a
  `.tshop-preview-scope` container so Mantine's CSS reset does not disturb the
  3DS tile/detail proportions and vice versa.

---

## Shared `AdminApiClient` & Admin REST API

### Shared client (`shared/src/admin-client.ts`)

Move the typed `AdminApiClient` out of `cli/src/client.ts` into `@tshop/shared`
so both the CLI and the Admin Web UI use the exact same client:

- **Constructor options:** `{ baseUrl: string; token?: string; credentials?:
  RequestCredentials; extraHeaders?: Record<string, string>; fetch?: typeof
  fetch }`.
  - CLI constructs it with `{ baseUrl, token }` (no browser cookies).
  - Admin Web UI constructs it with `{ baseUrl: "", credentials: "same-origin",
    extraHeaders: { "X-Tshop-Requested-By": "admin-ui" } }`.
- **Locale-preserving helper for English-only UI edits:** When updating a
  localized field (`name`, `summary`, `description`, `compatNotes`,
  `landingReason`, `label`) from the Admin UI, the UI merges the edited `"en"`
  value onto the loaded `Localized` object before calling `PATCH`, preserving
  any non-`"en"` keys already stored in D1.
- **React Query integration:** Thin query-key & hook helpers in
  `server/src/admin/ui/queries.ts` wrap `AdminApiClient` methods with
  `@tanstack/react-query` (`useQuery`, `useMutation`, invalidation on success,
  and `refetchInterval: 2000` while any watched job is `pending | running`).

### Admin REST API — additions & updates

All existing `/api/admin/*` endpoints in `shared/src/admin-api.ts` remain 100%
backward-compatible for the CLI and CI. The following endpoints are added (and
typed in `shared/src/admin-api.ts`):

| Method & Path | Scope | Purpose |
|---|---|---|
| `GET /api/admin/overview` | `admin` | Dashboard summary: app status counts, quarantined count, open alert counts, active/recent job counts, failing watchers, last publish, and `hasUnpublishedChanges`. |
| `PATCH /api/admin/capability-tags/:tag` | `admin` | Update `label` and/or `minClientVersionCode` (optional `reason`). |
| `GET /api/admin/uploads/asset?key=raw/...` | `admin` / `worker_job` | Stream a raw uploaded asset from `tshop-assets` R2 so `tshop-worker` can run `process_art` without direct R2 credentials. |
| `PATCH /api/admin/apps/:packageName/assets/reorder` | `admin` | Reorder screenshot `assetIds` and/or update an asset's `sourceUrl` / `rightsBasis`. |
| `POST /api/admin/apps/:packageName/releases/:releaseId/reject` | `admin` | Mark a `candidate` or `quarantined` release `rejected` (mandatory `reason`). |
| `GET /api/admin/releases/quarantined` | `admin` | List all `quarantined` releases across apps with app summary metadata. |
| `GET /api/admin/tokens` | `admin` | List `cli_tokens` (`?includeRevoked=1` optional; never returns `token_hash`). |
| `DELETE /api/admin/tokens/:tokenId` | `admin` | Revoke a CLI token (`revoked_at = now`) and log to `audit_log`. |
| `GET /api/admin/source-state` | `admin` | List `source_state` rows joined with app `sourceType` / `name`. |
| `GET /api/admin/apps/:packageName/source-state` | `admin` | Get `source_state` for one app. |
| `GET /api/admin/publish/preflight` | `admin` | Run `compileCatalog` + R2 APK head verification + all 6 invariants + unpublished diff summary (zero side effects). |
| `POST /api/admin/publish/trigger` | `admin` | Create a `publish` job and dispatch `tshop-signer` (`{ includeBackup?, allowEntryDrop?, reason? }`). Returns `409` if a publish job is already active. |
| `GET /api/admin/jobs` | `admin` | List jobs (`?kind=&status=&targetPackage=&limit=&cursor=`). |
| `GET /api/admin/jobs/:id` | `admin` | Get one job (payload, status, result, error). |
| `POST /api/admin/jobs/:id/cancel` | `admin` | Cancel a `pending` or `running` job (stops Boat sandbox if running, invalidates job token). |
| `POST /api/admin/jobs/:id/retry` | `admin` | Clone and re-dispatch a `failed` or `cancelled` job. |
| `POST /api/admin/jobs/ingest` | `admin` | Dispatch `ingest` job(s) (`{ urls: string[], hint?: string }`). |
| `POST /api/admin/jobs/validate-app` | `admin` | Dispatch `validate_app` job (`{ packageName, variants: [{ upstreamUrl, label?, note? }], variantsAreUserChoice?, changelog?, releasedAt?, promote?, allowAddCert?, clientRelease? }`). |
| `POST /api/admin/jobs/process-art` | `admin` | Dispatch `process_art` job (`{ packageName, kind, rawR2Key? \| sourceImageUrl?, sourceUrl, rightsBasis, sortOrder? }`). |
| `POST /api/admin/jobs/watch` | `admin` | Dispatch `watch_batch` (`{ packageName?, dryRun? }`). |
| `POST /api/admin/jobs/repair-adapter` | `admin` | Dispatch `repair_adapter` (`{ packageName, hint? }`). |
| `POST /api/admin/jobs/:id/callback` | `worker_job` / `publish_job` | Job-scoped callback posted by `tshop-worker` / `tshop-signer` to mark `running`, `succeeded`, or `failed` and apply validated outputs. |

*Pagination & filtering on existing log endpoints:* `GET /api/admin/audit-log`,
`GET /api/admin/publish-history`, and `GET /api/admin/alerts` gain optional
`cursor` (last seen `id`), plus `action` and `actor` query filters on
`/api/admin/audit-log`. `GET /api/admin/apps` gains optional `rehostMode` and
`needsAttention` filters (and returns lightweight summary fields for approved
version, quarantined release flag, icon hash, and watcher failure count, or via
an `?includeSummary=1` option so existing callers stay untouched).

### D1 migration (`server/migrations/catalog/0004_admin_console.sql`)

Minimal additive migration (no table rebuilds required):

```sql
ALTER TABLE jobs ADD COLUMN started_at TEXT;
ALTER TABLE jobs ADD COLUMN error_message TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_log_created_at
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor
  ON audit_log(actor, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_releases_state_created
  ON releases(state, created_at DESC);
```

---

## `boat.dev` orchestration & job contracts

### Sandbox images & secret isolation

Two separate snapshots live on `boat.dev`, invoked with separate API tokens so a
compromise in `tshop-worker` can never reach `tshop-signer`:

| Property | `tshop-worker` | `tshop-signer` |
|---|---|---|
| Role | Untrusted internet/APK/art/AI jobs (`ingest`, `watch_batch`, `validate_app`, `process_art`, `repair_adapter`) | Catalog compilation, invariant check, Ed25519 signing, Pages/R2 deploy, D1 backup (`publish`) |
| Installed tools | Ubuntu, Bun, JDK 21, Android SDK `build-tools;35.0.0` (`aapt2` + `apksigner`, never 33.x), `libvips`, Chromium, `gh`, tShop adapters & agent harness | Minimal Ubuntu, Bun, `tshop` CLI, `wrangler` |
| Worker API token env | `BOAT_WORKER_API_TOKEN` + `BOAT_WORKER_SNAPSHOT_ID` | `BOAT_SIGNER_API_TOKEN` + `BOAT_SIGNER_SNAPSHOT_ID` |
| Secrets inside sandbox | AI model key (for `ingest` / `repair_adapter` only), optional GitHub read token (for higher API rate limit) | Ed25519 signing private key(s) (staging + production keys, selected by `keyId` / env) + Cloudflare Pages deploy token |
| Callback token scope | `worker_job` (15-min TTL, bound to `jobId`) | `publish_job` (15-min TTL, bound to `jobId`) |
| Direct D1 / R2 credentials | **None** — all writes go through Admin Worker endpoints | **None** — reads bundle & posts artifacts/receipt through Admin Worker endpoints |

*Signing keys & publish target:* `tshop-signer` holds the Ed25519 private
signing key(s) mapped by `keyId` (supporting both staging and production keys as
well as zero-downtime key rotation). The Worker environment supplies
`TSHOP_SIGNING_KEY_ID` and `TSHOP_PUBLISH_TARGET` (`"pages"` or `"admin-r2"`,
plus `pagesProject` from `store_settings` when `"pages"`). Staging and
production both publish through the exact same **Publish** button and
`tshop-signer` job contract.

### Job lifecycle, locking, and timeout handling

1. **Dispatch:** Route handler checks concurrency locks:
   - Rejects with `409 conflict` if a `publish` job is already `pending | running`.
   - Rejects with `409 conflict` if a full `watch_batch` (no `packageName`) is
     already `pending | running`.
   - Generates a 32-byte random `jobToken`, stores `sha256(jobToken)` in
     `jobs.token_hash` with `token_expires_at = now + 15 minutes`, inserts the
     `jobs` row (`status = 'pending'`), and calls `JobDispatcher.dispatch(...)`.
   - If the Boat API call fails synchronously, marks the job `failed` with
     `error_message` immediately.
2. **Execution:** Sandbox starts, optionally posts `{ status: "running" }` to
   `POST /api/admin/jobs/:id/callback` (sets `started_at`), runs the job,
   uploads any validated APKs/assets via its job-scoped token, and posts the
   terminal callback (`{ status: "succeeded", result }` or
   `{ status: "failed", errorMessage, result? }`).
3. **Token invalidation:** Transitioning a job to `succeeded`, `failed`, or
   `cancelled` clears `token_hash` / prevents any further reuse of the job
   token.
4. **Stale-job reaper:** Any `pending` or `running` job whose
   `token_expires_at + 5 minutes < now` is marked `failed` (`"Job timed out"`)
   by the scheduled cron (and lazily when checking locks). Timeouts on
   `watch_batch` or `publish` insert a `critical` row in `ops_alerts`.

### Per-job execution contracts

#### 1. `validate_app` (manual release from URLs, or client release from URL)
- **Payload:** `{ packageName, variants: [{ upstreamUrl, label?, note? }], variantsAreUserChoice, changelog?, releasedAt?, promote, allowAddCert?, clientRelease?: { minSupportedVersionCode, setCurrent } }`.
- **Worker steps:**
  1. Downloads each APK from `upstreamUrl`, verifying `Content-Length` and
     computing SHA-256.
  2. Runs all 11 validation gates from [05-server-architecture.md](05-server-architecture.md)
     using real `aapt2` and `apksigner` (reusing the exact gate logic in
     `cli/src/apk/validate.ts`).
  3. On hard failure: uploads nothing; posts `failed` callback with full
     `validationReport`.
  4. On quarantine finding: uploads nothing; posts `succeeded` callback with
     `quarantined` release payload so the Admin Worker inserts a `quarantined`
     `releases` row (and opens a `warning` `ops_alerts` entry).
  5. On clean pass: uploads each APK via `/api/admin/uploads/apk/*` (single-shot
     < 50 MB, 25 MB multipart ≥ 50 MB) and posts `succeeded` callback with
     variant metadata so the Admin Worker inserts the release (and promotes it
     if `promote === true`, adding the cert atomically if `allowAddCert` was
     supplied).

#### 2. `process_art` (local raw upload or image URL → normalized WebP)
- **Payload:** `{ packageName, kind: "icon" | "feature" | "screenshot", rawR2Key?, sourceImageUrl?, sourceUrl, rightsBasis, sortOrder? }`.
- **Worker steps:**
  1. Fetches the raw image from `sourceImageUrl` (archiving it to
     `raw/<packageName>/<kind>/...` via `PUT /api/admin/uploads/asset`) or
     downloads the already-uploaded `rawR2Key` via
     `GET /api/admin/uploads/asset?key=<rawR2Key>`.
  2. Uses `libvips` to strip EXIF/metadata, validate dimensions, and transcode to
     WebP (quality 85):
     - `icon`: fit within `512×512`
     - `feature`: scale down if width > `1600px`
     - `screenshot`: scale down if width > `1920px` + `480px`-wide thumbnail
  3. Uploads `public/art/<webpSha256>.webp` (and
     `public/art/<thumbWebpSha256>.webp` for screenshots) via
     `PUT /api/admin/uploads/asset`.
  4. Posts `succeeded` callback with `{ rawR2Key, webpSha256, thumbWebpSha256,
     width, height, kind, sortOrder, sourceUrl, rightsBasis }`, and the Admin
     Worker inserts the `app_assets` row (replacing singleton `icon`/`feature`
     rows cleanly).

#### 3. `ingest` (agent-assisted new app onboarding)
- **Payload:** `{ url, hint? }`.
- **Worker steps:**
  1. AI agent inspects the upstream URL with `gh` / headless Chromium to draft
     editorial fields (`slug`, `name`, `summary`, `description`, `compatNotes`,
     `publisher`, `homepageUrl`, `primaryCategory`, `searchTags`,
     `capabilities`, `rehostMode`, `landingUrl`, `landingReason`, `licenseSpdx`,
     `licenseNotes`, `sourceType`, `sourceConfig`, initial `backdropColors` /
     `backdropAngle` / `iconScale`) and locate official icon/feature/screenshot
     URLs with exact `sourceUrl` + `rightsBasis`.
  2. Deterministic toolchain fetches the candidate APK(s) (for `rehost`) and
     runs `aapt2`, `apksigner`, and all 11 gates—`packageName`, signing cert
     fingerprints, `versionCode`, `abis`, `minSdk`, `targetSdk`, `sizeBytes`,
     and `sha256` are **always** extracted deterministically, never by the LLM.
  3. `libvips` processes discovered artwork and uploads raw + WebP files to
     `tshop-assets`.
  4. Posts `succeeded` callback with the complete draft bundle. Admin Worker
     inserts the app in `status = 'draft'` (never auto-published), registers
     assets, records candidate release + cert diagnostics, and returns
     `{ packageName }` in `jobs.result_json` so the UI redirects to
     `/apps/:packageName`.

#### 4. `watch_batch` (6-hour cron, manual watch, or single-app adapter test)
- **Payload:** `{ packageName?: string, dryRun?: boolean }`.
- **Worker steps:**
  1. Loads target app(s) with `sourceType != 'none'` and their `source_state`
     (`etag`, `last_modified`).
  2. Runs the deterministic adapter per app (honest `User-Agent`, conditional
     GETs, single retry on `429` / rate-limited `403`, never bare `403`).
  3. If `dryRun: true`: returns discovered version/asset matches in `result`
     without touching `source_state`, R2, or `releases`.
  4. For `rehost` apps with a new candidate: downloads APK once, runs all 11
     gates. Clean updates upload APK(s) to `tshop-apks`; flagged updates upload
     nothing.
  5. For `landing` apps with a pollable adapter: metadata-only mode (gate 11
     only, no APK download).
  6. Posts `succeeded` callback with per-app outcomes (`checked`, `unchanged`,
     `auto_promoted`, `quarantined`, `error`) + updated `etag`/`last_modified`.
  7. Admin Worker updates `source_state`, opens `ops_alerts` after 3 consecutive
     failures (auto-resolving on next clean check), promotes clean updates on
     `published` apps, inserts `quarantined` releases + alerts for flagged
     updates, and—if at least one app was auto-promoted—automatically chains a
     `publish` job on `tshop-signer`.

#### 5. `repair_adapter` (agent-assisted `source_config` fix)
- **Payload:** `{ packageName, hint? }`.
- **Worker steps:** Inspects the failing upstream URL + `source_state.last_error`,
  proposes a revised `sourceType` / `sourceConfig`, tests it dry-run inside the
  sandbox, and returns `{ currentConfig, proposedSourceType, proposedConfig,
  testResult, explanation }` in `jobs.result_json`. **Never auto-saves**—the
  operator reviews the diff in the Admin UI and clicks **Apply Config**.

#### 6. `publish` (`tshop-signer`)
- **Payload:** `{ includeBackup: boolean, allowEntryDrop: boolean, trigger: "manual" | "cron" | "auto_promote", keyId: string, target: "pages" | "admin-r2", pagesProject?: string | null }`.
- **Worker steps:** Executes `tshop publish --job <jobId>` against the Admin
  Worker using its `publish_job` token:
  1. `POST /api/admin/publish/bundle` (`includeBackup`)
  2. Compiles `catalog-<sha256>.json`, `stats.json`, `stats.html`
  3. `POST /api/admin/publish/verify-apks` + enforces all 6 hard invariants
  4. Signs `pointer.json` with the Ed25519 private key matching `keyId`
  5. Deploys atomically to `target` (`pages` via `wrangler pages deploy` or
     `admin-r2` via `PUT /api/admin/publish/r2-artifacts`)
  6. Uploads optional D1 backup via `PUT /api/admin/publish/backup/:date`
  7. Posts `POST /api/admin/publish/receipt` (marks the `publish` job
     `succeeded`). On any failure or invariant violation, posts a `failed`
     callback to `POST /api/admin/jobs/:id/callback` and the Admin Worker opens
     a `critical` `ops_alerts` entry.

### Pluggable `JobDispatcher` & local dev

The Worker depends on a minimal `JobDispatcher` interface:

```ts
export interface JobDispatchRequest {
  jobId: string;
  kind: JobKind;
  sandboxRole: "worker" | "signer";
  adminOrigin: string;
  jobToken: string;
  payload: JsonObject;
}

export interface JobDispatcher {
  dispatch(request: JobDispatchRequest): Promise<{ sandboxId: string | null }>;
  cancel(sandboxId: string, sandboxRole: "worker" | "signer"): Promise<void>;
}
```

- **Production / Staging:** `BoatJobDispatcher` calls the `boat.dev` API using
  `BOAT_WORKER_API_TOKEN` or `BOAT_SIGNER_API_TOKEN` depending on `sandboxRole`.
- **Local dev (`DEV_AUTH_MODE=1` when `BOAT_*` env vars are absent):**
  - If `TSHOP_LOCAL_JOB_RUNNER_URL` is configured, dispatches to a local Bun
    runner script that executes `tshop publish`, local `aapt2`/`apksigner`, or
    `Bun.Image` and posts back to `/api/admin/jobs/:id/callback`.
  - Otherwise returns a clear `not_implemented` / unconfigured notice in the UI
    while keeping all direct D1/R2 admin workflows fully usable offline.

---

## CLI parity & spec deltas

### CLI additions (`cli/src/`)

Keep the CLI in 1:1 parity with the new Admin API routes (all backed by the
shared `AdminApiClient` in `@tshop/shared`):

- `tshop store status` (reads `GET /api/admin/overview`)
- `tshop store tags set <tag> [--label <text|json>] [--min-client <int>] [--reason <text>]`
- `tshop apps assets reorder <package> <asset-id...>` (plus `--source-url` / `--rights` update)
- `tshop apps releases reject <package> <release-id> --reason <text>`
- `tshop store tokens list [--include-revoked]` and `tshop store tokens revoke <token-id>`
- `tshop jobs list [--kind <k>] [--status <s>]`, `tshop jobs get <id>`, `tshop jobs cancel <id>`, `tshop jobs watch [--package <pkg>] [--dry-run]`, `tshop jobs ingest <url...>`

### Spec deltas to keep consistent

1. **[05-server-architecture.md](05-server-architecture.md):** Clarify that
   `tshop-worker` receives a `worker_job`-scoped token (allowing asset/APK
   uploads + job callbacks, never publish routes) distinct from `tshop-signer`'s
   `publish_job` token; note that browser release creation supplies upstream APK
   URL(s) rather than uploading APK binaries from the browser.
2. **[06-client-channels-and-releases.md](06-client-channels-and-releases.md):**
   Note that both staging and production catalogs can be published via
   `tshop-signer` (holding both environments' signing keys isolated by `keyId` /
   environment config), keeping the Admin UI's Publish workflow identical across
   environments.

---

## Implementation phases

1. **Phase 1 — Migration, API gaps, shared client, and auth cleanup:**
   - Add migration `0004_admin_console.sql`.
   - Add the new `/api/admin/*` routes (`overview`, `capability-tags PATCH`,
     `uploads/asset GET`, `assets/reorder`, `releases/:id/reject`,
     `releases/quarantined`, `tokens`, `source-state`, `publish/preflight`,
     `jobs/*`), split `worker_job` vs `publish_job` scopes, and allow
     `DEV_AUTH_MODE=1` loopback browser API requests (plus CSRF header check on
     cookie-authenticated writes).
   - Move `AdminApiClient` from `cli/src/client.ts` into `@tshop/shared` and
     remove unused `@nkzw/fate` / `react-fate` / `void-fate` scaffolding from
     `server/`.
2. **Phase 2 — Admin Web Console (Mantine v8 + TanStack Query & Table + Previews):**
   - Install `@tanstack/react-query`, `@tanstack/react-table`, and Mantine v8
     (`@mantine/core`, `@mantine/dropzone`, `@mantine/notifications`,
     `@tabler/icons-react`) in `server/`.
   - Build the `AppShell` and all screens (`/`, `/apps`, `/apps/new`,
     `/apps/:packageName`, `/categories`, `/capability-tags`, `/quarantine`,
     `/publish`, `/alerts`, `/jobs`, `/audit`, `/client-releases`, `/system`).
   - Wire live `design/src/tshop/` previews (`Tile`, `Shelf`, `Detail`,
     `ScreenshotViewer`) inside `.tshop-preview-scope`.
3. **Phase 3 — `tshop-signer` on `boat.dev` (in-browser Publish):**
   - Implement `BoatJobDispatcher` + local dev runner fallback.
   - Build and provision the locked-down `tshop-signer` snapshot with staging &
     production Ed25519 keys.
   - Verify end-to-end **Publish** button → Preflight → `tshop-signer` →
     receipt → verified `pointer.json`.
4. **Phase 4 — `tshop-worker` on `boat.dev` (Art, APKs, Watcher, Agents):**
   - Build and provision the `tshop-worker` snapshot (`aapt2`/`apksigner` 35.x,
     `libvips`, Chromium, `gh`, adapters, agent harness).
   - Wire `process_art` (browser Dropzone upload), `validate_app` (URL release
     validation), `watch_batch` (6-hour cron + manual trigger + Test Adapter),
     `ingest` (agent-assisted new app), and `repair_adapter` (diff review).
