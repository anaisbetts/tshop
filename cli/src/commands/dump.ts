import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  DUMP_ANALYTICS_TABLES,
  DUMP_CATALOG_TABLES,
  DUMP_FORMAT_VERSION,
  dumpBlobLocalPath,
  isValidDumpBlobKey,
  isValidSha256,
} from "@tshop/shared";
import type {
  AdminClient,
  CatalogDumpManifest,
  CatalogRestoreResponse,
  DumpAnalyticsTableName,
  DumpBlobEntry,
  DumpBlobKind,
  DumpCatalogTableName,
  JsonObject,
  RestoreBlobCheckResult,
  RestoreBlobCheckSpec,
} from "@tshop/shared";
import { uploadApkFile } from "../apk/upload";
import {
  CliUsageError,
  isUnknownJsonObject,
  parseCommandArgs,
  parsePositiveIntegerValue,
  requirePositional,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatBytes, printResult } from "../output";

const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 32;
const CHECK_BLOBS_CHUNK_SIZE = 40;
const MANIFEST_FILENAME = "manifest.json";
const CATALOG_FILENAME = "catalog.json";
const ANALYTICS_FILENAME = "analytics.json";
const BLOBS_DIRNAME = "blobs";

interface DumpSummary {
  dryRun: boolean;
  outDir: string;
  fromDir: string | null;
  sourceUrl: string;
  dumpedAt: string;
  tableCounts: Record<string, number>;
  blobs: {
    total: number;
    downloaded: number;
    reusedInPlace: number;
    reusedFromPrev: number;
    missingInR2: number;
    pruned: number;
    bytesDownloaded: number;
    bytesReused: number;
  };
}

interface RestoreSummary {
  dryRun: boolean;
  dumpDir: string;
  targetUrl: string;
  includeSettings: boolean;
  catalogOnly: boolean;
  force: boolean;
  blobs: {
    total: number;
    uploaded: number;
    skippedExisting: number;
    skippedMissingInDump: number;
    skippedClientOnlyApks: number;
    bytesUploaded: number;
  };
  restore: CatalogRestoreResponse | null;
}

interface PlannedDumpBlob {
  entry: DumpBlobEntry;
  localPath: string;
  destPath: string;
  action: "reuse-in-place" | "reuse-from-prev" | "download" | "missing";
  prevPath: string | null;
  resolvedSha256: string | null;
}

interface LocalRestoreBlob {
  entry: DumpBlobEntry;
  fullPath: string;
  sizeBytes: number;
}

interface ParsedDumpTablesFile {
  dumpedAt: string | null;
  tables: Record<string, Array<JsonObject>>;
}

export async function handleStoreDump(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  if (argv[0] === "--help" || argv[0] === "-h") {
    ctx.output.stdout(getHelpText("store dump"));
    return;
  }

  const parsed = parseCommandArgs(argv, {
    from: { type: "string" },
    verify: { type: "boolean" },
    prune: { type: "boolean" },
    "allow-missing": { type: "boolean" },
    concurrency: { type: "string" },
    "dry-run": { type: "boolean" },
  });

  const rawOutDir = requirePositional(parsed, 0, "dir");
  const outDir = resolve(ctx.cwd, rawOutDir);
  const rawFromDir = parsed.strings.from?.trim();
  const fromDir =
    rawFromDir && rawFromDir.length > 0 ? resolve(ctx.cwd, rawFromDir) : null;
  const verify = parsed.booleans.verify;
  const prune = parsed.booleans.prune;
  const allowMissing = parsed.booleans["allow-missing"];
  const dryRun = parsed.booleans["dry-run"];
  const concurrency = parseConcurrency(parsed.strings.concurrency);

  const client = await ctx.getClient();
  logProgress(ctx, `Fetching catalog dump snapshot from ${client.baseUrl}...`);
  const dump = await client.fetchCatalogDump();

  const missingInR2 = dump.blobs.filter(
    (blob) => !blob.exists || blob.sizeBytes === null,
  );
  if (missingInR2.length > 0 && !allowMissing) {
    const sample = missingInR2
      .slice(0, 10)
      .map((blob) => `${blob.kind}:${blob.r2Key}`)
      .join(", ");
    const suffix =
      missingInR2.length > 10 ? ` (+${missingInR2.length - 10} more)` : "";
    throw new Error(
      `Catalog references ${missingInR2.length} missing R2 blob(s): ${sample}${suffix}. Pass --allow-missing to dump anyway.`,
    );
  }

  const outPrevShas = await loadManifestShaIndex(outDir);
  const fromPrevShas =
    fromDir !== null && fromDir !== outDir
      ? await loadManifestShaIndex(fromDir)
      : new Map<string, string>();

  const plan = await planDumpBlobs(
    dump.blobs,
    outDir,
    fromDir !== null && fromDir !== outDir ? fromDir : null,
    outPrevShas,
    fromPrevShas,
    verify,
  );

  const expectedLocalPaths = new Set(
    plan
      .filter((item) => item.action !== "missing")
      .map((item) => item.localPath),
  );
  const staleFiles = prune
    ? await findStaleBlobFiles(outDir, expectedLocalPaths)
    : [];

  let downloadedCount = 0;
  let reusedInPlaceCount = 0;
  let reusedFromPrevCount = 0;
  let missingCount = 0;
  let bytesDownloaded = 0;
  let bytesReused = 0;

  const finalManifestBlobs: Array<DumpBlobEntry> = [];
  const toDownload: Array<PlannedDumpBlob> = [];
  const toLinkFromPrev: Array<PlannedDumpBlob> = [];

  for (const item of plan) {
    switch (item.action) {
      case "missing":
        missingCount++;
        finalManifestBlobs.push({
          ...item.entry,
          localPath: item.localPath,
        });
        break;
      case "reuse-in-place":
        reusedInPlaceCount++;
        bytesReused += item.entry.sizeBytes ?? 0;
        finalManifestBlobs.push({
          ...item.entry,
          localPath: item.localPath,
          sha256: item.resolvedSha256 ?? item.entry.sha256,
        });
        break;
      case "reuse-from-prev":
        reusedFromPrevCount++;
        bytesReused += item.entry.sizeBytes ?? 0;
        toLinkFromPrev.push(item);
        break;
      case "download":
        downloadedCount++;
        bytesDownloaded += item.entry.sizeBytes ?? 0;
        toDownload.push(item);
        break;
      default:
        assertNever(item.action);
    }
  }

  if (!dryRun) {
    await mkdir(outDir, { recursive: true });

    for (const item of toLinkFromPrev) {
      if (item.prevPath === null) {
        throw new Error(
          `Internal error: missing prevPath for ${item.localPath}`,
        );
      }
      await linkOrCopyFile(item.prevPath, item.destPath);
      finalManifestBlobs.push({
        ...item.entry,
        localPath: item.localPath,
        sha256: item.resolvedSha256 ?? item.entry.sha256,
      });
    }

    const totalDownloads = toDownload.length;
    let completedDownloads = 0;
    const downloadedManifestEntries = await runWithConcurrency(
      toDownload,
      concurrency,
      async (item): Promise<DumpBlobEntry> => {
        const result = await downloadBlobToFile(
          client,
          item.entry,
          item.destPath,
        );
        completedDownloads++;
        logProgress(
          ctx,
          `[${completedDownloads}/${totalDownloads}] Downloaded ${item.localPath} (${formatBytes(result.sizeBytes)})`,
        );
        return {
          ...item.entry,
          localPath: item.localPath,
          sha256: result.sha256,
          sizeBytes: result.sizeBytes,
          exists: true,
        };
      },
    );
    finalManifestBlobs.push(...downloadedManifestEntries);

    for (const stalePath of staleFiles) {
      await rm(stalePath, { force: true });
    }
    if (staleFiles.length > 0) {
      await removeEmptyDirs(join(outDir, BLOBS_DIRNAME));
    }

    finalManifestBlobs.sort((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind.localeCompare(b.kind);
      }
      return a.r2Key.localeCompare(b.r2Key);
    });

    const tableCounts = buildTableCounts(
      dump.catalogTables,
      dump.analyticsTables,
    );

    const catalogJson = JSON.stringify(
      {
        formatVersion: DUMP_FORMAT_VERSION,
        dumpedAt: dump.dumpedAt,
        tables: dump.catalogTables,
      },
      null,
      2,
    );
    const analyticsJson = JSON.stringify(
      {
        formatVersion: DUMP_FORMAT_VERSION,
        dumpedAt: dump.dumpedAt,
        tables: dump.analyticsTables,
      },
      null,
      2,
    );
    const manifest: CatalogDumpManifest = {
      formatVersion: DUMP_FORMAT_VERSION,
      dumpedAt: dump.dumpedAt,
      sourceUrl: client.baseUrl,
      tableCounts,
      blobs: finalManifestBlobs,
    };

    await writeFileAtomic(join(outDir, CATALOG_FILENAME), `${catalogJson}\n`);
    await writeFileAtomic(
      join(outDir, ANALYTICS_FILENAME),
      `${analyticsJson}\n`,
    );
    await writeFileAtomic(
      join(outDir, MANIFEST_FILENAME),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  }

  const tableCounts = buildTableCounts(
    dump.catalogTables,
    dump.analyticsTables,
  );
  const summary: DumpSummary = {
    dryRun,
    outDir,
    fromDir,
    sourceUrl: client.baseUrl,
    dumpedAt: dump.dumpedAt,
    tableCounts,
    blobs: {
      total: dump.blobs.length,
      downloaded: downloadedCount,
      reusedInPlace: reusedInPlaceCount,
      reusedFromPrev: reusedFromPrevCount,
      missingInR2: missingCount,
      pruned: staleFiles.length,
      bytesDownloaded,
      bytesReused,
    },
  };

  printResult(ctx.output, summary, (res) => {
    const verb = res.dryRun ? "Dry-run dump plan" : "Dump complete";
    const lines = [
      `${verb}: ${res.outDir}`,
      `Source:      ${res.sourceUrl}`,
      `Dumped at:   ${res.dumpedAt}`,
      `Catalog:     ${res.tableCounts.apps ?? 0} app(s), ${res.tableCounts.releases ?? 0} release(s), ${res.tableCounts.app_assets ?? 0} asset(s), ${res.tableCounts.completions ?? 0} completion row(s)`,
      `Blobs:       ${res.blobs.total} total — ${res.blobs.downloaded} ${res.dryRun ? "to download" : "downloaded"} (${formatBytes(res.blobs.bytesDownloaded)}), ${res.blobs.reusedInPlace + res.blobs.reusedFromPrev} reused (${formatBytes(res.blobs.bytesReused)})`,
    ];
    if (res.blobs.reusedFromPrev > 0) {
      lines.push(
        `Reused from: ${res.fromDir} (${res.blobs.reusedFromPrev} blob(s))`,
      );
    }
    if (res.blobs.pruned > 0) {
      lines.push(`Pruned:      ${res.blobs.pruned} unreferenced local blob(s)`);
    }
    if (res.blobs.missingInR2 > 0) {
      lines.push(
        `Missing R2:  ${res.blobs.missingInR2} blob(s) skipped (--allow-missing)`,
      );
    }
    return lines;
  });
}

export async function handleStoreRestore(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  if (argv[0] === "--help" || argv[0] === "-h") {
    ctx.output.stdout(getHelpText("store restore"));
    return;
  }

  const parsed = parseCommandArgs(argv, {
    force: { type: "boolean" },
    "include-settings": { type: "boolean" },
    "catalog-only": { type: "boolean" },
    verify: { type: "boolean" },
    concurrency: { type: "string" },
    "dry-run": { type: "boolean" },
    reason: { type: "string" },
  });

  const rawDumpDir = requirePositional(parsed, 0, "dir");
  const dumpDir = resolve(ctx.cwd, rawDumpDir);
  const force = parsed.booleans.force;
  const includeSettings = parsed.booleans["include-settings"];
  const catalogOnly = parsed.booleans["catalog-only"];
  const verify = parsed.booleans.verify;
  const dryRun = parsed.booleans["dry-run"];
  const reason = parsed.strings.reason?.trim() || undefined;
  const concurrency = parseConcurrency(parsed.strings.concurrency);

  if (catalogOnly && includeSettings) {
    throw new CliUsageError(
      "Cannot combine --catalog-only with --include-settings.",
    );
  }

  const manifest = await readAndValidateManifest(dumpDir);
  const catalogFile = await readTablesFile(
    join(dumpDir, CATALOG_FILENAME),
    DUMP_CATALOG_TABLES,
  );
  const analyticsFile = catalogOnly
    ? null
    : await readTablesFile(
        join(dumpDir, ANALYTICS_FILENAME),
        DUMP_ANALYTICS_TABLES,
      );

  const releaseVariantApkKeys = catalogOnly
    ? collectReleaseVariantApkKeys(catalogFile.tables.release_variants ?? [])
    : null;

  const localBlobs: Array<LocalRestoreBlob> = [];
  let skippedMissingInDump = 0;
  let skippedClientOnlyApks = 0;

  for (const entry of manifest.blobs) {
    if (
      releaseVariantApkKeys !== null &&
      entry.kind === "apk" &&
      !releaseVariantApkKeys.has(entry.r2Key.toLowerCase())
    ) {
      skippedClientOnlyApks++;
      continue;
    }
    if (!entry.exists || entry.sizeBytes === null) {
      skippedMissingInDump++;
      continue;
    }
    if (!isValidDumpBlobKey(entry.kind, entry.r2Key)) {
      throw new Error(
        `Manifest contains invalid ${entry.kind} key "${entry.r2Key}".`,
      );
    }
    const localPath = dumpBlobLocalPath(entry.kind, entry.r2Key);
    const fullPath = resolveSafePath(dumpDir, localPath);
    const fileSize = await readRegularFileSize(fullPath);
    if (fileSize === null) {
      throw new Error(
        `Missing local blob file "${localPath}" referenced by ${MANIFEST_FILENAME}.`,
      );
    }
    if (fileSize !== entry.sizeBytes) {
      throw new Error(
        `Local blob "${localPath}" size mismatch: expected ${entry.sizeBytes} bytes, found ${fileSize} bytes.`,
      );
    }
    if (verify && entry.sha256 !== null) {
      const actualSha = await computeFileSha256(fullPath);
      if (actualSha !== entry.sha256.toLowerCase()) {
        throw new Error(
          `Local blob "${localPath}" SHA-256 mismatch: expected ${entry.sha256}, computed ${actualSha}.`,
        );
      }
    }
    localBlobs.push({
      entry: { ...entry, localPath },
      fullPath,
      sizeBytes: fileSize,
    });
  }

  const client = await ctx.getClient();
  logProgress(
    ctx,
    `Checking ${localBlobs.length} blob(s) against ${client.baseUrl}...`,
  );

  const checkMap = await checkTargetBlobsInChunks(client, localBlobs);
  const toUpload: Array<LocalRestoreBlob> = [];
  let skippedExisting = 0;
  let bytesToUpload = 0;

  for (const item of localBlobs) {
    const checkKey = `${item.entry.kind}:${item.entry.r2Key}`;
    const result = checkMap.get(checkKey);
    if (result?.exists && result.sizeMatches) {
      skippedExisting++;
    } else {
      toUpload.push(item);
      bytesToUpload += item.sizeBytes;
    }
  }

  let restoreResponse: CatalogRestoreResponse | null = null;
  if (!dryRun) {
    const totalUploads = toUpload.length;
    let completedUploads = 0;

    await runWithConcurrency(toUpload, concurrency, async (item) => {
      await uploadRestoreBlob(client, item);
      completedUploads++;
      logProgress(
        ctx,
        `[${completedUploads}/${totalUploads}] Uploaded ${item.entry.localPath} (${formatBytes(item.sizeBytes)})`,
      );
    });

    logProgress(
      ctx,
      catalogOnly
        ? "Applying catalog-only D1 restore (preserving client releases, settings, and analytics)..."
        : "Applying D1 catalog and analytics restore...",
    );
    const catalogTables = pickTypedTables(
      catalogFile.tables,
      catalogOnly
        ? DUMP_CATALOG_TABLES.filter(
            (table) =>
              table !== "client_releases" && table !== "store_settings",
          )
        : DUMP_CATALOG_TABLES,
    );
    const analyticsTables =
      catalogOnly || analyticsFile === null
        ? {}
        : pickTypedTables(analyticsFile.tables, DUMP_ANALYTICS_TABLES);

    restoreResponse = await client.restoreCatalog({
      formatVersion: DUMP_FORMAT_VERSION,
      force,
      includeSettings: catalogOnly ? false : includeSettings,
      catalogOnly,
      reason,
      catalogTables,
      analyticsTables,
    });
  }

  const summary: RestoreSummary = {
    dryRun,
    dumpDir,
    targetUrl: client.baseUrl,
    includeSettings: catalogOnly ? false : includeSettings,
    catalogOnly,
    force,
    blobs: {
      total: localBlobs.length + skippedMissingInDump,
      uploaded: toUpload.length,
      skippedExisting,
      skippedMissingInDump,
      skippedClientOnlyApks,
      bytesUploaded: bytesToUpload,
    },
    restore: restoreResponse,
  };

  printResult(ctx.output, summary, (res) => {
    const verb = res.dryRun ? "Dry-run restore plan" : "Restore complete";
    const lines = [
      `${verb}: ${res.dumpDir} -> ${res.targetUrl}`,
      `Blobs:    ${res.blobs.uploaded} ${res.dryRun ? "to upload" : "uploaded"} (${formatBytes(res.blobs.bytesUploaded)}), ${res.blobs.skippedExisting} already present`,
    ];
    if (res.blobs.skippedClientOnlyApks > 0) {
      lines.push(
        `Filtered: ${res.blobs.skippedClientOnlyApks} client-only APK blob(s) skipped (--catalog-only)`,
      );
    }
    if (res.blobs.skippedMissingInDump > 0) {
      lines.push(
        `Skipped:  ${res.blobs.skippedMissingInDump} blob(s) marked missing in dump manifest`,
      );
    }
    if (res.restore !== null) {
      if (res.catalogOnly) {
        lines.push(
          `Catalog:  ${res.restore.tableCounts.apps ?? 0} app(s), ${res.restore.tableCounts.releases ?? 0} release(s), ${res.restore.tableCounts.app_assets ?? 0} asset(s)`,
          "Mode:     catalog-only (client_releases, store_settings, and analytics preserved)",
          'Next:     Run "tshop publish" to compile and sign pointer.json / catalog.json.',
        );
      } else {
        lines.push(
          `Catalog:  ${res.restore.tableCounts.apps ?? 0} app(s), ${res.restore.tableCounts.releases ?? 0} release(s), ${res.restore.tableCounts.app_assets ?? 0} asset(s), ${res.restore.tableCounts.completions ?? 0} completion row(s)`,
          `Settings: ${res.restore.settingsRestored ? "restored" : "preserved (pass --include-settings to overwrite)"}`,
          `Client:   ${res.restore.currentClientSynced ? "client/current.json synced" : "no current client release"}`,
          'Next:     Run "tshop publish" to compile and sign pointer.json / catalog.json.',
        );
      }
    }
    return lines;
  });
}

async function planDumpBlobs(
  blobs: ReadonlyArray<DumpBlobEntry>,
  outDir: string,
  fromDir: string | null,
  outPrevShas: ReadonlyMap<string, string>,
  fromPrevShas: ReadonlyMap<string, string>,
  verify: boolean,
): Promise<Array<PlannedDumpBlob>> {
  const plan: Array<PlannedDumpBlob> = [];

  for (const entry of blobs) {
    if (!isValidDumpBlobKey(entry.kind, entry.r2Key)) {
      throw new Error(
        `Server returned invalid ${entry.kind} blob key "${entry.r2Key}".`,
      );
    }
    const localPath = dumpBlobLocalPath(entry.kind, entry.r2Key);
    const destPath = resolveSafePath(outDir, localPath);

    if (!entry.exists || entry.sizeBytes === null) {
      plan.push({
        entry,
        localPath,
        destPath,
        action: "missing",
        prevPath: null,
        resolvedSha256: entry.sha256,
      });
      continue;
    }

    const outMatch = await checkLocalBlobMatch(
      destPath,
      entry.sizeBytes,
      entry.sha256 ?? outPrevShas.get(localPath) ?? null,
      verify,
    );
    if (outMatch.matches) {
      plan.push({
        entry,
        localPath,
        destPath,
        action: "reuse-in-place",
        prevPath: null,
        resolvedSha256: outMatch.sha256,
      });
      continue;
    }

    if (fromDir !== null) {
      const prevPath = resolveSafePath(fromDir, localPath);
      const fromMatch = await checkLocalBlobMatch(
        prevPath,
        entry.sizeBytes,
        entry.sha256 ?? fromPrevShas.get(localPath) ?? null,
        verify,
      );
      if (fromMatch.matches) {
        plan.push({
          entry,
          localPath,
          destPath,
          action: "reuse-from-prev",
          prevPath,
          resolvedSha256: fromMatch.sha256,
        });
        continue;
      }
    }

    plan.push({
      entry,
      localPath,
      destPath,
      action: "download",
      prevPath: null,
      resolvedSha256: entry.sha256,
    });
  }

  return plan;
}

async function checkLocalBlobMatch(
  filePath: string,
  expectedSize: number,
  expectedSha256: string | null,
  verify: boolean,
): Promise<{ matches: boolean; sha256: string | null }> {
  const actualSize = await readRegularFileSize(filePath);
  if (actualSize === null || actualSize !== expectedSize) {
    return { matches: false, sha256: null };
  }

  if (!verify) {
    return { matches: true, sha256: expectedSha256 };
  }

  const actualSha = await computeFileSha256(filePath);
  if (expectedSha256 !== null && actualSha !== expectedSha256.toLowerCase()) {
    return { matches: false, sha256: null };
  }
  return { matches: true, sha256: actualSha };
}

async function downloadBlobToFile(
  client: AdminClient,
  entry: DumpBlobEntry,
  destPath: string,
): Promise<{ sha256: string; sizeBytes: number }> {
  await mkdir(dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp-${randomBytes(6).toString("hex")}`;

  const response = await fetchBlobResponse(client, entry);
  const hash = createHash("sha256");
  let bytesWritten = 0;

  try {
    if (response.body === null) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      hash.update(bytes);
      bytesWritten = bytes.byteLength;
      await writeFile(tmpPath, bytes);
    } else {
      const writer = createWriteStream(tmpPath);
      const reader = response.body.getReader();
      try {
        while (true) {
          const readResult = await reader.read();
          if (readResult.done) {
            break;
          }
          const rawChunk: unknown = readResult.value;
          if (!ArrayBuffer.isView(rawChunk)) {
            throw new Error(
              `Unexpected non-binary chunk while downloading "${entry.r2Key}".`,
            );
          }
          const chunk = new Uint8Array(
            rawChunk.buffer,
            rawChunk.byteOffset,
            rawChunk.byteLength,
          );
          hash.update(chunk);
          bytesWritten += chunk.byteLength;
          await writeStreamChunk(writer, chunk);
        }
      } finally {
        reader.releaseLock();
      }
      await endWriteStream(writer);
    }

    const actualSha = hash.digest("hex");
    if (entry.sizeBytes !== null && bytesWritten !== entry.sizeBytes) {
      throw new Error(
        `Downloaded blob "${entry.r2Key}" size mismatch: expected ${entry.sizeBytes} bytes, received ${bytesWritten} bytes.`,
      );
    }
    if (entry.sha256 !== null && actualSha !== entry.sha256.toLowerCase()) {
      throw new Error(
        `Downloaded blob "${entry.r2Key}" SHA-256 mismatch: expected ${entry.sha256}, computed ${actualSha}.`,
      );
    }

    await rename(tmpPath, destPath);
    return { sha256: actualSha, sizeBytes: bytesWritten };
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function fetchBlobResponse(
  client: AdminClient,
  entry: DumpBlobEntry,
): Promise<Response> {
  switch (entry.kind) {
    case "apk": {
      const sha256 = entry.sha256 ?? entry.r2Key.slice(0, 64);
      return client.downloadDumpApkResponse(sha256);
    }
    case "art":
    case "raw":
      return client.downloadDumpAssetResponse(entry.r2Key);
    default:
      return assertNever(entry.kind);
  }
}

async function checkTargetBlobsInChunks(
  client: AdminClient,
  blobs: ReadonlyArray<LocalRestoreBlob>,
): Promise<Map<string, RestoreBlobCheckResult>> {
  const results = new Map<string, RestoreBlobCheckResult>();
  for (let i = 0; i < blobs.length; i += CHECK_BLOBS_CHUNK_SIZE) {
    const chunk = blobs.slice(i, i + CHECK_BLOBS_CHUNK_SIZE);
    const specs: Array<RestoreBlobCheckSpec> = chunk.map((item) => ({
      kind: item.entry.kind,
      r2Key: item.entry.r2Key,
      expectedSizeBytes: item.sizeBytes,
    }));
    const response = await client.checkRestoreBlobs({ blobs: specs });
    for (const result of response.results) {
      results.set(`${result.kind}:${result.r2Key}`, result);
    }
  }
  return results;
}

async function uploadRestoreBlob(
  client: AdminClient,
  item: LocalRestoreBlob,
): Promise<void> {
  switch (item.entry.kind) {
    case "apk": {
      const sha256 = (
        item.entry.sha256 ?? item.entry.r2Key.slice(0, 64)
      ).toLowerCase();
      if (!isValidSha256(sha256)) {
        throw new Error(`Invalid APK sha256 for "${item.entry.r2Key}".`);
      }
      await uploadApkFile(client, item.fullPath, sha256, item.sizeBytes);
      return;
    }
    case "art":
    case "raw": {
      const bytes = new Uint8Array(await readFile(item.fullPath));
      const contentType =
        item.entry.contentType ?? inferContentType(item.entry.r2Key);
      await client.uploadAssetBytes(item.entry.r2Key, bytes, contentType);
      return;
    }
    default:
      assertNever(item.entry.kind);
  }
}

async function readAndValidateManifest(
  dumpDir: string,
): Promise<CatalogDumpManifest> {
  const manifestPath = join(dumpDir, MANIFEST_FILENAME);
  let rawText: string;
  try {
    rawText = await readFile(manifestPath, "utf8");
  } catch {
    throw new Error(
      `Could not read "${manifestPath}". Make sure "${dumpDir}" is a valid tShop dump directory.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Invalid JSON in "${manifestPath}".`);
  }

  if (
    !isUnknownJsonObject(parsed) ||
    parsed.formatVersion !== DUMP_FORMAT_VERSION ||
    typeof parsed.dumpedAt !== "string" ||
    typeof parsed.sourceUrl !== "string" ||
    !isUnknownJsonObject(parsed.tableCounts) ||
    !Array.isArray(parsed.blobs)
  ) {
    throw new Error(
      `Invalid or unsupported dump manifest in "${manifestPath}".`,
    );
  }

  const blobs: Array<DumpBlobEntry> = [];
  for (let i = 0; i < parsed.blobs.length; i++) {
    const item = parsed.blobs[i];
    if (!isDumpBlobEntry(item)) {
      throw new Error(`Invalid blob entry at index ${i} in "${manifestPath}".`);
    }
    blobs.push(item);
  }

  const tableCounts: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed.tableCounts)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      tableCounts[key] = value;
    }
  }

  return {
    formatVersion: DUMP_FORMAT_VERSION,
    dumpedAt: parsed.dumpedAt,
    sourceUrl: parsed.sourceUrl,
    tableCounts,
    blobs,
  };
}

async function readTablesFile(
  filePath: string,
  expectedTables: ReadonlyArray<string>,
): Promise<ParsedDumpTablesFile> {
  let rawText: string;
  try {
    rawText = await readFile(filePath, "utf8");
  } catch {
    throw new Error(`Could not read dump file "${filePath}".`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Invalid JSON in "${filePath}".`);
  }

  if (!isUnknownJsonObject(parsed) || !isUnknownJsonObject(parsed.tables)) {
    throw new Error(`Expected "{ tables: { ... } }" object in "${filePath}".`);
  }

  const tables: Record<string, Array<JsonObject>> = {};
  for (const tableName of expectedTables) {
    const rawRows = parsed.tables[tableName];
    if (rawRows === undefined) {
      tables[tableName] = [];
      continue;
    }
    if (!Array.isArray(rawRows)) {
      throw new Error(
        `Expected array for tables.${tableName} in "${filePath}".`,
      );
    }
    const rows: Array<JsonObject> = [];
    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      if (!isUnknownJsonObject(row)) {
        throw new Error(
          `Expected row object at tables.${tableName}[${i}] in "${filePath}".`,
        );
      }
      rows.push(row);
    }
    tables[tableName] = rows;
  }

  return {
    dumpedAt: typeof parsed.dumpedAt === "string" ? parsed.dumpedAt : null,
    tables,
  };
}

async function loadManifestShaIndex(dir: string): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  try {
    const raw = await readFile(join(dir, MANIFEST_FILENAME), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isUnknownJsonObject(parsed) || !Array.isArray(parsed.blobs)) {
      return index;
    }
    for (const item of parsed.blobs) {
      if (
        isDumpBlobEntry(item) &&
        item.sha256 !== null &&
        isValidSha256(item.sha256.toLowerCase())
      ) {
        index.set(item.localPath, item.sha256.toLowerCase());
      }
    }
  } catch {
    // Missing or unreadable prior manifest is fine; fall back to stat checks.
  }
  return index;
}

async function findStaleBlobFiles(
  outDir: string,
  expectedLocalPaths: ReadonlySet<string>,
): Promise<Array<string>> {
  const blobsRoot = join(outDir, BLOBS_DIRNAME);
  const existingFiles = await walkFiles(blobsRoot);
  const stale: Array<string> = [];

  for (const fullPath of existingFiles) {
    const rel = relative(outDir, fullPath).split(sep).join("/");
    if (!expectedLocalPaths.has(rel)) {
      stale.push(fullPath);
    }
  }
  return stale.sort();
}

async function walkFiles(dir: string): Promise<Array<string>> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: Array<string> = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

async function removeEmptyDirs(dir: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }

  let hasRemaining = false;
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      const removed = await removeEmptyDirs(fullPath);
      if (!removed) {
        hasRemaining = true;
      }
    } else {
      hasRemaining = true;
    }
  }

  if (!hasRemaining) {
    await rmdir(dir).catch(() => undefined);
    return true;
  }
  return false;
}

async function linkOrCopyFile(
  srcPath: string,
  destPath: string,
): Promise<void> {
  await mkdir(dirname(destPath), { recursive: true });
  await rm(destPath, { force: true });
  try {
    await link(srcPath, destPath);
    return;
  } catch {
    // Fall back to atomic copy when hardlinks are unsupported or cross-device.
  }

  const tmpPath = `${destPath}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await copyFile(srcPath, tmpPath);
    await rename(tmpPath, destPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function writeFileAtomic(
  targetPath: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(tmpPath, content, "utf8");
    await rename(tmpPath, targetPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readRegularFileSize(filePath: string): Promise<number | null> {
  try {
    const info = await stat(filePath);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("end", () => {
      resolvePromise(hash.digest("hex"));
    });
    stream.on("error", (error) => {
      rejectPromise(error);
    });
  });
}

function writeStreamChunk(
  writer: ReturnType<typeof createWriteStream>,
  chunk: Uint8Array,
): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const onError = (error: Error): void => {
      cleanup();
      rejectPromise(error);
    };
    const onDrain = (): void => {
      cleanup();
      resolvePromise();
    };
    const cleanup = (): void => {
      writer.off("error", onError);
      writer.off("drain", onDrain);
    };

    writer.once("error", onError);
    if (writer.write(chunk)) {
      cleanup();
      resolvePromise();
    } else {
      writer.once("drain", onDrain);
    }
  });
}

function endWriteStream(
  writer: ReturnType<typeof createWriteStream>,
): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    writer.once("error", rejectPromise);
    writer.once("finish", () => resolvePromise());
    writer.end();
  });
}

async function runWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<Array<R>> {
  const results: Array<R> = [];
  if (items.length === 0) {
    return results;
  }
  results.length = items.length;
  let nextIndex = 0;

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex;
        nextIndex++;
        if (index >= items.length) {
          return;
        }
        results[index] = await worker(items[index]);
      }
    }),
  );

  return results;
}

function resolveSafePath(rootDir: string, relativePath: string): string {
  const resolvedRoot = resolve(rootDir);
  const resolvedTarget = resolve(resolvedRoot, relativePath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(`${resolvedRoot}${sep}`)
  ) {
    throw new Error(
      `Refusing to access path outside dump directory: "${relativePath}".`,
    );
  }
  return resolvedTarget;
}

function parseConcurrency(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_CONCURRENCY;
  }
  const value = parsePositiveIntegerValue(raw, "--concurrency");
  if (value > MAX_CONCURRENCY) {
    throw new CliUsageError(
      `--concurrency must be between 1 and ${MAX_CONCURRENCY} (received ${value}).`,
    );
  }
  return value;
}

function buildTableCounts(
  catalogTables: Record<DumpCatalogTableName, Array<JsonObject>>,
  analyticsTables: Record<DumpAnalyticsTableName, Array<JsonObject>>,
): Record<DumpCatalogTableName | DumpAnalyticsTableName, number> {
  return {
    categories: catalogTables.categories.length,
    apps: catalogTables.apps.length,
    app_certs: catalogTables.app_certs.length,
    capability_tags: catalogTables.capability_tags.length,
    releases: catalogTables.releases.length,
    release_variants: catalogTables.release_variants.length,
    app_assets: catalogTables.app_assets.length,
    client_releases: catalogTables.client_releases.length,
    store_settings: catalogTables.store_settings.length,
    completions: analyticsTables.completions.length,
    install_failures: analyticsTables.install_failures.length,
  };
}

function pickTypedTables<K extends string>(
  source: Record<string, Array<JsonObject>>,
  keys: ReadonlyArray<K>,
): Partial<Record<K, Array<JsonObject>>> {
  const result: Partial<Record<K, Array<JsonObject>>> = {};
  for (const key of keys) {
    result[key] = source[key] ?? [];
  }
  return result;
}

function collectReleaseVariantApkKeys(
  releaseVariants: ReadonlyArray<JsonObject>,
): Set<string> {
  const keys = new Set<string>();
  for (const row of releaseVariants) {
    if (Number(row.r2_present) !== 1) {
      continue;
    }
    if (typeof row.sha256 !== "string") {
      continue;
    }
    const sha = row.sha256.trim().toLowerCase();
    if (isValidSha256(sha)) {
      keys.add(`${sha}.apk`);
    }
  }
  return keys;
}

function isDumpBlobKind(value: unknown): value is DumpBlobKind {
  return value === "apk" || value === "art" || value === "raw";
}

function isDumpBlobEntry(value: unknown): value is DumpBlobEntry {
  return (
    isUnknownJsonObject(value) &&
    isDumpBlobKind(value.kind) &&
    typeof value.r2Key === "string" &&
    typeof value.localPath === "string" &&
    (typeof value.sha256 === "string" || value.sha256 === null) &&
    (typeof value.sizeBytes === "number" || value.sizeBytes === null) &&
    typeof value.exists === "boolean" &&
    (typeof value.contentType === "string" || value.contentType === null)
  );
}

function inferContentType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "application/octet-stream";
}

function logProgress(ctx: CliContext, message: string): void {
  if (!ctx.output.json) {
    ctx.output.stderr(message);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
