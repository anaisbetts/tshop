import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { JsonObject, JsonValue } from "@tshop/shared/types";
import type {
  LicensePackageEntry,
  LicensesDocument,
  LicenseTextMap,
} from "./types";

const PROJECT_NAME = "tShop";
const PROJECT_LICENSE = "AGPL-3.0-or-later";
const PROJECT_REPOSITORY_URL = "https://github.com/anaisbetts/tshop";
const FLUTTER_HOMEPAGE_URL = "https://flutter.dev";
const FLUTTER_DESCRIPTION =
  "UI toolkit for building natively compiled applications for mobile, web, and desktop.";
const FONT_NAME = "M PLUS Rounded 1c";
const FONT_VERSION = "1.000";
const FONT_LICENSE = "OFL-1.1";
const FONT_URL = "https://github.com/coz-m/MPLUS_FONTS";
const FONT_DESCRIPTION =
  "Rounded Japanese and Latin typeface bundled with the tShop client.";
const DEFAULT_PUB_HOST = "https://pub.dev";
const LICENSE_FILE_PATTERN = /^(licen[cs]e|copying)(\.[a-z0-9_-]+)?$/i;
const MAX_PUB_FETCH_CONCURRENCY = 10;
const FETCH_RETRY_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 15_000;
const TAR_BLOCK_SIZE = 512;
const FALLBACK_FLUTTER_LICENSE = `Copyright 2014 The Flutter Authors. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above
      copyright notice, this list of conditions and the following
      disclaimer in the documentation and/or other materials provided
      with the distribution.
    * Neither the name of Google Inc. nor the names of its
      contributors may be used to endorse or promote products derived
      from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

export interface PubLockPackage {
  name: string;
  dependency: string;
  source: string;
  version: string;
  url: string;
  sha256: string | null;
}

export interface ParsedPubspec {
  name: string | null;
  description: string | null;
  homepage: string | null;
  repository: string | null;
  dependencies: ReadonlyArray<string>;
}

export interface PubPackageDetails {
  pubspecText: string;
  licenseText: string | null;
}

export interface CollectLicensesOptions {
  repoRoot: string;
  pubCacheDir?: string;
  licenseCacheDir?: string;
  fetchPubPackage?: (pkg: PubLockPackage) => Promise<PubPackageDetails>;
  fetchFlutterLicense?: (version: string) => Promise<string | null>;
}

interface LicenseTextStore {
  add: (rawText: string | null) => string | null;
  toSortedRecord: () => LicenseTextMap;
}

export async function collectLicensesDocument(
  options: CollectLicensesOptions,
): Promise<LicensesDocument> {
  const { repoRoot } = options;
  const textStore = createLicenseTextStore();

  const rootPkg = readJsonObject(path.join(repoRoot, "package.json"));
  const rawVersion = rootPkg.version;
  const projectVersion =
    typeof rawVersion === "string" && rawVersion.length > 0
      ? rawVersion
      : "0.0.0";
  const copyingPath = path.join(repoRoot, "COPYING");
  const copyingText = readFileSync(copyingPath, "utf8");
  const projectLicenseTextId = textStore.add(copyingText);
  if (projectLicenseTextId === null) {
    throw new Error(`COPYING license file at ${copyingPath} is empty.`);
  }

  const [clientPackages, serverPackages] = await Promise.all([
    collectClientPackages(options, textStore),
    Promise.resolve(collectServerPackages(repoRoot, textStore)),
  ]);

  return {
    schemaVersion: 1,
    project: {
      name: PROJECT_NAME,
      version: projectVersion,
      license: PROJECT_LICENSE,
      repositoryUrl: PROJECT_REPOSITORY_URL,
      licenseTextId: projectLicenseTextId,
    },
    client: {
      scope: "client",
      packages: clientPackages,
    },
    server: {
      scope: "server",
      packages: serverPackages,
    },
    licenseTexts: textStore.toSortedRecord(),
  };
}

export async function collectClientPackages(
  options: CollectLicensesOptions,
  textStore: LicenseTextStore,
): Promise<ReadonlyArray<LicensePackageEntry>> {
  const clientDir = path.join(options.repoRoot, "client");
  const pubspecPath = path.join(clientDir, "pubspec.yaml");
  const pubspecLockPath = path.join(clientDir, "pubspec.lock");
  const fvmrcPath = path.join(clientDir, ".fvmrc");
  const fontLicensePath = path.join(clientDir, "assets/fonts/OFL.txt");

  const rootPubspec = parsePubspecYaml(readFileSync(pubspecPath, "utf8"));
  const lockPackages = parsePubspecLock(readFileSync(pubspecLockPath, "utf8"));
  const directDeps = new Set(rootPubspec.dependencies);
  const flutterVersion = readFlutterVersion(fvmrcPath);

  const pubCacheDir =
    options.pubCacheDir ??
    path.join(
      process.env.PUB_CACHE ?? path.join(os.homedir(), ".pub-cache"),
      "hosted",
      "pub.dev",
    );
  const licenseCacheDir = options.licenseCacheDir ?? null;
  const fetchPubPackage =
    options.fetchPubPackage ??
    ((pkg: PubLockPackage) =>
      loadPubPackageDetails(pkg, pubCacheDir, licenseCacheDir));
  const fetchFlutterLicense =
    options.fetchFlutterLicense ??
    ((version: string) => loadFlutterSdkLicense(version, licenseCacheDir));

  const entries: Array<LicensePackageEntry> = [];

  const flutterLicenseText = await fetchFlutterLicense(flutterVersion);
  entries.push({
    name: "flutter",
    version: flutterVersion,
    license: detectSpdxLicense(flutterLicenseText) || "BSD-3-Clause",
    ecosystem: "flutter-sdk",
    relation: "sdk",
    description: FLUTTER_DESCRIPTION,
    url: FLUTTER_HOMEPAGE_URL,
    licenseTextId: textStore.add(flutterLicenseText),
  });

  if (existsSync(fontLicensePath)) {
    const fontLicenseText = readFileSync(fontLicensePath, "utf8");
    entries.push({
      name: FONT_NAME,
      version: FONT_VERSION,
      license: FONT_LICENSE,
      ecosystem: "font",
      relation: "asset",
      description: FONT_DESCRIPTION,
      url: FONT_URL,
      licenseTextId: textStore.add(fontLicenseText),
    });
  }

  // Exclude direct dev-only dependencies (e.g. flutter_test) from the runtime walk.
  const excludedDevDirect = new Set<string>();
  for (const pkg of lockPackages.values()) {
    if (pkg.dependency === "direct dev" && !directDeps.has(pkg.name)) {
      excludedDevDirect.add(pkg.name);
    }
  }

  const visited = new Set<string>(["flutter", ...excludedDevDirect]);
  const queue: Array<string> = rootPubspec.dependencies.filter(
    (name) => !visited.has(name),
  );
  const resolvedPubPackages = new Map<string, LicensePackageEntry>();

  while (queue.length > 0) {
    const batch: Array<PubLockPackage> = [];
    while (queue.length > 0 && batch.length < MAX_PUB_FETCH_CONCURRENCY) {
      const nextName = queue.shift();
      if (nextName === undefined || visited.has(nextName)) {
        continue;
      }
      visited.add(nextName);
      const lockEntry = lockPackages.get(nextName);
      if (lockEntry === undefined) {
        continue;
      }
      batch.push(lockEntry);
    }

    if (batch.length === 0) {
      continue;
    }

    const batchResults = await Promise.all(
      batch.map(async (lockEntry) => {
        if (lockEntry.source !== "hosted") {
          return {
            entry: null,
            childDeps: [] as ReadonlyArray<string>,
          };
        }

        const details = await fetchPubPackage(lockEntry);
        const parsed = parsePubspecYaml(details.pubspecText);
        const spdx = detectSpdxLicense(details.licenseText);
        const homepageUrl =
          normalizeHttpUrl(parsed.repository) ??
          normalizeHttpUrl(parsed.homepage) ??
          `${DEFAULT_PUB_HOST}/packages/${encodeURIComponent(lockEntry.name)}`;

        const entry: LicensePackageEntry = {
          name: lockEntry.name,
          version: lockEntry.version,
          license: spdx,
          ecosystem: "pub",
          relation: directDeps.has(lockEntry.name) ? "direct" : "transitive",
          description: cleanDescription(parsed.description),
          url: homepageUrl,
          licenseTextId: textStore.add(details.licenseText),
        };

        return {
          entry,
          childDeps: parsed.dependencies,
        };
      }),
    );

    for (const result of batchResults) {
      if (result.entry !== null) {
        resolvedPubPackages.set(
          `${result.entry.name}@${result.entry.version}`,
          result.entry,
        );
      }
      for (const childDep of result.childDeps) {
        if (!visited.has(childDep) && lockPackages.has(childDep)) {
          queue.push(childDep);
        }
      }
    }
  }

  entries.push(...resolvedPubPackages.values());
  entries.sort(compareLicenseEntries);
  return entries;
}

export function collectServerPackages(
  repoRoot: string,
  textStore: LicenseTextStore,
): ReadonlyArray<LicensePackageEntry> {
  const serverDir = path.join(repoRoot, "server");
  const serverPkg = readJsonObject(path.join(serverDir, "package.json"));
  const directDeps = readDependencyNames(serverPkg.dependencies);
  const directDepSet = new Set(directDeps);

  const visitedKeys = new Set<string>();
  const entries = new Map<string, LicensePackageEntry>();
  const queue: Array<{ name: string; fromDir: string }> = directDeps.map(
    (name) => ({
      name,
      fromDir: serverDir,
    }),
  );

  while (queue.length > 0) {
    const item = queue.shift();
    if (item === undefined) {
      continue;
    }

    const pkgDir = resolveNodePackageDir(item.name, item.fromDir);
    if (pkgDir === null) {
      continue;
    }

    const pkgJson = readJsonObject(path.join(pkgDir, "package.json"));
    const name = typeof pkgJson.name === "string" ? pkgJson.name : item.name;
    const version =
      typeof pkgJson.version === "string" ? pkgJson.version : "0.0.0";
    const key = `${name}@${version}`;

    if (visitedKeys.has(key)) {
      continue;
    }
    visitedKeys.add(key);

    // Follow workspace packages into their dependencies without listing internal
    // @tshop/* packages as third-party dependencies.
    if (!name.startsWith("@tshop/")) {
      const licenseText = readLicenseFileFromDir(pkgDir);
      const declaredLicense = extractPackageJsonLicense(pkgJson);
      const license =
        declaredLicense !== null && declaredLicense.length > 0
          ? declaredLicense
          : detectSpdxLicense(licenseText);

      const url =
        normalizeHttpUrl(
          typeof pkgJson.homepage === "string" ? pkgJson.homepage : null,
        ) ??
        normalizeRepositoryUrl(pkgJson.repository) ??
        `https://www.npmjs.com/package/${encodeNpmPackageName(name)}`;

      entries.set(key, {
        name,
        version,
        license,
        ecosystem: "npm",
        relation: directDepSet.has(name) ? "direct" : "transitive",
        description: cleanDescription(
          typeof pkgJson.description === "string" ? pkgJson.description : null,
        ),
        url,
        licenseTextId: textStore.add(licenseText),
      });
    }

    // Walk runtime dependencies only (skipping optionalDependencies so output is
    // OS-independent across macOS and Linux).
    for (const childDep of readDependencyNames(pkgJson.dependencies)) {
      queue.push({ name: childDep, fromDir: pkgDir });
    }
  }

  return [...entries.values()].sort(compareLicenseEntries);
}

export function parsePubspecLock(content: string): Map<string, PubLockPackage> {
  const packages = new Map<string, PubLockPackage>();
  let inPackages = false;
  let current: PubLockPackage | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    if (/^packages:\s*$/.test(rawLine)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) {
      continue;
    }
    if (/^\S/.test(rawLine) && !rawLine.startsWith("#")) {
      break;
    }

    const pkgMatch = /^ {2}([a-zA-Z0-9_]+):\s*$/.exec(rawLine);
    if (pkgMatch?.[1] !== undefined) {
      current = {
        name: pkgMatch[1],
        dependency: "",
        source: "",
        version: "",
        url: DEFAULT_PUB_HOST,
        sha256: null,
      };
      packages.set(current.name, current);
      continue;
    }

    if (current === null) {
      continue;
    }

    const depMatch = /^ {4}dependency:\s*(.+)$/.exec(rawLine);
    if (depMatch?.[1] !== undefined) {
      current.dependency = unquoteYamlScalar(depMatch[1]);
      continue;
    }

    const sourceMatch = /^ {4}source:\s*(.+)$/.exec(rawLine);
    if (sourceMatch?.[1] !== undefined) {
      current.source = unquoteYamlScalar(sourceMatch[1]);
      continue;
    }

    const versionMatch = /^ {4}version:\s*(.+)$/.exec(rawLine);
    if (versionMatch?.[1] !== undefined) {
      current.version = unquoteYamlScalar(versionMatch[1]);
      continue;
    }

    const urlMatch = /^ {6}url:\s*(.+)$/.exec(rawLine);
    if (urlMatch?.[1] !== undefined) {
      current.url = unquoteYamlScalar(urlMatch[1]);
      continue;
    }

    const shaMatch = /^ {6}sha256:\s*(.+)$/.exec(rawLine);
    if (shaMatch?.[1] !== undefined) {
      const value = unquoteYamlScalar(shaMatch[1]);
      current.sha256 = /^[0-9a-f]{64}$/i.test(value)
        ? value.toLowerCase()
        : null;
    }
  }

  return packages;
}

export function parsePubspecYaml(content: string): ParsedPubspec {
  const lines = content.split(/\r?\n/);
  let name: string | null = null;
  let description: string | null = null;
  let homepage: string | null = null;
  let repository: string | null = null;
  const dependencies: Array<string> = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (/^name:\s*/.test(line)) {
      name = unquoteYamlScalar(line.slice("name:".length));
      i++;
      continue;
    }

    if (/^homepage:\s*/.test(line)) {
      homepage = unquoteYamlScalar(line.slice("homepage:".length)) || null;
      i++;
      continue;
    }

    if (/^repository:\s*/.test(line)) {
      repository = unquoteYamlScalar(line.slice("repository:".length)) || null;
      i++;
      continue;
    }

    if (/^description:\s*/.test(line)) {
      const rest = line.slice("description:".length).trim();
      if (rest === ">" || rest === ">-" || rest === "|" || rest === "|-") {
        const blockLines: Array<string> = [];
        i++;
        while (i < lines.length) {
          const blockLine = lines[i] ?? "";
          if (blockLine.trim() === "") {
            blockLines.push("");
            i++;
            continue;
          }
          if (!/^\s+/.test(blockLine)) {
            break;
          }
          blockLines.push(blockLine.trim());
          i++;
        }
        description =
          blockLines.join(" ").replaceAll(/\s+/g, " ").trim() || null;
        continue;
      }

      if (rest.length > 0) {
        const collected: Array<string> = [unquoteYamlScalar(rest)];
        i++;
        // Handle folded plain multi-line scalars indented under `description:`.
        if (!rest.startsWith('"') && !rest.startsWith("'")) {
          while (i < lines.length) {
            const nextLine = lines[i] ?? "";
            if (!/^ {2,}\S/.test(nextLine)) {
              break;
            }
            collected.push(nextLine.trim());
            i++;
          }
        }
        description =
          collected.join(" ").replaceAll(/\s+/g, " ").trim() || null;
        continue;
      }

      i++;
      continue;
    }

    if (/^dependencies:\s*(#.*)?$/.test(line)) {
      i++;
      while (i < lines.length) {
        const depLine = lines[i] ?? "";
        if (depLine.trim() === "" || /^\s*#/.test(depLine)) {
          i++;
          continue;
        }
        if (/^\S/.test(depLine)) {
          break;
        }
        const depMatch = /^ {2}([a-zA-Z0-9_]+):/.exec(depLine);
        if (depMatch?.[1] !== undefined) {
          dependencies.push(depMatch[1]);
        }
        i++;
      }
      continue;
    }

    i++;
  }

  return {
    name,
    description,
    homepage,
    repository,
    dependencies,
  };
}

export function detectSpdxLicense(rawText: string | null): string {
  if (rawText === null) {
    return "Unknown";
  }
  const text = rawText.replaceAll(/\s+/g, " ").trim();
  if (text.length === 0) {
    return "Unknown";
  }

  if (
    /Apache License\s*,?\s*Version 2\.0/i.test(text) ||
    /apache\.org\/licenses\/LICENSE-2\.0/i.test(text)
  ) {
    return "Apache-2.0";
  }
  if (/SIL OPEN FONT LICENSE Version 1\.1/i.test(text)) {
    return "OFL-1.1";
  }
  if (
    /GNU AFFERO GENERAL PUBLIC LICENSE/i.test(text) &&
    /Version 3/i.test(text)
  ) {
    return "AGPL-3.0-or-later";
  }
  if (
    /GNU LESSER GENERAL PUBLIC LICENSE/i.test(text) &&
    /Version 3/i.test(text)
  ) {
    return "LGPL-3.0-or-later";
  }
  if (/GNU GENERAL PUBLIC LICENSE/i.test(text) && /Version 3/i.test(text)) {
    return "GPL-3.0-or-later";
  }
  if (/Mozilla Public License Version 2\.0/i.test(text)) {
    return "MPL-2.0";
  }
  if (/Blue Oak Model License/i.test(text)) {
    return "BlueOak-1.0.0";
  }
  if (
    /This is free and unencumbered software released into the public domain/i.test(
      text,
    )
  ) {
    return "Unlicense";
  }
  if (/Creative Commons Zero|CC0 1\.0/i.test(text)) {
    return "CC0-1.0";
  }
  if (
    /Permission is hereby granted, free of charge, to any person obtaining a copy/i.test(
      text,
    )
  ) {
    if (/without the requirement|MIT No Attribution/i.test(text)) {
      return "MIT-0";
    }
    return "MIT";
  }
  if (
    /Permission to use, copy, modify, and(?:\/or)? distribute this software for any purpose with or without fee is hereby granted/i.test(
      text,
    )
  ) {
    return "ISC";
  }
  if (/Redistribution and use in source and binary forms/i.test(text)) {
    if (
      /Neither the name of|names of its contributors|names of the copyright/i.test(
        text,
      )
    ) {
      return "BSD-3-Clause";
    }
    return "BSD-2-Clause";
  }

  return "Custom";
}

export function extractTarTextFiles(
  tarBytes: Uint8Array,
  predicate: (filePath: string) => boolean,
): Map<string, string> {
  const files = new Map<string, string>();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = 0;

  while (offset + TAR_BLOCK_SIZE <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + TAR_BLOCK_SIZE);
    if (isZeroBlock(header)) {
      break;
    }

    const name = readNullTerminatedAscii(header, 0, 100);
    const prefix = readNullTerminatedAscii(header, 345, 155);
    const fullName = (prefix.length > 0 ? `${prefix}/${name}` : name).replace(
      /^\.\//,
      "",
    );
    const sizeText = readNullTerminatedAscii(header, 124, 12).trim();
    const size = Number.parseInt(sizeText || "0", 8);
    const typeFlag = header[156];
    offset += TAR_BLOCK_SIZE;

    if (!Number.isFinite(size) || size < 0 || offset + size > tarBytes.length) {
      break;
    }

    const isRegularFile = typeFlag === 0 || typeFlag === 48;
    if (isRegularFile && predicate(fullName)) {
      files.set(
        fullName,
        decoder.decode(tarBytes.subarray(offset, offset + size)),
      );
    }

    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    offset += paddedSize;
  }

  return files;
}

async function loadPubPackageDetails(
  pkg: PubLockPackage,
  pubCacheDir: string,
  licenseCacheDir: string | null,
): Promise<PubPackageDetails> {
  const cachedPubDir = path.join(pubCacheDir, `${pkg.name}-${pkg.version}`);
  if (existsSync(cachedPubDir)) {
    const pubspecFile = path.join(cachedPubDir, "pubspec.yaml");
    return {
      pubspecText: existsSync(pubspecFile)
        ? readFileSync(pubspecFile, "utf8")
        : "",
      licenseText: readLicenseFileFromDir(cachedPubDir),
    };
  }

  const cacheFile =
    licenseCacheDir !== null
      ? path.join(licenseCacheDir, "pub", `${pkg.name}-${pkg.version}.json`)
      : null;
  if (cacheFile !== null && existsSync(cacheFile)) {
    const cached = readJsonObject(cacheFile);
    if (typeof cached.pubspecText === "string") {
      return {
        pubspecText: cached.pubspecText,
        licenseText:
          typeof cached.licenseText === "string" ? cached.licenseText : null,
      };
    }
  }

  const archiveUrl = `${pkg.url.replace(/\/$/, "")}/api/archives/${encodeURIComponent(pkg.name)}-${encodeURIComponent(pkg.version)}.tar.gz`;
  const gzBytes = await fetchBytesWithRetry(archiveUrl);

  if (pkg.sha256 !== null) {
    const actualSha256 = createHash("sha256").update(gzBytes).digest("hex");
    if (actualSha256 !== pkg.sha256) {
      throw new Error(
        `SHA-256 mismatch for pub package ${pkg.name}@${pkg.version}: expected ${pkg.sha256}, got ${actualSha256}`,
      );
    }
  }

  const tarBytes = new Uint8Array(gunzipSync(gzBytes));
  const files = extractTarTextFiles(
    tarBytes,
    (filePath) =>
      filePath === "pubspec.yaml" ||
      (!filePath.includes("/") && LICENSE_FILE_PATTERN.test(filePath)),
  );

  const pubspecText = files.get("pubspec.yaml") ?? "";
  let licenseText: string | null = null;
  for (const [fileName, contents] of files.entries()) {
    if (fileName !== "pubspec.yaml") {
      licenseText = contents;
      break;
    }
  }

  const details: PubPackageDetails = { pubspecText, licenseText };
  if (cacheFile !== null) {
    mkdirSync(path.dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(details), "utf8");
  }
  return details;
}

async function loadFlutterSdkLicense(
  version: string,
  licenseCacheDir: string | null,
): Promise<string | null> {
  const candidates = [
    process.env.FLUTTER_ROOT !== undefined
      ? path.join(process.env.FLUTTER_ROOT, "LICENSE")
      : null,
    path.join(os.homedir(), "fvm", "versions", version, "LICENSE"),
    path.join(os.homedir(), "fvm", "default", "LICENSE"),
    path.join(os.homedir(), "fvm", "versions", "stable", "LICENSE"),
  ];

  for (const candidate of candidates) {
    if (candidate !== null && existsSync(candidate)) {
      return readFileSync(candidate, "utf8");
    }
  }

  const cacheFile =
    licenseCacheDir !== null
      ? path.join(licenseCacheDir, `flutter-${version}-LICENSE.txt`)
      : null;
  if (cacheFile !== null && existsSync(cacheFile)) {
    return readFileSync(cacheFile, "utf8");
  }

  for (const ref of [version, "stable"]) {
    try {
      const bytes = await fetchBytesWithRetry(
        `https://raw.githubusercontent.com/flutter/flutter/${encodeURIComponent(ref)}/LICENSE`,
      );
      const text = new TextDecoder("utf-8").decode(bytes);
      if (cacheFile !== null) {
        mkdirSync(path.dirname(cacheFile), { recursive: true });
        writeFileSync(cacheFile, text, "utf8");
      }
      return text;
    } catch {
      // Try next ref or fall back to canonical Flutter BSD-3-Clause text.
    }
  }

  return FALLBACK_FLUTTER_LICENSE;
}

async function fetchBytesWithRetry(url: string): Promise<Uint8Array> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= FETCH_RETRY_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${url}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt < FETCH_RETRY_ATTEMPTS) {
        await sleepMs(attempt * 300);
      }
    }
  }

  throw lastError ?? new Error(`Failed to fetch ${url}`);
}

function createLicenseTextStore(): LicenseTextStore {
  const texts = new Map<string, string>();

  return {
    add(rawText: string | null): string | null {
      if (rawText === null) {
        return null;
      }
      const normalized = normalizeLicenseText(rawText);
      if (normalized.length === 0) {
        return null;
      }
      const id = createHash("sha256")
        .update(normalized, "utf8")
        .digest("hex")
        .slice(0, 12);
      if (!texts.has(id)) {
        texts.set(id, normalized);
      }
      return id;
    },
    toSortedRecord(): LicenseTextMap {
      const sortedEntries: Array<[string, string]> = [];
      for (const key of [...texts.keys()].sort()) {
        const value = texts.get(key);
        if (value !== undefined) {
          sortedEntries.push([key, value]);
        }
      }
      return Object.fromEntries(sortedEntries);
    },
  };
}

function readFlutterVersion(fvmrcPath: string): string {
  if (!existsSync(fvmrcPath)) {
    return "stable";
  }
  const parsed = readJsonObject(fvmrcPath);
  return typeof parsed.flutter === "string" && parsed.flutter.length > 0
    ? parsed.flutter
    : "stable";
}

function resolveNodePackageDir(
  depName: string,
  fromDir: string,
): string | null {
  let current = path.resolve(fromDir);
  while (true) {
    const candidatePkg = path.join(
      current,
      "node_modules",
      depName,
      "package.json",
    );
    if (existsSync(candidatePkg)) {
      return realpathSync(path.dirname(candidatePkg));
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function readLicenseFileFromDir(dir: string): string | null {
  let entries: Array<string>;
  try {
    entries = readdirSync(dir).sort();
  } catch {
    return null;
  }

  const licenseName = entries.find((entry) => LICENSE_FILE_PATTERN.test(entry));
  if (licenseName === undefined) {
    return null;
  }
  try {
    return readFileSync(path.join(dir, licenseName), "utf8");
  } catch {
    return null;
  }
}

function extractPackageJsonLicense(pkg: JsonObject): string | null {
  const rawLicense = pkg.license;
  if (typeof rawLicense === "string" && rawLicense.trim().length > 0) {
    return rawLicense.trim();
  }
  if (isJsonValueObject(rawLicense)) {
    const rawType = rawLicense.type;
    if (typeof rawType === "string" && rawType.trim().length > 0) {
      return rawType.trim();
    }
  }
  const rawLicenses = pkg.licenses;
  if (Array.isArray(rawLicenses)) {
    const types: Array<string> = [];
    for (const item of rawLicenses) {
      if (typeof item === "string" && item.trim().length > 0) {
        types.push(item.trim());
      } else if (isJsonValueObject(item)) {
        const itemType = item.type;
        if (typeof itemType === "string" && itemType.trim().length > 0) {
          types.push(itemType.trim());
        }
      }
    }
    if (types.length > 0) {
      return types.join(" OR ");
    }
  }
  return null;
}

function readDependencyNames(
  raw: JsonValue | undefined,
): ReadonlyArray<string> {
  if (!isJsonValueObject(raw)) {
    return [];
  }
  return Object.keys(raw).sort();
}

function normalizeRepositoryUrl(raw: JsonValue | undefined): string | null {
  let rawUrl: string | null = null;
  if (typeof raw === "string") {
    rawUrl = raw;
  } else if (isJsonValueObject(raw) && typeof raw.url === "string") {
    rawUrl = raw.url;
  }
  if (rawUrl === null) {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (/^github:[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed.slice("github:".length)}`;
  }
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`;
  }

  const normalized = trimmed
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@github\.com\//, "https://github.com/")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/\.git$/, "");

  return normalizeHttpUrl(normalized);
}

function normalizeHttpUrl(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function encodeNpmPackageName(name: string): string {
  return name
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function normalizeLicenseText(raw: string): string {
  return raw
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll(/[ \t]+$/gm, "")
    .trim();
}

function cleanDescription(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const cleaned = raw.replaceAll(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed.replace(/\s+#.*$/, "").trim();
}

function compareLicenseEntries(
  a: LicensePackageEntry,
  b: LicensePackageEntry,
): number {
  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) {
    return nameCmp;
  }
  return a.version.localeCompare(b.version);
}

function isZeroBlock(block: Uint8Array): boolean {
  for (const byte of block) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

function readNullTerminatedAscii(
  bytes: Uint8Array,
  start: number,
  length: number,
): string {
  let end = start;
  const max = Math.min(bytes.length, start + length);
  while (end < max && bytes[end] !== 0) {
    end++;
  }
  let out = "";
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function readJsonObject(filePath: string): JsonObject {
  const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (!isJsonObject(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`);
  }
  return parsed;
}

function isJsonValueObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
