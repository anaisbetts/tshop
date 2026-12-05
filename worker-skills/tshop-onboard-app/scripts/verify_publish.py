#!/usr/bin/env python3
"""Verify every asset and APK URL in a published tShop catalog actually serves.

`tshop publish` validates the catalog against invariants, but those invariants
check that objects are *referenced* correctly, not that every URL resolves to
bytes. A catalog can publish green while a single art file 404s or an APK
upload truncated, because the broken object is only discovered when a client
tries to fetch it. This script fetches the live catalog the way a client would
and checks every URL in it:

  * artwork (icon, feature, screenshots and thumbs) -> HTTP 200
  * APK variants                                    -> HTTP 200 and a
                                                       Content-Length equal to
                                                       the catalog's sizeBytes

Run it after every publish, against the pointer the client actually reads.

Usage:
    python3 verify_publish.py https://staging.tshop.dev
    python3 verify_publish.py https://staging.tshop.dev --json
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

USER_AGENT = "tshop-verify-publish/1.0"
TIMEOUT_SECONDS = 30
MAX_WORKERS = 8
# Cloudflare occasionally drops a handshake when several are opened at once;
# a retry distinguishes that from a genuinely missing object.
ATTEMPTS = 3
RETRY_BACKOFF_SECONDS = 0.75


@dataclass(frozen=True)
class Check:
    """One URL that the catalog promises to serve."""

    url: str
    expected_bytes: int | None = None


@dataclass(frozen=True)
class Result:
    check: Check
    status: int | None
    content_length: int | None
    error: str | None

    @property
    def ok(self) -> bool:
        if self.error is not None or self.status != 200:
            return False
        if self.check.expected_bytes is None:
            return True
        return self.content_length == self.check.expected_bytes


def open_url(url: str, *, method: str = "GET", headers: dict[str, str] | None = None) -> Any:
    """Open an http(s) URL, refusing any other scheme.

    Catalog data is remote input, so a `file:` or `ftp:` URL reaching this
    function is a bug worth failing loudly on rather than fetching. This is the
    only place the script touches the network.
    """
    if not url.startswith(("http://", "https://")):
        raise ValueError(f"refusing to fetch non-http(s) URL: {url}")
    # The scheme is pinned to http(s) directly above, so the file:/ftp: hazard
    # S310 warns about cannot occur here; fetching catalog URLs is this script's
    # whole job.
    request = urllib.request.Request(  # noqa: S310
        url,
        headers={"User-Agent": USER_AGENT, **(headers or {})},
        method=method,
    )
    return urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS)  # noqa: S310


def fetch_json(url: str) -> Any:
    with open_url(url) as response:
        return json.loads(response.read().decode("utf-8"))


def resolve_catalog_url(base_url: str) -> tuple[str, str]:
    """Return (catalog_url, key_id) from an admin origin or a direct catalog URL."""
    if base_url.endswith(".json"):
        return base_url, "(direct)"
    origin = base_url.rstrip("/")
    pointer = fetch_json(f"{origin}/pointer.json")
    catalog_path = pointer.get("catalogUrl")
    if not isinstance(catalog_path, str):
        raise SystemExit(f"pointer.json at {origin} has no catalogUrl field")
    catalog_url = catalog_path if catalog_path.startswith("http") else f"{origin}{catalog_path}"
    return catalog_url, str(pointer.get("keyId", "(unknown)"))


def resolve(origin: str, url: str) -> str:
    """Catalog paths are root-relative (`/art/<sha>.webp`); make them absolute."""
    return urllib.parse.urljoin(origin + "/", url)


def collect_checks(origin: str, catalog: dict[str, Any]) -> tuple[list[Check], list[str]]:
    """Walk a catalog and return every URL, plus any structural surprises."""
    checks: list[Check] = []
    warnings: list[str] = []
    apk_base = str(catalog.get("apkBaseUrl") or "/apk").rstrip("/")

    for entry in catalog.get("entries", []):
        name = entry.get("name", {}).get("en") or entry.get("packageName", "?")

        if not entry.get("tile", {}).get("iconUrl"):
            # entry_completeness should have caught this; flag it if it did not.
            warnings.append(f"{name}: entry has no iconUrl")

        for key in ("iconUrl", "featureUrl"):
            url = entry.get("tile", {}).get(key)
            if isinstance(url, str):
                checks.append(Check(resolve(origin, url)))

        # Screenshots carry `fullUrl` plus a 480px `thumbUrl`.
        for index, shot in enumerate(entry.get("screenshots", [])):
            for key in ("fullUrl", "thumbUrl"):
                url = shot.get(key)
                if isinstance(url, str):
                    checks.append(Check(resolve(origin, url)))
            if not shot.get("fullUrl"):
                warnings.append(f"{name}: screenshot {index} has no fullUrl")

        release = entry.get("release") or {}
        for variant in release.get("variants", []):
            key = variant.get("sha256")
            size = variant.get("sizeBytes")
            if not isinstance(key, str):
                warnings.append(f"{name}: variant without sha256")
                continue
            checks.append(
                Check(
                    resolve(origin, f"{apk_base}/{key}.apk"),
                    size if isinstance(size, int) else None,
                )
            )

        # Landing entries promise no binary; a variant here would be a bug.
        if entry.get("landing") is not None and release.get("variants"):
            warnings.append(f"{name}: landing entry advertises APK variants")

    return checks, warnings


def probe(check: Check) -> Result:
    """HEAD one URL, retrying transient network errors a few times."""
    last: Result | None = None
    for attempt in range(ATTEMPTS):
        last = probe_once(check)
        # An HTTP status is a real answer; only network-level errors are retried.
        if last.error is None:
            return last
        if attempt < ATTEMPTS - 1:
            time.sleep(RETRY_BACKOFF_SECONDS * (attempt + 1))
    return last if last is not None else Result(check, None, None, "no attempt made")


def probe_once(check: Check) -> Result:
    """One HEAD attempt; fall back to a ranged GET for servers without HEAD."""
    try:
        with open_url(check.url, method="HEAD") as response:
            length = response.headers.get("Content-Length")
            return Result(
                check=check,
                status=response.status,
                content_length=int(length) if length is not None else None,
                error=None,
            )
    except urllib.error.HTTPError as error:
        if error.code in (403, 405):
            return probe_ranged(check)
        return Result(check=check, status=error.code, content_length=None, error=None)
    except Exception as error:  # noqa: BLE001 - network errors surface verbatim
        return Result(check=check, status=None, content_length=None, error=str(error))


def probe_ranged(check: Check) -> Result:
    try:
        with open_url(check.url, headers={"Range": "bytes=0-0"}) as response:
            length = response.headers.get("Content-Length")
            status = response.status
            if status == 206:
                content_range = response.headers.get("Content-Range", "")
                total = content_range.rsplit("/", 1)[-1]
                length = total if total.isdigit() else length
            return Result(
                check=check,
                status=200,
                content_length=int(length) if length and length.isdigit() else None,
                error=None,
            )
    except Exception as error:  # noqa: BLE001 - network errors surface verbatim
        return Result(check=check, status=None, content_length=None, error=str(error))


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Verify every artwork and APK URL in a published catalog."
    )
    parser.add_argument(
        "base_url",
        help="Admin origin (https://staging.tshop.dev) or a direct catalog .json URL",
    )
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    args = parser.parse_args()

    catalog_url, key_id = resolve_catalog_url(args.base_url)
    origin = args.base_url.rstrip("/")
    if origin.endswith(".json"):
        # Derive the origin from a direct catalog URL for relative APK paths.
        origin = "/".join(origin.split("/")[:3])

    catalog = fetch_json(catalog_url)
    checks, warnings = collect_checks(origin, catalog)

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        results = list(pool.map(probe, checks))

    failures = [result for result in results if not result.ok]

    if args.json:
        print(
            json.dumps(
                {
                    "catalogUrl": catalog_url,
                    "keyId": key_id,
                    "entries": len(catalog.get("entries", [])),
                    "checked": len(results),
                    "failures": [
                        {
                            "url": result.check.url,
                            "status": result.status,
                            "expectedBytes": result.check.expected_bytes,
                            "contentLength": result.content_length,
                            "error": result.error,
                        }
                        for result in failures
                    ],
                    "warnings": warnings,
                },
                indent=2,
            )
        )
        return 1 if failures else 0

    print(f"catalog: {catalog_url}")
    print(f"keyId:   {key_id}")
    print(f"entries: {len(catalog.get('entries', []))}")
    print(f"checked: {len(results)} URL(s)")

    if warnings:
        print(f"\n{len(warnings)} warning(s):")
        for warning in warnings:
            print(f"  - {warning}")

    if failures:
        print(f"\n{len(failures)} FAILURE(s):")
        for result in failures:
            if result.error is not None:
                detail = result.error
            elif result.status != 200:
                detail = f"HTTP {result.status}"
            else:
                detail = (
                    f"size mismatch: expected {result.check.expected_bytes} "
                    f"bytes, got {result.content_length}"
                )
            print(f"  - {result.check.url}\n      {detail}")
        return 1

    print("\nall URLs resolve")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
