# Publishing, quarantine, and taking things back out

## Publishing needs a key *id*, not a public key

```bash
./tshop --url https://staging.tshop.dev publish --key-id tshop-2026-11-30
```

`--key-id` is the **name** of the signing key in the trusted key map. Passing the
public key itself (`iG11H92…=`) is rejected, and passing the wrong name
produces a catalog the client refuses to load.

This matters because the client looks up `trustedKeys[pointer.keyId]` in
`client/lib/src/catalog/catalog_verifier.dart`. A catalog signed with a key id
that is not in that map verifies *nowhere*: staging builds trust only
`tshop-2026-11-30`, local dev trusts `tshop-dev-1`. Publishing green in the CLI
says nothing about whether the app will accept the result — check the key id
against the client's map when a build starts refusing the catalog.

Two ways to supply the private key:

- `--op` — fetch from 1Password. May trigger an interactive desktop/biometric
  prompt; if it times out, hand the exact command to the operator instead of
  retrying in a loop.
- Environment: if `TSHOP_SIGNING_PRIVATE_KEY` is set (as in the staging shell),
  `publish --key-id <id>` signs without `--op`.

Always dry-run first. `publish --dry-run` runs all six invariants
(`catalog_schema`, `apk_existence`, `entry_count_drop`, `monotonic_generated_at`,
`capability_tags`, `entry_completeness`) and prints the entry count, APK count
and catalog hash without touching R2 or needing a key.

`entry_count_drop` is why delisting an app is safe: dropping one entry is
expected, and the invariant guards against *accidental* mass removal.

## Verify more than the invariants

The invariants check that objects are referenced, not that they resolve. A
catalog can publish clean while one art object 404s. After every publish:

```bash
python3 worker-skills/tshop-onboard-app/scripts/verify_publish.py https://staging.tshop.dev
```

It walks the live pointer → catalog and HEADs every URL: 273 URLs for the current
58-entry staging catalog (icons, feature graphics, screenshots and their thumbs,
plus every APK variant with an expected `sizeBytes`). Non-zero exit on any
failure.

Worth knowing when reading its output: catalog art paths are **root-relative**
(`/art/<sha>.webp`) and APKs come from `apkBaseUrl` (`/apk/<sha>.apk`), so they
must be resolved against the pointer's origin. Screenshot entries carry
`fullUrl` + `thumbUrl` (not `url`).

## Quarantine: when a gate fires

A release that trips a gate is submitted `quarantined` and **the APKs are not
uploaded**. Overriding is a deliberate act: re-submit with
`--override-quarantine --reason "<what you checked and why it is fine>"`.

| Reason | Real example | Verdict |
|---|---|---|
| `unknown_signing_block_id` | `0x504b4453` Google Play Dependency Metadata, `0x2146444e` Play Frosting | Usually safe: pure Gradle/Play publishing metadata, no security meaning. Will appear on most Play-published apps |
| `unknown_signing_block_id` | Any genuinely unrecognised block | Investigate before overriding |
| `sensitive_service_declared` | `WalkThor` declares `AccessibilityService` + `NotificationListenerService` | Judgment call. Justified for a home-screen replacement whose in-game drawer, button shortcuts and front-app detection are all accessibility-driven — with the reason written down. Not justified silently |
| nested APK archive | `DroidDeck`'s `assets/shortcuts.apk` (21 KB of launcher shortcuts) | The gate now only fires on *more than one* `.apk` entry, since that is what actually indicates a split bundle |

Never override to "get unblocked". The reason string is the audit trail — write
it for someone reading it cold in six months.

## Taking an app back out

Three different operations, with different blast radii:

**Delist** — reversible, keeps everything. Removes the app from the next catalog
while leaving the D1 record, certs and releases intact:

```bash
./tshop --url <ADMIN_URL> apps delist <pkg> --reason "Superseded by <other>; pulled at operator request."
```

Bring it back with `apps publish <pkg> --reason ...` and a republish.

**Delist with `--immediate-gc`** — irreversible. Deletes the variant APK objects
from R2 inline instead of stamping `gc_after = now + grace`. Only correct when
there is no installed base to break:

```bash
./tshop --url <ADMIN_URL> apps delist <pkg> --reason "..." --immediate-gc
```

After this the bytes are gone: restoring means re-uploading via `apps releases
add`, not just republishing. Say so in the handoff notes.

**Delete** — `apps delete <pkg> --reason`, requires no approved release and wipes
rows (the R2 objects follow via reference counting). Delist first if there is
history worth keeping.

## Garbage collection

```bash
./tshop --url <ADMIN_URL> store gc --dry-run   # always look first
./tshop --url <ADMIN_URL> store gc
```

Collects expired/delisted/rolled-back variant APKs (always preserving approved
and previous), orphaned `<sha256>.apk` objects older than an hour, app release
rows beyond the last 10 per app, client builds beyond the last 10, stale
`public/catalog/` snapshots beyond the last 10 publishes, old backups, and
orphaned `public/art/` + `raw/` keys older than 7 days.

A clean store should report `0 item(s) eligible` — worth re-running the dry-run
after a GC to confirm.

**Pre-release caution that matters even at zero users:** client builds are pruned
to the last 10, so once testers exist, anyone on an older build fails its update
check. That is the setting to remember before handing out builds.

## Post-publish state checks

```bash
./tshop --url <ADMIN_URL> apps get <pkg>            # status, approved release
./tshop --url <ADMIN_URL> apps assets list <pkg>
./tshop --url <ADMIN_URL> apps certs list <pkg>
./tshop --url <ADMIN_URL> apps releases list <pkg>
./tshop --url <ADMIN_URL> apps list --status delisted
```

`apps get` reports `Status: published (rehost)` and the approved release id —
after a delist it reads `delisted (rehost)` with the release still attached,
which is exactly the state you want to see before deciding whether to restore it.
