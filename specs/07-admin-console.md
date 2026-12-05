# tShop Local Admin Console & Unified Worker Architecture

> The local **Admin Web Console** (`tshop admin` running inside `cli/`), the
> unified Cloudflare Worker topology (`tshop.dev` / `staging.tshop.dev` /
> `127.0.0.1:8787`), the shared `/api/admin/*` REST client in `@tshop/shared`,
> and deterministic local processing for artwork, APKs, and Ed25519 publishing.

This specification builds on [05-server-architecture.md](05-server-architecture.md)
and [06-client-channels-and-releases.md](06-client-channels-and-releases.md).
Rather than hosting an Admin Web UI on a separate `admin.*` subdomain and
orchestrating interactive `boat.dev` sandboxes for day-to-day curation, tShop
runs a **local Admin Webserver** (`tshop admin`) directly inside `cli/` on
`127.0.0.1` against a **single unified Void Worker** per environment.

---

## Goals & design principles

1. **One unified Worker across dev, staging, and production:** Dev
   (`127.0.0.1:8787`), staging (`staging.tshop.dev`), and production
   (`tshop.dev`) run the **exact same Void Worker topology** — no `admin.`
   subdomain, no Cloudflare Pages split, and no separate `dl.` / `admin.`
   Workers. Catalog snapshots publish via `admin-r2` everywhere.
2. **One REST API, one typed client:** `/api/admin/*` is the sole remote API
   for `tshop admin`, the `tshop` CLI, GitHub Actions CI, and future scheduled
   cron jobs. The typed `fetch`-based `AdminApiClient` lives in
   `@tshop/shared` (`shared/src/admin-client.ts`), authenticated exclusively by
   Bearer tokens (`tshop_cli_...` or `CI_CLIENT_RELEASE_TOKEN`, plus
   `DEV_AUTH_MODE=1` loopback in local dev).
3. **Local-first deterministic admin server (`tshop admin` inside `cli/`):**
   Running `tshop admin` natively in Bun gives direct, zero-indirection access
   to `cli/src/` library modules (`Bun.Image` artwork transcoding, `aapt2` /
   `apksigner` 11-gate APK validation, 25 MB multipart R2 APK uploads,
   catalog preflight/compilation/signing/publish, and 1Password `op` signing).
   `tshop admin` is **100% deterministic** — AI-assisted onboarding and adapter
   repair stay in coding-agent skills
   ([`worker-skills/tshop-onboard-app/SKILL.md`](../worker-skills/tshop-onboard-app/SKILL.md)).
4. **English-only Admin UI, locale-preserving writes:** All Admin UI forms edit
   the `"en"` locale directly as plain inputs—no multi-locale tabs or i18n
   editor chrome in v1. On update, any existing non-`"en"` keys stored in D1
   JSON columns are preserved untouched rather than overwritten.
5. **Off-the-shelf UI primitives & real storefront previews:** The Admin Console
   uses **Vite + React 19 + Mantine v8** (`@mantine/core`, `@mantine/dropzone`,
   `@mantine/notifications`, `@tabler/icons-react`), **`@tanstack/react-query`**,
   and **`@tanstack/react-table`**. Storefront previews reuse the real
   props-driven components from [design/src/tshop/](../design/src/tshop/)
   (`Tile`, `Shelf`, `Detail`, `ScreenshotViewer`) inside `.tshop-preview-scope`.
6. **Zero-queue local SSE progress:** Long-running local tasks (rehost APK
   download/validation/multipart R2 upload, client release upload, catalog
   publish with 1Password approval) stream step-by-step progress over
   in-memory Server-Sent Events (`GET /local-api/tasks/:taskId/events`) on
   `Bun.serve`. No remote D1 `jobs` queue or 2-second polling loops are needed.
7. **Unattended scheduled jobs deferred:** Automated 6-hour release watching
   (`tshop watch`) and daily stats/backup publishes are deferred to a future
   spec. When added, they will run as fire-and-forget `boat.dev` VMs triggered
   by a Cloudflare Cron executing the same `tshop` CLI commands against
   `/api/admin/*`.

---

## System architecture

```mermaid
flowchart TB
    subgraph Local["Operator Machine (127.0.0.1)"]
        Browser["Browser Tab\nReact 19 + Mantine v8\nTanStack Query & Table\ndesign/src/tshop Previews"]
        LocalServer["tshop admin (Bun.serve in cli/)\nStatic SPA · /local-api/* BFF · SSE Progress\nBun.Image · aapt2/apksigner · 1Password (op)\nPer-origin ~/.config/tshop/credentials.json"]
    end

    subgraph CI["CI & Future Cron"]
        GHA["GitHub Actions\n(client releases via CI_CLIENT_RELEASE_TOKEN)"]
        CronBoat["Future: Fire-and-forget Boat Cron\n(runs tshop CLI commands)"]
    end

    subgraph Edge["Unified Void Worker (staging.tshop.dev / tshop.dev / 127.0.0.1:8787)"]
        Public["Public Storefront Routes\n/ · /demo · /pointer.json · /catalog/* · /art/* · /apk/* · /tshop.apk · /stats/*"]
        CliAuth["/auth/cli\n(Path-scoped Cloudflare Access)"]
        AdminApi["/api/admin/* & /api/auth/*\n(Bearer Token Auth only; DEV_AUTH_MODE=1 on loopback)"]
    end

    subgraph Storage["Cloudflare Storage"]
        CatalogD1[("D1: tshop-catalog")]
        AnalyticsD1[("D1: tshop-analytics")]
        ApkR2[("R2: tshop-apks")]
        AssetR2[("R2: tshop-assets")]
    end

    Browser -- "HTTP + X-Tshop-Local-Token\n+ SSE progress" --> LocalServer
    LocalServer -- "Shared AdminApiClient\n(Bearer cli_token)" --> AdminApi
    Browser -. "In-UI Sign in redirect" .-> CliAuth
    GHA -- "Bearer CI_CLIENT_RELEASE_TOKEN" --> AdminApi
    CronBoat -. "Future: Bearer token" .-> AdminApi

    Public <--> AssetR2
    Public <--> ApkR2
    Public -- "Write completions" --> AnalyticsD1
    AdminApi <--> CatalogD1
    AdminApi -- "Read counts" --> AnalyticsD1
    AdminApi <--> ApkR2
    AdminApi <--> AssetR2
```

---

## Auth & security model

### 1. Remote Unified Worker (`server/src/admin/auth.ts`)

- **`/auth/cli`:** Protected by a **path-scoped Cloudflare Access** application
  strictly matching `staging.tshop.dev/auth/cli` (staging) and
  `tshop.dev/auth/cli` (production), or by the `DEV_AUTH_MODE=1` loopback
  shortcut in local dev. Issues a 2-minute one-time code redirected back to
  `http://127.0.0.1:<port>/callback`.
- **`/api/auth/exchange`:** Public unauthenticated exchange endpoint that
  redeems a single-use short-lived auth code for a 30-day `tshop_cli_...`
  bearer token.
- **`/api/admin/*` and `/api/auth/whoami`:** Served directly on the main host
  (not behind Cloudflare Access) and gated exclusively by **Bearer tokens**:
  - `cli_token` (`tshop_cli_...`, full admin access, 30-day TTL, revocable)
  - `ci_client_release` (`CI_CLIENT_RELEASE_TOKEN`, narrowly scoped to APK
    uploads, `client-releases`, and `publish` endpoints)
  - `dev` (`DEV_AUTH_MODE=1` on loopback when Cloudflare Access is
    unconfigured)
- **Removed hosted admin surfaces:** `/admin` and `/admin/*` return `404`.
  There is no `admin.*` subdomain, no browser cookie auth on the Worker, no
  `X-Tshop-Requested-By` CSRF header check on the Worker, and no interactive
  `worker_job` / `publish_job` token split.
- **No-store headers:** `server/middleware/02.admin-access.ts` applies
  `Cache-Control: private, no-store` on `/api/admin/*`, `/api/auth/*`, and
  `/auth/cli`.

### 2. Local Admin Server (`tshop admin`)

- **Strict loopback bind:** Binds strictly to `127.0.0.1:<port>` (default
  `4321`), never `0.0.0.0`.
- **Per-launch environment pinning:** Each `tshop admin [--url <origin>]` launch
  targets exactly **one** environment (`DEV`, `STAGING`, or `PROD`), shown in a
  prominent color-coded header banner (`DEV` green, `STAGING` amber, `PROD`
  red). Defaults to local dev (`http://127.0.0.1:8787`) unless `--url` or
  `TSHOP_URL` is explicitly passed (never inheriting `defaultUrl` from
  `credentials.json`). There is no mid-session environment switcher, preventing
  accidental cross-environment mutations.
- **Per-origin credential store:** `~/.config/tshop/credentials.json` stores
  credentials keyed by normalized origin URL (transparently migrating the
  legacy single-entry format on first read/write), so authenticating to prod
  never overwrites staging's token.
- **In-UI Sign in:** If no valid token exists for the target origin, the UI
  renders a Sign in gate that opens the remote `/auth/cli` Cloudflare Access
  flow with callback to the local server (`http://127.0.0.1:<port>/local-api/auth/callback`),
  exchanges the code server-side, and persists the origin token.
- **Localhost CSRF & DNS rebinding protection:**
  - `tshop admin` generates a random 32-byte per-launch `localSessionToken`.
  - Every mutating `/local-api/*` request validates that `Host` is
    `127.0.0.1:<port>` or `localhost:<port>`, validates `Origin` matches the
    local server origin, and requires a matching `X-Tshop-Local-Token` header.
  - Remote Bearer tokens (`tshop_cli_...`) **never leave the local Bun
    server** — the browser never receives them. `/local-api/proxy/*` and
    `/local-api/art/:filename` attach the stored Bearer token server-side.
- **Signing key discipline:**
  - **Loopback (`DEV`):** uses the built-in dev signing key (`tshop-dev-1`).
  - **Staging / Production:** invokes **1Password (`op`) per Publish click** by
    default (matching `staging.tshop.dev` / `tshop.dev` via
    `findOpSigningKeyForUrl`), or uses an explicit startup `--key-file` /
    `TSHOP_SIGNING_PRIVATE_KEY` override. The Ed25519 private seed is **never
    cached in RAM** across publishes. If `op` times out waiting for biometric
    approval, the task fails cleanly with a Retry button (never auto-retrying
    in a loop).

---

## Remote Admin REST API & D1 migration

Because heavy operations (art processing, APK validation, catalog
preflight/signing/publish) run **locally inside `tshop admin`**, the remote
Worker API requires only a small set of clean CRUD/query additions on top of
existing `/api/admin/*` routes (all typed in `shared/src/admin-api.ts` and
exposed on `AdminApiClient` in `shared/src/admin-client.ts`):

| Method & Path | Scope | Purpose |
|---|---|---|
| `GET /api/admin/overview` | `admin` | Dashboard counts (published/draft/delisted apps, quarantined releases, open critical/warning alerts), latest publish summary, and `hasUnpublishedChanges`. |
| `PATCH /api/admin/capability-tags/:tag` | `admin` | Update `label` and/or `minClientVersionCode` (optional `reason`). |
| `PATCH /api/admin/apps/:packageName/assets/reorder` | `admin` | Reorder screenshot `assetIds` and/or update an asset's `sourceUrl` / `rightsBasis`. |
| `POST /api/admin/apps/:packageName/releases/:releaseId/reject` | `admin` | Mark a `candidate` or `quarantined` release `rejected` (mandatory `reason`). |
| `GET /api/admin/releases/quarantined` | `admin` | List all `quarantined` releases across apps with app summary metadata. |
| `GET /api/admin/tokens` | `admin` | List `cli_tokens` (`?includeRevoked=1`; never returns `token_hash`). |
| `DELETE /api/admin/tokens/:tokenId` | `admin` | Revoke a CLI token (`revoked_at = now`) + `audit_log`. |

### Pagination & filtering additions on existing routes

- `GET /api/admin/audit-log`: add `cursor` (last seen `id`), `action`, and
  `actor` filters.
- `GET /api/admin/publish-history`: add `cursor` pagination.
- `GET /api/admin/alerts`: add `cursor` pagination.
- `GET /api/admin/apps`: add optional `rehostMode`, `needsAttention`
  (quarantined release), and `?includeSummary=1` (approved release summary,
  quarantined flag, icon hash).

### D1 migration (`server/migrations/catalog/0004_admin_console.sql`)

Additive read indexes only:

```sql
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor
  ON audit_log(actor, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_releases_state_created
  ON releases(state, created_at DESC);
```

---

## Local BFF API (`/local-api/*` inside `cli/`)

`tshop admin` runs `Bun.serve` on `127.0.0.1:<port>`, serving the pre-built
React SPA from `cli/dist-admin/` alongside `/local-api/*`:

- `GET /local-api/session` — returns target URL, env classification
  (`dev` | `staging` | `prod`), auth status (`authenticated`, `actor`,
  `expiresAt`, `devMode`), Android build-tools status (`aapt2`/`apksigner`
  detected paths or actionable warning), 1Password (`op`) availability, and
  `localSessionToken` bootstrap.
- `POST /local-api/auth/login` — starts a pending OAuth state and returns the
  remote `/auth/cli?port=<port>&state=<state>&callbackPath=/local-api/auth/callback`
  URL for browser redirect (handled seamlessly by `GET /local-api/auth/callback`,
  which exchanges the one-time code and redirects back to `/`).
- `POST /local-api/auth/logout` — revokes remote token (best-effort) and
  removes the target origin entry from `~/.config/tshop/credentials.json`.
- `GET|POST|PATCH|PUT|DELETE /local-api/proxy/*` — authenticated passthrough to
  remote `/api/admin/*`.
- `GET /local-api/art/:filename` — streams `/api/admin/assets/art/:filename`
  from the remote Worker using the stored Bearer token so unpublished draft
  artwork previews work immediately without exposing tokens to the browser.
- `POST /local-api/apps/:packageName/assets/process` — accepts multipart local
  image file **or** JSON `{ sourceImageUrl }` plus `{ kind, sourceUrl,
  rightsBasis, sortOrder? }`; runs `processArtwork()` (`Bun.Image`)
  synchronously (<100 ms), uploads raw + WebP (+ 480px thumb) to remote R2,
  registers `app_assets`, and returns the new asset.
- `POST /local-api/apk/inspect` — accepts multipart local `.apk` **or** JSON
  `{ upstreamUrl, packageName? }`; runs local `aapt2` + `apksigner` + all 11
  gates (against the target app's existing certs & approved release when
  `packageName` is provided) and returns the full inspection report —
  highlighting v3.1 multi-cert fingerprints — without uploading or mutating
  anything.
- `POST /local-api/apps/:packageName/releases/rehost` — starts an in-memory
  local task (`{ taskId }`) accepting 1+ variants (each either a local `.apk`
  file upload or an `upstreamUrl` to download), runs all 11 gates, optionally
  registers cert(s) (`allowAddCert`), streams 25 MB multipart R2 uploads, and
  registers/promotes the release.
- `POST /local-api/client-releases/add` — starts a local task (`{ taskId }`)
  accepting a local `.apk` or `upstreamUrl`, validating, uploading, and
  registering a `client_releases` row.
- `GET /local-api/publish/preflight` — calls remote `fetchPublishBundle` +
  `verifyPublishApks`, runs `compileCatalogFromBundle` +
  `assertPublishInvariants` locally, and returns the 6-invariant checklist,
  unpublished diff summary, and computed browse shelf order preview (zero side
  effects).
- `POST /local-api/publish/run` — starts an in-memory local task (`{ taskId }`)
  running `publish` (`admin-r2`) with the dev key on loopback or 1Password
  `--op` on staging/prod (or startup `--key-file` / env override), streaming
  steps (*Preflight → Waiting for 1Password approval… → Uploading artifacts →
  D1 backup → Recording receipt*).
- `GET /local-api/tasks` & `GET /local-api/tasks/:taskId/events` — lists
  active/recent session tasks and streams structured SSE progress events
  (`step`, `percent`, `message`, `status`, `result`, `error`).

---

## Local Admin Console UI (11 screens)

Built with React 19, Mantine v8 (`AppShell`), TanStack Query, TanStack Table,
and real storefront preview components from `design/src/tshop/` isolated inside
`.tshop-preview-scope`:

### Layout & navigation shell

- **Header (`height: 56`):**
  - Brand mark + prominent color-coded environment badge (`DEV` green /
    `STAGING` amber / `PROD` red) + target hostname.
  - **Unpublished Changes** pill.
  - Primary **Publish** button (opens the Publish Preflight modal).
  - Active local tasks indicator (live SSE progress popover).
  - **Open Alerts** badge (red if any `critical`, yellow if `warning`).
  - Authenticated actor identity + **Sign out** action.
- **Sidebar (4 sections):**
  - **Catalog:** Overview (`/`), Apps (`/apps`), Categories (`/categories`),
    Capability Tags (`/capability-tags`)
  - **Review & Release:** Quarantine (`/quarantine`, count badge), Publish &
    Layout (`/publish`)
  - **Operations:** Alerts (`/alerts`), Audit Log (`/audit`)
  - **System:** Client Releases (`/client-releases`), Runtime & Storage
    (`/system`)

### Screens

1. **Overview (`/`):** Status strip (Published / Draft / Delisted apps,
   Quarantined releases, Open alerts), Publish status banner, local environment
   health notice if `aapt2`/`apksigner` is missing, compact attention queues
   (Quarantined releases, Open alerts), and quick actions (**Add App**,
   **Publish Preflight**).
2. **Apps (`/apps`) & New App (`/apps/new`):** Search + filters (`status`,
   `primaryCategory`, `rehostMode`, `needsAttention`), TanStack Table with mini
   live `Tile` thumbnails, **Preview Browse Grid** drawer (`Shelf` + `Tile`),
   and deterministic manual app creation form (with a tip pointing to the
   `tshop-onboard-app` skill for agent-assisted onboarding).
3. **App Detail (`/apps/:packageName`):** Persistent header with live `Tile`
   preview, draft readiness checklist, **Preview Storefront** drawer (`Tile`,
   `Detail`, `ScreenshotViewer` with Day/Night toggle), and lifecycle actions
   (Publish / Delist / Delete).
   - **Tab A — Details & Metadata:** English-only inputs with locale-preserving
     `PATCH` writes.
   - **Tab B — Tile & Artwork:** Live Tile Compositor (`backdropColors`,
     `backdropAngle`, `iconScale` with zero round trips) + Icon / Feature /
     Screenshots cards with `@mantine/dropzone` (local file OR image URL)
     processing synchronously via local `Bun.Image`, plus screenshot reorder /
     metadata edit / delete.
   - **Tab C — Releases:** **Add Rehost Release** modal supporting per-variant
     local `.apk` drop OR upstream URL + **Inspect First** preview (showing all
     11 gates & v3.1 multi-cert fingerprints) + live SSE progress bar; **Add
     Landing Release** modal; **Rollback to Previous**; Releases table with
     11-gate report, Promote, Override Quarantine & Promote, Reject, Delete.
   - **Tab D — Signing Certificates (`app_certs`):** Active/revoked cert table,
     Add Certificate modal (supports adding multiple certs for v3.1 rotation),
     and Revoke modal.
   - **Tab E — Source Config & Audit History:** `sourceType` + `sourceConfig`
     editor (ready for future release watchers) + App Audit Trail
     (`GET /api/admin/audit-log?packageName=:pkg`).
4. **Categories (`/categories`):** Create, edit, reorder, and delete Browse
   shelf categories.
5. **Capability Tags (`/capability-tags`):** Create, edit (`label` +
   `minClientVersionCode`), and delete capability tags.
6. **Quarantine Inbox (`/quarantine`):** Cross-app triage queue of quarantined
   releases with 11-gate reports and inline Approve & Promote / Approve & Add
   Cert / Reject actions.
7. **Publish & Layout (`/publish`) & Preflight Modal:** Zero-side-effect local
   preflight (6-invariant checklist, unpublished diff, browse shelf order
   preview), optional D1 backup checkbox, 1Password `--op` publish with live
   SSE progress (*"Waiting for 1Password approval…"*), and Publish History
   table.
8. **Alerts (`/alerts`):** Filterable `ops_alerts` table with expandable JSON
   details and Acknowledge / Resolve actions.
9. **Audit Log (`/audit`):** Cursor-paginated, filterable (`packageName`,
   `action`, `actor`) append-only audit log with expandable diff JSON.
10. **Client Releases (`/client-releases`):** `client_releases` table with Set
    Current and a manual break-glass **Add Client Release** modal (local `.apk`
    or upstream URL with SSE progress).
11. **Runtime & Storage (`/system`):** Degrade mode & runtime settings form, R2
    APK Garbage Collection (dry-run preview + execute), and CLI Sessions
    (`cli_tokens` list + revoke).

---

## Storefront preview integration & CSS isolation

`cli/src/admin/ui/preview-adapter.ts` imports `Tile`, `Shelf`, `Detail`, and
`ScreenshotViewer` directly from `design/src/tshop/`:

- Converts `AdminApp` + `AdminAppAsset[]` + `AdminReleaseWithVariants | null` +
  `AdminCapabilityTag[]` into `design`'s `Entry` and `DetailArt`.
- Resolves asset URLs to `/local-api/art/<webpSha256>.webp` (and
  `<thumbWebpSha256>.webp` for screenshot thumbs), proxied server-side through
  `tshop admin` so unpublished draft assets preview immediately.
- Scopes `design`'s `tokens.css` and `theme.css` under `.tshop-preview-scope`
  so Mantine v8's reset never interferes with 3DS tile/detail proportions.

---

## CLI parity additions

Backed by the shared `AdminApiClient` in `@tshop/shared`:

- `tshop admin [--url <origin>] [--port 4321] [--no-open] [--key-file <path>]`
- `tshop store status` (`GET /api/admin/overview`)
- `tshop store tags set <tag> [--label <text|json>] [--min-client <int>] [--reason <text>]`
- `tshop apps assets reorder <package> <asset-id...>` (plus `--source-url` / `--rights`)
- `tshop apps releases reject <package> <release-id> --reason <text>`
- `tshop store tokens list [--include-revoked]` and `tshop store tokens revoke <token-id>`
