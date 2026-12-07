---
name: tshop-keyword-backfill
description: Audit, author, and bulk-backfill hidden search alias keywords (searchTags) across existing tShop catalog entries using `tshop apps keywords` (list, export, add, remove, set, backfill) and publish the updated catalog. Use when asked to backfill search keywords, add console/system aliases (e.g. "GameCube" -> Dolphin), improve storefront search discoverability, or audit catalog entries missing searchTags against local, staging, or production tShop.
---

# Backfill hidden alias keywords in tShop

End-to-end playbook for auditing existing catalog entries, curating high-signal
hidden search alias keywords (`searchTags`), bulk-applying them safely with
dry-run diff verification, and publishing the updated catalog once per sweep.

Supporting material:

| Path | Contents |
|---|---|
| `../tshop-onboard-app/references/publish-and-recovery.md` | Signing key ids and publish recovery details |
| `../tshop-onboard-app/scripts/verify_publish.py` | Verify live catalog URLs after publishing |

## Prerequisites

1. **CLI invocation.** From the repo root use `./tshop` (a bash wrapper — never
   run `bun ./tshop`). Targets: `https://staging.tshop.dev` (active staging,
   key id `tshop-2026-11-30`), `http://127.0.0.1:8787` (local dev, key id
   `tshop-dev-1`), `https://tshop.dev` (production).

2. **Check auth before writing anything:**
   ```bash
   ./tshop --url <ADMIN_URL> whoami
   ```

3. **Scratch space, never the repo.** Write exported maps and backfill JSON
   files under `/tmp/tshop-keywords/` and delete them when finished. `git status`
   should remain clean.

## Step 1: Audit the catalog

Start by inspecting both missing keywords and the full catalog metadata so every
alias is grounded in what the app actually does (not guessed from its slug):

```bash
mkdir -p /tmp/tshop-keywords

# 1. See which published apps currently have no alias keywords
./tshop --url <ADMIN_URL> apps keywords list --status published --missing

# 2. See all published apps and their current keywords
./tshop --url <ADMIN_URL> apps keywords list --status published

# 3. Dump full metadata (name, summary, description, category, searchTags) to
#    scratch space for authoring context
./tshop --url <ADMIN_URL> apps list --status published --json \
  > /tmp/tshop-keywords/catalog-apps.json
```

If an app's summary/description in `catalog-apps.json` is ambiguous about which
consoles, forks, or protocols it supports, check its `homepageUrl` or upstream
GitHub README before adding aliases.

## Step 2: Author high-signal alias keywords

`searchTags` are **hidden** search terms — they are never rendered visually on
the storefront UI, and already-shipped clients search them directly.

### How on-device search matches

Keep `client/lib/src/features/browse/browse_catalog_helpers.dart`
(`matchesBrowseQuery`) in mind so you avoid redundant spam:

- **Case-insensitive** and **separator-insensitive per field**: `"Game Cube"`
  and `"game-cube"` already match `"gamecube"`, `"ps 2"` already matches
  `"ps2"`, and `"dual screen"` already matches `"dual-screen"`. You do **not**
  need to add spacing/hyphen duplicates of the same phrase.
- **Multi-word AND across fields and tags**: searching `"nintendo gamecube"` or
  `"ps2 emulator"` already matches when the tokens live in separate tags or in
  `category`/`summary`.
- **Visible metadata is already indexed**: `name`, `summary`, `description`,
  `publisher`, `category`, and `packageName` are searched automatically. Focus
  `searchTags` on **aliases users type that are missing, abbreviated, or
  non-obvious**.

### What to include by category

| Category | Good hidden alias keywords | Example |
|---|---|---|
| **Emulators** | Console full names, short abbreviations, manufacturer, regional names, and well-known upstream/fork/predecessor names users search for | Dolphin → `["gamecube", "gcn", "ngc", "wii", "nintendo"]`; PPSSPP → `["psp", "playstation portable", "sony"]`; Azahar → `["3ds", "nintendo 3ds", "citra", "nintendo"]`; Eden → `["switch", "nintendo switch", "ns", "yuzu", "nintendo"]`; melonDS → `["ds", "nds", "nintendo ds", "dsi", "dual-screen"]` |
| **Recomps & ports** | Original game title/acronyms, series/franchise name, original platform, and engine name | Ship of Harkinian → `["oot", "ocarina of time", "zelda", "n64", "nintendo 64", "recomp"]` |
| **PC & cloud gaming** | PC storefront/runtime names, streaming protocols, and host ecosystems | Winlator / GameHub → `["windows", "pc", "wine", "box64", "x86", "steam"]`; Artemis / Moonlight → `["game streaming", "pc streaming", "sunshine", "apollo", "nvidia", "remote play"]` |
| **Frontends & companions** | Ecosystem names, common shorthand, companion devices, and task nouns | ES-DE → `["emulationstation", "frontend", "launcher", "retro"]`; Syncthing → `["save sync", "cloud saves", "file sync", "p2p"]` |
| **Utilities & info/reference** | Concrete tasks, file formats, and common terms users search when solving a problem | ROM manager / scraper / driver installer → `["rom", "chd", "iso", "bios", "turnip", "adreno", "mesa", "vulkan", "boxart"]` |

### Keyword hygiene rules

- Prefer clean lowercase strings (normalization trims, collapses whitespace, and
  deduplicates case-insensitively while preserving order).
- Aim for **4–12 high-signal aliases per app**.
- **Never keyword-stuff** unrelated consoles or rival apps just to catch broad
  queries — only include a fork/predecessor name when the app is genuinely a
  continuation or direct replacement users expect to find (e.g. `citra` on a
  3DS emulator fork).
- For multi-system apps (RetroArch, Lemuroid), include the main core systems
  people actually search (`nes`, `snes`, `gba`, `gb`, `gbc`, `n64`, `ps1`,
  `psx`, `genesis`, `megadrive`, `dreamcast`, `saturn`, `arcade`, `mame`,
  `libretro`), not obscure one-offs.

## Step 3: Prepare the backfill payload

Export a starting JSON map to `/tmp/tshop-keywords/backfill.json`:

```bash
# Only apps missing keywords:
./tshop --url <ADMIN_URL> apps keywords export --status published --missing \
  > /tmp/tshop-keywords/backfill.json

# Or all published apps (useful when reviewing/enriching existing tags):
./tshop --url <ADMIN_URL> apps keywords export --status published \
  > /tmp/tshop-keywords/backfill.json
```

`tshop apps keywords backfill` accepts two JSON formats (and targets may be
either Android `packageName` **or** app `slug`, though never both for the same
app in one batch):

1. **Simple map** (best for adding/backfilling in default `merge` mode, or full
   curation with `--replace`):
   ```json
   {
     "org.dolphinemu.dolphinemu": ["gamecube", "gcn", "ngc", "wii", "nintendo"],
     "org.ppsspp.ppsspp": ["psp", "playstation portable", "sony"]
   }
   ```

2. **Structured items** (best when you also want to remove noisy/typo tags in
   the same batch while preserving other existing tags):
   ```json
   {
     "mode": "merge",
     "items": [
       {
         "app": "org.dolphinemu.dolphinemu",
         "searchTags": ["gamecube", "gcn", "wii"],
         "removeSearchTags": ["old-typo"]
       }
     ]
   }
   ```

For quick one-off edits on a single app, you do not need a file:

```bash
./tshop --url <ADMIN_URL> apps keywords add org.dolphinemu.dolphinemu gamecube gcn wii
./tshop --url <ADMIN_URL> apps keywords remove org.dolphinemu.dolphinemu old-typo
./tshop --url <ADMIN_URL> apps keywords set org.dolphinemu.dolphinemu gamecube gcn wii
```

## Step 4: Dry-run, review diffs, and apply

Always preview the exact diff with `--dry-run` before mutating the catalog:

```bash
./tshop --url <ADMIN_URL> apps keywords backfill \
  -f /tmp/tshop-keywords/backfill.json \
  --dry-run
```

Verify the dry-run output carefully:

- `notFoundCount` should be `0` (check for misspelled package names or slugs).
- Inspect every `+added` and `-removed` entry — confirm no unintended removals
  if using `--replace`, and no keyword stuffing or wrong console mappings.

Once clean, apply with an explicit audit reason:

```bash
# Default merge mode (preserves existing searchTags and appends new unique ones):
./tshop --url <ADMIN_URL> apps keywords backfill \
  -f /tmp/tshop-keywords/backfill.json \
  --reason "Backfill hidden console and system alias keywords"

# Only pass --replace when intentionally replacing each listed app's full tag list:
./tshop --url <ADMIN_URL> apps keywords backfill \
  -f /tmp/tshop-keywords/backfill.json \
  --replace \
  --reason "Curate normalized hidden alias keywords across catalog"
```

Re-run `./tshop --url <ADMIN_URL> apps keywords list --status published --missing`
to confirm no published apps were missed.

## Step 5: Publish once and clean up

Keyword backfills update `apps.search_tags` and record `app.search_tags.backfill`
audit entries, marking the catalog as having unpublished changes. **Publish once
for the entire backfill batch**:

```bash
# 1. Dry-run all 6 publish invariants first (always pass --key-id)
./tshop --url <ADMIN_URL> publish --dry-run --key-id <KEY_ID>

# 2. Sign and deploy (add --op if TSHOP_SIGNING_PRIVATE_KEY is not set)
./tshop --url <ADMIN_URL> publish --key-id <KEY_ID>
```

Key ids: `tshop-2026-11-30` for `https://staging.tshop.dev`, `tshop-dev-1` for
`http://127.0.0.1:8787`. If `--op` prompts for 1Password and times out, hand the
exact publish command to the operator rather than retrying in a loop.

Finally, clean up scratch files:

```bash
rm -rf /tmp/tshop-keywords
```

## Common pitfalls

| Symptom | Cause and fix |
|---|---|
| `400 bad_request`: Duplicate target app in bulk request | Both an app's `packageName` and its `slug` appeared in the same backfill JSON; deduplicate to one key per app (prefer `packageName` from `apps keywords export`) |
| Existing tags disappeared after backfill | `--replace` was passed with only newly added tags; default `merge` mode preserves existing tags, or export full existing tags first before using `--replace` |
| Search on device still does not match new aliases | Backfill updated D1, but the signed catalog was not published yet — run `tshop publish --key-id <KEY_ID>` and refresh catalog on device |
| `not_found` rows in backfill output | Typo in `packageName`/`slug`, or entry was deleted; re-export from `apps keywords export` |
| `Error: Missing signing key ID` on `publish --dry-run` | Even `--dry-run` requires `--key-id <id>` (or `TSHOP_SIGNING_KEY_ID`) |
| Unrelated apps showing up in console searches | Over-broad or noisy tags (e.g. tagging `"nintendo"` or `"ps2"` on an app that does not emulate or support it); prune with `apps keywords remove` or `removeSearchTags` |
