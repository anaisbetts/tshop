## APK Verification & Supply Chain

### Is this app secure? It install stuff on my device!

Security is definitely a valid concern when it comes to third-party app stores! tShop has been carefully architected to be as secure as possible - secure from attackers breaking into the tShop servers, and even has some protections against upstream authors on GitHub being compromised.

### Does tShop ever modify or re-sign APKs?

No. Every APK hosted on tShop is the exact, byte-for-byte file published by the upstream developer - we never repackage, patch, or re-sign apps. That also means Android's own signature check keeps working normally: if you already installed an app straight from GitHub or Obtainium, tShop can update it seamlessly because it's signed with the exact same developer key.

### How are APKs checked before they appear in the catalog?

Before a new release is accepted into the catalog, our ingest pipeline runs an 11-gate validation pass over every APK using Android's `aapt2` and `apksigner` tools:

- **Signature & certificate pinning:** The APK must have a valid v2+ Android signature, and its signing certificate's SHA-256 fingerprint must match the trusted cert(s) pinned for that app. If an upstream release suddenly switches signing keys - or includes unexpected signing block IDs - it gets quarantined instead of going live.
- **Manifest & permission checks:** We hard-reject APKs with `debuggable`, `testOnly`, or cleartext-traffic flags enabled, and quarantine releases that introduce new dangerous permissions or sensitive services so a human has to review them first.
- **Structure & compatibility:** We check package ID consistency, version-code regressions or silently re-tagged builds, `arm64-v8a` support, target SDK floors, and valid APK packaging (no split `.xapk` bundles).

### How does the tShop app verify downloads on my device?

tShop verifies a cryptographic chain of trust from the catalog pointer all the way down to the APK bytes before handing anything to Android:

1. **`pointer.json` is Ed25519-signed.** The private signing key lives offline in 1Password during publishing and is never stored on the Cloudflare Worker or in the repo. The tShop app verifies the signature against the public key compiled directly into the app.
2. **`pointer.json` pins `catalog.json` by SHA-256.** If the catalog file is tampered with in transit or on the server, the hash check fails and the app refuses to load it.
3. **`catalog.json` pins every APK by SHA-256.** After downloading an APK - whether from tShop or directly from upstream in Privacy Mode - the app hashes the file on-device and refuses to install it if a single byte doesn't match.

### What happens if the tShop server or Cloudflare account is compromised?

Because the Ed25519 signing key isn't on the server, an attacker who breaks into the Cloudflare Worker or R2 buckets still can't forge a valid `pointer.json`. Existing tShop installs will reject tampered catalogs and tampered APKs rather than silently installing malicious code.

To be completely honest about the limits of that model: a compromised server could still serve stale catalogs (a freeze attack) or tamper with the initial `tshop.apk` download on the website for brand-new users. If you're installing tShop for the first time and want to be extra cautious, you can always compare the APK hash against the official release on [GitHub](https://github.com/anaisbetts/tshop/releases).

### What if an upstream developer's GitHub account gets hijacked?

If an attacker compromises a developer's GitHub account and uploads a malicious APK signed with a different key, certificate pinning catches it immediately and quarantines the release. Even if the attacker somehow had the original signing key, newly added dangerous permissions or sensitive services also trip quarantine, and because tShop curates and vets updates instead of blindly mirroring every tag the second it drops, there's a review boundary before anything reaches your handheld.

## Privacy & Data Collection

### What data does tShop collect?

As little as we can get away with. There are no accounts, no ads, no third-party analytics SDKs, and no hidden dashboard - the entire aggregated analytics dataset is public on the [Stats](/stats) page.

| Kept (aggregated daily totals only)                                                           | Never kept                                             |
| :-------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| Completed APK download count (by APK SHA-256, UTC day, and install vs. update)                | IP addresses or user-agents                            |
| On failed installs only: failure reason, Android OS version, SDK level, and coarse build info | Device IDs, serial numbers, or advertising IDs         |
| -                                                                                             | Accounts, emails, or anything that identifies you      |
| -                                                                                             | Your installed app list, searches, or browsing history |
| -                                                                                             | Successful install confirmations                       |

### What third-party services does tShop send my data to?

tShop does not use any third-party services other than our server host CloudFlare. There are no third-party analytics tools or error reporters.

### What is Privacy Mode, and what are its trade-offs?

Flip on **Privacy Mode** in Settings and tShop stops downloading APKs from tShop's servers altogether. Instead, it fetches APKs directly from the upstream publisher's URL, never falls back to tShop if upstream is unavailable, and skips download counting and install-failure reporting. Your downloads are still SHA-256 verified against the signed catalog.

A few practical trade-offs to keep in mind:

- **Upstream hosts see your request:** GitHub (or whichever host the developer uses) will see your IP address instead of Cloudflare/tShop, and downloads may be slower or break if an upstream release asset gets moved or renamed.
- **Non-APK upstream releases can't install in Privacy Mode:** If an upstream release only ships an archive (like a `.zip`) that tShop normally unpacks and rehosts as a clean `.apk`, Privacy Mode won't fall back to our copy.
- **Catalog & artwork still come from tShop:** Fetching `pointer.json`, `catalog.json`, and app icons stays on tShop's static hosting (those fetches aren't analytics events).

### What about crash reports?

tShop does _not_ bundle an automatic crash reporting SDK (no Sentry, Crashlytics, or anything silently phoning home).

If tShop crashes, it captures the error locally and pops up a prompt asking **"App crashed, send this to developer?"** - with gamepad focus intentionally defaulted to **No** so button mashing during a crash never accidentally uploads anything.

If you explicitly choose **Yes**, the report sends the error summary and stack trace, recent app logcat lines, tShop's version and release channel, and basic hardware info (Android SDK level, manufacturer, model, board, and supported ABIs). Crash reports are pruned after 30 days.

### What about the website and Cloudflare?

Like any site behind Cloudflare, Cloudflare terminates TLS and routes normal HTTP requests for the website, static catalog, artwork, and APK downloads. The site itself runs zero third-party analytics scripts, zero ad trackers, and self-hosts its fonts locally (so it doesn't even ping Google Fonts).

## Android Permissions & Silent Installs

### What Android permissions does tShop request and why?

tShop asks for the permissions an app store genuinely needs to function, and nothing else:

- **Install & update apps** (`REQUEST_INSTALL_PACKAGES`, `REQUEST_DELETE_PACKAGES`, `UPDATE_PACKAGES_WITHOUT_USER_ACTION`): lets tShop hand APKs you pick to Android's installer, apply updates cleanly, and uninstall apps when you ask it to.
- **See installed packages** (`QUERY_ALL_PACKAGES`): lets your **Library** detect which catalog apps are already on your handheld, check their versions, and compare their signing certificates against the catalog. That list never leaves your device.
- **Network & background updates** (`INTERNET`, `ACCESS_NETWORK_STATE`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`): lets tShop download APKs reliably in the background and check for updates on a schedule.

### How do silent installs work on AYN and Retroid devices without root?

AYN and Retroid Android firmware ships with a built-in vendor system service (`pservice`) designed for installing packages cleanly on controller-first handhelds. When tShop detects that service on a supported device, it can install and update the apps you choose without making you tap through Android's system dialog every time.

tShop only calls that service when you explicitly kick off an install or update - never silently in the background without your action - and on every other Android device it falls back cleanly to Android's standard `PackageInstaller`.

## Transparency & Reporting Issues

### Is tShop open source? Can I audit it myself?

Yes - the Flutter client, Cloudflare Worker server, CLI, and catalog validation tooling are all Free Software under **AGPL-3.0**. You can inspect the full [source code on GitHub](https://github.com/anaisbetts/tshop), browse the third-party dependencies on the [Licenses](/licenses) page, and inspect the live numbers on [Stats](/stats).

### How do I report a security issue or a suspicious app?

If you spot a vulnerability in tShop itself, a compromised upstream release, or an app in the catalog behaving suspiciously, please email `support@tshop.dev` right away. We can immediately quarantine or delist affected releases and revoke compromised signing certificates in the catalog.
