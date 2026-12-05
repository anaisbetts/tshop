import type {
  AddCertRequest,
  AdminClient,
  CreateReleaseRequest,
  CreateReleaseVariantInput,
  Localized,
} from "@tshop/shared";
import { discoverAndroidBuildTools } from "../apk/tools";
import { uploadApkFile } from "../apk/upload";
import type { UploadedApkResult } from "../apk/upload";
import {
  inspectApkFile,
  sanitizeLocalizedChangelog,
  validateReleaseApks,
} from "../apk/validate";
import type { ApkCandidateInput } from "../apk/validate";
import {
  CliUsageError,
  parseCommandArgs,
  parseLocalizedArrayInput,
  parseLocalizedInput,
  parsePositiveIntegerValue,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatBytes, formatTable, printResult } from "../output";
import type { PreparedClientApk } from "./ops";

export async function handleReleases(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps releases"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleReleasesList(ctx, rest);
      return;
    case "add":
      await handleReleasesAdd(ctx, rest);
      return;
    case "promote":
      await handleReleasesPromote(ctx, rest);
      return;
    case "reject":
      await handleReleasesReject(ctx, rest);
      return;
    case "rollback":
      await handleReleasesRollback(ctx, rest);
      return;
    case "delete":
      await handleReleasesDelete(ctx, rest);
      return;
    case "inspect":
      await handleApkInspect(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown releases subcommand "${subcommand}". Run "tshop apps releases --help" for usage.`,
      );
  }
}

export async function prepareClientApkForUpload(
  ctx: CliContext,
  client: AdminClient,
  apkPath: string,
): Promise<PreparedClientApk> {
  const tools = await discoverAndroidBuildTools(ctx.env, ctx.runCommand);
  const inspected = await inspectApkFile(apkPath, tools, ctx.runCommand);

  if (!inspected.zip.hasResourcesArsc || !inspected.zip.hasAndroidManifest) {
    throw new Error(
      `Client APK "${apkPath}" is missing resources.arsc or AndroidManifest.xml.`,
    );
  }
  if (inspected.zip.nestedApks.length > 0) {
    throw new Error(
      `Client APK "${apkPath}" contains nested APKs and cannot be used as a client release.`,
    );
  }
  if (inspected.badging.versionCode === null) {
    throw new Error(
      `Client APK "${apkPath}" is missing an integer versionCode.`,
    );
  }
  if (!inspected.signature.verified) {
    throw new Error(`Client APK "${apkPath}" failed apksigner verification.`);
  }
  const hasV2Plus =
    inspected.signature.schemes.v2 ||
    inspected.signature.schemes.v3 ||
    inspected.signature.schemes.v3_1;
  if (!hasV2Plus) {
    throw new Error(
      `Client APK "${apkPath}" must be signed with APK Signature Scheme v2 or newer.`,
    );
  }
  if (
    inspected.manifest.debuggable ||
    inspected.manifest.testOnly ||
    inspected.manifest.usesCleartextTraffic
  ) {
    throw new Error(
      `Client APK "${apkPath}" failed manifest lint (debuggable/testOnly/usesCleartextTraffic must be false).`,
    );
  }

  await uploadApkFile(client, apkPath, inspected.sha256, inspected.sizeBytes);

  return {
    versionCode: inspected.badging.versionCode,
    versionName: inspected.badging.versionName,
    sha256: inspected.sha256,
    sizeBytes: inspected.sizeBytes,
    minSdk: inspected.badging.minSdk ?? 24,
  };
}

async function handleReleasesList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const response = await client.listReleases(packageName);

  printResult(ctx.output, response, (res) => {
    if (res.releases.length === 0) {
      return `No releases found for ${packageName}.`;
    }
    return formatTable(
      ["ID", "STATE", "VERSION CODE", "VERSION NAME", "VARIANTS", "RELEASED"],
      res.releases.map((rel) => [
        String(rel.id),
        rel.state,
        rel.versionCode === null ? "-" : String(rel.versionCode),
        rel.versionName,
        String(rel.variants.length),
        rel.releasedAt,
      ]),
    );
  });
}

async function handleReleasesAdd(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    landing: { type: "boolean" },
    apk: { type: "string[]" },
    "upstream-url": { type: "string[]" },
    "variant-label": { type: "string[]" },
    "variant-note": { type: "string[]" },
    "user-choice": { type: "boolean" },
    "version-code": { type: "string" },
    "version-name": { type: "string" },
    "released-at": { type: "string" },
    changelog: { type: "string[]" },
    promote: { type: "boolean" },
    "override-quarantine": { type: "boolean" },
    "allow-add-cert": { type: "boolean" },
    "cert-label": { type: "string" },
    reason: { type: "string" },
  });

  const packageName = requirePositional(parsed, 0, "package");
  const releasedAt =
    parsed.strings["released-at"]?.trim() || ctx.now().toISOString();
  const rawChangelog =
    parsed.multi.changelog.length > 0
      ? parseLocalizedArrayInput(parsed.multi.changelog, "--changelog")
      : null;

  // Landing Page metadata-only release does NOT require Android build-tools.
  if (parsed.booleans.landing) {
    const versionName = requireStringFlag(parsed, "version-name");
    const versionCode = parsed.strings["version-code"]
      ? parsePositiveIntegerValue(
          parsed.strings["version-code"],
          "--version-code",
        )
      : null;
    const sanitizedChangelog = sanitizeLocalizedChangelog(rawChangelog);
    const client = await ctx.getClient();
    const request: CreateReleaseRequest = {
      versionCode,
      versionName,
      releasedAt,
      changelog: sanitizedChangelog,
      variantsAreUserChoice: false,
      validationReport: {
        outcome: "pass",
        mode: "landing_metadata_only",
        gates: [
          {
            gate: 11,
            name: "metadata_sanitization",
            status: "pass",
            message: "Sanitized landing release metadata.",
          },
        ],
      },
      promote: parsed.booleans.promote,
      reason: parsed.strings.reason,
      variants: [],
    };
    const response = await client.createRelease(packageName, request);
    printResult(
      ctx.output,
      response,
      (res) =>
        `Created landing release #${res.release.id} (${res.release.versionName}) [${res.release.state}] for ${packageName}.`,
    );
    return;
  }

  // Rehost APK release: strictly require aapt2 + apksigner >= 30 and != 33.x.
  const apkPaths = [...parsed.positionals.slice(1), ...parsed.multi.apk];
  if (apkPaths.length === 0) {
    throw new CliUsageError(
      "Provide at least one APK path (or pass --landing for a metadata-only landing release).",
    );
  }

  const upstreamUrls = parsed.multi["upstream-url"];
  if (upstreamUrls.length !== apkPaths.length) {
    throw new CliUsageError(
      `Expected ${apkPaths.length} --upstream-url flag(s) matching the ${apkPaths.length} APK file(s), got ${upstreamUrls.length}.`,
    );
  }

  const variantLabels = parsed.multi["variant-label"];
  if (variantLabels.length > 0 && variantLabels.length !== apkPaths.length) {
    throw new CliUsageError(
      `When provided, --variant-label count (${variantLabels.length}) must match APK count (${apkPaths.length}).`,
    );
  }
  const variantNotes = parsed.multi["variant-note"];
  if (variantNotes.length > 0 && variantNotes.length !== apkPaths.length) {
    throw new CliUsageError(
      `When provided, --variant-note count (${variantNotes.length}) must match APK count (${apkPaths.length}).`,
    );
  }

  if (
    parsed.booleans["override-quarantine"] &&
    !parsed.strings.reason?.trim()
  ) {
    throw new CliUsageError(
      "--override-quarantine requires --reason <text> for the audit log.",
    );
  }
  if (parsed.booleans["allow-add-cert"]) {
    if (!parsed.strings["cert-label"]?.trim()) {
      throw new CliUsageError(
        "--allow-add-cert requires --cert-label <label>.",
      );
    }
    if (!parsed.strings.reason?.trim()) {
      throw new CliUsageError(
        "--allow-add-cert requires --reason <text> for the audit log.",
      );
    }
  }

  const tools = await discoverAndroidBuildTools(ctx.env, ctx.runCommand);
  const client = await ctx.getClient();
  const appDetail = await client.getApp(packageName);

  const approvedRelease =
    appDetail.app.approvedReleaseId === null
      ? null
      : (appDetail.releases.find(
          (rel) => rel.id === appDetail.app.approvedReleaseId,
        ) ?? null);

  const candidates: Array<ApkCandidateInput> = apkPaths.map(
    (filePath, index) => {
      const label: Localized | null = variantLabels[index]
        ? parseLocalizedInput(variantLabels[index], "--variant-label")
        : null;
      const note: Localized | null = variantNotes[index]
        ? parseLocalizedInput(variantNotes[index], "--variant-note")
        : null;
      return {
        filePath,
        upstreamUrl: upstreamUrls[index],
        label,
        note,
      };
    },
  );

  const validation = await validateReleaseApks({
    packageName,
    candidates,
    activeCerts: appDetail.certs,
    approvedRelease,
    variantsAreUserChoice: parsed.booleans["user-choice"],
    allowAddCert: parsed.booleans["allow-add-cert"],
    changelog: rawChangelog,
    tools,
    runCommand: ctx.runCommand,
  });

  if (validation.outcome === "noop") {
    printResult(
      ctx.output,
      {
        noop: true,
        packageName,
        versionCode: validation.versionCode,
        versionName: validation.versionName,
        gates: validation.gates,
      },
      (res) =>
        `No-op: ${res.packageName} versionCode ${String(res.versionCode)} with identical APK sha256(s) is already approved.`,
    );
    return;
  }

  if (validation.outcome === "reject") {
    const failedSummary = validation.hardFailures.join("\n  - ");
    throw new Error(
      `APK validation rejected release for ${packageName}:\n  - ${failedSummary}`,
    );
  }

  const shouldUploadApks =
    validation.outcome === "pass" || parsed.booleans["override-quarantine"];

  const uploadedResults: Array<UploadedApkResult> = [];
  if (shouldUploadApks) {
    for (const variant of validation.variants) {
      const uploaded = await uploadApkFile(
        client,
        variant.filePath,
        variant.sha256,
        variant.sizeBytes,
      );
      uploadedResults.push(uploaded);
    }
  }

  let allowAddCert: AddCertRequest | undefined;
  if (
    parsed.booleans["allow-add-cert"] &&
    validation.untrustedCertFingerprints.length > 0
  ) {
    const certLabel = parsed.strings["cert-label"]?.trim();
    const certReason = parsed.strings.reason?.trim();
    if (!certLabel || !certReason) {
      throw new CliUsageError(
        "--allow-add-cert requires --cert-label <label> and --reason <text>.",
      );
    }
    allowAddCert = {
      sha256Fingerprint: validation.untrustedCertFingerprints[0],
      label: certLabel,
      reason: certReason,
    };
  }

  const variantInputs: Array<CreateReleaseVariantInput> =
    validation.variants.map((variant) => ({
      sha256: variant.sha256,
      sizeBytes: variant.sizeBytes,
      abis: variant.abis,
      minSdk: variant.minSdk,
      targetSdk: variant.targetSdk,
      label: variant.label,
      note: variant.note,
      upstreamUrl: variant.upstreamUrl,
    }));

  const isQuarantined =
    validation.outcome === "quarantine" &&
    !parsed.booleans["override-quarantine"];

  const createRequest: CreateReleaseRequest = {
    versionCode: validation.versionCode,
    versionName:
      parsed.strings["version-name"]?.trim() || validation.versionName,
    releasedAt,
    changelog: validation.sanitizedChangelog,
    variantsAreUserChoice: parsed.booleans["user-choice"],
    validationReport: validation.validationReport,
    quarantineReasons:
      validation.quarantineReasons.length > 0
        ? validation.quarantineReasons
        : null,
    state: isQuarantined ? "quarantined" : undefined,
    promote: isQuarantined ? false : parsed.booleans.promote,
    overrideQuarantine: parsed.booleans["override-quarantine"],
    reason: parsed.strings.reason,
    allowAddCert,
    variants: variantInputs,
  };

  const response = await client.createRelease(packageName, createRequest);

  printResult(
    ctx.output,
    {
      ...response,
      uploads: uploadedResults,
      validation: {
        outcome: validation.outcome,
        quarantineReasons: validation.quarantineReasons,
        gates: validation.gates,
      },
    },
    (res) => {
      const lines = [
        `Submitted release #${res.release.id} (${res.release.versionName}, code ${String(res.release.versionCode)}) [${res.release.state}] for ${packageName}.`,
      ];
      if (res.promoted) {
        lines.push("Release promoted to active approved release.");
      }
      if (res.addedCert) {
        lines.push(
          `Added signing cert #${res.addedCert.id} (${res.addedCert.label}).`,
        );
      }
      if (res.validation.quarantineReasons.length > 0 && isQuarantined) {
        lines.push(
          `Quarantined (APKs not uploaded): ${res.validation.quarantineReasons.join(", ")}`,
        );
      }
      return lines;
    },
  );
}

async function handleReleasesPromote(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "override-quarantine": { type: "boolean" },
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const releaseId = parsePositiveIntegerValue(
    requirePositional(parsed, 1, "release-id"),
    "release-id",
  );
  if (
    parsed.booleans["override-quarantine"] &&
    !parsed.strings.reason?.trim()
  ) {
    throw new CliUsageError("--override-quarantine requires --reason <text>.");
  }

  const client = await ctx.getClient();
  const response = await client.promoteRelease(packageName, releaseId, {
    overrideQuarantine: parsed.booleans["override-quarantine"],
    reason: parsed.strings.reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Promoted release #${res.release.id} (${res.release.versionName}) for ${packageName}.`,
  );
}

async function handleReleasesReject(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const releaseId = parsePositiveIntegerValue(
    requirePositional(parsed, 1, "release-id"),
    "release-id",
  );
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.rejectRelease(packageName, releaseId, {
    reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Rejected release #${res.release.id} (${res.release.versionName}) for ${packageName}.`,
  );
}

async function handleReleasesRollback(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.rollbackApp(packageName, { reason });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Rolled back ${packageName}: active release is now #${res.activeReleaseId} (reverted #${res.rolledBackReleaseId}).`,
  );
}

async function handleReleasesDelete(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const releaseId = parsePositiveIntegerValue(
    requirePositional(parsed, 1, "release-id"),
    "release-id",
  );

  const client = await ctx.getClient();
  const response = await client.deleteRelease(packageName, releaseId);

  printResult(
    ctx.output,
    response,
    (res) => `Deleted release #${res.releaseId} from ${packageName}.`,
  );
}

async function handleApkInspect(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const apkPath = requirePositional(parsed, 0, "file.apk");

  const tools = await discoverAndroidBuildTools(ctx.env, ctx.runCommand);
  const inspected = await inspectApkFile(apkPath, tools, ctx.runCommand);

  printResult(
    ctx.output,
    {
      filePath: inspected.filePath,
      sizeBytes: inspected.sizeBytes,
      sha256: inspected.sha256,
      packageName: inspected.badging.packageName,
      versionCode: inspected.badging.versionCode,
      versionName: inspected.badging.versionName,
      minSdk: inspected.badging.minSdk,
      targetSdk: inspected.badging.targetSdk,
      abis: inspected.abis,
      permissions: inspected.permissions,
      manifest: inspected.manifest,
      signature: {
        verified: inspected.signature.verified,
        schemes: inspected.signature.schemes,
        certFingerprints: inspected.signature.certFingerprints,
      },
      signingBlock: inspected.signingBlock,
      elfAlignment: inspected.elfAlignment,
      buildToolsMajor: tools.buildToolsMajor,
    },
    (res) => [
      `APK:          ${res.filePath}`,
      `Package:      ${res.packageName}`,
      `Version:      ${res.versionName} (code ${String(res.versionCode)})`,
      `Size:         ${formatBytes(res.sizeBytes)} (${res.sizeBytes} bytes)`,
      `SHA-256:      ${res.sha256}`,
      `SDK:          min=${String(res.minSdk)} target=${String(res.targetSdk)}`,
      `ABIs:         ${res.abis.length > 0 ? res.abis.join(", ") : "universal"}`,
      `Signature:    ${res.signature.verified ? "VERIFIED" : "FAILED"} (v2=${res.signature.schemes.v2}, v3=${res.signature.schemes.v3})`,
      `Cert SHA-256: ${res.signature.certFingerprints.join(", ") || "none"}`,
      `Signing Blk:  ${res.signingBlock.unknownBlockIds.length === 0 ? "clean" : `UNKNOWN IDs: ${res.signingBlock.flaggedBlockDescriptions.join(", ")}`}`,
      `ELF 16KB:     ${res.elfAlignment.status} (${res.elfAlignment.aligned16KbFiles}/${res.elfAlignment.totalSoFiles} .so aligned)`,
      `Build-tools:  v${res.buildToolsMajor}`,
    ],
  );
}
