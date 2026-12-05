# Artwork: icons, features, screenshots

Every image is inspected by eye before it is uploaded. That rule is not
bureaucracy: GitHub repos ship YouTube thumbnails with play buttons, Play Store
pages embed "similar apps" icons, and adaptive icons render as blank squares if
you guess at them. Roughly half the icons in a real batch come from somewhere
other than the repository's `res/drawable` folder.

## Icons: where they actually come from

Try in this order and stop at the first that yields a clean 512px image.

1. **`ic_launcher-playstore.png` in the repo** — usually
   `<module>/src/main/ic_launcher-playstore.png`, 512×512, exactly what the
   developer uploaded to Play. Best case. (`Ship of Harkinian`, `2 Ship 2
   Harkinian`.)
2. **Official branding art in the repo** — `assets/logo.png`, `docs/images/icon.png`,
   `docs/public/images/logo.png`, `app/src/main/res/drawable-nodpi/watermelon_icon_*.png`.
   Check the pixel dimensions; anything under ~256px will look soft.
3. **The APK's own launcher icon** — the authoritative option, and the only one
   for most projects. Use `scripts/apk_icon.py` (below).
4. **The store listing** (Play, Steam, itch) — for landing entries whose project
   publishes no art at all, or as a cross-check.
5. **Compose from the app's own layers.** If an adaptive icon's foreground is a
   vector over a solid brand colour, or a project ships its icon layers
   separately (PICO-8 Native's `adaptive_bottom.png` plus a rainbow mark),
   composite them the way the launcher would.

Do **not** invent placeholder art, and do not upscale a 128px image to 512 and
call it an icon. An icon-only entry with honest provenance beats a fabricated one.

### `scripts/apk_icon.py`

```bash
python3 worker-skills/tshop-onboard-app/scripts/apk_icon.py app.apk /tmp/icon.png
```

It resolves what `aapt2 dump badging` reports as the launcher icon and handles
all three shapes Android actually ships:

- a plain PNG/WebP at some density → used directly
- a VectorDrawable → rasterised through `rsvg-convert`
- an `<adaptive-icon>` → foreground composited over the background (colour *or*
  image), then the 108dp→72dp safe-zone crop a launcher applies

Requires `aapt2` (finds it via `ANDROID_HOME`, `TSHOP_AAPT2_PATH`, or
`~/Android/Sdk/build-tools`), `rsvg-convert`, and Pillow.

**Three traps it encodes, all of which produce wrong output silently:**

- **Android colours are `#AARRGGBB`; SVG and PIL want `#RRGGBBAA`.** Feed one to
  the other and a teal "R" on navy renders magenta. Nothing errors.
- **Resource names are obfuscated in release APKs.** The launcher icon is
  `res/bP.xml` while the table calls it `mipmap/ic_launcher`, so resources must
  be looked up **by file path**, not by name. A name-based lookup silently
  returns nothing and you get a white square.
- **`fillColor`/`strokeColor` are usually *references*, not colours.** A gradient
  written with `<aapt:attr>` is factored out by aapt2 into a
  `drawable/$ic_launcher_foreground__0` resource, so the path only stores
  `fillColor=@0x7f040004`. Handed to rsvg as a paint, that is not a colour and
  not `none` — the element is dropped and `rsvg-convert` returns an **entirely
  black** frame, so the failure looks like a broken upload rather than a bad
  gradient. The script resolves references to a solid colour or an SVG
  `<linearGradient>`/`<radialGradient>` (`gradientUnits="userSpaceOnUse"`, so
  the drawable's own 108dp coordinates carry over) and drops anything it cannot
  resolve.

Check the result, not the file size: a broken icon is often a valid, opaque,
*large* PNG.

```bash
magick icon.png -format 'colours=%k mean=%[mean]\n' info:   # colours=1 means flat
```

Also: attributes in `aapt2 dump xmltree` output follow the element they belong
to, so a parser that accumulates attributes until it sees `pathData=` assigns
each path's stroke colour to the *next* path. Parse per-element, not per-attribute.

### Icon quality floor

`apps assets add --kind icon` fits the image *inside* 512×512 — it never
upscales. A 192px source stays 192px and will look soft in the grid. Notes from
the field:

- `RE2DS` publishes only a 192px logo anywhere; shipped as 192 and worth
  flagging rather than faking.
- `ThorFFIX` is a 76 KB companion APK; its icon still needs sourcing.
- 1254px or 1024px sources (Pixel Navigator's launcher art, SMZ3's
  `assets/logo.png`) are ideal.

## Feature graphics

`--kind feature`, max 1600px wide, rendered full-bleed as the detail hero.
Best source is the Play listing's 1024×500 feature graphic; a clean website
banner is second. If nothing clean exists, **omit it** — the detail screen falls
back to the tile backdrop wash and looks intentional.

Look at it first: a wide logo lockup on transparent (`harmssi/thor-aok`'s
1600×406 `logo.png`) is not a feature graphic. Neither is a YouTube thumbnail.

## Screenshots

Aim for 2–4 real screenshots; the client shows them in a horizontal rail.

- Dual-screen apps: screenshots that show **both** screens at once are the most
  useful thing in the listing.
- Repos with `docs/screenshots/`, `docs/shots/`, `docs/images/` usually have
  genuine device captures — those beat composited marketing art.
- For apps that publish none, ship zero screenshots rather than screenshotting a
  commercial game you do not own. Five of the eighth batch have no screenshots
  for exactly this reason.

**Reject low-resolution screenshots even when they are the only ones.**
`melonDS` publishes real screenshots at 270×555 with a dated Material-red action
bar; they were rejected and the entry shipped icon-only. A blurry image in the
rail reads as a broken store, not as sparse metadata.

Play Store extraction still works when needed: filter for
`alt="Screenshot image"`, deduplicate the `play-lh.googleusercontent.com/<id>`
base URL, and append `=s0` for full resolution.

## Provenance strings

Every `apps assets add` takes `--source-url` and `--rights`, and both are read by
humans later.

```bash
--source-url "https://raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>" \
--rights     "GPL-3.0-only upstream repository (<owner>/<repo>)"
```

- Art rendered from an APK: say so —
  `--source-url "RACiT 1.2 Android APK launcher art (res/YS.png)"`.
- Art pulled from a store listing: cite the listing URL and say it identifies the app.
- Landing entries with no license: `"used to identify their app in this listing;
  no binary is hosted"`.
- README screenshots use the attachment URL
  (`https://github.com/user-attachments/assets/<uuid>`).

## Verifying what you uploaded

Composited or re-rendered art is exactly where silent breakage lives, so build a
contact sheet and look at it:

```bash
magick montage /tmp/ic/*.png -tile 6x3 -background '#303030' \
  -geometry 130x130+4+4 /tmp/icons-sheet.png
```

A blank tile, a magenta emblem, or a cropped-off letterform is obvious in a sheet
and invisible in a file listing.
