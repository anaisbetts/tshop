import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEV_KEY_ID,
  DEV_PRIVATE_SEED_BASE64,
  assertPublishInvariants,
  buildSignedArtifacts,
  buildStatsArtifacts,
  compileCatalogFromBundle,
} from "@tshop/shared";
import type {
  JsonObject,
  JsonValue,
  PublishAnomalyAlertInput,
  PublishBackupSnapshot,
} from "@tshop/shared";
import { CliUsageError, parseCommandArgs } from "../args";
import type { CliContext, CommandRunner } from "../args";
import type { AdminClient } from "../client";
import { isLoopbackUrl } from "../config";
import { getHelpText } from "../help";
import {
  findOpSigningKeyForUrl,
  isOpReference,
  readOpSigningKeyByItem,
  readOpSigningKeyByReference,
} from "../op";
import { printResult } from "../output";
import { handleKeys } from "./keys";
import { handleHistory } from "./ops";

const PAGES_HEADERS_FILE = `/pointer.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60

/catalog/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=31536000, immutable

/art/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=31536000, immutable

/stats/stats.json
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300
`;

const PAGES_REDIRECTS_FILE = `/stats /stats/index.html 200
`;

const PAGES_DEPLOYMENT_ID_PATTERNS = [
  /https?:\/\/([a-z0-9-]+)\.[a-z0-9-]+\.pages\.dev\b/i,
  /deployment(?:\s+id)?[:\s]+([a-f0-9-]{8,64})/i,
];

export type PublishTarget = "pages" | "admin-r2";

export interface SerializedBackupSnapshot {
  catalogJson: string;
  analyticsJson: string;
  catalogSql: string;
  analyticsSql: string;
}

interface ResolvedSigningKey {
  keyId: string;
  privateSeedBase64: string;
  isDevKey: boolean;
}

export async function handlePublish(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [first, ...rest] = argv;
  if (first === "--help" || first === "-h") {
    ctx.output.stdout(getHelpText("publish"));
    return;
  }
  if (first === "history") {
    await handleHistory(ctx, rest);
    return;
  }
  if (first === "keys") {
    await handleKeys(ctx, rest);
    return;
  }

  const parsed = parseCommandArgs(argv, {
    job: { type: "string" },
    target: { type: "string" },
    "pages-project": { type: "string" },
    "key-id": { type: "string" },
    "key-file": { type: "string" },
    op: { type: "boolean" },
    "op-ref": { type: "string" },
    "op-item": { type: "string" },
    "op-vault": { type: "string" },
    "op-account": { type: "string" },
    "allow-entry-drop": { type: "boolean" },
    "allow-dev-key": { type: "boolean" },
    backup: { type: "boolean" },
    "dry-run": { type: "boolean" },
    "out-dir": { type: "string" },
    "generated-at": { type: "string" },
  });

  const connection = await ctx.getConnection();
  const loopback = isLoopbackUrl(connection.url);

  const target: PublishTarget = parsed.strings.target
    ? parsePublishTarget(parsed.strings.target)
    : loopback
      ? "admin-r2"
      : "pages";

  const allowEntryDrop = parsed.booleans["allow-entry-drop"];
  const allowDevKey = parsed.booleans["allow-dev-key"];
  const includeBackup = parsed.booleans.backup;
  const dryRun = parsed.booleans["dry-run"];
  const explicitOutDir = parsed.strings["out-dir"]?.trim();
  const jobId = parsed.strings.job?.trim() || ctx.env.TSHOP_JOB_ID?.trim();
  const trigger =
    jobId || connection.authSource === "job-token" ? "job" : "cli";

  const generatedAt = parsed.strings["generated-at"]?.trim()
    ? validateGeneratedAt(parsed.strings["generated-at"].trim())
    : ctx.now().toISOString();

  const signingKey = await resolveSigningKey({
    keyIdFlag: parsed.strings["key-id"]?.trim(),
    keyFileFlag: parsed.strings["key-file"]?.trim(),
    opFlag: parsed.booleans.op,
    opRefFlag: parsed.strings["op-ref"]?.trim(),
    opItemFlag: parsed.strings["op-item"]?.trim(),
    opVaultFlag: parsed.strings["op-vault"]?.trim(),
    opAccountFlag: parsed.strings["op-account"]?.trim(),
    env: ctx.env,
    isLoopback: loopback,
    allowDevKey,
    targetUrl: connection.url,
    runCommand: ctx.runCommand,
  });

  const client = await ctx.getClient();

  // 1. Fetch read-only publish bundle from Admin Worker.
  const bundle = await client.fetchPublishBundle({ includeBackup });

  // 2. Compile catalog with EWMA ranking & anomaly warnings.
  const compiled = compileCatalogFromBundle(bundle, { generatedAt });

  // 3. Batch-verify every referenced APK exists in tshop-apks R2 with matching size.
  const verifiedApks =
    compiled.referencedApks.length === 0
      ? []
      : (
          await client.verifyPublishApks({
            apks: compiled.referencedApks,
          })
        ).results;

  // 4. Enforce all 6 hard publish invariants.
  assertPublishInvariants({
    catalog: compiled.catalog,
    minClientVersionCode: compiled.minClientVersionCode,
    categoryDefinitions: bundle.categories,
    capabilityTagDefinitions: bundle.capabilityTags,
    verifiedApks,
    previousPublish: bundle.previousPublish,
    allowEntryDrop,
  });

  // 5. Generate static /stats/stats.json and /stats/index.html.
  const stats = buildStatsArtifacts({
    catalog: compiled.catalog,
    releases: bundle.releases,
    variants: bundle.variants,
    completions: bundle.completions,
  });

  // 6. Ed25519-sign pointer.json.
  const signed = buildSignedArtifacts(compiled.catalog, {
    keyId: signingKey.keyId,
    privateSeedBase64: signingKey.privateSeedBase64,
    minClientVersionCode: compiled.minClientVersionCode,
    statsUrl: compiled.statsUrl,
  });

  // 7. Stage static output directory if --out-dir or --target pages.
  let stageDir: string | null = null;
  let createdTempDir = false;
  let syncedArtFiles = 0;

  try {
    if (explicitOutDir || target === "pages") {
      if (explicitOutDir) {
        stageDir = explicitOutDir;
        await mkdir(stageDir, { recursive: true });
      } else {
        stageDir = await mkdtemp(join(tmpdir(), "tshop-publish-"));
        createdTempDir = true;
      }

      syncedArtFiles = await stageStaticDirectory(
        stageDir,
        signed.catalogSha256,
        signed.catalogBytes,
        signed.pointerJson,
        stats.statsJson,
        stats.statsHtml,
        compiled.referencedArtFiles,
        client,
      );
    }

    // 8. Stop cleanly on --dry-run.
    if (dryRun) {
      printResult(
        ctx.output,
        {
          dryRun: true,
          target,
          trigger,
          keyId: signingKey.keyId,
          generatedAt: compiled.catalog.generatedAt,
          entryCount: compiled.catalog.entries.length,
          catalogSha256: signed.catalogSha256,
          catalogSize: signed.catalogBytes.byteLength,
          verifiedApkCount: verifiedApks.length,
          syncedArtFiles,
          anomalyCount: compiled.ranking.anomalies.length,
          outDir: explicitOutDir ?? null,
          pointer: signed.pointer,
        },
        (res) => {
          const lines = [
            `Dry-run publish passed all 6 invariants (${res.entryCount} entries, ${res.verifiedApkCount} APKs verified).`,
            `Catalog SHA-256: ${res.catalogSha256} (${res.catalogSize} bytes)`,
            `Signed keyId:    ${res.keyId}`,
            `Target:          ${res.target}`,
          ];
          if (res.outDir) {
            lines.push(
              `Staged output:   ${res.outDir} (${res.syncedArtFiles} art file(s) synced)`,
            );
          }
          if (res.anomalyCount > 0) {
            lines.push(`Anomaly clamps:  ${res.anomalyCount}`);
          }
          return lines;
        },
      );
      return;
    }

    // 9. Deliver artifacts according to target.
    let pagesDeploymentId: string | null = null;
    let uploadedR2Keys: Array<string> = [];

    switch (target) {
      case "pages": {
        const pagesProject =
          parsed.strings["pages-project"]?.trim() ||
          ctx.env.TSHOP_PAGES_PROJECT?.trim() ||
          bundle.settings.pagesProject?.trim();
        if (!pagesProject) {
          throw new CliUsageError(
            "Missing Cloudflare Pages project name. Pass --pages-project <name>, set TSHOP_PAGES_PROJECT, or configure pagesProject in store settings.",
          );
        }
        if (!stageDir) {
          throw new Error(
            "Internal error: Pages staging directory not prepared.",
          );
        }

        const deployResult = await ctx.runCommand(
          [
            "wrangler",
            "pages",
            "deploy",
            stageDir,
            "--project-name",
            pagesProject,
          ],
          { cwd: ctx.cwd, env: ctx.env },
        );
        if (deployResult.exitCode !== 0) {
          throw new Error(
            `wrangler pages deploy failed (exit ${deployResult.exitCode}): ${deployResult.stderr || deployResult.stdout}`,
          );
        }
        pagesDeploymentId = parsePagesDeploymentId(
          `${deployResult.stdout}\n${deployResult.stderr}`,
        );
        break;
      }
      case "admin-r2": {
        const catalogJson = new TextDecoder("utf-8").decode(
          signed.catalogBytes,
        );
        const r2Res = await client.uploadPublishR2Artifacts({
          catalogSha256: signed.catalogSha256,
          catalogJson,
          pointerJson: signed.pointerJson,
          statsJson: stats.statsJson,
          statsHtml: stats.statsHtml,
        });
        uploadedR2Keys = r2Res.uploadedKeys;
        break;
      }
      default:
        assertNever(target);
    }

    // 10. Optional canonical JSON + SQL D1 backup upload.
    let backupKeys: Array<string> = [];
    if (includeBackup) {
      if (!bundle.backup) {
        throw new Error(
          "Admin Worker did not return a backup snapshot for --backup.",
        );
      }
      const backupDate = compiled.catalog.generatedAt.slice(0, 10);
      const serialized = serializeBackupSnapshot(bundle.backup);
      const backupRes = await client.uploadPublishBackup(backupDate, {
        date: backupDate,
        catalogJson: serialized.catalogJson,
        analyticsJson: serialized.analyticsJson,
        catalogSql: serialized.catalogSql,
        analyticsSql: serialized.analyticsSql,
      });
      backupKeys = backupRes.uploadedKeys;
    }

    // 11. Post publish receipt & anomaly alerts back to Admin Worker.
    const anomalyInputs: Array<PublishAnomalyAlertInput> =
      compiled.ranking.anomalies.map((item) => ({
        packageName: item.packageName,
        utcDay: item.utcDay,
        rawDemand: item.rawDemand,
        clampedDemand: item.clampedDemand,
        ceiling: item.ceiling,
        trailingMedian: item.trailingMedian,
        rawInstalls: item.rawInstalls,
        rawUpdates: item.rawUpdates,
      }));

    const receipt = await client.postPublishReceipt({
      generatedAt: compiled.catalog.generatedAt,
      schemaVersion: 1,
      minClientVersionCode: compiled.minClientVersionCode,
      keyId: signingKey.keyId,
      catalogSha256: signed.catalogSha256,
      pagesDeploymentId,
      apkBaseUrl: compiled.catalog.apkBaseUrl,
      entryCount: compiled.catalog.entries.length,
      trigger,
      anomalies: anomalyInputs.length > 0 ? anomalyInputs : undefined,
      jobId: jobId || undefined,
    });

    printResult(
      ctx.output,
      {
        dryRun: false,
        target,
        trigger,
        keyId: signingKey.keyId,
        generatedAt: compiled.catalog.generatedAt,
        entryCount: compiled.catalog.entries.length,
        catalogSha256: signed.catalogSha256,
        catalogSize: signed.catalogBytes.byteLength,
        pagesDeploymentId,
        uploadedR2Keys,
        syncedArtFiles,
        backupKeys,
        outDir: explicitOutDir ?? null,
        receipt,
      },
      (res) => {
        const lines = [
          `Published catalog ${res.catalogSha256.slice(0, 12)} (${res.entryCount} entries) via ${res.target}.`,
          `Publish history #${res.receipt.publishHistory.id} recorded (trigger: ${res.trigger}, keyId: ${res.keyId}).`,
        ];
        if (res.pagesDeploymentId) {
          lines.push(`Pages deployment: ${res.pagesDeploymentId}`);
        }
        if (res.backupKeys.length > 0) {
          lines.push(`Backup uploaded:  ${res.backupKeys.join(", ")}`);
        }
        if (res.receipt.alertsCreated > 0) {
          lines.push(`Anomaly alerts:   ${res.receipt.alertsCreated} created`);
        }
        return lines;
      },
    );
  } finally {
    if (createdTempDir && stageDir) {
      await rm(stageDir, { recursive: true, force: true });
    }
  }
}

export function serializeBackupSnapshot(
  snapshot: PublishBackupSnapshot,
): SerializedBackupSnapshot {
  const catalogJson = JSON.stringify(
    { exportedAt: snapshot.exportedAt, tables: snapshot.catalogTables },
    null,
    2,
  );
  const analyticsJson = JSON.stringify(
    { exportedAt: snapshot.exportedAt, tables: snapshot.analyticsTables },
    null,
    2,
  );
  const catalogSql = renderTablesSqlDump(
    "tshop-catalog",
    snapshot.exportedAt,
    snapshot.catalogTables,
  );
  const analyticsSql = renderTablesSqlDump(
    "tshop-analytics",
    snapshot.exportedAt,
    snapshot.analyticsTables,
  );
  return { catalogJson, analyticsJson, catalogSql, analyticsSql };
}

async function resolveSigningKey(options: {
  keyIdFlag?: string;
  keyFileFlag?: string;
  opFlag?: boolean;
  opRefFlag?: string;
  opItemFlag?: string;
  opVaultFlag?: string;
  opAccountFlag?: string;
  env: Record<string, string | undefined>;
  isLoopback: boolean;
  allowDevKey: boolean;
  targetUrl: string;
  runCommand: CommandRunner;
}): Promise<ResolvedSigningKey> {
  const opVault = options.opVaultFlag || options.env.TSHOP_OP_VAULT?.trim();
  const opAccount =
    options.opAccountFlag || options.env.TSHOP_OP_ACCOUNT?.trim();
  const opRef = options.opRefFlag || options.env.TSHOP_OP_KEY_REF?.trim();
  const opItem = options.opItemFlag || options.env.TSHOP_OP_KEY_ITEM?.trim();

  let keyId =
    options.keyIdFlag || options.env.TSHOP_SIGNING_KEY_ID?.trim() || undefined;
  let privateSeedBase64: string | undefined;

  if (options.keyFileFlag) {
    privateSeedBase64 = (await readFile(options.keyFileFlag, "utf8")).trim();
  } else if (opRef) {
    const resolved = await readOpSigningKeyByReference(
      opRef,
      { account: opAccount, needKeyId: !keyId },
      options.runCommand,
      options.env,
    );
    privateSeedBase64 = resolved.privateSeedBase64;
    keyId = keyId ?? resolved.keyId;
  } else if (opItem) {
    const resolved = await readOpSigningKeyByItem(
      opItem,
      { vault: opVault, account: opAccount },
      options.runCommand,
      options.env,
    );
    privateSeedBase64 = resolved.privateSeedBase64;
    keyId = keyId ?? resolved.keyId;
  } else if (options.env.TSHOP_SIGNING_PRIVATE_KEY?.trim()) {
    const envValue = options.env.TSHOP_SIGNING_PRIVATE_KEY.trim();
    if (isOpReference(envValue)) {
      const resolved = await readOpSigningKeyByReference(
        envValue,
        { account: opAccount, needKeyId: !keyId },
        options.runCommand,
        options.env,
      );
      privateSeedBase64 = resolved.privateSeedBase64;
      keyId = keyId ?? resolved.keyId;
    } else {
      privateSeedBase64 = envValue;
    }
  } else if (options.opFlag || opVault) {
    const resolved = await findOpSigningKeyForUrl(
      options.targetUrl,
      { vault: opVault, account: opAccount },
      options.runCommand,
      options.env,
    );
    privateSeedBase64 = resolved.privateSeedBase64;
    keyId = keyId ?? resolved.keyId;
  }

  if (!privateSeedBase64) {
    if (options.isLoopback || options.allowDevKey) {
      privateSeedBase64 = DEV_PRIVATE_SEED_BASE64;
      keyId = keyId ?? DEV_KEY_ID;
    } else {
      throw new Error(
        `Refusing to publish to non-localhost URL "${options.targetUrl}" without a signing key. ` +
          "Provide --op / --op-ref / --op-item (1Password CLI), TSHOP_SIGNING_KEY_ID + TSHOP_SIGNING_PRIVATE_KEY (or --key-id + --key-file), or pass --allow-dev-key explicitly.",
      );
    }
  }

  if (!keyId) {
    if (privateSeedBase64 === DEV_PRIVATE_SEED_BASE64) {
      keyId = DEV_KEY_ID;
    } else {
      throw new CliUsageError(
        "Missing signing key ID. Provide --key-id <id> or set TSHOP_SIGNING_KEY_ID.",
      );
    }
  }

  const isDevKey =
    privateSeedBase64 === DEV_PRIVATE_SEED_BASE64 || keyId === DEV_KEY_ID;

  if (isDevKey && !options.isLoopback && !options.allowDevKey) {
    throw new Error(
      `Refusing to sign with development key (${DEV_KEY_ID}) against non-localhost URL "${options.targetUrl}". ` +
        "Configure a production signing key or pass --allow-dev-key to override.",
    );
  }

  return {
    keyId,
    privateSeedBase64,
    isDevKey,
  };
}

async function stageStaticDirectory(
  stageDir: string,
  catalogSha256: string,
  catalogBytes: Uint8Array,
  pointerJson: string,
  statsJson: string,
  statsHtml: string,
  referencedArtFiles: ReadonlyArray<string>,
  client: AdminClient,
): Promise<number> {
  const catalogDir = join(stageDir, "catalog");
  const statsDir = join(stageDir, "stats");
  const artDir = join(stageDir, "art");

  await Promise.all([
    mkdir(catalogDir, { recursive: true }),
    mkdir(statsDir, { recursive: true }),
    mkdir(artDir, { recursive: true }),
  ]);

  await Promise.all([
    writeFile(join(stageDir, "pointer.json"), pointerJson, "utf8"),
    writeFile(join(catalogDir, `catalog-${catalogSha256}.json`), catalogBytes),
    writeFile(join(statsDir, "stats.json"), statsJson, "utf8"),
    writeFile(join(statsDir, "index.html"), statsHtml, "utf8"),
    writeFile(join(stageDir, "_headers"), PAGES_HEADERS_FILE, "utf8"),
    writeFile(join(stageDir, "_redirects"), PAGES_REDIRECTS_FILE, "utf8"),
  ]);

  for (const filename of referencedArtFiles) {
    const artBytes = await client.downloadArtFile(filename);
    await writeFile(join(artDir, filename), artBytes);
  }

  return referencedArtFiles.length;
}

function renderTablesSqlDump(
  dbName: string,
  exportedAt: string,
  tables: Record<string, Array<JsonObject>>,
): string {
  const lines: Array<string> = [
    `-- tShop canonical backup for ${dbName}`,
    `-- exported_at: ${exportedAt}`,
    "BEGIN TRANSACTION;",
  ];

  const tableNames = Object.keys(tables).sort();
  for (const tableName of tableNames) {
    const rows = tables[tableName];
    if (rows.length === 0) {
      continue;
    }
    const safeTable = quoteSqlIdentifier(tableName);
    for (const row of rows) {
      const columns = Object.keys(row).sort();
      if (columns.length === 0) {
        continue;
      }
      const colList = columns.map(quoteSqlIdentifier).join(", ");
      const valList = columns
        .map((col) => formatSqlLiteral(row[col]))
        .join(", ");
      lines.push(`INSERT INTO ${safeTable} (${colList}) VALUES (${valList});`);
    }
  }

  lines.push("COMMIT;");
  return `${lines.join("\n")}\n`;
}

function quoteSqlIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function formatSqlLiteral(value: JsonValue): string {
  if (value === null) {
    return "NULL";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (typeof value === "string") {
    return `'${value.replaceAll("'", "''")}'`;
  }
  const serialized = JSON.stringify(value);
  return `'${serialized.replaceAll("'", "''")}'`;
}

function parsePagesDeploymentId(output: string): string | null {
  for (const pattern of PAGES_DEPLOYMENT_ID_PATTERNS) {
    const match = pattern.exec(output);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function parsePublishTarget(value: string): PublishTarget {
  switch (value) {
    case "pages":
    case "admin-r2":
      return value;
    default:
      throw new CliUsageError(
        `Invalid publish target "${value}". Expected "pages" or "admin-r2".`,
      );
  }
}

function validateGeneratedAt(raw: string): string {
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) {
    throw new CliUsageError(`Invalid --generated-at ISO timestamp: "${raw}".`);
  }
  return new Date(parsed).toISOString();
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
