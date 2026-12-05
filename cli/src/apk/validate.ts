import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { inflateRawSync } from "node:zlib";
import { sha256Hex } from "@tshop/shared";
import type {
  AdminAppCert,
  AdminReleaseWithVariants,
  JsonObject,
  Localized,
} from "@tshop/shared";
import type { CommandRunner } from "../args";
import {
  runAapt2Badging,
  runAapt2ManifestXmlTree,
  runApksignerVerify,
} from "./tools";
import type {
  Aapt2BadgingInfo,
  AndroidBuildTools,
  ApksignerVerifyInfo,
  ManifestLintInfo,
} from "./tools";

export const MIN_TARGET_SDK = 24;
export const REQUIRED_ABI = "arm64-v8a";
export const MAX_CHANGELOG_BULLETS = 50;
export const MAX_CHANGELOG_BULLET_LENGTH = 500;

const ZIP_EOCD_SIGNATURE = 0x06_05_4b_50;
const ZIP_CD_SIGNATURE = 0x02_01_4b_50;
const ZIP_LOCAL_HEADER_SIGNATURE = 0x04_03_4b_50;
const ZIP_MAX_EOCD_SEARCH = 65_557;
const APK_SIG_BLOCK_MAGIC = "APK Sig Block 42";
const ELF_PAGE_16KB = 16_384;
const ELF_PT_LOAD = 1;

const REJECTED_CONTAINER_EXTENSIONS = new Set([".xapk", ".apks", ".apkm"]);

const KNOWN_APK_SIGNING_BLOCK_IDS = new Set<number>([
  0x71_09_87_1a, // APK Signature Scheme v2
  0xf0_53_68_c0, // APK Signature Scheme v3
  0x1b_93_ad_61, // APK Signature Scheme v3.1
  0x42_72_65_77, // Verity padding block
  0x77_65_72_42, // Zero padding block
  0x2b_09_18_9e, // Source stamp v1
  0x6d_ff_80_0d, // Source stamp v2
  // Google Play Dependency Metadata. Written by the Play publishing Gradle
  // plugin; it carries no signature or verification semantics, so it must not
  // quarantine an otherwise valid Play-built APK.
  0x50_4b_44_53,
]);

const KNOWN_BLOCKED_SIGNING_IDS: ReadonlyMap<number, string> = new Map([
  [0x21_46_44_4e, "Google Play Frosting"],
]);
const DANGEROUS_ANDROID_PERMISSIONS = new Set<string>([
  "android.permission.ACCEPT_HANDOVER",
  "android.permission.ACCESS_BACKGROUND_LOCATION",
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.ACTIVITY_RECOGNITION",
  "android.permission.ADD_VOICEMAIL",
  "android.permission.ANSWER_PHONE_CALLS",
  "android.permission.BLUETOOTH_ADVERTISE",
  "android.permission.BLUETOOTH_CONNECT",
  "android.permission.BLUETOOTH_SCAN",
  "android.permission.BODY_SENSORS",
  "android.permission.BODY_SENSORS_BACKGROUND",
  "android.permission.CALL_PHONE",
  "android.permission.CAMERA",
  "android.permission.GET_ACCOUNTS",
  "android.permission.MANAGE_EXTERNAL_STORAGE",
  "android.permission.NEARBY_WIFI_DEVICES",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.PROCESS_OUTGOING_CALLS",
  "android.permission.READ_CALENDAR",
  "android.permission.READ_CALL_LOG",
  "android.permission.READ_CONTACTS",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.READ_MEDIA_AUDIO",
  "android.permission.READ_MEDIA_IMAGES",
  "android.permission.READ_MEDIA_VIDEO",
  "android.permission.READ_PHONE_NUMBERS",
  "android.permission.READ_PHONE_STATE",
  "android.permission.READ_SMS",
  "android.permission.RECEIVE_MMS",
  "android.permission.RECEIVE_SMS",
  "android.permission.RECEIVE_WAP_PUSH",
  "android.permission.RECORD_AUDIO",
  "android.permission.REQUEST_INSTALL_PACKAGES",
  "android.permission.SEND_SMS",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.USE_SIP",
  "android.permission.WRITE_CALENDAR",
  "android.permission.WRITE_CALL_LOG",
  "android.permission.WRITE_CONTACTS",
  "android.permission.WRITE_EXTERNAL_STORAGE",
]);

export type GateStatus = "pass" | "info" | "noop" | "quarantine" | "reject";

export interface ValidationGateResult {
  gate: number;
  name: string;
  status: GateStatus;
  message: string;
  details?: JsonObject;
}

export interface ZipEntryInfo {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ZipInspectionResult {
  validZip: boolean;
  centralDirectoryOffset: number;
  entries: Array<ZipEntryInfo>;
  hasResourcesArsc: boolean;
  hasAndroidManifest: boolean;
  nestedApks: Array<string>;
  nativeLibAbis: Array<string>;
  error?: string;
}

export interface SigningBlockInspection {
  present: boolean;
  blockIds: Array<string>;
  unknownBlockIds: Array<string>;
  flaggedBlockDescriptions: Array<string>;
}

export interface ElfAlignmentReport {
  status: "aligned_16kb" | "aligned_4kb" | "no_native_libs" | "partial";
  totalSoFiles: number;
  aligned16KbFiles: number;
  unalignedFiles: Array<string>;
}

export interface InspectedApk {
  filePath: string;
  sizeBytes: number;
  sha256: string;
  zip: ZipInspectionResult;
  signingBlock: SigningBlockInspection;
  elfAlignment: ElfAlignmentReport;
  badging: Aapt2BadgingInfo;
  manifest: ManifestLintInfo;
  signature: ApksignerVerifyInfo;
  abis: Array<string>;
  permissions: Array<string>;
}

export interface ApkCandidateInput {
  filePath: string;
  upstreamUrl: string;
  label?: Localized | null;
  note?: Localized | null;
}

export interface ValidateReleaseInput {
  packageName: string;
  candidates: ReadonlyArray<ApkCandidateInput>;
  activeCerts: ReadonlyArray<AdminAppCert>;
  approvedRelease: AdminReleaseWithVariants | null;
  variantsAreUserChoice: boolean;
  allowAddCert: boolean;
  changelog: Localized<Array<string>> | null;
  tools: AndroidBuildTools;
  runCommand: CommandRunner;
}

export interface ValidatedVariantRecord {
  filePath: string;
  sha256: string;
  sizeBytes: number;
  abis: Array<string>;
  minSdk: number;
  targetSdk: number;
  label: Localized | null;
  note: Localized | null;
  upstreamUrl: string;
  certFingerprints: Array<string>;
  permissions: Array<string>;
  elfAlignment: ElfAlignmentReport;
}

export interface ReleaseValidationResult {
  outcome: "pass" | "noop" | "quarantine" | "reject";
  gates: Array<ValidationGateResult>;
  quarantineReasons: Array<string>;
  hardFailures: Array<string>;
  versionCode: number | null;
  versionName: string;
  variants: Array<ValidatedVariantRecord>;
  discoveredCertFingerprints: Array<string>;
  untrustedCertFingerprints: Array<string>;
  sanitizedChangelog: Localized<Array<string>> | null;
  validationReport: JsonObject;
}

export async function inspectApkFile(
  filePath: string,
  tools: AndroidBuildTools,
  runCommand: CommandRunner,
): Promise<InspectedApk> {
  const bytes = new Uint8Array(await readFile(filePath));
  const sizeBytes = bytes.byteLength;
  const sha256 = sha256Hex(bytes);

  const zip = inspectZipContainer(filePath, bytes);
  if (!zip.validZip) {
    throw new Error(zip.error ?? `"${filePath}" is not a valid APK archive.`);
  }

  const signingBlock = inspectApkSigningBlock(
    bytes,
    zip.centralDirectoryOffset,
  );
  const elfAlignment = inspectElfAlignment(bytes, zip.entries);
  const [badging, manifest, signature] = await Promise.all([
    runAapt2Badging(tools, filePath, runCommand),
    runAapt2ManifestXmlTree(tools, filePath, runCommand),
    runApksignerVerify(tools, filePath, runCommand),
  ]);

  const abis = mergeAbis(badging.abis, zip.nativeLibAbis);
  const permissions = [
    ...new Set([...badging.permissions, ...manifest.permissions]),
  ].sort();

  return {
    filePath,
    sizeBytes,
    sha256,
    zip,
    signingBlock,
    elfAlignment,
    badging,
    manifest,
    signature,
    abis,
    permissions,
  };
}

export async function validateReleaseApks(
  input: ValidateReleaseInput,
): Promise<ReleaseValidationResult> {
  const gates: Array<ValidationGateResult> = [];
  const quarantineReasons = new Set<string>();
  const hardFailures: Array<string> = [];

  if (input.candidates.length === 0) {
    hardFailures.push(
      "At least one APK file is required for a rehost release.",
    );
    gates.push({
      gate: 1,
      name: "transfer_integrity",
      status: "reject",
      message: "No APK files supplied.",
    });
    return finalizeValidationResult(
      gates,
      quarantineReasons,
      hardFailures,
      null,
      "",
      [],
      [],
      [],
      sanitizeLocalizedChangelog(input.changelog),
    );
  }

  // Gate 1: File readable, exact sizeBytes and sha256.
  const loadedFiles: Array<{
    candidate: ApkCandidateInput;
    bytes: Uint8Array;
    sizeBytes: number;
    sha256: string;
  }> = [];

  for (const candidate of input.candidates) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(candidate.filePath));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      hardFailures.push(`Cannot read APK "${candidate.filePath}": ${message}`);
      gates.push({
        gate: 1,
        name: "transfer_integrity",
        status: "reject",
        message: `Unreadable APK file "${candidate.filePath}": ${message}`,
      });
      return finalizeValidationResult(
        gates,
        quarantineReasons,
        hardFailures,
        null,
        "",
        [],
        [],
        [],
        sanitizeLocalizedChangelog(input.changelog),
      );
    }

    if (bytes.byteLength === 0) {
      hardFailures.push(`APK file "${candidate.filePath}" is empty (0 bytes).`);
      gates.push({
        gate: 1,
        name: "transfer_integrity",
        status: "reject",
        message: `Empty APK file "${candidate.filePath}".`,
      });
      return finalizeValidationResult(
        gates,
        quarantineReasons,
        hardFailures,
        null,
        "",
        [],
        [],
        [],
        sanitizeLocalizedChangelog(input.changelog),
      );
    }

    loadedFiles.push({
      candidate,
      bytes,
      sizeBytes: bytes.byteLength,
      sha256: sha256Hex(bytes),
    });
  }

  gates.push({
    gate: 1,
    name: "transfer_integrity",
    status: "pass",
    message: `Verified ${loadedFiles.length} readable APK file(s) and computed SHA-256 digests.`,
    details: {
      files: loadedFiles.map((item) => ({
        sha256: item.sha256,
        sizeBytes: item.sizeBytes,
      })),
    },
  });

  // Gate 2: Genuine .apk ZIP container with resources.arsc, rejecting .xapk/.apks/.apkm and nested APKs.
  const zipResults: Array<ZipInspectionResult> = [];
  const containerErrors: Array<string> = [];
  for (const file of loadedFiles) {
    const zip = inspectZipContainer(file.candidate.filePath, file.bytes);
    zipResults.push(zip);
    if (!zip.validZip) {
      containerErrors.push(
        zip.error ?? `Invalid ZIP in ${file.candidate.filePath}`,
      );
      continue;
    }
    // A split bundle always carries several nested APKs (.apks splits under
    // splits/, .xapk config splits at the root). A single nested .apk is app
    // payload that ships as an asset, such as the helper APK DroidDeck uses to
    // publish launcher shortcuts, so it must not be rejected here.
    if (zip.nestedApks.length > 1) {
      containerErrors.push(
        `"${file.candidate.filePath}" contains nested APK archive(s) (${zip.nestedApks.join(", ")}); split bundles (.xapk/.apks/.apkm) are rejected.`,
      );
    }
    if (!zip.hasResourcesArsc) {
      containerErrors.push(
        `"${file.candidate.filePath}" is missing resources.arsc.`,
      );
    }
    if (!zip.hasAndroidManifest) {
      containerErrors.push(
        `"${file.candidate.filePath}" is missing AndroidManifest.xml.`,
      );
    }
  }

  if (containerErrors.length > 0) {
    hardFailures.push(...containerErrors);
    gates.push({
      gate: 2,
      name: "container_check",
      status: "reject",
      message: containerErrors.join("; "),
    });
    return finalizeValidationResult(
      gates,
      quarantineReasons,
      hardFailures,
      null,
      "",
      [],
      [],
      [],
      sanitizeLocalizedChangelog(input.changelog),
    );
  }

  gates.push({
    gate: 2,
    name: "container_check",
    status: "pass",
    message:
      "All files are genuine single-package .apk ZIP archives with resources.arsc.",
  });

  // Run aapt2 & apksigner across all candidates.
  const inspectedList: Array<{
    candidate: ApkCandidateInput;
    sha256: string;
    sizeBytes: number;
    zip: ZipInspectionResult;
    signingBlock: SigningBlockInspection;
    elfAlignment: ElfAlignmentReport;
    badging: Aapt2BadgingInfo;
    manifest: ManifestLintInfo;
    signature: ApksignerVerifyInfo;
    abis: Array<string>;
    permissions: Array<string>;
  }> = [];

  for (let i = 0; i < loadedFiles.length; i++) {
    const file = loadedFiles[i];
    const zip = zipResults[i];
    const signingBlock = inspectApkSigningBlock(
      file.bytes,
      zip.centralDirectoryOffset,
    );
    const elfAlignment = inspectElfAlignment(file.bytes, zip.entries);
    const [badging, manifest, signature] = await Promise.all([
      runAapt2Badging(input.tools, file.candidate.filePath, input.runCommand),
      runAapt2ManifestXmlTree(
        input.tools,
        file.candidate.filePath,
        input.runCommand,
      ),
      runApksignerVerify(
        input.tools,
        file.candidate.filePath,
        input.runCommand,
      ),
    ]);
    const abis = mergeAbis(badging.abis, zip.nativeLibAbis);
    const permissions = [
      ...new Set([...badging.permissions, ...manifest.permissions]),
    ].sort();
    inspectedList.push({
      candidate: file.candidate,
      sha256: file.sha256,
      sizeBytes: file.sizeBytes,
      zip,
      signingBlock,
      elfAlignment,
      badging,
      manifest,
      signature,
      abis,
      permissions,
    });
  }

  // Gate 3: Package identity strictly matches target packageName.
  const mismatchedPackages: Array<string> = [];
  for (const item of inspectedList) {
    if (item.badging.packageName !== input.packageName) {
      mismatchedPackages.push(
        `${item.candidate.filePath} has package "${item.badging.packageName}", expected "${input.packageName}"`,
      );
    }
  }
  if (mismatchedPackages.length > 0) {
    hardFailures.push(...mismatchedPackages);
    gates.push({
      gate: 3,
      name: "package_identity",
      status: "reject",
      message: mismatchedPackages.join("; "),
    });
  } else {
    gates.push({
      gate: 3,
      name: "package_identity",
      status: "pass",
      message: `All APK(s) match packageName "${input.packageName}".`,
    });
  }

  // Gate 4: versionCode progression vs approved release.
  const firstVersionCode = inspectedList[0].badging.versionCode;
  const firstVersionName = inspectedList[0].badging.versionName;
  const versionMismatch = inspectedList.some(
    (item) => item.badging.versionCode !== firstVersionCode,
  );
  if (firstVersionCode === null) {
    hardFailures.push("APK is missing integer versionCode.");
    gates.push({
      gate: 4,
      name: "version_progression",
      status: "reject",
      message: "Missing integer versionCode in aapt2 badging.",
    });
  } else if (versionMismatch) {
    hardFailures.push(
      "All variants in a release must share the same versionCode.",
    );
    gates.push({
      gate: 4,
      name: "version_progression",
      status: "reject",
      message: "Variant versionCode mismatch across submitted APKs.",
    });
  } else if (
    input.approvedRelease !== null &&
    input.approvedRelease.versionCode !== null
  ) {
    const approvedCode = input.approvedRelease.versionCode;
    if (firstVersionCode > approvedCode) {
      gates.push({
        gate: 4,
        name: "version_progression",
        status: "pass",
        message: `versionCode ${firstVersionCode} > approved ${approvedCode}.`,
      });
    } else if (firstVersionCode === approvedCode) {
      const approvedShas = new Set(
        input.approvedRelease.variants.map((variant) => variant.sha256),
      );
      const candidateShas = new Set(inspectedList.map((item) => item.sha256));
      const sameSet =
        approvedShas.size === candidateShas.size &&
        [...candidateShas].every((sha) => approvedShas.has(sha));
      if (sameSet) {
        gates.push({
          gate: 4,
          name: "version_progression",
          status: "noop",
          message: `versionCode ${firstVersionCode} with identical APK sha256(s) is already approved.`,
        });
      } else {
        quarantineReasons.add("version_retag");
        gates.push({
          gate: 4,
          name: "version_progression",
          status: "quarantine",
          message: `versionCode ${firstVersionCode} equals approved release but APK sha256 differs (possible upstream re-tag).`,
        });
      }
    } else {
      quarantineReasons.add("version_regression");
      gates.push({
        gate: 4,
        name: "version_progression",
        status: "quarantine",
        message: `versionCode ${firstVersionCode} is lower than approved ${approvedCode} (regression).`,
      });
    }
  } else {
    gates.push({
      gate: 4,
      name: "version_progression",
      status: "pass",
      message: `Initial versionCode ${firstVersionCode} (no prior approved release).`,
    });
  }

  // Gate 5: apksigner verify (v2+ scheme, known signing block IDs, active app_certs allowlist).
  const activeCertSet = new Set(
    input.activeCerts
      .filter((cert) => cert.active)
      .map((cert) => cert.sha256Fingerprint.toLowerCase()),
  );
  const discoveredCerts = new Set<string>();
  const untrustedCerts = new Set<string>();
  const sigHardIssues: Array<string> = [];
  const sigQuarantineIssues: Array<string> = [];

  for (const item of inspectedList) {
    if (!item.signature.verified) {
      sigHardIssues.push(
        `apksigner verification failed for "${item.candidate.filePath}".`,
      );
    }
    const hasV2Plus =
      item.signature.schemes.v2 ||
      item.signature.schemes.v3 ||
      item.signature.schemes.v3_1;
    if (!hasV2Plus) {
      sigHardIssues.push(
        `"${item.candidate.filePath}" is not signed with APK Signature Scheme v2 or newer.`,
      );
    }
    if (item.signingBlock.unknownBlockIds.length > 0) {
      const desc =
        item.signingBlock.flaggedBlockDescriptions.length > 0
          ? item.signingBlock.flaggedBlockDescriptions.join(", ")
          : item.signingBlock.unknownBlockIds.join(", ");
      quarantineReasons.add("unknown_signing_block_id");
      sigQuarantineIssues.push(
        `"${item.candidate.filePath}" contains unrecognized APK Signing Block ID(s): ${desc}.`,
      );
    }
    if (item.signature.certFingerprints.length === 0) {
      sigHardIssues.push(
        `Could not extract signing certificate SHA-256 from "${item.candidate.filePath}".`,
      );
    }
    for (const fp of item.signature.certFingerprints) {
      discoveredCerts.add(fp);
      if (!activeCertSet.has(fp)) {
        untrustedCerts.add(fp);
      }
    }
  }

  if (untrustedCerts.size > 0 && !input.allowAddCert) {
    quarantineReasons.add("untrusted_signing_cert");
    sigQuarantineIssues.push(
      `Signing certificate(s) not in active app_certs allowlist: ${[...untrustedCerts].join(", ")}.`,
    );
  }

  if (sigHardIssues.length > 0) {
    hardFailures.push(...sigHardIssues);
    gates.push({
      gate: 5,
      name: "signature_verification",
      status: "reject",
      message: sigHardIssues.join("; "),
      details: {
        certFingerprints: [...discoveredCerts],
        buildToolsMajor: input.tools.buildToolsMajor,
      },
    });
  } else if (sigQuarantineIssues.length > 0) {
    gates.push({
      gate: 5,
      name: "signature_verification",
      status: "quarantine",
      message: sigQuarantineIssues.join("; "),
      details: {
        certFingerprints: [...discoveredCerts],
        untrustedCertFingerprints: [...untrustedCerts],
        buildToolsMajor: input.tools.buildToolsMajor,
      },
    });
  } else {
    gates.push({
      gate: 5,
      name: "signature_verification",
      status: "pass",
      message:
        untrustedCerts.size > 0
          ? `Verified v2+ signature; new cert allowed via --allow-add-cert (${[...untrustedCerts].join(", ")}).`
          : `Verified v2+ signature matching active allowlist (${[...discoveredCerts].join(", ")}).`,
      details: {
        certFingerprints: [...discoveredCerts],
        buildToolsMajor: input.tools.buildToolsMajor,
      },
    });
  }

  // Gate 6: Manifest lint & permission diff.
  const manifestHardIssues: Array<string> = [];
  const sensitiveServices = new Set<string>();
  const allPermissions = new Set<string>();
  for (const item of inspectedList) {
    if (item.manifest.debuggable) {
      manifestHardIssues.push(
        `"${item.candidate.filePath}" has android:debuggable=true.`,
      );
    }
    if (item.manifest.testOnly) {
      manifestHardIssues.push(
        `"${item.candidate.filePath}" has android:testOnly=true.`,
      );
    }
    if (item.manifest.usesCleartextTraffic) {
      manifestHardIssues.push(
        `"${item.candidate.filePath}" has android:usesCleartextTraffic=true.`,
      );
    }
    for (const service of item.manifest.sensitiveServices) {
      sensitiveServices.add(service);
    }
    for (const perm of item.permissions) {
      allPermissions.add(perm);
    }
  }

  const previousPermissions = extractRecordedPermissions(input.approvedRelease);
  const newlyAddedDangerousPermissions =
    previousPermissions === null
      ? []
      : [...allPermissions]
          .filter(
            (perm) =>
              DANGEROUS_ANDROID_PERMISSIONS.has(perm) &&
              !previousPermissions.has(perm),
          )
          .sort();

  if (manifestHardIssues.length > 0) {
    hardFailures.push(...manifestHardIssues);
    gates.push({
      gate: 6,
      name: "manifest_lint",
      status: "reject",
      message: manifestHardIssues.join("; "),
      details: {
        permissions: [...allPermissions].sort(),
        sensitiveServices: [...sensitiveServices].sort(),
      },
    });
  } else if (
    sensitiveServices.size > 0 ||
    newlyAddedDangerousPermissions.length > 0
  ) {
    const notes: Array<string> = [];
    if (sensitiveServices.size > 0) {
      quarantineReasons.add("sensitive_service_declared");
      notes.push(
        `Sensitive service(s): ${[...sensitiveServices].sort().join(", ")}`,
      );
    }
    if (newlyAddedDangerousPermissions.length > 0) {
      quarantineReasons.add("new_dangerous_permissions");
      notes.push(
        `New dangerous permission(s): ${newlyAddedDangerousPermissions.join(", ")}`,
      );
    }
    gates.push({
      gate: 6,
      name: "manifest_lint",
      status: "quarantine",
      message: notes.join("; "),
      details: {
        permissions: [...allPermissions].sort(),
        sensitiveServices: [...sensitiveServices].sort(),
        newlyAddedDangerousPermissions,
      },
    });
  } else {
    gates.push({
      gate: 6,
      name: "manifest_lint",
      status: "pass",
      message:
        "Manifest lint clean (no debuggable/testOnly/cleartext flags or new sensitive capabilities).",
      details: {
        permissions: [...allPermissions].sort(),
      },
    });
  }

  // Gate 7: targetSdk >= 24.
  const lowTargetVariants = inspectedList.filter(
    (item) =>
      item.badging.targetSdk === null ||
      item.badging.targetSdk < MIN_TARGET_SDK,
  );
  if (lowTargetVariants.length > 0) {
    quarantineReasons.add("target_sdk_below_floor");
    gates.push({
      gate: 7,
      name: "target_sdk_floor",
      status: "quarantine",
      message: `targetSdk must be >= ${MIN_TARGET_SDK}; found ${lowTargetVariants.map((item) => String(item.badging.targetSdk ?? "missing")).join(", ")}.`,
    });
  } else {
    gates.push({
      gate: 7,
      name: "target_sdk_floor",
      status: "pass",
      message: `All variants meet targetSdk >= ${MIN_TARGET_SDK}.`,
    });
  }

  // Gate 8: At least one variant supports arm64-v8a (or pure Java / universal with no native libs).
  const allNativeAbis = new Set<string>();
  let hasPureUniversal = false;
  for (const item of inspectedList) {
    if (item.abis.length === 0) {
      hasPureUniversal = true;
    } else {
      for (const abi of item.abis) {
        allNativeAbis.add(abi);
      }
    }
  }
  const supportsArm64 = hasPureUniversal || allNativeAbis.has(REQUIRED_ABI);
  if (!supportsArm64) {
    quarantineReasons.add("missing_arm64_v8a");
    gates.push({
      gate: 8,
      name: "abi_check",
      status: "quarantine",
      message: `No variant supports ${REQUIRED_ABI}; found ABIs: ${[...allNativeAbis].join(", ")}.`,
    });
  } else {
    gates.push({
      gate: 8,
      name: "abi_check",
      status: "pass",
      message: hasPureUniversal
        ? "Pure-Java/universal APK (no native libraries)."
        : `Supports ${REQUIRED_ABI} (ABIs: ${[...allNativeAbis].sort().join(", ")}).`,
    });
  }

  // Gate 9: 16 KB ELF page-size alignment informational note (non-blocking).
  const unalignedSoFiles: Array<string> = [];
  let totalSoFiles = 0;
  let aligned16KbFiles = 0;
  for (const item of inspectedList) {
    totalSoFiles += item.elfAlignment.totalSoFiles;
    aligned16KbFiles += item.elfAlignment.aligned16KbFiles;
    unalignedSoFiles.push(...item.elfAlignment.unalignedFiles);
  }
  const elfNote =
    totalSoFiles === 0
      ? "No native .so libraries present."
      : unalignedSoFiles.length === 0
        ? `All ${totalSoFiles} native .so library(ies) are 16 KB page-aligned.`
        : `${aligned16KbFiles}/${totalSoFiles} native .so library(ies) are 16 KB page-aligned (${unalignedSoFiles.length} use 4 KB alignment; informational only).`;
  gates.push({
    gate: 9,
    name: "elf_16kb_alignment",
    status: "info",
    message: elfNote,
    details: {
      totalSoFiles,
      aligned16KbFiles,
      unalignedFiles: unalignedSoFiles.slice(0, 20),
    },
  });

  // Gate 10: Variant completeness (no duplicate sha256 or colliding ABI slots, required metadata present).
  const completenessErrors: Array<string> = [];
  const seenShas = new Set<string>();
  const seenAbiSlots = new Set<string>();
  const seenLabels = new Set<string>();
  for (const item of inspectedList) {
    if (seenShas.has(item.sha256)) {
      completenessErrors.push(`Duplicate APK sha256 "${item.sha256}".`);
    }
    seenShas.add(item.sha256);

    if (item.candidate.upstreamUrl.trim().length === 0) {
      completenessErrors.push(
        `Missing upstreamUrl for "${item.candidate.filePath}".`,
      );
    }
    if (item.badging.minSdk === null || item.badging.targetSdk === null) {
      completenessErrors.push(
        `Missing minSdk or targetSdk for "${item.candidate.filePath}".`,
      );
    }

    const abiKey =
      item.abis.length === 0 ? "universal" : [...item.abis].sort().join(",");
    if (input.variantsAreUserChoice) {
      const labelKey = item.candidate.label?.en.trim() ?? "";
      if (labelKey.length === 0) {
        completenessErrors.push(
          `User-choice variant "${item.candidate.filePath}" requires a --variant-label.`,
        );
      } else if (seenLabels.has(labelKey)) {
        completenessErrors.push(
          `Duplicate user-choice variant label "${labelKey}".`,
        );
      } else {
        seenLabels.add(labelKey);
      }
    } else if (seenAbiSlots.has(abiKey)) {
      completenessErrors.push(
        `Duplicate ABI slot "${abiKey}" across variants (pass --user-choice with distinct --variant-label values if intentional).`,
      );
    } else {
      seenAbiSlots.add(abiKey);
    }
  }

  if (completenessErrors.length > 0) {
    hardFailures.push(...completenessErrors);
    gates.push({
      gate: 10,
      name: "variant_completeness",
      status: "reject",
      message: completenessErrors.join("; "),
    });
  } else {
    gates.push({
      gate: 10,
      name: "variant_completeness",
      status: "pass",
      message: `Validated ${inspectedList.length} complete, non-colliding variant(s).`,
    });
  }

  // Gate 11: Changelog sanitization.
  const sanitizedChangelog = sanitizeLocalizedChangelog(input.changelog);
  gates.push({
    gate: 11,
    name: "metadata_sanitization",
    status: "pass",
    message:
      sanitizedChangelog === null
        ? "No changelog provided."
        : `Sanitized changelog (${sanitizedChangelog.en.length} English bullet(s)).`,
  });

  const validatedVariants: Array<ValidatedVariantRecord> = inspectedList.map(
    (item) => ({
      filePath: item.candidate.filePath,
      sha256: item.sha256,
      sizeBytes: item.sizeBytes,
      abis: item.abis.length === 0 ? ["universal"] : item.abis,
      minSdk: item.badging.minSdk ?? 21,
      targetSdk: item.badging.targetSdk ?? 0,
      label: item.candidate.label ?? null,
      note: item.candidate.note ?? null,
      upstreamUrl: item.candidate.upstreamUrl,
      certFingerprints: item.signature.certFingerprints,
      permissions: item.permissions,
      elfAlignment: item.elfAlignment,
    }),
  );

  return finalizeValidationResult(
    gates,
    quarantineReasons,
    hardFailures,
    firstVersionCode,
    firstVersionName,
    validatedVariants,
    [...discoveredCerts],
    [...untrustedCerts],
    sanitizedChangelog,
  );
}

export function sanitizeLocalizedChangelog(
  changelog: Localized<Array<string>> | null,
): Localized<Array<string>> | null {
  if (changelog === null) {
    return null;
  }
  const enBullets = sanitizeBulletList(changelog.en);
  const result: Localized<Array<string>> = { en: enBullets };
  for (const [lang, bullets] of Object.entries(changelog)) {
    if (lang === "en") {
      continue;
    }
    result[lang] = sanitizeBulletList(bullets);
  }
  return result;
}

export function inspectZipContainer(
  filePath: string,
  bytes: Uint8Array,
): ZipInspectionResult {
  const ext = extname(filePath).toLowerCase();
  if (REJECTED_CONTAINER_EXTENSIONS.has(ext)) {
    return {
      validZip: false,
      centralDirectoryOffset: -1,
      entries: [],
      hasResourcesArsc: false,
      hasAndroidManifest: false,
      nestedApks: [],
      nativeLibAbis: [],
      error: `Split/bundle archive "${filePath}" (${ext}) is not supported; supply genuine .apk file(s).`,
    };
  }

  const eocdOffset = findZipEocdOffset(bytes);
  if (eocdOffset < 0) {
    return {
      validZip: false,
      centralDirectoryOffset: -1,
      entries: [],
      hasResourcesArsc: false,
      hasAndroidManifest: false,
      nestedApks: [],
      nativeLibAbis: [],
      error: `"${filePath}" is not a valid ZIP/APK archive (missing End of Central Directory).`,
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (cdOffset + cdSize > bytes.byteLength) {
    return {
      validZip: false,
      centralDirectoryOffset: -1,
      entries: [],
      hasResourcesArsc: false,
      hasAndroidManifest: false,
      nestedApks: [],
      nativeLibAbis: [],
      error: `"${filePath}" has truncated ZIP Central Directory.`,
    };
  }

  const decoder = new TextDecoder("utf-8");
  const entries: Array<ZipEntryInfo> = [];
  let cursor = cdOffset;
  let hasResourcesArsc = false;
  let hasAndroidManifest = false;
  const nestedApks: Array<string> = [];
  const nativeLibAbis = new Set<string>();

  for (let i = 0; i < entryCount && cursor + 46 <= cdOffset + cdSize; i++) {
    const sig = view.getUint32(cursor, true);
    if (sig !== ZIP_CD_SIGNATURE) {
      break;
    }
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > bytes.byteLength) {
      break;
    }
    const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    if (name === "resources.arsc") {
      hasResourcesArsc = true;
    } else if (name === "AndroidManifest.xml") {
      hasAndroidManifest = true;
    } else if (name.toLowerCase().endsWith(".apk")) {
      nestedApks.push(name);
    } else if (name.startsWith("lib/") && name.endsWith(".so")) {
      const parts = name.split("/");
      if (parts.length >= 3 && parts[1].length > 0) {
        nativeLibAbis.add(parts[1]);
      }
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  return {
    validZip: true,
    centralDirectoryOffset: cdOffset,
    entries,
    hasResourcesArsc,
    hasAndroidManifest,
    nestedApks,
    nativeLibAbis: [...nativeLibAbis].sort(),
  };
}

export function inspectApkSigningBlock(
  bytes: Uint8Array,
  centralDirectoryOffset: number,
): SigningBlockInspection {
  if (
    centralDirectoryOffset < 32 ||
    centralDirectoryOffset > bytes.byteLength
  ) {
    return {
      present: false,
      blockIds: [],
      unknownBlockIds: [],
      flaggedBlockDescriptions: [],
    };
  }

  const magicStart = centralDirectoryOffset - 16;
  const magic = new TextDecoder("ascii").decode(
    bytes.subarray(magicStart, centralDirectoryOffset),
  );
  if (magic !== APK_SIG_BLOCK_MAGIC) {
    return {
      present: false,
      blockIds: [],
      unknownBlockIds: [],
      flaggedBlockDescriptions: [],
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const footerSize = Number(
    view.getBigUint64(centralDirectoryOffset - 24, true),
  );
  const totalSize = footerSize + 8;
  const blockStart = centralDirectoryOffset - totalSize;
  if (blockStart < 0 || footerSize < 24) {
    return {
      present: false,
      blockIds: [],
      unknownBlockIds: [],
      flaggedBlockDescriptions: [],
    };
  }

  const headerSize = Number(view.getBigUint64(blockStart, true));
  if (headerSize !== footerSize) {
    return {
      present: false,
      blockIds: [],
      unknownBlockIds: [],
      flaggedBlockDescriptions: [],
    };
  }

  const blockIds: Array<string> = [];
  const unknownBlockIds: Array<string> = [];
  const flaggedBlockDescriptions: Array<string> = [];

  let cursor = blockStart + 8;
  const pairsEnd = centralDirectoryOffset - 24;

  while (cursor + 12 <= pairsEnd) {
    const pairLen = Number(view.getBigUint64(cursor, true));
    cursor += 8;
    if (pairLen < 4 || cursor + pairLen > pairsEnd) {
      break;
    }
    const id = view.getUint32(cursor, true);
    const idHex = `0x${id.toString(16).padStart(8, "0")}`;
    blockIds.push(idHex);

    if (!KNOWN_APK_SIGNING_BLOCK_IDS.has(id)) {
      unknownBlockIds.push(idHex);
      const knownLabel = KNOWN_BLOCKED_SIGNING_IDS.get(id);
      flaggedBlockDescriptions.push(
        knownLabel ? `${idHex} (${knownLabel})` : idHex,
      );
    }
    cursor += pairLen;
  }

  return {
    present: true,
    blockIds,
    unknownBlockIds,
    flaggedBlockDescriptions,
  };
}

export function inspectElfAlignment(
  apkBytes: Uint8Array,
  entries: ReadonlyArray<ZipEntryInfo>,
): ElfAlignmentReport {
  const soEntries = entries.filter(
    (entry) => entry.name.startsWith("lib/") && entry.name.endsWith(".so"),
  );
  if (soEntries.length === 0) {
    return {
      status: "no_native_libs",
      totalSoFiles: 0,
      aligned16KbFiles: 0,
      unalignedFiles: [],
    };
  }

  let aligned16KbFiles = 0;
  const unalignedFiles: Array<string> = [];

  for (const entry of soEntries) {
    const data = extractZipEntryBytes(apkBytes, entry);
    if (!data) {
      unalignedFiles.push(entry.name);
      continue;
    }
    const aligned = isElf16KbAligned(data);
    if (aligned) {
      aligned16KbFiles++;
    } else {
      unalignedFiles.push(entry.name);
    }
  }

  const status =
    unalignedFiles.length === 0
      ? "aligned_16kb"
      : aligned16KbFiles === 0
        ? "aligned_4kb"
        : "partial";

  return {
    status,
    totalSoFiles: soEntries.length,
    aligned16KbFiles,
    unalignedFiles,
  };
}

function isElf16KbAligned(elfBytes: Uint8Array): boolean {
  if (elfBytes.byteLength < 64) {
    return false;
  }
  if (
    elfBytes[0] !== 0x7f ||
    elfBytes[1] !== 0x45 ||
    elfBytes[2] !== 0x4c ||
    elfBytes[3] !== 0x46
  ) {
    return false;
  }

  const elfClass = elfBytes[4]; // 1 = 32-bit, 2 = 64-bit
  const littleEndian = elfBytes[5] === 1;
  const view = new DataView(
    elfBytes.buffer,
    elfBytes.byteOffset,
    elfBytes.byteLength,
  );

  let phoff: number;
  let phentsize: number;
  let phnum: number;

  if (elfClass === 2) {
    phoff = Number(view.getBigUint64(32, littleEndian));
    phentsize = view.getUint16(54, littleEndian);
    phnum = view.getUint16(56, littleEndian);
  } else if (elfClass === 1) {
    phoff = view.getUint32(28, littleEndian);
    phentsize = view.getUint16(42, littleEndian);
    phnum = view.getUint16(44, littleEndian);
  } else {
    return false;
  }

  if (phnum === 0 || phentsize === 0) {
    return false;
  }

  let sawLoadSegment = false;
  for (let i = 0; i < phnum; i++) {
    const offset = phoff + i * phentsize;
    if (offset + phentsize > elfBytes.byteLength) {
      break;
    }
    const pType = view.getUint32(offset, littleEndian);
    if (pType !== ELF_PT_LOAD) {
      continue;
    }
    sawLoadSegment = true;
    const pAlign =
      elfClass === 2
        ? Number(view.getBigUint64(offset + 48, littleEndian))
        : view.getUint32(offset + 28, littleEndian);
    if (pAlign < ELF_PAGE_16KB || pAlign % ELF_PAGE_16KB !== 0) {
      return false;
    }
  }

  return sawLoadSegment;
}

function extractZipEntryBytes(
  apkBytes: Uint8Array,
  entry: ZipEntryInfo,
): Uint8Array | null {
  if (entry.localHeaderOffset + 30 > apkBytes.byteLength) {
    return null;
  }
  const view = new DataView(
    apkBytes.buffer,
    apkBytes.byteOffset,
    apkBytes.byteLength,
  );
  if (
    view.getUint32(entry.localHeaderOffset, true) !== ZIP_LOCAL_HEADER_SIGNATURE
  ) {
    return null;
  }
  const nameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const extraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > apkBytes.byteLength) {
    return null;
  }
  const rawSlice = apkBytes.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    return rawSlice;
  }
  if (entry.compressionMethod === 8) {
    try {
      return new Uint8Array(inflateRawSync(rawSlice));
    } catch {
      return null;
    }
  }
  return null;
}

function findZipEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - ZIP_MAX_EOCD_SEARCH);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

function mergeAbis(
  badgingAbis: ReadonlyArray<string>,
  zipNativeAbis: ReadonlyArray<string>,
): Array<string> {
  const merged = new Set<string>([...badgingAbis, ...zipNativeAbis]);
  return [...merged].sort();
}

function sanitizeBulletList(bullets: ReadonlyArray<string>): Array<string> {
  const sanitized: Array<string> = [];
  for (const raw of bullets) {
    if (sanitized.length >= MAX_CHANGELOG_BULLETS) {
      break;
    }
    const cleaned = raw
      .replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replaceAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replaceAll(/<[^>]+>/g, "")
      .replaceAll(/\s+/g, " ")
      .trim()
      .slice(0, MAX_CHANGELOG_BULLET_LENGTH);
    if (cleaned.length > 0) {
      sanitized.push(cleaned);
    }
  }
  return sanitized;
}

function extractRecordedPermissions(
  approvedRelease: AdminReleaseWithVariants | null,
): Set<string> | null {
  if (!approvedRelease) {
    return null;
  }
  const report = approvedRelease.validationReport;
  const directPerms = report.permissions;
  if (
    Array.isArray(directPerms) &&
    directPerms.every((item) => typeof item === "string")
  ) {
    return new Set(directPerms);
  }
  const gates = report.gates;
  if (Array.isArray(gates)) {
    for (const gate of gates) {
      if (
        typeof gate === "object" &&
        gate !== null &&
        !Array.isArray(gate) &&
        gate.name === "manifest_lint" &&
        typeof gate.details === "object" &&
        gate.details !== null &&
        !Array.isArray(gate.details)
      ) {
        const perms = gate.details.permissions;
        if (
          Array.isArray(perms) &&
          perms.every((item) => typeof item === "string")
        ) {
          return new Set(perms);
        }
      }
    }
  }
  return null;
}

function finalizeValidationResult(
  gates: Array<ValidationGateResult>,
  quarantineReasons: ReadonlySet<string>,
  hardFailures: Array<string>,
  versionCode: number | null,
  versionName: string,
  variants: Array<ValidatedVariantRecord>,
  discoveredCertFingerprints: Array<string>,
  untrustedCertFingerprints: Array<string>,
  sanitizedChangelog: Localized<Array<string>> | null,
): ReleaseValidationResult {
  const isNoop =
    hardFailures.length === 0 &&
    quarantineReasons.size === 0 &&
    gates.some((gate) => gate.status === "noop");

  const outcome =
    hardFailures.length > 0
      ? "reject"
      : isNoop
        ? "noop"
        : quarantineReasons.size > 0
          ? "quarantine"
          : "pass";

  const permissions = [
    ...new Set(variants.flatMap((variant) => variant.permissions)),
  ].sort();

  const validationReport: JsonObject = {
    outcome,
    gates: gates.map((gate) => {
      const entry: JsonObject = {
        gate: gate.gate,
        name: gate.name,
        status: gate.status,
        message: gate.message,
      };
      if (gate.details) {
        entry.details = gate.details;
      }
      return entry;
    }),
    permissions,
    quarantineReasons: [...quarantineReasons],
    hardFailures,
    elfAlignment: variants.map((variant) => ({
      sha256: variant.sha256,
      status: variant.elfAlignment.status,
      totalSoFiles: variant.elfAlignment.totalSoFiles,
      aligned16KbFiles: variant.elfAlignment.aligned16KbFiles,
    })),
  };

  return {
    outcome,
    gates,
    quarantineReasons: [...quarantineReasons],
    hardFailures,
    versionCode,
    versionName,
    variants,
    discoveredCertFingerprints,
    untrustedCertFingerprints,
    sanitizedChangelog,
    validationReport,
  };
}
