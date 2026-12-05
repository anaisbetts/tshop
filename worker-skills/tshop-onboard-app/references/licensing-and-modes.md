# Licensing, rehost vs landing, and what counts as an app

Decisions here are the ones that are expensive to get wrong: rehosting an APK you
had no right to redistribute, or skipping a good app because its license file was
unparseable. Both mistakes are avoidable with a fixed triage order.

## The triage order

Work top to bottom and stop at the first answer that applies.

1. **Is it actually an Android app?** If there is no APK anywhere in the
   distribution, it is not a catalog entry. Mods, Lua content packs, SMAPI packs,
   and "build it yourself" guides are not apps (see the table at the end).
2. **What does the repository say the license is?** Start with
   `gh api repos/<owner>/<repo> --jq '.license.spdx_id'`.
3. **If that returns `NOASSERTION`, read the file.** GitHub's detector fails on
   any LICENSE file it does not recognise verbatim, which includes a perfectly
   valid MIT license with a missing trailing newline. `gh api
   repos/<owner>/<repo>/license --jq '.content' | base64 -d | head -20` settles it.
   Two of the 69 master-list rows were `NOASSERTION` and both turned out to be
   permissive (`RACiT` MIT, `RE2DS` GPL-2.0-or-later).
4. **If it returns `NONE`, the repository grants nothing.** Default copyright
   applies: all rights reserved. This does *not* mean skip the app — it means
   **landing mode**, which keeps the entry and links to the author's releases.
5. **Otherwise decide mode from the license family** (below).

## Rehost vs landing

**Rehost** — we store and serve the APK. Requires a license that permits binary
redistribution: `MIT`, `Apache-2.0`, `BSD-*`, `ISC`, `0BSD`, `MPL-2.0`,
`GPL-*`, `LGPL-*`, `AGPL-*`. The GPL family is fine; keep attribution in
`licenseNotes`.

**Landing** — we link out and serve no binary. Use when:

| Situation | Example from the master list |
|---|---|
| Repository states no license at all | `Ship of Harkinian` (Waterdish), `SMZ3 Universe`, `XenDroid` |
| License forbids redistribution | `Wayfinder` (PolyForm Strict 1.0.0) |
| Proprietary, source closed | `Pixel Navigator` (`LicenseRef-Proprietary`) |
| Paid and store-exclusive | `M64Plus FZ Pro` (Play only) |
| Author explicitly asks for links, not mirrors | `Pixel Navigator`'s license says share release links |

Landing entries are first-class: tile, icon, description, screenshots, and a
**Go to Publisher** button. Seven of the 58 live entries are landing.

**A landing entry still needs an icon.** Publish invariant `entry_completeness`
fails on a tile with no `iconUrl`, and `--landing` does not waive it. Source the
icon from the project's own APK launcher art (see `artwork.md`) or from its store
listing, and say in the `--rights` string that it identifies the app.

```jsonc
"rehostMode": "landing",
"landingUrl": "https://github.com/<owner>/<repo>/releases",   // not homepageUrl
"landingReason": { "en": "Published by <author> on GitHub. Install and update from their official releases page." },
"sourceType": "github_release",                              // "none" if nothing is trackable
"sourceConfig": { "repo": "<owner>/<repo>", "includePrereleases": false, "assetRegex": "\\.apk$" }
```

Then register the version without an APK:

```bash
./tshop --url <ADMIN_URL> apps releases add <pkg> --landing \
  --version-name <version> --released-at <ISO-8601> \
  --changelog "<what the release changed>" --promote
```

## Cases that look like apps and are not

| Row | Why it was skipped |
|---|---|
| Kanto Gear | A set of Lua adapters for *Gen1Recomp*; the release is a `.zip` mod, no APK |
| Stardual Valley | SMAPI mod on Nexus Mods for Stardew Valley; login-walled, needs the paid game |
| Primehack | The master list linked a Reddit how-to; no project, no release |
| Pixel Guide | No license file *and* the author never granted link-out; not even a landing entry is defensible |
| NetherSX2 | The repo is Unlicensed and its output is a patch against a *proprietary* AetherSX2 build — redistributing a patched closed-source binary is not ours to do |
| SoH Dual Screen Rando | Same `applicationId` as `Ship of Harkinian`, so it cannot be a second entry |

## Package-id collisions are silent and real

Two rows can be the same app. Rows 45 and 48 of the master list both ship
`com.dishii.soh` because one is a fork of the other with the same
`applicationId`. The catalog is keyed by package name, so only one can exist —
importing both would have overwritten the first.

**Always confirm the package id from the APK before writing `app.json`:**

```bash
aapt2 dump badging app.apk | grep -E "^package:"
```

If two apps collide, keep the one that matches the list's canonical name, note
the other's package id in your report, and say which one you chose and why.

## Redistribution notes that belong in `licenseNotes`

Write what the entry actually contains and what the user must supply. This is
both the legal record and the thing that stops a future reviewer re-litigating
the decision:

- Recomp/port projects: *"No game data or ISO is distributed. Requires your own
  dump of a game you own."* (`RACiT`, `ReHAC`, `Skyrim SE: Dual Screen`, `WiiDS`)
- Emulators: *"No games, BIOS or firmware bundled."*
- Companion apps: name whether the game-side half is published by the same
  project or must be fetched separately (`Thor FF IX`).
- Landing entries: state *why* it is landing — "PolyForm Strict does not permit
  redistribution, so this entry links to the developer's releases and hosts no
  binary."
