import { constants as fsConstants } from "node:fs";
import { access, readdir, realpath } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { CommandRunner } from "../args";

export const MIN_BUILD_TOOLS_MAJOR = 30;
export const BANNED_BUILD_TOOLS_MAJOR = 33;

const BUILD_TOOLS_PATH_PATTERN = /[/\\]build-tools[/\\](\d+)(?:\.\d+)?/;
const SEMVER_PATTERN = /\b(\d+)\.(\d+)(?:\.(\d+))?\b/;
const PACKAGE_BADGING_PATTERN =
  /package:\s+name='([^']+)'\s+versionCode='([^']*)'\s+versionName='([^']*)'/;
const SDK_VERSION_PATTERN = /(?:^|\r?\n)(?:minSdkVersion|sdkVersion):'(\d+)'/;
const TARGET_SDK_VERSION_PATTERN = /targetSdkVersion:'(\d+)'/;
const NATIVE_CODE_LINE_PATTERN = /^native-code:\s*(.+)$/m;
const USES_PERMISSION_PATTERN = /uses-permission:\s*name='([^']+)'/g;
const APP_LABEL_PATTERN = /application-label:'([^']*)'/;
// apksigner changed this line's shape over time: build-tools <= 36 prints
// "Signer #1 certificate SHA-256 digest:" (one line per signer, or
// "Signer (minSdkVersion=..) certificate .." for v3.1 rotation), while
// build-tools 37+ prefixes the scheme ("V2 Signer: certificate SHA-256 digest:").
// Anchor on the invariant tail so every format is understood.
const CERT_SHA256_PATTERN = /certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/g;
const SCHEME_VERIFIED_PATTERN =
  /Verified using (v1|v2|v3|v3\.1|v4) scheme[^:]*:\s*(true|false)/gi;
const XML_BOOLEAN_TRUE_PATTERN = /(?:0xffffffff|true|\(type 0x12\)0x1|0x1)\b/i;

export interface AndroidBuildTools {
  aapt2Path: string;
  apksignerPath: string;
  buildToolsMajor: number;
  apksignerVersionOutput: string;
}

export interface Aapt2BadgingInfo {
  packageName: string;
  versionCode: number | null;
  versionName: string;
  minSdk: number | null;
  targetSdk: number | null;
  abis: Array<string>;
  permissions: Array<string>;
  applicationLabel: string | null;
  rawOutput: string;
}

export interface ManifestLintInfo {
  debuggable: boolean;
  testOnly: boolean;
  usesCleartextTraffic: boolean;
  sensitiveServices: Array<string>;
  permissions: Array<string>;
}

export interface ApksignerVerifyInfo {
  verified: boolean;
  schemes: {
    v1: boolean;
    v2: boolean;
    v3: boolean;
    v3_1: boolean;
    v4: boolean;
  };
  certFingerprints: Array<string>;
  warnings: Array<string>;
  rawOutput: string;
}

export class AndroidBuildToolsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AndroidBuildToolsError";
  }
}

export async function discoverAndroidBuildTools(
  env: Record<string, string | undefined>,
  runCommand: CommandRunner,
): Promise<AndroidBuildTools> {
  const overrideAapt2 = env.TSHOP_AAPT2_PATH?.trim();
  const overrideApksigner = env.TSHOP_APKSIGNER_PATH?.trim();

  if (overrideAapt2 || overrideApksigner) {
    if (!overrideAapt2 || !overrideApksigner) {
      throw new AndroidBuildToolsError(
        "Set both TSHOP_AAPT2_PATH and TSHOP_APKSIGNER_PATH when overriding Android build-tools paths.",
      );
    }
    return verifyToolPair(overrideAapt2, overrideApksigner, runCommand);
  }

  const candidatePairs = await collectCandidateToolPairs(env);
  const rejectedVersions: Array<string> = [];

  for (const pair of candidatePairs) {
    try {
      return await verifyToolPair(
        pair.aapt2Path,
        pair.apksignerPath,
        runCommand,
      );
    } catch (error) {
      if (error instanceof AndroidBuildToolsError) {
        rejectedVersions.push(error.message);
        continue;
      }
      throw error;
    }
  }

  if (rejectedVersions.length > 0) {
    throw new AndroidBuildToolsError(
      `No supported Android build-tools found (requires aapt2 + apksigner >= ${MIN_BUILD_TOOLS_MAJOR} and != ${BANNED_BUILD_TOOLS_MAJOR}.x).\n` +
        `Checked candidates:\n  - ${rejectedVersions.join("\n  - ")}\n` +
        `Install e.g. Android SDK build-tools 34.0.0 or 35.0.0 and set ANDROID_HOME, or set TSHOP_AAPT2_PATH and TSHOP_APKSIGNER_PATH.`,
    );
  }

  throw new AndroidBuildToolsError(
    `Android build-tools (aapt2 and apksigner >= ${MIN_BUILD_TOOLS_MAJOR}, excluding ${BANNED_BUILD_TOOLS_MAJOR}.x) are required for APK inspection and validation.\n` +
      'Install Android SDK build-tools (e.g. `sdkmanager "build-tools;35.0.0"`) and ensure ANDROID_HOME, ANDROID_SDK_ROOT, or PATH includes them, ' +
      "or set TSHOP_AAPT2_PATH and TSHOP_APKSIGNER_PATH.",
  );
}

export async function runAapt2Badging(
  tools: AndroidBuildTools,
  apkPath: string,
  runCommand: CommandRunner,
): Promise<Aapt2BadgingInfo> {
  const result = await runCommand([
    tools.aapt2Path,
    "dump",
    "badging",
    apkPath,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(
      `aapt2 dump badging failed for "${apkPath}" (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
    );
  }
  return parseAapt2Badging(result.stdout);
}

export async function runAapt2ManifestXmlTree(
  tools: AndroidBuildTools,
  apkPath: string,
  runCommand: CommandRunner,
): Promise<ManifestLintInfo> {
  const result = await runCommand([
    tools.aapt2Path,
    "dump",
    "xmltree",
    apkPath,
    "--file",
    "AndroidManifest.xml",
  ]);
  if (result.exitCode !== 0) {
    throw new Error(
      `aapt2 dump xmltree AndroidManifest.xml failed for "${apkPath}" (exit ${result.exitCode}): ${result.stderr || result.stdout}`,
    );
  }
  return parseManifestXmlTree(result.stdout);
}

export async function runApksignerVerify(
  tools: AndroidBuildTools,
  apkPath: string,
  runCommand: CommandRunner,
): Promise<ApksignerVerifyInfo> {
  const result = await runCommand([
    tools.apksignerPath,
    "verify",
    "--verbose",
    "--print-certs",
    apkPath,
  ]);
  return parseApksignerVerifyOutput(
    result.exitCode === 0,
    result.stdout,
    result.stderr,
  );
}

export function parseAapt2Badging(stdout: string): Aapt2BadgingInfo {
  const pkgMatch = PACKAGE_BADGING_PATTERN.exec(stdout);
  if (!pkgMatch) {
    throw new Error(
      "Could not parse package metadata from aapt2 dump badging.",
    );
  }

  const packageName = pkgMatch[1];
  const rawVersionCode = pkgMatch[2].trim();
  const versionCode = /^\d+$/.test(rawVersionCode)
    ? Number.parseInt(rawVersionCode, 10)
    : null;
  const versionName = pkgMatch[3];

  const minSdkMatch = SDK_VERSION_PATTERN.exec(stdout);
  const targetSdkMatch = TARGET_SDK_VERSION_PATTERN.exec(stdout);
  const labelMatch = APP_LABEL_PATTERN.exec(stdout);

  const abis: Array<string> = [];
  const nativeCodeMatch = NATIVE_CODE_LINE_PATTERN.exec(stdout);
  if (nativeCodeMatch) {
    const quoted = nativeCodeMatch[1].matchAll(/'([^']+)'/g);
    for (const item of quoted) {
      if (!abis.includes(item[1])) {
        abis.push(item[1]);
      }
    }
  }

  const permissions = new Set<string>();
  for (const match of stdout.matchAll(USES_PERMISSION_PATTERN)) {
    permissions.add(match[1]);
  }

  return {
    packageName,
    versionCode,
    versionName,
    // A manifest that omits <uses-sdk android:minSdkVersion> makes the app
    // installable from API 1 onwards; aapt2 prints no sdkVersion line at all in
    // that case. Only targetSdk is genuinely required, since it decides whether
    // modern Android will install the APK.
    minSdk: minSdkMatch ? Number.parseInt(minSdkMatch[1], 10) : 1,
    targetSdk: targetSdkMatch ? Number.parseInt(targetSdkMatch[1], 10) : null,
    abis,
    permissions: [...permissions].sort(),
    applicationLabel: labelMatch ? labelMatch[1] : null,
    rawOutput: stdout,
  };
}

export function parseManifestXmlTree(xmlTree: string): ManifestLintInfo {
  const lines = xmlTree.split(/\r?\n/);
  let debuggable = false;
  let testOnly = false;
  let usesCleartextTraffic = false;
  const sensitiveServices = new Set<string>();
  const permissions = new Set<string>();
  let inUsesPermission = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("E: ")) {
      inUsesPermission = trimmed.startsWith("E: uses-permission");
    }

    if (
      /A:\s+android:debuggable\b/.test(trimmed) &&
      XML_BOOLEAN_TRUE_PATTERN.test(trimmed)
    ) {
      debuggable = true;
    }
    if (
      /A:\s+android:testOnly\b/.test(trimmed) &&
      XML_BOOLEAN_TRUE_PATTERN.test(trimmed)
    ) {
      testOnly = true;
    }
    if (
      /A:\s+android:usesCleartextTraffic\b/.test(trimmed) &&
      XML_BOOLEAN_TRUE_PATTERN.test(trimmed)
    ) {
      usesCleartextTraffic = true;
    }

    if (
      trimmed.includes("android.net.VpnService") ||
      trimmed.includes("android.permission.BIND_VPN_SERVICE")
    ) {
      sensitiveServices.add("VpnService");
    }
    if (
      trimmed.includes("android.view.InputMethod") ||
      trimmed.includes("android.permission.BIND_INPUT_METHOD")
    ) {
      sensitiveServices.add("InputMethod");
    }
    if (
      trimmed.includes("android.accessibilityservice.AccessibilityService") ||
      trimmed.includes("android.permission.BIND_ACCESSIBILITY_SERVICE")
    ) {
      sensitiveServices.add("AccessibilityService");
    }

    if (inUsesPermission && /A:\s+android:name\b/.test(trimmed)) {
      const nameMatch = /"([^"]+)"/.exec(trimmed);
      if (nameMatch) {
        permissions.add(nameMatch[1]);
      }
    }
  }

  return {
    debuggable,
    testOnly,
    usesCleartextTraffic,
    sensitiveServices: [...sensitiveServices].sort(),
    permissions: [...permissions].sort(),
  };
}

export function parseApksignerVerifyOutput(
  exitZero: boolean,
  stdout: string,
  stderr: string,
): ApksignerVerifyInfo {
  const combined = [stdout, stderr]
    .filter((part) => part.length > 0)
    .join("\n");
  const schemes = {
    v1: false,
    v2: false,
    v3: false,
    v3_1: false,
    v4: false,
  };

  for (const match of combined.matchAll(SCHEME_VERIFIED_PATTERN)) {
    const scheme = match[1].toLowerCase();
    const ok = match[2].toLowerCase() === "true";
    if (scheme === "v1") {
      schemes.v1 = ok;
    } else if (scheme === "v2") {
      schemes.v2 = ok;
    } else if (scheme === "v3") {
      schemes.v3 = ok;
    } else if (scheme === "v3.1") {
      schemes.v3_1 = ok;
    } else if (scheme === "v4") {
      schemes.v4 = ok;
    }
  }

  const certs = new Set<string>();
  for (const match of combined.matchAll(CERT_SHA256_PATTERN)) {
    const normalized = match[1].replaceAll(":", "").toLowerCase();
    if (/^[a-f0-9]{64}$/.test(normalized)) {
      certs.add(normalized);
    }
  }

  const warnings: Array<string> = [];
  for (const line of combined.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (
      trimmed.startsWith("WARNING:") ||
      trimmed.startsWith("DOES NOT VERIFY")
    ) {
      warnings.push(trimmed);
    }
  }

  const explicitlyFailed = combined.includes("DOES NOT VERIFY");
  const verified = exitZero && !explicitlyFailed;

  return {
    verified,
    schemes,
    certFingerprints: [...certs],
    warnings,
    rawOutput: combined,
  };
}

export function parseBuildToolsMajorVersion(
  versionOutput: string,
  binaryPath: string,
  resolvedBinaryPath?: string,
): number | null {
  for (const match of versionOutput.matchAll(new RegExp(SEMVER_PATTERN, "g"))) {
    const major = Number.parseInt(match[1], 10);
    // apksig itself prints "0.9"; real build-tools versions are >= 10 (e.g. 29.0.3, 33.0.2, 34.0.0).
    if (Number.isInteger(major) && major >= 10) {
      return major;
    }
  }

  const pathCandidates = [resolvedBinaryPath, binaryPath].filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  for (const candidate of pathCandidates) {
    const match = BUILD_TOOLS_PATH_PATTERN.exec(candidate);
    if (match) {
      return Number.parseInt(match[1], 10);
    }
  }

  return null;
}

async function verifyToolPair(
  aapt2Path: string,
  apksignerPath: string,
  runCommand: CommandRunner,
): Promise<AndroidBuildTools> {
  const aapt2Check = await safeRun(runCommand, [aapt2Path, "version"]);
  if (aapt2Check.exitCode !== 0) {
    throw new AndroidBuildToolsError(
      `aapt2 at "${aapt2Path}" failed to run (exit ${aapt2Check.exitCode}): ${aapt2Check.stderr || aapt2Check.stdout}`,
    );
  }

  const signerCheck = await safeRun(runCommand, [apksignerPath, "--version"]);
  if (signerCheck.exitCode !== 0) {
    throw new AndroidBuildToolsError(
      `apksigner at "${apksignerPath}" failed to run (exit ${signerCheck.exitCode}): ${signerCheck.stderr || signerCheck.stdout}`,
    );
  }

  const versionParts: Array<string> = [];
  for (const text of [signerCheck.stdout, signerCheck.stderr]) {
    const trimmed = text.trim();
    if (trimmed.length > 0) {
      versionParts.push(trimmed);
    }
  }
  const versionOutput = versionParts.join(" ");

  let resolvedSignerPath: string | undefined;
  try {
    resolvedSignerPath = await realpath(apksignerPath);
  } catch {
    resolvedSignerPath = undefined;
  }

  const major = parseBuildToolsMajorVersion(
    versionOutput,
    apksignerPath,
    resolvedSignerPath,
  );

  if (major === null) {
    throw new AndroidBuildToolsError(
      `Could not determine Android build-tools major version for apksigner at "${apksignerPath}" (output: "${versionOutput}"). ` +
        `Use Android SDK build-tools >= ${MIN_BUILD_TOOLS_MAJOR} (excluding ${BANNED_BUILD_TOOLS_MAJOR}.x).`,
    );
  }
  if (major < MIN_BUILD_TOOLS_MAJOR) {
    throw new AndroidBuildToolsError(
      `apksigner at "${apksignerPath}" is build-tools v${major}, which is below the minimum supported v${MIN_BUILD_TOOLS_MAJOR}.`,
    );
  }
  if (major === BANNED_BUILD_TOOLS_MAJOR) {
    throw new AndroidBuildToolsError(
      `apksigner at "${apksignerPath}" is build-tools v${BANNED_BUILD_TOOLS_MAJOR}.x, which is explicitly rejected. Install build-tools 34.0.0+ (or 30–32).`,
    );
  }

  return {
    aapt2Path,
    apksignerPath,
    buildToolsMajor: major,
    apksignerVersionOutput: versionOutput,
  };
}

async function collectCandidateToolPairs(
  env: Record<string, string | undefined>,
): Promise<Array<{ aapt2Path: string; apksignerPath: string }>> {
  const pairs: Array<{ aapt2Path: string; apksignerPath: string }> = [];
  const seen = new Set<string>();
  const addPair = (aapt2Path: string, apksignerPath: string): void => {
    const key = `${aapt2Path}\0${apksignerPath}`;
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push({ aapt2Path, apksignerPath });
    }
  };

  const sdkRoots = [
    env.ANDROID_HOME?.trim(),
    env.ANDROID_SDK_ROOT?.trim(),
  ].filter((root): root is string => Boolean(root));

  const sdkDirs: Array<{ dir: string; version: [number, number, number] }> = [];
  for (const sdkRoot of sdkRoots) {
    const btRoot = join(sdkRoot, "build-tools");
    let entries: Array<string>;
    try {
      entries = await readdir(btRoot);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const parsed = parseSemverTuple(entry);
      if (parsed) {
        sdkDirs.push({ dir: join(btRoot, entry), version: parsed });
      }
    }
  }

  // Sort descending by version, preferring valid majors over banned 33.x.
  sdkDirs.sort((a, b) => {
    const aValid =
      a.version[0] >= MIN_BUILD_TOOLS_MAJOR &&
      a.version[0] !== BANNED_BUILD_TOOLS_MAJOR;
    const bValid =
      b.version[0] >= MIN_BUILD_TOOLS_MAJOR &&
      b.version[0] !== BANNED_BUILD_TOOLS_MAJOR;
    if (aValid !== bValid) {
      return aValid ? -1 : 1;
    }
    if (b.version[0] !== a.version[0]) {
      return b.version[0] - a.version[0];
    }
    if (b.version[1] !== a.version[1]) {
      return b.version[1] - a.version[1];
    }
    return b.version[2] - a.version[2];
  });

  for (const item of sdkDirs) {
    const aapt2 = await findExecutableInDir(item.dir, ["aapt2", "aapt2.exe"]);
    const apksigner = await findExecutableInDir(item.dir, [
      "apksigner",
      "apksigner.bat",
    ]);
    if (aapt2 && apksigner) {
      addPair(aapt2, apksigner);
    }
  }

  const pathDirs = (env.PATH ?? "")
    .split(delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.length > 0);

  let pathAapt2: string | null = null;
  let pathApksigner: string | null = null;
  for (const dir of pathDirs) {
    if (!pathAapt2) {
      pathAapt2 = await findExecutableInDir(dir, ["aapt2", "aapt2.exe"]);
    }
    if (!pathApksigner) {
      pathApksigner = await findExecutableInDir(dir, [
        "apksigner",
        "apksigner.bat",
      ]);
    }
    if (pathAapt2 && pathApksigner) {
      addPair(pathAapt2, pathApksigner);
      break;
    }
  }

  return pairs;
}

async function findExecutableInDir(
  dir: string,
  names: ReadonlyArray<string>,
): Promise<string | null> {
  for (const name of names) {
    const fullPath = join(dir, name);
    try {
      await access(fullPath, fsConstants.X_OK);
      return fullPath;
    } catch {
      continue;
    }
  }
  return null;
}

async function safeRun(
  runCommand: CommandRunner,
  cmd: ReadonlyArray<string>,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  try {
    return await runCommand(cmd);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 127, stdout: "", stderr: message };
  }
}

function parseSemverTuple(name: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(name);
  if (!match) {
    return null;
  }
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    match[3] ? Number.parseInt(match[3], 10) : 0,
  ];
}
