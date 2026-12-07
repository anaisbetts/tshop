---
name: tshop-onboard-app
description: Research an upstream Android app (GitHub repo, homepage, Google Play listing), vet its license and rehost eligibility, decide rehost vs landing mode, collect and visually verify artwork (icon, feature banner, screenshots), inspect APK signatures and metadata, and onboard and publish it to a tShop catalog using the `tshop` CLI. Use when asked to add, onboard, update, or publish an app to tShop (local, staging, or production), or when working through the master import list in batches.
---

# Onboard an app to tShop

End-to-end playbook for taking an Android app from "a URL in a list" to a live,
signed catalog entry.

Supporting material in this skill directory:

| Path | Contents |
|---|---|
| `scripts/master_list.py` | Parse the master import list into checked rows, in list order |
| `scripts/apk_icon.py` | Render an APK's adaptive/vector/bitmap launcher icon to a 512px PNG |
| `scripts/verify_publish.py` | HEAD every art and APK URL in the live catalog and check sizes |
| `references/licensing-and-modes.md` | Rehost vs landing triage, what is not an app, package-id collisions |
| `references/artwork.md` | Where icons actually come from, and the traps in rendering them |
| `references/publish-and-recovery.md` | Signing key ids, quarantine overrides, delist/GC/rollback |

## Prerequisites

1. **CLI invocation.** From the repo root use `./tshop` (a bash wrapper — do not
   run it through `bun` from there, or Bun will try to parse the wrapper as JS).
   From `cli/`, `bun tshop` works and is what the scripted examples here assume.
   Targets: `https://staging.tshop.dev` (active), `http://127.0.0.1:8787`
   (local), `https://tshop.dev` (not yet live).

2. **Check auth and server state before writing anything:**
   ```bash
   ./tshop --url <ADMIN_URL> whoami
   ./tshop --url <ADMIN_URL> apps list
   ./tshop --url <ADMIN_URL> store categories list
   ./tshop --url <ADMIN_URL> store tags list
   ```
   `primaryCategory` must be a slug from `store categories list`, and every
   capability tag must come from `store tags list` or publish invariant
   `capability_tags` fails. Read the real list from the server — the seeded set
   has grown (`emulators`, `recomps`, `companions`, `pc-gaming`, `cloud-gaming`,
   `original-games`, `info-reference`, `utilities`).

   **Capability tags are requirements, and the client requires every one of them**
   (`browse_catalog_helpers.dart`). There is no OR semantics, so an entry demanding
   two mutually exclusive device identities — `ayn-thor` together with
   `retroid-pocket` — can never be satisfied and is sorted as disabled on every
   device, permanently. Tag the requirement that actually matters (`dual-screen`)
   and stop there.

3. **Android build-tools** (`aapt2`, `apksigner`) for inspecting and uploading
   APKs. If `ANDROID_HOME` is unset, prefix commands with
   `ANDROID_HOME=$HOME/Android/Sdk`. `--landing` releases and pure metadata work
   need no build-tools.

4. **Scratch space, never the repo.** Download APKs, candidate art and draft
   `app.json` files under `/tmp/tshop-onboard-<slug>/`. `git status` should show
   nothing in the repo when you are done.

## Working in batches

The master list is a six-column markdown table where the first cell marks rows
for import. "Do the next 10" means the next 10 **checked** rows:

```bash
python3 worker-skills/tshop-onboard-app/scripts/master_list.py \
  "<path>/Master Import List.md" --count          # totals by category
python3 worker-skills/tshop-onboard-app/scripts/master_list.py \
  "<path>/Master Import List.md" --from 51 --to 60 # the next ten
```

Run research for a whole batch in parallel (`gh api` in a loop), then onboard
serially. Research the entire batch before writing any metadata: licenses and
package ids decide mode, and finding a collision late wastes the work.

**Publish once per batch**, not per app. The operator's instruction on this has
been explicit, and it keeps the catalog history legible.

## Step 1: Research the upstream

Use `gh` rather than raw `curl` — it carries auth, so API rate limits stop
mattering, and `gh release download` handles large assets:

```bash
gh api repos/<owner>/<repo> --jq '.license.spdx_id, .stargazers_count, .archived, .default_branch'
gh api "repos/<owner>/<repo>/releases?per_page=3" \
  --jq '.[] | "\(.tag_name) pre=\(.prerelease) \(.published_at) " + ([.assets[]|"\(.name):\(.size/1048576|floor)M:dl\(.download_count)"]|join(", "))'
gh api "repos/<owner>/<repo>/git/trees/HEAD?recursive=1" \
  --jq '.tree[] | select(.type=="blob") | "\(.size) \(.path)"' | grep -iE "(logo|icon|screenshot).*\.(png|jpg|webp)$"
```

Read the README for what the app *requires* (your own game dump, a Steam copy, a
PC-side converter) — that text becomes `compatNotes` and `licenseNotes`, and it is
also how you confirm the project ships no game data.

Pick the latest **stable** release; avoid prereleases unless the project has no
stable (if it only ships prereleases, note it in a changelog bullet).

## Step 2: Decide rehost vs landing

Follow `references/licensing-and-modes.md`. The short version:

- License permits redistribution (MIT, Apache, BSD, ISC, MPL, GPL family) → **rehost**.
- `NOASSERTION` → read the LICENSE file; GitHub's detector misses valid text.
- No license at all, redistributing is forbidden (PolyForm Strict), proprietary,
  or paid/store-exclusive → **landing**: link out, host nothing, keep the entry.
- No APK anywhere (a mod, a Lua pack, a Nexus SMAPI mod, a Reddit guide) → **not an app**, skip it.

## Step 3: Download and inspect the APK

```bash
gh release download <tag> --repo <owner>/<repo> --pattern "<asset>" --clobber
aapt2 dump badging app.apk | grep -E "^package:|^sdkVersion|^targetSdkVersion"
```

Confirm from the binary, never from the README:

- **`packageName`** — the catalog key. **Check for collisions first**: two rows of
  the master list shipped the same `applicationId` (a fork reusing its parent's),
  and only one entry can exist. Search `apps list` for the id you are about to
  create.
- `versionCode` / `versionName` — quote them in your report; a `-debug` suffix or a
  `com.example.*` package id is worth flagging to the operator.
- `minSdk` — a manifest that omits `<uses-sdk minSdkVersion>` means API 1, and the
  validator defaults it to 1 rather than rejecting the APK.
- ABIs — arm64-only is normal and fine. Note 32-bit-only builds as unsupported.
- Certificates — `apksigner verify --print-certs app.apk`; register **every** cert
  (v3.1 rotation reports both the rotated and the lineage cert).

Large or oddly packaged releases are normal in this ecosystem: APKs arrive inside
`.zip` (extract it), `.7z`, `.tar.gz`, or as a tarball per platform. Download the
container, extract the APK for the device, and point `--upstream-url` at the
container that is actually published. Sizes up to 625 MB upload fine (chunked
multipart over 50 MB) — allow generous command timeouts.

## Step 4: Artwork

Follow `references/artwork.md`. Minimum viable path for a modern app:

```bash
python3 worker-skills/tshop-onboard-app/scripts/apk_icon.py app.apk /tmp/tshop-onboard-<slug>/icon.png
magick montage /tmp/tshop-onboard-<slug>/ic/*.png -tile 6x3 -background '#303030' \
  -geometry 130x130+4+4 /tmp/sheet.png   # then actually look at it
```

Every image gets inspected before upload. Landing entries need an icon too —
`entry_completeness` does not care that there is no binary.

## Step 5: Author metadata

`app.json` skeleton (`references/` has the landing variant):

```json
{
  "packageName": "app.example",
  "slug": "example",
  "rehostMode": "rehost",
  "landingUrl": null,
  "landingReason": null,
  "name": { "en": "Example App" },
  "summary": { "en": "One crisp line about what it does on a handheld." },
  "description": { "en": ["Paragraph one.", "Paragraph two."] },
  "compatNotes": { "en": ["Requires Android 8.0+ (API 26), arm64-v8a."] },
  "publisher": "Example Team",
  "homepageUrl": "https://example.org",
  "primaryCategory": "emulators",
  "searchTags": ["emulator", "retro"],
  "capabilities": [],
  "backdropColors": ["#0E1B12", "#2E5C3A"],
  "backdropAngle": 160,
  "iconScale": 1,
  "seedRank": 100,
  "editorialPin": null,
  "sourceType": "github_release",
  "sourceConfig": { "repo": "owner/repo", "includePrereleases": false, "assetRegex": "^app-v[0-9.]+\\.apk$" },
  "licenseSpdx": "GPL-3.0-only",
  "licenseNotes": "Ships the emulator only; no ROMs or BIOS are included."
}
```

Writing rules that have held up:

- `summary` is one line, no marketing. `description` is 2–3 plain-text paragraphs
  (no Markdown), and the best ones lead with what the second screen is *for*.
- `compatNotes` covers minimum Android version, GPU/driver expectations, and what
  the user must supply.
- For proprietary apps use `"licenseSpdx": "LicenseRef-Proprietary"`; for an
  unlicensed-but-linkable project use `"NOASSERTION"`.
- `searchTags` are hidden alias keywords used for on-device search (never shown
  on the storefront UI). Include console/system names and abbreviations (e.g.
  `["gamecube", "gcn", "wii", "nintendo"]` for Dolphin, `["ps2", "playstation 2"]`
  for a PS2 emulator, `["gba", "game boy advance"]` for a GBA emulator), plus
  common fork, upstream, and genre terms users actually type.
- To audit or backfill alias keywords across existing catalog items, use
  `./tshop --url <ADMIN_URL> apps keywords list --missing`,
  `apps keywords export --missing > keywords.json`, and
  `apps keywords backfill -f keywords.json --dry-run` (followed by removing
  `--dry-run` and publishing once per batch). For single-app tweaks, use
  `apps keywords add <pkg> <keyword...>` or `apps set <pkg> --add-keywords ...`.
- `capabilities` may only contain ids from `store tags list`; use `[]` otherwise.
- `seedRank` orders the catalog before live stats exist. Keep increments of 10
  between entries so anything can be slotted in later.

## Step 6: Onboard

```bash
# 1. app record (starts as draft)
./tshop --url <ADMIN_URL> apps apply -f /tmp/tshop-onboard-<slug>/app.json \
  --reason "Initial onboarding of <App>"

# 2. every verified signing cert (rehost only)
./tshop --url <ADMIN_URL> apps certs add <pkg> <sha256> \
  --label "Official release key" --reason "Verified from official <version> release APK"

# 3. artwork, in order
./tshop --url <ADMIN_URL> apps assets add <pkg> --kind icon -f icon.png \
  --source-url "<url>" --rights "<provenance>"
./tshop --url <ADMIN_URL> apps assets add <pkg> --kind screenshot -f shot0.png --order 0 \
  --source-url "<url>" --rights "<provenance>"

# 4. release, validated and uploaded
ANDROID_HOME=$HOME/Android/Sdk ./tshop --url <ADMIN_URL> apps releases add <pkg> app.apk \
  --upstream-url "<official download url>" \
  --released-at "<ISO-8601 upstream published_at>" \
  --changelog "<user-facing bullet>" --changelog "<user-facing bullet>" \
  --promote

# 5. into the catalog
./tshop --url <ADMIN_URL> apps publish <pkg> --reason "Launch <App> <version>"
```

Flags that do not exist and will fail: `--note` on `apps releases add` (only
`--changelog`), and `--version-code` is optional. Distil upstream notes into 3–6
readable bullets — strip PR links, `@handles` and HTML.

## Step 7: Publish and verify

```bash
./tshop --url <ADMIN_URL> publish --dry-run          # all six invariants, no key needed
./tshop --url <ADMIN_URL> publish --key-id tshop-2026-11-30
python3 worker-skills/tshop-onboard-app/scripts/verify_publish.py <ADMIN_URL>
```

- `--key-id` is the key **name** in the client's trusted map
  (`tshop-2026-11-30` for staging, `tshop-dev-1` for local). Signing with a key id
  the client does not trust produces a catalog that verifies nowhere.
- `--op` pulls the private key from 1Password and may prompt; if it times out, hand
  the operator the exact command rather than looping.
- The dry-run passing means the invariants hold, **not** that every URL resolves.
  Run `verify_publish.py` and expect it to check every icon, feature, screenshot,
  thumb and APK variant (273 URLs at 58 entries).

See `references/publish-and-recovery.md` for quarantine overrides, delisting,
`store gc`, and how to take an entry back out.

## Common pitfalls

| Symptom | Cause and fix |
|---|---|
| Blank or white store icon | Adaptive icon resolved by resource *name*; release APKs obfuscate names. Use `scripts/apk_icon.py`, which looks up by file path |
| Icon came out magenta | Android `#AARRGGBB` fed to SVG/PIL as if it were `#RRGGBBAA` |
| Store icon is solid black | Paths paint with gradient/colour *references* (`fillColor=@0x7f040000`); an unresolved paint makes rsvg drop the element and emit a black frame. Use `scripts/apk_icon.py`, then check `magick identify -format '%k'` — one colour means flat |
| Icon letterform missing a stroke | `aapt2 xmltree` attributes follow their element; parse per-element, not per-attribute |
| Two apps silently became one | Same `applicationId` (fork reusing its parent's). Check `aapt2 dump badging` before creating |
| `capability_tags` invariant failure | A tag that is not in `store tags list`; use `[]` if nothing matches |
| `entry_completeness` failure | A tile with no icon — landing entries included |
| `Unknown flag "--note"` | Use `--changelog`; `apps releases add` has no `--note` |
| Quarantined, APKs not uploaded | Read the exact reason; override only with `--override-quarantine --reason "<why it is safe>"` |
| Client rejects a freshly published catalog | Signed with a key id absent from `trustedKeys` in `client/lib/src/catalog/catalog_verifier.dart` |
| `build_tools_error` | `ANDROID_HOME=$HOME/Android/Sdk` prefix; build-tools >= 30 |
| apksigner returns no cert fingerprints | Build-tools 37 changed its output format; the CLI parses all three historical shapes, so check `cli/src/apk/tools.ts` before blaming the APK |
| Play Store scrape grabs the wrong icon | Filter for `alt="Screenshot image"`, append `=s0`, and look at every file |
| Reddit links 403 in scripts | Reddit blocks non-browser UAs, and list links are sometimes placeholder ids; treat as unverifiable and say so |
