import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEV_KEY_ID,
  DEV_PRIVATE_SEED_BASE64,
  assertPublishInvariants,
  buildSignedArtifacts,
  buildStatsArtifacts,
  checkPublishInvariants,
  compileCatalogFromBundle,
} from "@tshop/shared";
import type {
  AdminClient,
  Catalog,
  InvariantId,
  InvariantViolation,
  JsonObject,
  JsonValue,
  Pointer,
  PublishAnomalyAlertInput,
  PublishBackupSnapshot,
  PublishBundle,
  PublishHistoryRecord,
  PublishReceiptResponse,
  VerifyApkResult,
} from "@tshop/shared";
import { CliUsageError, parseCommandArgs } from "../args";
import type { CliContext, CommandRunner } from "../args";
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

const ALL_INVARIANT_CHECKS: ReadonlyArray<{ id: InvariantId; label: string }> =
  [
    { id: "catalog_schema", label: "Catalog schema & categories" },
    { id: "apk_existence", label: "Referenced APKs exist in R2" },
    { id: "entry_count_drop", label: "Entry count drop guard" },
    { id: "monotonic_generated_at", label: "Monotonic generatedAt timestamp" },
    { id: "capability_tags", label: "Capability tag definitions" },
    { id: "entry_completeness", label: "Published entry completeness" },
  ];

export type PublishTarget = "pages" | "admin-r2";

export type PublishProgressStep =
  | "bundle"
  | "compile"
  | "verify_apks"
  | "invariants"
  | "stats"
  | "signing"
  | "stage"
  | "deploy"
  | "backup"
  | "receipt";

export interface PublishProgressEvent {
  step: PublishProgressStep;
  message: string;
  detail?: JsonObject;
}

export interface SerializedBackupSnapshot {
  catalogJson: string;
  analyticsJson: string;
  catalogSql: string;
  analyticsSql: string;
}

export interface PreflightInvariantCheck {
  id: InvariantId;
  label: string;
  ok: boolean;
  violations: Array<InvariantViolation>;
}

export interface PreflightShelfEntry {
  packageName: string;
  slug: string;
  name: string;
  rehostMode: "rehost" | "landing";
  editorialPin: number | null;
  seedRank: number;
  popularityScore: number;
  finalRank: number;
  iconUrl: string | null;
  backdropColors: Array<string>;
  backdropAngle: number;
  iconScale: number;
}

export interface PreflightShelfPreview {
  categoryId: string;
  categoryName: string;
  sortOrder: number;
  entries: Array<PreflightShelfEntry>;
}

export interface PublishPreflightResult {
  generatedAt: string;
  ok: boolean;
  invariants: Array<PreflightInvariantCheck>;
  violations: Array<InvariantViolation>;
  entryCount: number;
  previousEntryCount: number | null;
  entryDelta: number | null;
  previousPublish: PublishHistoryRecord | null;
  verifiedApkCount: number;
  missingApkCount: number;
  verifiedApks: Array<VerifyApkResult>;
  degradeMode: "normal" | "degrade";
  activeApkBaseUrl: string;
  anomalyCount: number;
  anomalies: Array<PublishAnomalyAlertInput>;
  shelves: Array<PreflightShelfPreview>;
  catalog: Catalog;
}

export interface PublishWorkflowOptions {
  client: AdminClient;
  targetUrl: string;
  target?: PublishTarget;
  pagesProject?: string;
  keyId?: string;
  keyFile?: string;
  op?: boolean;
  opRef?: string;
  opItem?: string;
  opVault?: string;
  opAccount?: string;
  allowEntryDrop?: boolean;
  allowDevKey?: boolean;
  includeBackup?: boolean;
  dryRun?: boolean;
  outDir?: string;
  generatedAt?: string;
  jobId?: string;
  trigger?: "cli" | "job" | "admin";
  cwd: string;
  env: Record<string, string | undefined>;
  runCommand: CommandRunner;
  now?: () => Date;
  onProgress?: (event: PublishProgressEvent) => void;
}

export interface PublishWorkflowResult {
  dryRun: boolean;
  target: PublishTarget;
  trigger: string;
  keyId: string;
  generatedAt: string;
  entryCount: number;
  catalogSha256: string;
  catalogSize: number;
  verifiedApkCount: number;
  syncedArtFiles: number;
  anomalyCount: number;
  outDir: string | null;
  pointer: Pointer;
  pagesDeploymentId: string | null;
  uploadedR2Keys: Array<string>;
  backupKeys: Array<string>;
  receipt: PublishReceiptResponse | null;
}

interface ResolvedSigningKey {
  keyId: string;
  privateSeedBase64: string;
  isDevKey: boolean;
}

export async function preflightCatalog(
  client: AdminClient,
  options: {
    allowEntryDrop?: boolean;
    generatedAt?: string;
    now?: () => Date;
  } = {},
): Promise<PublishPreflightResult> {
  const generatedAt = options.generatedAt
    ? validateGeneratedAt(options.generatedAt)
    : (options.now?.() ?? new Date()).toISOString();

  const bundle = await client.fetchPublishBundle({ includeBackup: false });
  const compiled = compileCatalogFromBundle(bundle, { generatedAt });

  const verifiedApks =
    compiled.referencedApks.length === 0
      ? []
      : (
          await client.verifyPublishApks({
            apks: compiled.referencedApks,
          })
        ).results;

  const invariantCheck = checkPublishInvariants({
    catalog: compiled.catalog,
    minClientVersionCode: compiled.minClientVersionCode,
    categoryDefinitions: bundle.categories,
    capabilityTagDefinitions: bundle.capabilityTags,
    verifiedApks,
    previousPublish: bundle.previousPublish,
    allowEntryDrop: options.allowEntryDrop ?? false,
  });

  const violationsByInvariant = new Map<
    InvariantId,
    Array<InvariantViolation>
  >();
  for (const violation of invariantCheck.violations) {
    const list = violationsByInvariant.get(violation.invariant) ?? [];
    list.push(violation);
    violationsByInvariant.set(violation.invariant, list);
  }

  const invariants: Array<PreflightInvariantCheck> = ALL_INVARIANT_CHECKS.map(
    (item) => {
      const violations = violationsByInvariant.get(item.id) ?? [];
      return {
        id: item.id,
        label: item.label,
        ok: violations.length === 0,
        violations,
      };
    },
  );

  const shelves = buildPreflightShelves(bundle, compiled);
  const previousEntryCount = bundle.previousPublish?.entryCount ?? null;
  const entryCount = compiled.catalog.entries.length;
  const anomalies = mapAnomalyInputs(compiled.ranking.anomalies);

  return {
    generatedAt: compiled.catalog.generatedAt,
    ok: invariantCheck.ok,
    invariants,
    violations: invariantCheck.violations,
    entryCount,
    previousEntryCount,
    entryDelta:
      previousEntryCount === null ? null : entryCount - previousEntryCount,
    previousPublish: bundle.previousPublish,
    verifiedApkCount: verifiedApks.length,
    missingApkCount: verifiedApks.filter((a) => !a.exists || !a.sizeMatches)
      .length,
    verifiedApks,
    degradeMode: bundle.settings.mode,
    activeApkBaseUrl: bundle.activeApkBaseUrl,
    anomalyCount: anomalies.length,
    anomalies,
    shelves,
    catalog: compiled.catalog,
  };
}

export async function runPublishWorkflow(
  options: PublishWorkflowOptions,
): Promise<PublishWorkflowResult> {
  const loopback = isLoopbackUrl(options.targetUrl);
  const target: PublishTarget =
    options.target ?? (loopback ? "admin-r2" : "pages");
  const allowEntryDrop = options.allowEntryDrop ?? false;
  const allowDevKey = options.allowDevKey ?? false;
  const includeBackup = options.includeBackup ?? false;
  const dryRun = options.dryRun ?? false;
  const explicitOutDir = options.outDir?.trim() || undefined;
  const jobId = options.jobId?.trim() || options.env.TSHOP_JOB_ID?.trim();
  const trigger = options.trigger ?? (jobId ? "job" : "cli");
  const generatedAt = options.generatedAt
    ? validateGeneratedAt(options.generatedAt)
    : (options.now?.() ?? new Date()).toISOString();

  // 1. Fetch read-only publish bundle from Admin Worker.
  options.onProgress?.({
    step: "bundle",
    message: "Fetching publish bundle from Admin API…",
  });
  const bundle = await options.client.fetchPublishBundle({ includeBackup });

  // 2. Compile catalog with EWMA ranking & anomaly warnings.
  options.onProgress?.({
    step: "compile",
    message: `Compiling catalog for ${bundle.apps.length} app(s)…`,
  });
  const compiled = compileCatalogFromBundle(bundle, { generatedAt });

  // 3. Batch-verify every referenced APK exists in tshop-apks R2 with matching size.
  options.onProgress?.({
    step: "verify_apks",
    message: `Verifying ${compiled.referencedApks.length} referenced APK(s) in R2…`,
  });
  const verifiedApks =
    compiled.referencedApks.length === 0
      ? []
      : (
          await options.client.verifyPublishApks({
            apks: compiled.referencedApks,
          })
        ).results;

  // 4. Enforce all 6 hard publish invariants BEFORE prompting for signing key.
  options.onProgress?.({
    step: "invariants",
    message: "Checking all 6 hard publish invariants…",
  });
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
  options.onProgress?.({
    step: "stats",
    message: "Generating public stats artifacts…",
  });
  const stats = buildStatsArtifacts({
    catalog: compiled.catalog,
    releases: bundle.releases,
    variants: bundle.variants,
    completions: bundle.completions,
  });

  // 6. Resolve signing key just-in-time (never cached in RAM) & Ed25519-sign pointer.json.
  const willUseOp = willResolveViaOp({
    keyFileFlag: options.keyFile,
    opFlag: options.op,
    opRefFlag: options.opRef,
    opItemFlag: options.opItem,
    opVaultFlag: options.opVault,
    env: options.env,
  });
  options.onProgress?.({
    step: "signing",
    message: willUseOp
      ? "Waiting for 1Password approval…"
      : "Signing pointer.json with Ed25519 key…",
  });
  const signingKey = await resolveSigningKey({
    keyIdFlag: options.keyId,
    keyFileFlag: options.keyFile,
    opFlag: options.op,
    opRefFlag: options.opRef,
    opItemFlag: options.opItem,
    opVaultFlag: options.opVault,
    opAccountFlag: options.opAccount,
    env: options.env,
    isLoopback: loopback,
    allowDevKey,
    targetUrl: options.targetUrl,
    runCommand: options.runCommand,
  });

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
      options.onProgress?.({
        step: "stage",
        message: `Staging static catalog and ${compiled.referencedArtFiles.length} artwork file(s)…`,
      });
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
        options.client,
      );
    }

    // 8. Stop cleanly on --dry-run.
    if (dryRun) {
      return {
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
        pagesDeploymentId: null,
        uploadedR2Keys: [],
        backupKeys: [],
        receipt: null,
      };
    }

    // 9. Deliver artifacts according to target.
    let pagesDeploymentId: string | null = null;
    let uploadedR2Keys: Array<string> = [];

    switch (target) {
      case "pages": {
        const pagesProject =
          options.pagesProject?.trim() ||
          options.env.TSHOP_PAGES_PROJECT?.trim() ||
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

        options.onProgress?.({
          step: "deploy",
          message: `Deploying static catalog to Cloudflare Pages (${pagesProject})…`,
        });
        const deployResult = await options.runCommand(
          [
            "wrangler",
            "pages",
            "deploy",
            stageDir,
            "--project-name",
            pagesProject,
          ],
          { cwd: options.cwd, env: options.env },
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
        options.onProgress?.({
          step: "deploy",
          message: "Uploading signed catalog artifacts to Admin R2…",
        });
        const catalogJson = new TextDecoder("utf-8").decode(
          signed.catalogBytes,
        );
        const r2Res = await options.client.uploadPublishR2Artifacts({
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
      options.onProgress?.({
        step: "backup",
        message: "Uploading canonical D1 JSON + SQL backup snapshot to R2…",
      });
      const backupDate = compiled.catalog.generatedAt.slice(0, 10);
      const serialized = serializeBackupSnapshot(bundle.backup);
      const backupRes = await options.client.uploadPublishBackup(backupDate, {
        date: backupDate,
        catalogJson: serialized.catalogJson,
        analyticsJson: serialized.analyticsJson,
        catalogSql: serialized.catalogSql,
        analyticsSql: serialized.analyticsSql,
      });
      backupKeys = backupRes.uploadedKeys;
    }

    // 11. Post publish receipt & anomaly alerts back to Admin Worker.
    options.onProgress?.({
      step: "receipt",
      message: "Recording publish receipt in D1…",
    });
    const anomalyInputs = mapAnomalyInputs(compiled.ranking.anomalies);

    const receipt = await options.client.postPublishReceipt({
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

    return {
      dryRun: false,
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
      pagesDeploymentId,
      uploadedR2Keys,
      backupKeys,
      receipt,
    };
  } finally {
    if (createdTempDir && stageDir) {
      await rm(stageDir, { recursive: true, force: true });
    }
  }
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
  const target = parsed.strings.target
    ? parsePublishTarget(parsed.strings.target)
    : undefined;
  const jobId = parsed.strings.job?.trim() || ctx.env.TSHOP_JOB_ID?.trim();
  const trigger =
    jobId || connection.authSource === "job-token" ? "job" : "cli";

  const client = await ctx.getClient();
  const result = await runPublishWorkflow({
    client,
    targetUrl: connection.url,
    target,
    pagesProject: parsed.strings["pages-project"]?.trim(),
    keyId: parsed.strings["key-id"]?.trim(),
    keyFile: parsed.strings["key-file"]?.trim(),
    op: parsed.booleans.op,
    opRef: parsed.strings["op-ref"]?.trim(),
    opItem: parsed.strings["op-item"]?.trim(),
    opVault: parsed.strings["op-vault"]?.trim(),
    opAccount: parsed.strings["op-account"]?.trim(),
    allowEntryDrop: parsed.booleans["allow-entry-drop"],
    allowDevKey: parsed.booleans["allow-dev-key"],
    includeBackup: parsed.booleans.backup,
    dryRun: parsed.booleans["dry-run"],
    outDir: parsed.strings["out-dir"]?.trim(),
    generatedAt: parsed.strings["generated-at"]?.trim(),
    jobId,
    trigger,
    cwd: ctx.cwd,
    env: ctx.env,
    runCommand: ctx.runCommand,
    now: ctx.now,
  });

  if (result.dryRun) {
    printResult(
      ctx.output,
      {
        dryRun: true,
        target: result.target,
        trigger: result.trigger,
        keyId: result.keyId,
        generatedAt: result.generatedAt,
        entryCount: result.entryCount,
        catalogSha256: result.catalogSha256,
        catalogSize: result.catalogSize,
        verifiedApkCount: result.verifiedApkCount,
        syncedArtFiles: result.syncedArtFiles,
        anomalyCount: result.anomalyCount,
        outDir: result.outDir,
        pointer: result.pointer,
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

  printResult(
    ctx.output,
    {
      dryRun: false,
      target: result.target,
      trigger: result.trigger,
      keyId: result.keyId,
      generatedAt: result.generatedAt,
      entryCount: result.entryCount,
      catalogSha256: result.catalogSha256,
      catalogSize: result.catalogSize,
      pagesDeploymentId: result.pagesDeploymentId,
      uploadedR2Keys: result.uploadedR2Keys,
      syncedArtFiles: result.syncedArtFiles,
      backupKeys: result.backupKeys,
      outDir: result.outDir,
      receipt: result.receipt,
    },
    (res) => {
      const lines = [
        `Published catalog ${res.catalogSha256.slice(0, 12)} (${res.entryCount} entries) via ${res.target}.`,
        `Publish history #${res.receipt?.publishHistory.id ?? 0} recorded (trigger: ${res.trigger}, keyId: ${res.keyId}).`,
      ];
      if (res.pagesDeploymentId) {
        lines.push(`Pages deployment: ${res.pagesDeploymentId}`);
      }
      if (res.backupKeys.length > 0) {
        lines.push(`Backup uploaded:  ${res.backupKeys.join(", ")}`);
      }
      if (res.receipt && res.receipt.alertsCreated > 0) {
        lines.push(`Anomaly alerts:   ${res.receipt.alertsCreated} created`);
      }
      return lines;
    },
  );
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

function buildPreflightShelves(
  bundle: PublishBundle,
  compiled: ReturnType<typeof compileCatalogFromBundle>,
): Array<PreflightShelfPreview> {
  const rankByPkg = new Map(
    compiled.ranking.rankedApps.map((app) => [app.packageName, app] as const),
  );
  const entryByPkg = new Map(
    compiled.catalog.entries.map(
      (entry) => [entry.packageName, entry] as const,
    ),
  );
  const sortOrderByCat = new Map(
    bundle.categories.map((cat) => [cat.id, cat.sort_order] as const),
  );

  return compiled.catalog.categories.map((frame) => {
    const entries: Array<PreflightShelfEntry> = [];
    for (const pkg of frame.entries) {
      const entry = entryByPkg.get(pkg);
      if (!entry) {
        continue;
      }
      const rankRow = rankByPkg.get(pkg);
      entries.push({
        packageName: entry.packageName,
        slug: entry.slug,
        name: entry.name.en,
        rehostMode: entry.rehostMode,
        editorialPin: rankRow?.editorialPin ?? null,
        seedRank: rankRow?.seedRank ?? 100,
        popularityScore: rankRow?.ewmaScore ?? 0,
        finalRank: entry.rank,
        iconUrl: entry.tile.iconUrl,
        backdropColors: [...entry.tile.backdropColors],
        backdropAngle: entry.tile.backdropAngle,
        iconScale: entry.tile.iconScale,
      });
    }
    return {
      categoryId: frame.id,
      categoryName: frame.name.en,
      sortOrder: sortOrderByCat.get(frame.id) ?? 0,
      entries,
    };
  });
}

function mapAnomalyInputs(
  anomalies: ReturnType<
    typeof compileCatalogFromBundle
  >["ranking"]["anomalies"],
): Array<PublishAnomalyAlertInput> {
  return anomalies.map((item) => ({
    packageName: item.packageName,
    utcDay: item.utcDay,
    rawDemand: item.rawDemand,
    clampedDemand: item.clampedDemand,
    ceiling: item.ceiling,
    trailingMedian: item.trailingMedian,
    rawInstalls: item.rawInstalls,
    rawUpdates: item.rawUpdates,
  }));
}

function willResolveViaOp(options: {
  keyFileFlag?: string;
  opFlag?: boolean;
  opRefFlag?: string;
  opItemFlag?: string;
  opVaultFlag?: string;
  env: Record<string, string | undefined>;
}): boolean {
  if (options.keyFileFlag) {
    return false;
  }
  if (
    options.opRefFlag ||
    options.env.TSHOP_OP_KEY_REF?.trim() ||
    options.opItemFlag ||
    options.env.TSHOP_OP_KEY_ITEM?.trim()
  ) {
    return true;
  }
  const envKey = options.env.TSHOP_SIGNING_PRIVATE_KEY?.trim();
  if (envKey) {
    return isOpReference(envKey);
  }
  return Boolean(
    options.opFlag || options.opVaultFlag || options.env.TSHOP_OP_VAULT?.trim(),
  );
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
