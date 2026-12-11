import { DEV_KEY_ID } from "@tshop/shared";
import { CliUsageError } from "./args";
import { DEFAULT_LOCAL_ADMIN_URL } from "./config";

export const CLI_VERSION = "0.1.0";

const ADMIN_HELP = `tshop admin - Launch the local tShop Admin Console web app and Bun BFF

USAGE:
  tshop [--url <url>] admin [options]

DESCRIPTION:
  Starts a loopback-only Bun HTTP server (127.0.0.1:<port>) serving the local
  React Admin Console SPA and local BFF endpoints for artwork transcoding
  (Bun.Image), 11-gate APK inspection/validation (aapt2 + apksigner), SSE
  upload/publish progress, and 1Password-backed Ed25519 catalog signing.

  Always defaults to local dev (${DEFAULT_LOCAL_ADMIN_URL}) unless --url or
  TSHOP_URL is explicitly provided (never inherits defaultUrl from
  credentials.json).

OPTIONS:
  --port <port>          Loopback port to listen on (default: 4321).
  --no-open              Do not automatically open the browser tab.
  --key-file <path>      Optional Ed25519 private seed file override for publish.
  --key-id <id>          Optional signing key ID paired with --key-file.
  --op-vault <vault>     Optional 1Password vault for publish signing key lookup.
  --op-account <acct>    Optional 1Password account shorthand/ID.

EXAMPLES:
  tshop admin
  tshop --url https://staging.tshop.dev admin
  tshop --url https://tshop.dev admin --port 4322 --no-open`;

const LOGIN_HELP = `tshop login - Authenticate CLI against the tShop Admin Worker

USAGE:
  tshop login [--no-open] [--manual | --loopback] [--timeout <seconds>]
  tshop --url <url> --token <token> login

DESCRIPTION:
  Authenticates the CLI and writes credentials to <config-dir>/credentials.json
  with 0700 directory permissions and 0600 file permissions.

  Three authentication flows are supported:
  1. Browser loopback flow (default in local sessions):
     Starts an ephemeral HTTP callback server on 127.0.0.1:<port>/callback,
     opens <admin-url>/auth/cli (protected by Cloudflare Access in production,
     or auto-approved in local DEV_AUTH_MODE=1), exchanges the one-time auth
     code for a revocable CLI bearer token, and saves it locally.
  2. Manual code flow (auto-selected in SSH sessions or with --manual):
     Prints <admin-url>/auth/cli?state=...&mode=manual so you can sign in from
     any browser on another device, then paste the one-time code back into your
     terminal. Works over SSH without port forwarding or open local ports.
  3. Non-interactive token flow (when --token or TSHOP_TOKEN is set):
     Validates the token via GET /api/v1/whoami and saves it locally.

OPTIONS:
  --no-open              Print the login URL without launching a browser.
  --manual               Use copy-paste code login instead of a loopback server.
  --loopback             Force loopback callback login even inside an SSH session.
  --timeout <seconds>    Callback wait timeout in seconds (default: 300).

TARGET URL RESOLUTION:
  --url > TSHOP_URL > existing credentials.json url > ${DEFAULT_LOCAL_ADMIN_URL}

EXAMPLES:
  tshop --url https://admin.tshop.example login
  tshop --url https://admin.tshop.example login --manual
  tshop --url http://127.0.0.1:8787 login --no-open
  tshop --url https://admin.tshop.example --token "$TSHOP_TOKEN" login`;

const LOGOUT_HELP = `tshop logout - Revoke CLI bearer token and remove local credentials

USAGE:
  tshop logout

DESCRIPTION:
  Calls POST /api/v1/auth/logout (best-effort) to revoke the active CLI token
  in D1, then deletes <config-dir>/credentials.json regardless of whether
  remote revocation succeeded.

EXAMPLES:
  tshop logout
  tshop --json logout`;

const WHOAMI_HELP = `tshop whoami - Show authenticated identity and target Admin Worker URL

USAGE:
  tshop whoami

DESCRIPTION:
  Resolves the active connection (URL, token, auth source) and queries
  GET /api/v1/whoami. Reports the target URL, authenticated actor, auth kind
  (cli_token, cf_access, job_token, or dev_auth), auth source (job-token,
  token, credentials, or none), token expiration, and job ID when applicable.

EXAMPLES:
  tshop whoami
  tshop --url http://127.0.0.1:8787 --json whoami`;

const APPS_LIFECYCLE_HELP = `tshop apps - Manage catalog apps, artwork assets, signing certs, and releases

USAGE:
  tshop apps <subcommand> [arguments] [options]

APP LIFECYCLE SUBCOMMANDS:
  list      [--status <status>] [--category <category>]
            List apps in D1, optionally filtered by status or primary category.

  get       <package>
            Fetch full app details including active/total certs, releases,
            approved release ID, and registered artwork assets.

  add       [-f <file|->] [field flags...]
            Create a new app (starts in "draft" status). Supply fields via a
            JSON file (-f path or -f - for stdin), CLI flags, or both (CLI
            flags override fields from -f).

  apply     -f <file|-> [--reason <text>]
            Idempotent upsert from a JSON file or stdin (-). Creates the app
            if <packageName> does not exist (404), or updates it in place if it
            already exists. Accepts either a bare app object or {"app": {...}}
            (so output from "tshop --json apps get <pkg>" can be piped back).

  edit      <package> [--reason <text>]
            Fetch the app's editable JSON document into a temporary file, open
            it in $VISUAL (falling back to $EDITOR, then "vi"), and PUT the
            updated document if modified.

  set       <package> <field flags...> [--clear-pin] [--reason <text>]
            Partially update one or more metadata fields on an existing app.
            At least one field flag (or --clear-pin) must be provided.

  publish   <package> [--reason <text>]
            Transition an app's status to "published" so it is included in the
            next catalog publish.

  delist    <package> --reason <text> [--immediate-gc]
            Transition an app's status to "delisted". Pass --immediate-gc to
            mark its R2 APK objects eligible for immediate garbage collection
            instead of waiting for the standard retention window.

  delete    <package> --reason <text>
            Delete an app record (requires an audit --reason).

NESTED APP-SCOPED RESOURCE GROUPS:
  assets    <list|add|reorder|remove>           Manage icon, feature, and screenshot artwork
  certs     <list|add|revoke>                   Manage trusted APK signing certificates
  keywords  <list|export|add|remove|set|backfill>
                                                Manage and bulk-backfill hidden search alias keywords
  stars     <list|set|sync>                     View, set, or sync GitHub star counts for cold-start ranking
  releases  <list|inspect|add|promote|reject|rollback|delete>
                                                Validate, upload, promote, reject, and roll back releases

  Run "tshop apps assets --help", "tshop apps certs --help",
  "tshop apps keywords --help", "tshop apps stars --help", or
  "tshop apps releases --help" for focused guides, or read the full sections below.

APP METADATA FLAGS (for "apps add" and "apps set"):
  Required on "apps add" (via flags or -f JSON):
    --package <pkg>              Android applicationId (e.g. org.example.app) [add only]
    --slug <slug>                URL-safe unique slug (e.g. example-app)
    --name <text|json>           Localized display name (plain string -> {"en": ...})
    --summary <text|json>        Localized one-line summary
    --description <text|json>    Localized paragraph list (repeatable; newlines split)
    --publisher <name>           Publisher / author display name
    --homepage <url>             Project homepage URL (https://...)
    --category <id>              Primary category slug ID (see "tshop store categories list")
    --license <spdx>             SPDX license identifier (alias: --license-spdx)

  Optional on "apps add" and "apps set":
    --rehost-mode <mode>         "rehost" (default, hosts APKs on R2) or "landing"
    --landing-url <url>          External download page URL (for landing mode)
    --landing-reason <text|json> Localized explanation for why app uses landing mode
    --compat-notes <text|json>   Localized compatibility bullet list (repeatable)
    --search-tags <csv>          Comma-separated hidden alias keywords (repeatable;
                                 aliases: --tags, --keywords)
    --add-keywords <csv>         Incrementally add hidden alias keywords (repeatable;
                                 alias: --add-search-tags) [set only]
    --remove-keywords <csv>      Incrementally remove hidden alias keywords (repeatable;
                                 alias: --remove-search-tags) [set only]
    --clear-keywords             Clear all hidden alias keywords (alias: --clear-search-tags) [set only]
    --capabilities <csv>         Comma-separated capability tag IDs (repeatable)
    --backdrop <hex[,hex]>       1 or 2 comma-separated hex colors (alias: --backdrop-colors;
                                 default: "#2b3142,#181c26")
    --backdrop-angle <deg>       Backdrop gradient angle in degrees (default: 160)
    --icon-scale <num>           Icon scale multiplier (default: 1)
    --seed-rank <int>            Positive integer initial ranking seed (default: 100)
    --pin <int>                  Positive integer editorial pin slot (alias: --editorial-pin)
    --clear-pin                  Clear editorial pin (sets editorialPin to null) [set only]
    --github-stars <int>         Non-negative cached GitHub star count (null = no GitHub repo)
    --clear-github-stars         Clear GitHub star count (sets githubStars to null) [set only]
    --source-type <type>         Upstream check source: github_release | json_feed |
                                 html_links | direct_url | custom | none (default: none)
    --source-config <json>       JSON object with source-specific config (default: {})
    --license-notes <text>       Optional extra licensing notes
    --reason <text>              Audit log reason [set, apply, edit, publish, delist, delete]
    -f, --file <path|->          JSON file path or "-" for stdin [add, apply]

FILTER ENUMS (for "apps list"):
  --status                       draft | published | delisted
  --category                     Category slug ID (e.g. emulators, utilities; see "tshop store categories list")

LOCALIZED FIELD FORMATS:
  - Localized string flags (--name, --summary, --landing-reason):
      Pass plain text ("My App" -> {"en": "My App"}) OR a JSON object with an
      "en" string key ('{"en":"My App","ja":"マイアプリ"}').
  - Localized string[] flags (--description, --compat-notes):
      Repeat the flag, pass newline-separated text, pass a JSON string array
      ('["Para 1","Para 2"]'), OR pass a JSON localized object
      ('{"en":["Para 1","Para 2"]}').

JSON DOCUMENT SCHEMA (for "apps add -f", "apps apply -f", and "apps edit"):
  {
    "packageName": "org.example.app",
    "slug": "example-app",
    "rehostMode": "rehost",
    "landingUrl": null,
    "landingReason": null,
    "name": { "en": "Example App" },
    "summary": { "en": "Short description" },
    "description": { "en": ["Paragraph 1", "Paragraph 2"] },
    "compatNotes": { "en": ["Works great with gamepad"] },
    "publisher": "Example Dev",
    "homepageUrl": "https://example.org",
    "primaryCategory": "emulators",
    "searchTags": ["retro", "emulator"],
    "capabilities": ["gamepad"],
    "backdropColors": ["#2b3142", "#181c26"],
    "backdropAngle": 160,
    "iconScale": 1,
    "seedRank": 100,
    "editorialPin": null,
    "githubStars": null,
    "sourceType": "github_release",
    "sourceConfig": { "repo": "example/app" },
    "licenseSpdx": "GPL-3.0-only",
    "licenseNotes": null
  }
  Note: "apps add -f" and "apps apply -f" also accept plain strings for
  localized fields and unwrap {"app": { ... }} envelopes automatically.

EXAMPLES:
  tshop apps list --status published --category emulators
  tshop apps get org.example.app --json
  tshop apps add \\
    --package org.example.app --slug example-app --name "Example" \\
    --summary "Retro emulator" --description "Plays classic games." \\
    --publisher "Example Team" --homepage https://example.org \\
    --category emulators --license GPL-3.0-only --search-tags retro,gba
  tshop apps apply -f app.json --reason "Sync metadata from repo"
  tshop apps set org.example.app --seed-rank 10 --pin 1 --reason "Featured"
  tshop apps set org.example.app --clear-pin --reason "End feature"
  tshop apps publish org.example.app --reason "Ready for launch"
  tshop apps delist org.example.app --reason "DMCA takedown" --immediate-gc`;

const APPS_ASSETS_HELP = `tshop apps assets - Process and manage app artwork (icons, feature graphics, screenshots)

USAGE:
  tshop apps assets list    <package>
  tshop apps assets add     <package> --kind <icon|feature|screenshot>
                            -f/--file <image-path> --source-url <url>
                            --rights <basis> [--order <int>]
  tshop apps assets reorder <package> [<asset-id...>]
                            [--asset-id <id> --source-url <url> --rights <basis>]
  tshop apps assets remove  <package> <asset-id>

SUBCOMMANDS:
  list     List all registered artwork assets for <package> (ID, kind, order,
           dimensions, WebP SHA-256, and thumbnail SHA-256).

  add      Locally decode and transcode <image-path> via Bun.Image to WebP
           (quality 85), upload the raw original + WebP (+ thumbnail for
           screenshots) to R2, and register the asset metadata in D1.

  reorder  Reorder screenshot assets by passing their ordered <asset-id...>
           list, and/or update provenance metadata (--source-url, --rights)
           for a specific --asset-id.

  remove   Delete asset #<asset-id> from <package>.

ASSET KINDS & RESIZING RULES:
  icon        Fit inside 512x512 -> WebP q85 (no thumbnail).
  feature     Scale down if width > 1600px (aspect-preserving) -> WebP q85.
  screenshot  Scale down if width > 1920px -> WebP q85, PLUS a 480px-wide WebP
              thumbnail (thumbWebpSha256).

OPTIONS (for "assets add"):
  --kind <kind>          Required. One of: icon | feature | screenshot
  -f, --file <path>      Required. Path to local source image (PNG/JPEG/WebP/etc.)
  --source-url <url>     Required. Provenance URL where artwork was obtained
  --rights <basis>       Required. Rights/license basis (e.g. "CC-BY-4.0", "upstream-repo")
  --order <int>          Optional integer sort order (useful for screenshots)

EXAMPLES:
  tshop apps assets list org.example.app
  tshop apps assets add org.example.app \\
    --kind icon -f ./icon.png \\
    --source-url https://github.com/org/app/blob/main/icon.png \\
    --rights upstream-mit
  tshop apps assets add org.example.app \\
    --kind screenshot -f ./shot1.png --order 0 \\
    --source-url https://example.org/shot1.png --rights official-presskit
  tshop apps assets remove org.example.app 12`;

const APPS_CERTS_HELP = `tshop apps certs - Manage trusted APK signing certificate fingerprints

USAGE:
  tshop apps certs list   <package>
  tshop apps certs add    <package> <sha256> --label <label> --reason <text>
  tshop apps certs revoke <package> <cert-id> --reason <text>

DESCRIPTION:
  Every rehosted APK release is checked against the app's active SHA-256
  signing certificate fingerprints during Gate 5 validation. Untrusted certs
  cause the release to be quarantined unless the cert is registered here (or
  added atomically via "tshop apps releases add --allow-add-cert").

SUBCOMMANDS:
  list     Show all registered certs (ID, active/revoked status, label,
           SHA-256 fingerprint, actor).
  add      Register a trusted 64-hex-char SHA-256 signing certificate
           fingerprint. Colons, spaces, and hyphens are normalized away
           automatically (e.g. "AA:BB:..." -> "aabb...").
  revoke   Mark cert #<cert-id> inactive (does not delete history).

OPTIONS:
  --label <label>   Human-readable cert label (e.g. "Upstream GitHub CI") [add]
  --reason <text>   Required audit log justification [add, revoke]

EXAMPLES:
  tshop apps certs list org.example.app
  tshop apps certs add org.example.app AA:BB:CC:... \\
    --label "Official release key" --reason "Initial onboarding"
  tshop apps certs revoke org.example.app 3 --reason "Key rotated by upstream"`;

const APPS_KEYWORDS_HELP = `tshop apps keywords - Manage and backfill hidden search alias keywords

USAGE:
  tshop apps keywords list     [--status <status>] [--category <cat>] [--missing]
  tshop apps keywords export   [--status <status>] [--category <cat>] [--missing]
  tshop apps keywords add      <package> <keyword...> [--reason <text>]
  tshop apps keywords remove   <package> <keyword...> [--reason <text>]
  tshop apps keywords set      <package> [<keyword...>] [--clear] [--reason <text>]
  tshop apps keywords backfill -f <file|-> [--replace] [--dry-run] [--reason <text>]

DESCRIPTION:
  Hidden alias keywords (stored in searchTags) let on-device search match terms
  that may not appear in an app's title or summary - such as console names
  ("gamecube", "wii", "ps2", "3ds"), abbreviations ("gcn", "gba"), or upstream
  and fork names. Keywords are never displayed visually on the storefront.

SUBCOMMANDS:
  list      List catalog apps and their current alias keywords. Pass --missing
            to audit apps that currently have no keywords.
  export    Output a ready-to-edit JSON map {"<packageName>": [...keywords]}
            compatible with "tshop apps keywords backfill -f".
  add       Incrementally merge one or more keywords onto an existing app
            without removing its existing keywords.
  remove    Remove one or more keywords (case-insensitive) from an app.
  set       Replace all keywords on an app (or pass --clear to empty them).
  backfill  Bulk-update keywords across many or all catalog items from a JSON
            file or stdin (-). Targets may be Android packageName OR app slug.
            Defaults to "merge" mode so existing keywords are preserved; pass
            --replace to overwrite, and --dry-run to preview diffs first.

BACKFILL JSON FORMATS (for "keywords backfill -f"):
  1. Simple map (easiest to hand-edit or generate):
     {
       "org.dolphinemu.dolphinemu": ["gamecube", "gcn", "wii", "nintendo"],
       "ppsspp": ["psp", "playstation portable", "sony"]
     }
  2. Structured items (supports per-app removals):
     {
       "mode": "merge",
       "items": [
         { "app": "dolphin", "searchTags": ["gamecube", "wii"] },
         { "app": "org.ppsspp.ppsspp", "searchTags": ["psp"], "removeSearchTags": ["old"] }
       ]
     }

EXAMPLES:
  tshop apps keywords list --missing
  tshop apps keywords export --missing > keywords.json
  tshop apps keywords add org.dolphinemu.dolphinemu gamecube gcn wii
  tshop apps keywords remove org.dolphinemu.dolphinemu typo
  tshop apps keywords backfill -f keywords.json --dry-run
  tshop apps keywords backfill -f keywords.json --reason "Backfill console aliases"`;

const APPS_STARS_HELP = `tshop apps stars - View, set, or sync GitHub star counts for cold-start popularity ranking

USAGE:
  tshop apps stars list [--status <status>] [--category <id>] [--missing]
  tshop apps stars set  <package> <count|none> [--reason <text>]
  tshop apps stars sync [--status <status>] [--category <id>] [--app <package>]
                        [--dry-run] [--github-token <token>] [--reason <text>]

SUBCOMMANDS:
  list      List apps with their detected GitHub repo (from sourceConfig.repo
            or homepageUrl), cached githubStars count, and last update date.
            Pass --missing to show only apps where githubStars is null.

  set       Manually set a non-negative integer GitHub star count for <package>,
            or pass "none" / "null" to clear it (e.g. for non-GitHub projects).

  sync      Resolve each matching app's GitHub owner/repo from sourceConfig.repo
            or homepageUrl, fetch stargazers_count from the GitHub REST API, and
            bulk-update apps via POST /api/admin/apps/github-stars. Apps without
            a GitHub repository are skipped without error.
            Honors --github-token, GITHUB_TOKEN, or GH_TOKEN for higher rate limits.

RANKING BEHAVIOR:
  GitHub stars provide a logarithmic cold-start bonus (log10(stars + 1)) that
  fades linearly to zero as an app accumulates real tShop downloads (0% bonus
  at >= 100 cumulative installs). Landing pages and non-GitHub apps without a
  GitHub star count fall back to seedRank (plus category-local editorialPin).

EXAMPLES:
  tshop apps stars list --status published
  tshop apps stars set org.dolphinemu.dolphinemu 14200 --reason "Initial snapshot"
  tshop apps stars set com.example.non_gh none --reason "Not hosted on GitHub"
  tshop apps stars sync --status published --dry-run
  tshop apps stars sync --status published --reason "Refresh GitHub stars"`;

const APPS_RELEASES_HELP = `tshop apps releases - Inspect, validate, upload, promote, and roll back app releases

USAGE:
  tshop apps releases list     <package>
  tshop apps releases inspect  <file.apk>
  tshop apps releases add      <package> <file.apk...> --upstream-url <url> [...]
  tshop apps releases add      <package> --landing --version-name <name> [...]
  tshop apps releases promote  <package> <release-id> [--override-quarantine --reason <text>]
  tshop apps releases reject   <package> <release-id> --reason <text>
  tshop apps releases rollback <package> --reason <text>
  tshop apps releases delete   <package> <release-id>

SUBCOMMANDS:
  list      List all releases for <package> (ID, state, versionCode,
            versionName, variant count, releasedAt).

  inspect   Run local Android build-tools + ZIP/signing-block/ELF inspection on
            a single APK without contacting the Admin Worker. Reports package,
            versionCode/Name, SHA-256, min/target SDK, ABIs, permissions,
            manifest lint flags, apksigner v2/v3 verification, signing cert
            SHA-256s, APK Signing Block IDs, and 16 KB ELF alignment status.

  add       Create a release in one of two modes:
            (A) Rehost APK mode (default):
                Validates 1+ local APK variants through all 11 gates using
                Android build-tools.
                - If identical versionCode + APK sha256(s) are already approved,
                  exits cleanly as a no-op.
                - Hard failures reject locally (no upload, exit code 1).
                - Quarantine findings submit the release in "quarantined" state
                  WITHOUT uploading APKs unless --override-quarantine --reason
                  is passed.
                - Clean passes upload APKs to R2 (single-shot PUT below 50 MB;
                  25 MB chunked R2 multipart upload at >= 50 MB) and register
                  the release in D1.
            (B) Landing metadata-only mode (--landing):
                Does NOT require Android build-tools or APK files. Registers
                version metadata and sanitized changelog for landing-mode apps.

  promote   Promote a staged or quarantined release to the app's active
            approved release. Promoting a quarantined release requires
            --override-quarantine --reason <text>.

  reject    Reject a staged or quarantined release with a mandatory audit
            --reason <text>.

  rollback  Revert the app's active approved release to the previous approved
            release (requires --reason <text>).

  delete    Delete a non-active release #<release-id> from <package>.

OPTIONS (for "releases add"):
  APK inputs (rehost mode):
    <file.apk...>            Positional APK file path(s) (or repeat --apk <path>)
    --apk <path>             Additional/alternative APK path flag (repeatable)
    --upstream-url <url>     Required in rehost mode; MUST appear once per APK
                             in the exact same order as the APKs.
    --variant-label <t|json> Optional localized variant label; when used, count
                             MUST match APK count.
    --variant-note <t|json>  Optional localized variant note; when used, count
                             MUST match APK count.
    --user-choice            Mark multi-APK variants as user-selectable choices
                             (e.g. Vulkan vs OpenGL) rather than ABI splits.

  Landing mode:
    --landing                Metadata-only release (skips APK/build-tools checks)
    --version-name <name>    Required with --landing; optional override in rehost mode
    --version-code <int>     Optional positive integer versionCode (for --landing)

  Common options:
    --released-at <iso>      ISO-8601 release timestamp (default: current UTC time)
    --changelog <text|json>  Localized changelog bullets (repeatable; HTML stripped)
    --promote                Promote to active approved release immediately on pass
    --override-quarantine    Upload and accept despite quarantine gates (requires --reason)
    --allow-add-cert         Atomically register an untrusted APK signing cert during
                             submission (requires --cert-label AND --reason)
    --cert-label <label>     Label for the cert added by --allow-add-cert
    --reason <text>          Audit log reason (required with --override-quarantine
                             or --allow-add-cert)

ANDROID BUILD-TOOLS REQUIREMENT (rehost "add", "inspect", "store client add"):
  Requires real aapt2 + apksigner from Android SDK build-tools >= 30,
  STRICTLY EXCLUDING 33.x (no pure-JS fallback). Non-APK commands do not need
  build-tools. Discovery order:
    1. TSHOP_AAPT2_PATH + TSHOP_APKSIGNER_PATH (both must be set together)
    2. ANDROID_HOME / ANDROID_SDK_ROOT build-tools/*
    3. System PATH

11-GATE LOCAL APK VALIDATION PIPELINE:
  1.  transfer_integrity     Non-empty readable APK, SHA-256 computed
  2.  container_check        Rejects .xapk/.apks/.apkm, nested APKs, missing
                             resources.arsc or AndroidManifest.xml
  3.  package_identity       Rejects packageName mismatch vs app
  4.  version_progression    Rejects missing/regressed versionCode; detects
                             identical already-approved release as no-op
  5.  signature_verification Rejects invalid/v1-only signatures; quarantines
                             untrusted cert (unless --allow-add-cert) or unknown
                             APK Signing Block IDs (e.g. Google Play Frosting)
  6.  manifest_lint          Rejects debuggable/testOnly/usesCleartextTraffic;
                             quarantines sensitive services or newly added
                             dangerous permissions
  7.  target_sdk_floor       Quarantines targetSdk < 24
  8.  abi_check              Quarantines missing arm64-v8a support
  9.  elf_16kb_alignment     Informational report on 16 KB ELF .so alignment
  10. variant_completeness   Ensures consistent versionCode & distinct ABIs /
                             user-choice labels across multi-APK variants
  11. metadata_sanitization  Strips HTML tags & enforces bullet limits on changelog

EXAMPLES:
  tshop apps releases inspect ./app-arm64.apk
  tshop apps releases add org.example.app ./app-arm64.apk \\
    --upstream-url https://github.com/org/app/releases/download/v1.2/app-arm64.apk \\
    --changelog "Fixed controller mapping" --promote
  tshop apps releases add org.example.app ./v1.apk \\
    --upstream-url https://example.org/v1.apk \\
    --allow-add-cert --cert-label "Upstream CI" --reason "First release" --promote
  tshop apps releases add org.example.landing --landing \\
    --version-name 2.0.0 --changelog "Upstream release" --promote
  tshop apps releases promote org.example.app 7 --override-quarantine --reason "Verified safe"
  tshop apps releases rollback org.example.app --reason "Crash on Android 14"`;

const PUBLISH_RUN_HELP = `tshop publish - Compile, verify invariants, sign, and deploy the tShop catalog

USAGE:
  tshop publish [options]
  tshop publish history [--limit <n>]
  tshop publish keys <create|generate|pubkey|verify> [options]

DESCRIPTION:
  Runs the production catalog publish pipeline (used both interactively by
  operators and headless in CI/tsigner-publish with --job + TSHOP_JOB_TOKEN):
    1. Fetches the read-only publish bundle from the Admin Worker.
    2. Compiles catalog.json with EWMA popularity ranking & anomaly clamping.
    3. Batch-verifies every referenced APK exists in R2 with matching byte size.
    4. Enforces all 6 hard publish invariants (blocks deploy on any violation).
    5. Generates static /stats/stats.json and /stats/index.html.
    6. Ed25519-signs pointer.json.
    7. Uploads signed catalog artifacts to R2 via the Admin Worker.
    8. Optionally exports and uploads canonical JSON + SQL D1 backups (--backup).
    9. Posts the publish receipt (and any anomaly clamp alerts) back to D1.

PUBLISH OPTIONS:
  --key-id <id>              Ed25519 signing key ID (env: TSHOP_SIGNING_KEY_ID).
                             Auto-populated from 1Password item "key_id" field when
                             signing via 1Password CLI.
  --key-file <path>          File containing base64 32-byte Ed25519 private seed
                             (env: TSHOP_SIGNING_PRIVATE_KEY, which also accepts an
                             "op://vault/item/field" 1Password reference).
  --op                       Look up the signing keypair for the target Admin URL in
                             1Password CLI (items tagged "tshop-signing-key", e.g.
                             created by "tshop publish keys create <url>").
  --op-ref <op://...>        Read private seed via "op read" from an explicit
                             1Password secret reference (env: TSHOP_OP_KEY_REF).
                             Also reads sibling ".../key_id" if --key-id is unset.
  --op-item <name-or-id>     Read private_key and key_id from a specific 1Password
                             item via "op item get" (env: TSHOP_OP_KEY_ITEM).
  --op-vault <vault>         Scope 1Password lookup to a specific vault (env:
                             TSHOP_OP_VAULT; implies --op when no other key is set).
  --op-account <account>     Pass --account <account> to 1Password CLI (env:
                             TSHOP_OP_ACCOUNT).
  --allow-dev-key            Explicitly allow signing with the built-in dev key
                             against a non-localhost Admin Worker URL.
  --allow-entry-drop         Bypass the entry_count_drop invariant (>10% AND >=2
                             entry drop vs previous publish).
  --backup                   Request D1 backup snapshot from Admin Worker and
                             upload canonical JSON + SQL dumps to R2.
  --dry-run                  Run steps 1-6 (and stage --out-dir if set), verify
                             all 6 invariants, and exit without deploying or
                             posting a publish receipt.
  --out-dir <dir>            Write staged static files (pointer.json, catalog/*,
                             art/*, stats/*) to <dir> and preserve the directory
                             after completion.
  --generated-at <iso>       Override catalog generatedAt ISO-8601 UTC timestamp.
  --job <job-id>             Attach publish job ID (env: TSHOP_JOB_ID); sets
                             trigger="job" (also set when using --job-token).

SIGNING KEY RESOLUTION & SAFETY:
  Private key precedence:
    1. --key-file <path>
    2. --op-ref <op://...> / TSHOP_OP_KEY_REF  (via 1Password CLI "op read")
    3. --op-item <item>    / TSHOP_OP_KEY_ITEM (via 1Password CLI "op item get")
    4. TSHOP_SIGNING_PRIVATE_KEY (raw base64 seed OR "op://..." reference)
    5. --op / --op-vault / TSHOP_OP_VAULT (URL-matched 1Password item lookup)
    6. Built-in dev key ("${DEV_KEY_ID}") on loopback URLs only
  - Against loopback URLs (http://127.0.0.1:8787 / localhost), falls back to
    the built-in dev key ("${DEV_KEY_ID}") if no key is configured.
  - Against non-localhost URLs, REFUSES to run without a real signing key
    (1Password CLI, --key-file, or TSHOP_SIGNING_PRIVATE_KEY) unless
    --allow-dev-key is explicitly passed.

THE 6 HARD PUBLISH INVARIANTS:
  1. catalog_schema          Valid schemaVersion, categories, URLs, and types
  2. apk_existence           Every referenced APK exists in R2 with exact size
  3. entry_count_drop        Blocks drops > 10% AND >= 2 entries vs last publish
                             (override with --allow-entry-drop)
  4. monotonic_generated_at  generatedAt must be strictly newer than last publish
  5. capability_tags         Every app capability tag is defined & compatible
                             with minClientVersionCode
  6. entry_completeness      Every published entry has required metadata, icon/
                             art references, and approved release (or landing URL)

EXAMPLES:
  tshop publish --dry-run
  tshop publish
  tshop --url https://staging.tshop.dev publish --op --backup
  tshop --url https://staging.tshop.dev publish \\
    --op-ref "op://Ops/tShop Signing Key (staging.tshop.dev)/private_key" --backup
  tshop publish \\
    --key-id prod-2026 --key-file ~/.secrets/tshop-ed25519.key --backup
  TSHOP_JOB_TOKEN=... tshop --url https://staging.tshop.dev publish \\
    --job job_123 --backup`;

const PUBLISH_HISTORY_HELP = `tshop publish history - List recorded catalog publish receipts

USAGE:
  tshop publish history [--limit <n>]

OPTIONS:
  --limit <n>   Maximum number of publish history rows to return (positive int).

EXAMPLES:
  tshop publish history
  tshop publish history --limit 10 --json`;

const PUBLISH_KEYS_HELP = `tshop publish keys - Generate, store in 1Password, and verify Ed25519 signing keys

USAGE:
  tshop publish keys create   [<url>] [--key-id <id>] [--vault <vault>]
                              [--title <title>] [--account <account>] [--tags <csv>]
  tshop publish keys generate
  tshop publish keys pubkey   [--key-file <path> | --key <base64|op://...> |
                               --op [<url>] | --op-ref <op://...> | --op-item <item>]
                              [--op-vault <vault>] [--op-account <account>]
  tshop publish keys verify   <pointer-url-or-file> [--pubkey <base64>]

SUBCOMMANDS:
  create     Generate a fresh Ed25519 keypair for <url> (or --url / TSHOP_URL)
             and save it directly into 1Password via "op item create --template"
             using a 0600 temp file (deleted immediately; the private seed never
             appears in argv/shell history). Creates an API_CREDENTIAL item
             tagged "tshop" + "tshop-signing-key" with URL=<url>, concealed
             field "private_key", "public_key", and "key_id" (default:
             "tshop-YYYY-MM-DD"). Prints the public key and 1Password secret
             reference without echoing the private seed.

  generate   Generate a fresh random Ed25519 keypair (base64 32-byte private
             seed + base64 32-byte public key) and print it locally. Never
             sends anything over the network.

  pubkey     Derive the base64 public key from a private seed supplied via
             --key <base64|op://...>, --key-file <path>, --op-ref <op://...>,
             --op-item <name-or-id>, --op [<url>], or TSHOP_SIGNING_PRIVATE_KEY
             (which also accepts an "op://..." reference).

  verify     Fetch a pointer.json from an HTTP(S) URL or read a local file and
             cryptographically verify its Ed25519 signature. Uses --pubkey,
             TSHOP_SIGNING_PUBLIC_KEY, or automatically uses the built-in dev
             public key when pointer.keyId is "${DEV_KEY_ID}". Exits 1 if invalid.

OPTIONS (for "keys create"):
  <url>                 Target Admin Worker URL (or pass global --url / TSHOP_URL)
  --key-id <id>         Signing key ID (default: tshop-<UTC-YYYY-MM-DD>)
  --vault <vault>       1Password vault name/ID (alias: --op-vault; env: TSHOP_OP_VAULT)
  --account <account>   1Password account shorthand/ID (alias: --op-account;
                        env: TSHOP_OP_ACCOUNT)
  --title <title>       Item title (default: "tShop Signing Key (<host>)")
  --tags <csv>          Additional comma-separated 1Password tags (repeatable)

EXAMPLES:
  tshop publish keys create https://admin.tshop.example --vault Ops --key-id tshop-2026-11
  tshop publish keys generate
  tshop publish keys pubkey --op https://admin.tshop.example
  tshop publish keys pubkey --key-file ~/.secrets/tshop-ed25519.key
  tshop publish keys verify https://catalog.tshop.example/pointer.json --pubkey "$PUBKEY"
  tshop publish keys verify ./dist/pointer.json`;

const STORE_CATEGORIES_HELP = `tshop store categories - Manage store catalog categories

USAGE:
  tshop store categories list
  tshop store categories get    <id>
  tshop store categories add    <id> --name <text|json> [--description <text|json>] [--order <int>]
  tshop store categories set    <id> [--name <text|json>] [--description <text|json>]
                                [--clear-description] [--order <int>] [--reason <text>]
  tshop store categories remove <id>

DESCRIPTION:
  Store categories define the Browse frames and allowed primaryCategory values
  for apps. Categories are ordered by ascending sortOrder (then id). Deleting a
  category that is still referenced by any app is rejected with HTTP 409.

OPTIONS:
  --name <text|json>         Localized category display name [add (required), set]
  --description <text|json>  Optional localized category description [add, set]
  --clear-description        Clear description (sets to null) [set]
  --order <int>              Integer sort order (default on add: max + 10) [add, set]
  --reason <text>            Optional audit log reason [set]

EXAMPLES:
  tshop store categories list
  tshop store categories add pc-emulation --name "PC Emulation" --order 15
  tshop store categories set pc-emulation --name '{"en":"PC & Windows"}' --order 12
  tshop store categories remove pc-emulation`;

const STORE_STATUS_HELP = `tshop store status - Show store overview metrics and unpublished status

USAGE:
  tshop store status

DESCRIPTION:
  Queries GET /api/admin/overview and displays app counts, quarantined release
  count, open alerts by severity, active degrade mode, unpublished change
  state, latest publish receipt, and current client release.

EXAMPLES:
  tshop store status
  tshop store status --json`;

const STORE_TAGS_HELP = `tshop store tags - Manage capability tag definitions

USAGE:
  tshop store tags list
  tshop store tags add    <tag> --label <text|json> --min-client <versionCode>
  tshop store tags set    <tag> [--label <text|json>] [--min-client <versionCode>] [--reason <text>]
  tshop store tags remove <tag>

DESCRIPTION:
  Capability tags declare store/client capabilities referenced by apps
  (e.g. "gamepad", "16kb-pages"). During publish, invariant #5 verifies that
  every capability tag referenced by any published app is defined here.

OPTIONS (for "tags add" and "tags set"):
  --label <text|json>       Localized tag display label [required on add]
  --min-client <int>        Minimum client versionCode supporting tag [required on add]
  --reason <text>           Optional audit log reason [set]

EXAMPLES:
  tshop store tags list
  tshop store tags add gamepad --label "Gamepad Ready" --min-client 1
  tshop store tags set gamepad --label "Controller Support" --min-client 2
  tshop store tags remove gamepad`;

const STORE_CLIENT_HELP = `tshop store client - Manage tShop Android client self-update releases

USAGE:
  tshop store client list
  tshop store client add <file.apk> --upstream-url <url>
                         --min-supported <versionCode>
                         [--notes <text|json>...] [--released-at <iso>]
                         [--set-current]
  tshop store client set-current <versionCode>

DESCRIPTION:
  Manages the tShop client app's own APK releases used for in-app self-update
  and minimum supported client version enforcement.
  "store client add" inspects <file.apk> with Android build-tools (aapt2 +
  apksigner >= 30, != 33.x), verifies v2+ signature and clean manifest lint
  (not debuggable, testOnly, or cleartext), uploads the APK to R2, and records
  the client release in D1.

OPTIONS (for "client add"):
  --upstream-url <url>     Required. Upstream release download URL
  --min-supported <int>    Required. Minimum client versionCode still supported
  --notes <text|json>      Localized release notes (repeatable; default: "Client update.")
  --released-at <iso>      ISO-8601 timestamp (default: current UTC time)
  --set-current            Immediately mark this version as the current client

EXAMPLES:
  tshop store client list
  tshop store client add ./tshop-client-1.2.0.apk \\
    --upstream-url https://github.com/org/tshop/releases/download/v1.2.0/tshop.apk \\
    --min-supported 10 --notes "Faster downloads" --set-current
  tshop store client set-current 12`;

const STORE_DEGRADE_HELP = `tshop store degrade - View or toggle APK download degrade mode

USAGE:
  tshop store degrade status
  tshop store degrade on  --reason <text> [--url <degrade-apk-base-url>]
  tshop store degrade off --reason <text> [--url <normal-apk-base-url>]

DESCRIPTION:
  Controls whether compiled catalogs point APK downloads at normalApkBaseUrl
  or degradeApkBaseUrl (e.g. switching traffic to a fallback mirror during R2
  or Worker egress incidents). Takes effect on the next "tshop publish".

OPTIONS:
  --reason <text>   Required audit log reason [on, off]
  --url <url>       Optionally update degradeApkBaseUrl (on) or
                    normalApkBaseUrl (off) at the same time

EXAMPLES:
  tshop store degrade status
  tshop store degrade on --reason "R2 egress incident"
  tshop store degrade off --reason "Incident resolved"`;

const STORE_GC_HELP = `tshop gc / tshop store gc - Garbage-collect expired releases, crash reports, client builds, and stale R2 objects

USAGE:
  tshop gc [--dry-run]
  tshop store gc [--dry-run]

DESCRIPTION:
  Runs full store garbage collection across D1 and both R2 buckets:
    - Expired superseded, rolled-back, delisted, rejected, and stale (>7d)
      candidate release variant APKs (always preserving approved + previous)
    - Orphaned <sha256>.apk objects in APKS_BUCKET (>1h old, unreferenced)
    - Old app release DB rows beyond the last 10 per app (plus expired
      rejected, rolled-back, and abandoned candidate rows)
    - Old tShop client_releases beyond the last 10 (always preserving current)
      along with their unreferenced R2 APKs
    - Stale public/catalog/ snapshots beyond the last 10 publishes (+ pointer)
    - Old backups/<YYYY-MM-DD>/ snapshots beyond the latest 30 backup dates
    - Orphaned public/art/ and raw/ objects in ASSETS_BUCKET (>7d old)
    - Voluntary crash reports older than 30 days in CATALOG_DB

OPTIONS:
  --dry-run   Preview every eligible item without deleting anything.

EXAMPLES:
  tshop gc --dry-run
  tshop gc
  tshop store gc --dry-run`;

const CRASHES_HELP = `tshop crashes / tshop store crashes - Dump, inspect, and manage voluntary crash reports

USAGE:
  tshop crashes dump   [<out-path>] [options]
  tshop crashes list   [options]
  tshop crashes get    <id>
  tshop crashes delete <id>

DESCRIPTION:
  Exports and inspects voluntary crash reports submitted to the tShop server,
  including stack traces and AYN Thor root logcat output.

  "tshop crashes dump" dumps either a specific time range (--since / --until)
  or the entire crash_reports table when no time range is specified,
  automatically paginating through all matching reports and fetching full
  stack traces and logcat blobs.

DUMP OUTPUT MODES:
  - No output path (stdout):
      Prints the full JSON dump envelope (or newline-delimited JSON with
      --format jsonl) to stdout.
  - File ending in .json (or --format json):
      Writes a single JSON file containing metadata and all matching records.
  - File ending in .jsonl/.ndjson (or --format jsonl):
      Writes one full CrashReportRecord JSON object per line.
  - Directory path (or --format dir):
      Writes:
        <dir>/manifest.json        Dump metadata and report index
        <dir>/crash-reports.json   Full JSON array of all dumped reports
        <dir>/reports/<id>-*.json  Per-report full JSON
        <dir>/reports/<id>-*.log   Raw captured logcat (when present)
        <dir>/reports/<id>-*.stack.txt  Stack trace (when present)

OPTIONS (for "crashes dump" and "crashes list"):
  --since <ts|date|dur>   Inclusive lower bound on createdAt (alias: --from).
                          Accepts ISO-8601 (2026-12-01T00:00:00Z), YYYY-MM-DD,
                          or relative duration (30m, 24h, 7d, 2w).
  --until <ts|date|dur>   Inclusive upper bound on createdAt (alias: --to).
                          Bare YYYY-MM-DD expands to end of UTC day (23:59:59.999Z).
  --kind <kind>           Filter by crashKind: flutter | dart | android | unknown
  --channel <channel>     Filter by release channel (dev, staging, release)
  --version-code <int>    Filter by client appVersionCode
  --search <text>         Substring search across summary, message, device, package

ADDITIONAL OPTIONS (for "crashes dump"):
  -o, --out <path>        Output file or directory (alternative to positional <out-path>)
  --format <dir|json|jsonl>  Explicit output format (auto-detected from path by default)
  --concurrency <n>       Parallel detail fetches (1-16, default: 4)

ADDITIONAL OPTIONS (for "crashes list"):
  --limit <n>             Maximum rows to display (positive int)

EXAMPLES:
  tshop crashes dump ./crash-dump
  tshop crashes dump ./crash-dump --since 7d
  tshop crashes dump --since 2026-12-01 --until 2026-12-07 -o ./dec-crashes.json
  tshop crashes dump --since 24h --format jsonl > recent.jsonl
  tshop crashes list --since 7d --kind android
  tshop crashes get 42
  tshop crashes delete 42`;

const STORE_AUDIT_HELP = `tshop store audit - Query the Admin Worker audit log

USAGE:
  tshop store audit [--package <package>] [--limit <n>]

OPTIONS:
  --package <pkg>   Filter entries to a specific Android packageName
  --limit <n>       Maximum number of entries to return (positive int)

EXAMPLES:
  tshop store audit --limit 25
  tshop store audit --package org.example.app --json`;

const STORE_ALERTS_HELP = `tshop store alerts - List, acknowledge, and resolve store operational alerts

USAGE:
  tshop store alerts list    [--status <status>] [--severity <severity>] [--limit <n>]
  tshop store alerts ack     <alert-id>
  tshop store alerts resolve <alert-id>

OPTIONS (for "alerts list"):
  --status <status>       Filter by status: open | acknowledged | resolved
  --severity <severity>   Filter by severity: critical | warning | info
  --limit <n>             Maximum number of alerts to return (positive int)

EXAMPLES:
  tshop store alerts list --status open --severity warning
  tshop store alerts ack 42
  tshop store alerts resolve 42`;

const STORE_TOKENS_HELP = `tshop store tokens - List and revoke active CLI bearer tokens

USAGE:
  tshop store tokens list   [--include-revoked]
  tshop store tokens revoke <token-id>

OPTIONS:
  --include-revoked   Include previously revoked tokens in the listing

EXAMPLES:
  tshop store tokens list
  tshop store tokens revoke tok_abc123`;

const STORE_DUMP_HELP = `tshop store dump - Incrementally dump the full catalog, analytics, images, and APKs

USAGE:
  tshop store dump <dir> [options]

DESCRIPTION:
  Downloads the portable catalog database tables (categories, apps, app_certs,
  capability_tags, releases, release_variants, app_assets, client_releases,
  store_settings), popularity analytics (completions), and every referenced R2
  blob (APKs, processed WebP art + thumbs, and raw original art) into <dir>.

  Dump layout:
    <dir>/manifest.json    Metadata, table counts, and blob index
    <dir>/catalog.json     Portable CATALOG_DB tables
    <dir>/analytics.json   ANALYTICS_DB completions table
    <dir>/blobs/apks/      <sha256>.apk files
    <dir>/blobs/art/       Processed WebP artwork and thumbnails
    <dir>/blobs/raw/       Original uploaded source artwork

  Incremental behavior:
    - Re-running against an existing <dir> skips downloading blobs already on
      disk with matching byte size (or SHA-256 with --verify).
    - Passing --from <prev-dir> into a fresh <dir> hardlinks (or copies)
      matching blobs from <prev-dir> and only downloads new/changed blobs.
    - Fresh downloads stream directly to disk, verify SHA-256, and rename
      atomically so interrupted dumps resume cleanly on retry.

OPTIONS:
  --from <prev-dir>      Reuse matching blobs from an earlier dump directory
  --verify               Re-hash existing local blobs with SHA-256 before skipping
  --prune                Remove unreferenced local files under <dir>/blobs/
  --allow-missing        Succeed even if D1 references a blob missing in R2
  --concurrency <n>      Parallel blob downloads (1-32, default: 4)
  --dry-run              Inspect server + local files and print plan without writing

EXAMPLES:
  tshop store dump ./backups/latest
  tshop store dump ./backups/2026-12-03 --from ./backups/2026-12-02
  tshop store dump ./backups/latest --verify --prune`;

const STORE_RESTORE_HELP = `tshop store restore - Restore a catalog dump (images, APKs, catalog DB, and analytics)

USAGE:
  tshop store restore <dir> [options]

DESCRIPTION:
  Restores a dump created by "tshop store dump" into the target Admin Worker.
  Blobs are checked against target R2 in batches and only missing/mismatched
  blobs are uploaded BEFORE D1 is mutated (using 25 MB chunked multipart upload
  automatically for APKs >= 50 MB). D1 tables are then replaced atomically while
  preserving exact release IDs and foreign keys, and client/current.json is
  synced. Operational/auth tables (cli_tokens, audit_log, jobs, ops_alerts) are
  preserved.

  Run "tshop publish" afterward to compile and sign pointer.json / catalog.json.

OPTIONS:
  --force                Overwrite a non-empty target catalog (required if target has data)
  --catalog-only         Replace only catalog tables & app blobs (preserves client_releases, client/current.json, store_settings, and analytics)
  --include-settings     Also restore store_settings (skipped by default; cannot combine with --catalog-only)
  --verify               Re-hash every local blob with SHA-256 before uploading
  --concurrency <n>      Parallel blob uploads (1-32, default: 4)
  --reason <text>        Optional audit log reason recorded for store.restore
  --dry-run              Validate local dump + check target R2 without uploading or mutating D1

EXAMPLES:
  tshop store restore ./backups/latest
  tshop --url http://127.0.0.1:8787 store restore ./backups/latest --force
  tshop --url https://tshop.dev store restore ./staging-cache --force --catalog-only
  tshop store restore ./backups/latest --force --include-settings --verify`;

const APPS_FULL_HELP = [
  APPS_LIFECYCLE_HELP,
  "================================================================================",
  APPS_ASSETS_HELP,
  "================================================================================",
  APPS_CERTS_HELP,
  "================================================================================",
  APPS_KEYWORDS_HELP,
  "================================================================================",
  APPS_STARS_HELP,
  "================================================================================",
  APPS_RELEASES_HELP,
].join("\n\n");

const PUBLISH_FULL_HELP = [
  PUBLISH_RUN_HELP,
  "================================================================================",
  PUBLISH_HISTORY_HELP,
  "================================================================================",
  PUBLISH_KEYS_HELP,
].join("\n\n");

const STORE_FULL_HELP = `tshop store - Manage store-wide settings, categories, client releases, GC, audit log, alerts, crashes, tokens, and dump/restore

USAGE:
  tshop store <status|categories|tags|client|degrade|gc|audit|alerts|crashes|tokens|dump|restore> [subcommand] [options]

SUBCOMMAND GROUPS:
  status                                  Show store overview metrics and unpublished status
  categories <list|get|add|set|remove>    Manage store catalog categories
  tags      <list|add|set|remove>         Manage capability tag definitions
  client    <list|add|set-current>        Manage tShop client self-update releases
  degrade   <status|on|off>               View or toggle APK download degrade mode
  gc        [--dry-run]                   Garbage-collect expired releases, crash reports (>30d), client builds, and stale R2 objects
  audit     [--package <pkg>] [--limit N] Query the admin audit log
  alerts    <list|ack|resolve>            Triage anomaly and operational alerts
  crashes   <dump|list|get|delete>        Dump and manage voluntary crash reports
  tokens    <list|revoke>                 List and revoke CLI bearer tokens
  dump      <dir> [options]               Incrementally dump catalog, analytics, images, and APKs
  restore   <dir> [options]               Restore a catalog dump into the target store

================================================================================

${STORE_STATUS_HELP}

================================================================================

${STORE_CATEGORIES_HELP}

================================================================================

${STORE_TAGS_HELP}

================================================================================

${STORE_CLIENT_HELP}

================================================================================

${STORE_DEGRADE_HELP}

================================================================================

${STORE_GC_HELP}

================================================================================

${STORE_AUDIT_HELP}

================================================================================

${STORE_ALERTS_HELP}

================================================================================

${CRASHES_HELP}

================================================================================

${STORE_TOKENS_HELP}

================================================================================

${STORE_DUMP_HELP}

================================================================================

${STORE_RESTORE_HELP}`;

const TOP_LEVEL_HELP = `tshop ${CLI_VERSION} - tShop Admin CLI and Production Catalog Signer

USAGE:
  tshop [global-options] <command> [subcommand] [arguments] [options]
  tshop help [command [subcommand]]
  tshop <command> [subcommand] --help

GLOBAL OPTIONS (accepted anywhere before "--"):
  --url <url>           Admin Worker base URL (env: TSHOP_URL; default: ${DEFAULT_LOCAL_ADMIN_URL})
  --token <token>       Operator CLI bearer token (env: TSHOP_TOKEN)
  --job-token <token>   Publish job token for CI/tsigner-publish (env: TSHOP_JOB_TOKEN)
  --json                Emit machine-readable JSON on stdout (and JSON error payloads on stderr)
  -h, --help            Show exhaustive help for top-level or any command/subcommand (exits 0)
  -v, --version         Show CLI version

AUTHENTICATION & CONNECTION PRECEDENCE:
  URL:   --url > TSHOP_URL > credentials.json > ${DEFAULT_LOCAL_ADMIN_URL}
  Token: --job-token / TSHOP_JOB_TOKEN > --token / TSHOP_TOKEN > credentials.json > none
  Credentials file: <config-dir>/credentials.json (0700 dir, 0600 file), where
  <config-dir> is TSHOP_CONFIG_DIR > $XDG_CONFIG_HOME/tshop > ~/.config/tshop.

EXIT CODES & MACHINE-READABLE OUTPUT:
  0  Success (including --help / --version)
  1  Runtime, Admin API, APK validation rejection, build-tools, or publish invariant error
  2  CLI usage, unknown command/flag, or missing/invalid argument error
  With --json, errors print to stderr as:
    { "error": "<code>", "message": "...", "status"?: 4xx, "details"?: {}, "violations"?: [] }

EXHAUSTIVE COMMAND TREE:
  LOCAL ADMIN CONSOLE
    tshop admin   [--port <port>] [--no-open] [--key-file <path>] [--op-vault <v>]
                  Launch the local React Admin Console on http://127.0.0.1:4321.

  AUTHENTICATION
    tshop login   [--no-open] [--manual | --loopback] [--timeout <sec>]
                  Browser loopback or SSH manual-code login via /auth/cli, or --token.
    tshop logout  Revoke CLI bearer token on server and delete local credentials.
    tshop whoami  Show target URL, actor, authKind, authSource, expiry, and jobId.

  APPS & APP-SCOPED RESOURCES ("tshop apps --help" for full guide + JSON schema)
    tshop apps list     [--status draft|published|delisted] [--category <cat>]
    tshop apps get      <package>
    tshop apps add      [-f <file|->] [--package <pkg> --slug <slug> --name <t> ...]
    tshop apps apply    -f <file|-> [--reason <text>]
    tshop apps edit     <package> [--reason <text>]
    tshop apps set      <package> [<field flags>...] [--clear-pin] [--reason <text>]
    tshop apps publish  <package> [--reason <text>]
    tshop apps delist   <package> --reason <text> [--immediate-gc]
    tshop apps delete   <package> --reason <text>

    tshop apps assets list    <package>
    tshop apps assets add     <package> --kind <icon|feature|screenshot> -f <path>
                              --source-url <url> --rights <basis> [--order <int>]
    tshop apps assets reorder <package> [<asset-id...>] [--asset-id <id> --source-url <url> --rights <basis>]
    tshop apps assets remove  <package> <asset-id>

    tshop apps certs list     <package>
    tshop apps certs add      <package> <sha256> --label <label> --reason <text>
    tshop apps certs revoke   <package> <cert-id> --reason <text>

    tshop apps keywords list     [--status <status>] [--category <cat>] [--missing]
    tshop apps keywords export   [--status <status>] [--category <cat>] [--missing]
    tshop apps keywords add      <package> <keyword...> [--reason <text>]
    tshop apps keywords remove   <package> <keyword...> [--reason <text>]
    tshop apps keywords set      <package> [<keyword...>] [--clear] [--reason <text>]
    tshop apps keywords backfill -f <file|-> [--replace] [--dry-run] [--reason <text>]

    tshop apps releases list     <package>
    tshop apps releases inspect  <file.apk>
    tshop apps releases add      <package> <file.apk...> --upstream-url <url> [...]
                                 [--variant-label <t>] [--variant-note <t>] [--user-choice]
                                 [--changelog <t>] [--released-at <iso>] [--promote]
                                 [--override-quarantine --reason <t>]
                                 [--allow-add-cert --cert-label <l> --reason <t>]
    tshop apps releases add      <package> --landing --version-name <name>
                                 [--version-code <int>] [--changelog <t>] [--promote]
    tshop apps releases promote  <package> <release-id> [--override-quarantine --reason <t>]
    tshop apps releases reject   <package> <release-id> --reason <text>
    tshop apps releases rollback <package> --reason <text>
    tshop apps releases delete   <package> <release-id>

  CATALOG PUBLISH & SIGNING KEYS ("tshop publish --help" for full guide)
    tshop publish         [--key-id <id>] [--key-file <path>]
                          [--op | --op-ref <op://...> | --op-item <item>]
                          [--op-vault <vault>] [--op-account <account>]
                          [--allow-dev-key] [--allow-entry-drop] [--backup]
                          [--dry-run] [--out-dir <dir>] [--generated-at <iso>] [--job <id>]
    tshop publish history [--limit <n>]
    tshop publish keys create   [<url>] [--key-id <id>] [--vault <vault>]
                                [--title <title>] [--account <account>] [--tags <csv>]
    tshop publish keys generate
    tshop publish keys pubkey   [--key-file <path> | --key <base64|op://...> |
                                 --op [<url>] | --op-ref <op://...> | --op-item <item>]
    tshop publish keys verify   <pointer-url-or-file> [--pubkey <base64>]

  CRASH REPORTS & GARBAGE COLLECTION ("tshop crashes --help", "tshop gc --help")
    tshop crashes dump   [<out-path>] [--since <ts|date|dur>] [--until <ts|date|dur>]
                         [--kind <k>] [--channel <c>] [--version-code <n>]
                         [--search <text>] [--format dir|json|jsonl] [-o <path>]
    tshop crashes list   [--since <ts|date|dur>] [--until <ts|date|dur>]
                         [--kind <k>] [--channel <c>] [--search <text>] [--limit <n>]
    tshop crashes get    <id>
    tshop crashes delete <id>
    tshop gc             [--dry-run]

  STORE SETTINGS & OPERATIONS ("tshop store --help" for full guide)
    tshop store status
    tshop store categories list
    tshop store categories get    <id>
    tshop store categories add    <id> --name <text|json> [--description <text|json>] [--order <int>]
    tshop store categories set    <id> [--name <text|json>] [--description <text|json>] [--clear-description] [--order <int>] [--reason <text>]
    tshop store categories remove <id>
    tshop store tags list
    tshop store tags add    <tag> --label <text|json> --min-client <versionCode>
    tshop store tags set    <tag> [--label <text|json>] [--min-client <versionCode>] [--reason <text>]
    tshop store tags remove <tag>
    tshop store client list
    tshop store client add  <file.apk> --upstream-url <url> --min-supported <int>
                            [--notes <text|json>...] [--released-at <iso>] [--set-current]
    tshop store client set-current <versionCode>
    tshop store degrade status
    tshop store degrade on  --reason <text> [--url <degrade-apk-base-url>]
    tshop store degrade off --reason <text> [--url <normal-apk-base-url>]
    tshop store gc      [--dry-run]
    tshop store audit   [--package <package>] [--limit <n>]
    tshop store alerts list    [--status open|acknowledged|resolved]
                               [--severity critical|warning|info] [--limit <n>]
    tshop store alerts ack     <alert-id>
    tshop store alerts resolve <alert-id>
    tshop store crashes <dump|list|get|delete> ...
    tshop store tokens list    [--include-revoked]
    tshop store tokens revoke  <token-id>
    tshop store dump    <dir> [--from <prev-dir>] [--verify] [--prune]
                        [--allow-missing] [--concurrency <n>] [--dry-run]
    tshop store restore <dir> [--force] [--include-settings] [--verify]
                        [--concurrency <n>] [--reason <text>] [--dry-run]

ENVIRONMENT VARIABLES:
  TSHOP_URL                   Default Admin Worker URL
  TSHOP_TOKEN                 Operator CLI bearer token
  TSHOP_JOB_TOKEN             Publish job bearer token (sets trigger="job")
  TSHOP_JOB_ID                Publish job ID (same as publish --job)
  TSHOP_CONFIG_DIR            Override config directory for credentials.json
  XDG_CONFIG_HOME             Fallback config root (<XDG_CONFIG_HOME>/tshop)
  TSHOP_SIGNING_KEY_ID        Ed25519 signing key ID for "tshop publish"
  TSHOP_SIGNING_PRIVATE_KEY   Base64 32-byte Ed25519 private seed (or "op://..." ref)
  TSHOP_SIGNING_PUBLIC_KEY    Base64 32-byte Ed25519 public key for "keys verify"
  TSHOP_OP_KEY_REF            1Password "op://vault/item/field" ref for signing key
  TSHOP_OP_KEY_ITEM           1Password item name or ID for signing key
  TSHOP_OP_VAULT              1Password vault name/ID (for keys create & publish --op)
  TSHOP_OP_ACCOUNT            1Password account shorthand/ID passed to "op --account"
  ANDROID_HOME                Android SDK root (for aapt2 + apksigner >= 30, != 33.x)
  ANDROID_SDK_ROOT            Alternative Android SDK root
  TSHOP_AAPT2_PATH            Explicit path to aapt2 (requires TSHOP_APKSIGNER_PATH)
  TSHOP_APKSIGNER_PATH        Explicit path to apksigner (requires TSHOP_AAPT2_PATH)
  VISUAL / EDITOR             Editor used by "tshop apps edit" (default: vi)

SHARED CONVENTIONS:
  - Categories: data-driven lowercase slug IDs managed via "tshop store categories"
    (default seeded IDs: emulators, frontends, games, utilities)
  - Localized strings: plain text ("Hi" -> {"en":"Hi"}) or JSON object '{"en":"Hi","ja":"..."}'
  - Localized string arrays: repeatable flags, newline-separated text, JSON string[],
    or JSON '{"en":["..."]}'
  - JSON file flags (-f / --file): pass "-" to read JSON from stdin.
  - Android build-tools (aapt2 + apksigner >= 30, != 33.x) are ONLY required by
    rehost "apps releases add", "apps releases inspect", and "store client add".
  - Artwork uploads ("apps assets add") resize locally via Bun.Image to WebP q85
    (icon <=512px, feature <=1600px, screenshot <=1920px + 480px thumb).
  - APK uploads >= 50 MB automatically use 25 MB chunked R2 multipart uploads.

COMMON WORKFLOWS:
  1. Local dev login & check:
       tshop login --no-open && tshop whoami
  2. Onboard and publish an app:
       tshop apps apply -f app.json --reason "Onboard app"
       tshop apps assets add org.example.app --kind icon -f icon.png \\
         --source-url https://example.org/icon.png --rights upstream
       tshop apps releases add org.example.app ./app-arm64.apk \\
         --upstream-url https://example.org/app.apk \\
         --allow-add-cert --cert-label "Upstream" --reason "Initial release" --promote
       tshop apps publish org.example.app --reason "Launch"
       tshop publish --dry-run && tshop publish

Run "tshop <command> --help" (e.g. "tshop apps --help", "tshop publish --help",
"tshop store --help") for complete per-command guides, schemas, and examples.`;

const HELP_TOPICS = {
  "": TOP_LEVEL_HELP,
  admin: ADMIN_HELP,
  login: LOGIN_HELP,
  logout: LOGOUT_HELP,
  whoami: WHOAMI_HELP,

  apps: APPS_FULL_HELP,
  "apps list": APPS_LIFECYCLE_HELP,
  "apps get": APPS_LIFECYCLE_HELP,
  "apps add": APPS_LIFECYCLE_HELP,
  "apps apply": APPS_LIFECYCLE_HELP,
  "apps edit": APPS_LIFECYCLE_HELP,
  "apps set": APPS_LIFECYCLE_HELP,
  "apps publish": APPS_LIFECYCLE_HELP,
  "apps delist": APPS_LIFECYCLE_HELP,
  "apps delete": APPS_LIFECYCLE_HELP,

  "apps assets": APPS_ASSETS_HELP,
  "apps assets list": APPS_ASSETS_HELP,
  "apps assets add": APPS_ASSETS_HELP,
  "apps assets reorder": APPS_ASSETS_HELP,
  "apps assets remove": APPS_ASSETS_HELP,

  "apps certs": APPS_CERTS_HELP,
  "apps certs list": APPS_CERTS_HELP,
  "apps certs add": APPS_CERTS_HELP,
  "apps certs revoke": APPS_CERTS_HELP,

  "apps keywords": APPS_KEYWORDS_HELP,
  "apps keywords list": APPS_KEYWORDS_HELP,
  "apps keywords export": APPS_KEYWORDS_HELP,
  "apps keywords add": APPS_KEYWORDS_HELP,
  "apps keywords remove": APPS_KEYWORDS_HELP,
  "apps keywords set": APPS_KEYWORDS_HELP,
  "apps keywords backfill": APPS_KEYWORDS_HELP,

  "apps stars": APPS_STARS_HELP,
  "apps stars list": APPS_STARS_HELP,
  "apps stars set": APPS_STARS_HELP,
  "apps stars sync": APPS_STARS_HELP,

  "apps releases": APPS_RELEASES_HELP,
  "apps releases list": APPS_RELEASES_HELP,
  "apps releases inspect": APPS_RELEASES_HELP,
  "apps releases add": APPS_RELEASES_HELP,
  "apps releases promote": APPS_RELEASES_HELP,
  "apps releases reject": APPS_RELEASES_HELP,
  "apps releases rollback": APPS_RELEASES_HELP,
  "apps releases delete": APPS_RELEASES_HELP,

  publish: PUBLISH_FULL_HELP,
  "publish history": PUBLISH_HISTORY_HELP,
  "publish keys": PUBLISH_KEYS_HELP,
  "publish keys create": PUBLISH_KEYS_HELP,
  "publish keys generate": PUBLISH_KEYS_HELP,
  "publish keys pubkey": PUBLISH_KEYS_HELP,
  "publish keys verify": PUBLISH_KEYS_HELP,

  crashes: CRASHES_HELP,
  "crashes dump": CRASHES_HELP,
  "crashes list": CRASHES_HELP,
  "crashes get": CRASHES_HELP,
  "crashes delete": CRASHES_HELP,
  gc: STORE_GC_HELP,

  store: STORE_FULL_HELP,
  "store status": STORE_STATUS_HELP,
  "store categories": STORE_CATEGORIES_HELP,
  "store categories list": STORE_CATEGORIES_HELP,
  "store categories get": STORE_CATEGORIES_HELP,
  "store categories add": STORE_CATEGORIES_HELP,
  "store categories set": STORE_CATEGORIES_HELP,
  "store categories remove": STORE_CATEGORIES_HELP,
  "store tags": STORE_TAGS_HELP,
  "store tags list": STORE_TAGS_HELP,
  "store tags add": STORE_TAGS_HELP,
  "store tags set": STORE_TAGS_HELP,
  "store tags remove": STORE_TAGS_HELP,
  "store client": STORE_CLIENT_HELP,
  "store client list": STORE_CLIENT_HELP,
  "store client add": STORE_CLIENT_HELP,
  "store client set-current": STORE_CLIENT_HELP,
  "store degrade": STORE_DEGRADE_HELP,
  "store degrade status": STORE_DEGRADE_HELP,
  "store degrade on": STORE_DEGRADE_HELP,
  "store degrade off": STORE_DEGRADE_HELP,
  "store gc": STORE_GC_HELP,
  "store audit": STORE_AUDIT_HELP,
  "store alerts": STORE_ALERTS_HELP,
  "store alerts list": STORE_ALERTS_HELP,
  "store alerts ack": STORE_ALERTS_HELP,
  "store alerts resolve": STORE_ALERTS_HELP,
  "store crashes": CRASHES_HELP,
  "store crashes dump": CRASHES_HELP,
  "store crashes list": CRASHES_HELP,
  "store crashes get": CRASHES_HELP,
  "store crashes delete": CRASHES_HELP,
  "store tokens": STORE_TOKENS_HELP,
  "store tokens list": STORE_TOKENS_HELP,
  "store tokens revoke": STORE_TOKENS_HELP,
  "store dump": STORE_DUMP_HELP,
  "store restore": STORE_RESTORE_HELP,
} as const satisfies Record<string, string>;

export type HelpTopic = keyof typeof HELP_TOPICS;

export function getTopLevelHelp(): string {
  return TOP_LEVEL_HELP;
}

export function getHelpText(topic: HelpTopic): string {
  return HELP_TOPICS[topic];
}

export function hasHelpFlag(argv: ReadonlyArray<string>): boolean {
  for (const token of argv) {
    if (token === "--") {
      return false;
    }
    if (token === "--help" || token === "-h") {
      return true;
    }
  }
  return false;
}

export function resolveHelpForArgs(argv: ReadonlyArray<string>): string {
  const pathTokens: Array<string> = [];
  for (const token of argv) {
    if (token === "--" || token.startsWith("-")) {
      break;
    }
    pathTokens.push(token);
  }

  if (pathTokens.length === 0) {
    return TOP_LEVEL_HELP;
  }

  const exactKey = pathTokens.join(" ");
  if (isHelpTopic(exactKey)) {
    return HELP_TOPICS[exactKey];
  }

  // Allow positional arguments after a valid leaf command (e.g. "tshop apps get foo --help").
  for (let len = pathTokens.length - 1; len >= 1; len--) {
    const candidate = pathTokens.slice(0, len).join(" ");
    if (isHelpTopic(candidate)) {
      // Only treat trailing tokens as positional arguments if the candidate is a leaf command
      // or a direct runnable command (like "publish"), not an unknown subcommand of a pure group.
      if (!isPureGroupTopic(candidate)) {
        return HELP_TOPICS[candidate];
      }
      break;
    }
  }

  throw new CliUsageError(
    `Unknown command "${exactKey}". Run "tshop --help" for usage.`,
  );
}

function isHelpTopic(value: string): value is HelpTopic {
  return Object.hasOwn(HELP_TOPICS, value);
}

function isPureGroupTopic(topic: HelpTopic): boolean {
  return (
    topic === "apps" ||
    topic === "apps assets" ||
    topic === "apps certs" ||
    topic === "apps keywords" ||
    topic === "apps stars" ||
    topic === "apps releases" ||
    topic === "publish keys" ||
    topic === "crashes" ||
    topic === "store" ||
    topic === "store categories" ||
    topic === "store tags" ||
    topic === "store client" ||
    topic === "store degrade" ||
    topic === "store alerts" ||
    topic === "store crashes" ||
    topic === "store tokens"
  );
}
