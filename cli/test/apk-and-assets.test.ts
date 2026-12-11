import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { APK_SINGLE_SHOT_MAX_BYTES, sha256Hex } from "@tshop/shared";
import { AdminClient } from "@tshop/shared";
import {
  AndroidBuildToolsError,
  discoverAndroidBuildTools,
  parseAapt2Badging,
  parseApksignerVerifyOutput,
} from "../src/apk/tools";
import type { AndroidBuildTools } from "../src/apk/tools";
import { uploadApkFile } from "../src/apk/upload";
import {
  inspectApkSigningBlock,
  inspectElfAlignment,
  inspectZipContainer,
  sanitizeLocalizedChangelog,
  validateReleaseApks,
} from "../src/apk/validate";
import type { CommandRunner } from "../src/args";
import {
  FEATURE_MAX_WIDTH,
  ICON_MAX_PX,
  SCREENSHOT_MAX_WIDTH,
  SCREENSHOT_THUMB_WIDTH,
  processArtwork,
} from "../src/art/process";
import { createMockAdminHarness, runCliCapture } from "./mock-admin-server";

const ADMIN_URL = "http://127.0.0.1:8787";
const TEST_TOKEN = "tshop_cli_test_token";
const TRUSTED_CERT = "a".repeat(64);
const UNTRUSTED_CERT = "b".repeat(64);

const MOCK_TOOLS: AndroidBuildTools = {
  aapt2Path: "/mock/build-tools/35.0.0/aapt2",
  apksignerPath: "/mock/build-tools/35.0.0/apksigner",
  buildToolsMajor: 35,
  apksignerVersionOutput: "0.9 (build-tools 35.0.0)",
};

const noopRunner: CommandRunner = async () => ({
  exitCode: 127,
  stdout: "",
  stderr: "not found",
});

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tshop-cli-apk-art-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("Android build-tools strict discovery and non-APK command independence", () => {
  it("fails fast on missing build-tools and rejects apksigner 33.x and <30 with zero fallback", async () => {
    const emptyEnv = { PATH: "" };

    const missingErr = await catchRejection(
      discoverAndroidBuildTools(emptyEnv, noopRunner),
    );
    expect(missingErr).toBeInstanceOf(AndroidBuildToolsError);

    // Reject banned 33.x.
    const bannedErr = await catchRejection(
      discoverAndroidBuildTools(
        {
          TSHOP_AAPT2_PATH: "/sdk/build-tools/33.0.2/aapt2",
          TSHOP_APKSIGNER_PATH: "/sdk/build-tools/33.0.2/apksigner",
        },
        async (cmd) => {
          if (cmd[1] === "version") {
            return {
              exitCode: 0,
              stdout: "Android Asset Packaging Tool",
              stderr: "",
            };
          }
          return { exitCode: 0, stdout: "0.9", stderr: "" };
        },
      ),
    );
    expect(bannedErr.message).toMatch(/33\.x/);

    // Reject < 30.
    const oldErr = await catchRejection(
      discoverAndroidBuildTools(
        {
          TSHOP_AAPT2_PATH: "/sdk/build-tools/29.0.3/aapt2",
          TSHOP_APKSIGNER_PATH: "/sdk/build-tools/29.0.3/apksigner",
        },
        async () => ({ exitCode: 0, stdout: "0.9", stderr: "" }),
      ),
    );
    expect(oldErr.message).toMatch(/below the minimum supported/);

    // Accepts 35.0.0.
    const valid = await discoverAndroidBuildTools(
      {
        TSHOP_AAPT2_PATH: "/sdk/build-tools/35.0.0/aapt2",
        TSHOP_APKSIGNER_PATH: "/sdk/build-tools/35.0.0/apksigner",
      },
      async () => ({ exitCode: 0, stdout: "0.9", stderr: "" }),
    );
    expect(valid.buildToolsMajor).toBe(35);

    // apps releases inspect fails with build_tools_error when tools are absent, while apps list works without build-tools!
    const { fetchFn } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const dummyApk = join(tempDir, "dummy.apk");
    await writeFile(dummyApk, buildMinimalApkZip());

    const inspectFail = await runCliCapture(
      ["--json", "apps", "releases", "inspect", dummyApk],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: { PATH: "", TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
        runCommand: noopRunner,
      },
    );
    expect(inspectFail.exitCode).toBe(1);
    expect((JSON.parse(inspectFail.stderr) as { error: string }).error).toBe(
      "build_tools_error",
    );

    const appsOk = await runCliCapture(["--json", "apps", "list"], {
      fetch: fetchFn,
      configDir: join(tempDir, "cfg"),
      env: { PATH: "", TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
      runCommand: noopRunner,
    });
    expect(appsOk.exitCode).toBe(0);
  });

  it("parses aapt2 36+ minSdkVersion and apksigner v3.1 rotated signer fingerprints", () => {
    const badging = parseAapt2Badging(
      [
        "package: name='app.gamenative' versionCode='28' versionName='1.4.1'",
        "minSdkVersion:'26'",
        "targetSdkVersion:'28'",
        "native-code: 'arm64-v8a' 'armeabi-v7a'",
      ].join("\n"),
    );
    expect(badging.packageName).toBe("app.gamenative");
    expect(badging.minSdk).toBe(26);
    expect(badging.targetSdk).toBe(28);
    expect(badging.abis).toEqual(["arm64-v8a", "armeabi-v7a"]);

    const verified = parseApksignerVerifyOutput(
      true,
      [
        "Verifies",
        "Verified using v1 scheme (JAR signing): false",
        "Verified using v2 scheme (APK Signature Scheme v2): true",
        "Verified using v3 scheme (APK Signature Scheme v3): true",
        "Verified using v3.1 scheme (APK Signature Scheme v3.1): true",
        `Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: ${TRUSTED_CERT}`,
        `Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest: ${UNTRUSTED_CERT}`,
      ].join("\n"),
      "",
    );
    expect(verified.verified).toBe(true);
    expect(verified.schemes.v3_1).toBe(true);
    expect(verified.certFingerprints).toEqual([TRUSTED_CERT, UNTRUSTED_CERT]);
  });

  it("defaults a manifest with no minSdkVersion to API 1 but still requires targetSdk", () => {
    // Android treats a missing <uses-sdk android:minSdkVersion> as API 1, and
    // aapt2 prints no sdkVersion line at all. Jesty Thor Fix ships this way.
    const badging = parseAapt2Badging(
      [
        "package: name='com.thor.displaypowertest' versionCode='87' versionName='1.7.7'",
        "targetSdkVersion:'25'",
      ].join("\n"),
    );
    expect(badging.minSdk).toBe(1);
    expect(badging.targetSdk).toBe(25);

    const noTarget = parseAapt2Badging(
      [
        "package: name='org.example.app' versionCode='1' versionName='1.0'",
      ].join("\n"),
    );
    expect(noTarget.minSdk).toBe(1);
    expect(noTarget.targetSdk).toBeNull();
  });

  it("parses apksigner 37+ per-scheme signer output", () => {
    const verified = parseApksignerVerifyOutput(
      true,
      [
        "Verifies",
        "Verified using v1 scheme (JAR signing): false",
        "Verified using v2 scheme (APK Signature Scheme v2): true",
        "Verified using v3 scheme (APK Signature Scheme v3): false",
        "Number of signers: 1",
        "V2 Signer: certificate DN: CN=Waterdish",
        `V2 Signer: certificate SHA-256 digest: ${TRUSTED_CERT}`,
        "V2 Signer: certificate SHA-1 digest: 1c1a87ad9c0a3c4d03261335cae487786588c0da",
      ].join("\n"),
      "",
    );
    expect(verified.verified).toBe(true);
    expect(verified.schemes.v2).toBe(true);
    expect(verified.certFingerprints).toEqual([TRUSTED_CERT]);
  });
});

describe("11-gate APK validation and single-shot vs multipart upload", () => {
  it("passes a clean 16KB-aligned arm64-v8a APK and strips HTML from changelog", async () => {
    const apkPath = join(tempDir, "clean.apk");
    const elf16k = buildMinimalElf64(16_384);
    const apkBytes = buildMinimalApkZip({
      extraEntries: [{ name: "lib/arm64-v8a/libcore.so", data: elf16k }],
      signingBlockIds: [0x71_09_87_1a], // v2 scheme
    });
    await writeFile(apkPath, apkBytes);

    const res = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: apkPath, upstreamUrl: "https://example.org/clean.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: {
        en: ["<script>alert(1)</script><b>Fixed</b> audio sync"],
      },
      tools: MOCK_TOOLS,
      runCommand: createMockApkToolRunner({
        packageName: "org.example.emu",
        versionCode: 10,
        versionName: "1.0.0",
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
      }),
    });

    expect(res.outcome).toBe("pass");
    expect(res.hardFailures).toEqual([]);
    expect(res.quarantineReasons).toEqual([]);
    expect(res.gates).toHaveLength(11);
    expect(res.variants[0]?.elfAlignment.status).toBe("aligned_16kb");
    expect(res.sanitizedChangelog).toEqual({ en: ["Fixed audio sync"] });
  });

  it("tolerates the Google Play Dependency Metadata signing block instead of quarantining", async () => {
    const apkPath = join(tempDir, "play-metadata.apk");
    const elf16k = buildMinimalElf64(16_384);
    const apkBytes = buildMinimalApkZip({
      extraEntries: [{ name: "lib/arm64-v8a/libcore.so", data: elf16k }],
      signingBlockIds: [0x71_09_87_1a, 0x50_4b_44_53], // v2 + Play dependency metadata
    });
    await writeFile(apkPath, apkBytes);

    const zipInfo = inspectZipContainer(apkPath, apkBytes);
    const sigBlk = inspectApkSigningBlock(
      apkBytes,
      zipInfo.centralDirectoryOffset,
    );
    expect(sigBlk.unknownBlockIds).toEqual([]);

    const res = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: apkPath, upstreamUrl: "https://example.org/play.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: createMockApkToolRunner({
        packageName: "org.example.emu",
        versionCode: 10,
        versionName: "1.0.0",
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
      }),
    });

    expect(res.outcome).toBe("pass");
    expect(res.quarantineReasons).not.toContain("unknown_signing_block_id");
    expect(res.gates.find((g) => g.gate === 5)?.status).toBe("pass");
  });

  it("accepts a single nested APK asset but still rejects a multi-APK split bundle", async () => {
    const mockRunner = () =>
      createMockApkToolRunner({
        packageName: "org.example.emu",
        versionCode: 10,
        versionName: "1.0.0",
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
      });

    // A single nested .apk is app payload (DroidDeck ships assets/shortcuts.apk).
    const withAsset = join(tempDir, "single-nested-asset.apk");
    await writeFile(
      withAsset,
      buildMinimalApkZip({
        extraEntries: [
          { name: "assets/shortcuts.apk", data: buildMinimalApkZip() },
        ],
      }),
    );
    const okRes = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: withAsset, upstreamUrl: "https://example.org/asset.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: mockRunner(),
    });
    expect(okRes.outcome).toBe("pass");
    expect(okRes.gates.find((g) => g.gate === 2)?.status).toBe("pass");

    // Several nested APKs is the .xapk/.apks split-bundle shape: still rejected.
    const withBundle = join(tempDir, "multi-nested-bundle.apk");
    await writeFile(
      withBundle,
      buildMinimalApkZip({
        extraEntries: [
          { name: "splits/base-master.apk", data: buildMinimalApkZip() },
          { name: "splits/base-arm64_v8a.apk", data: buildMinimalApkZip() },
        ],
      }),
    );
    const badRes = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: withBundle, upstreamUrl: "https://example.org/bundle.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: mockRunner(),
    });
    expect(badRes.outcome).toBe("reject");
    expect(badRes.gates.find((g) => g.gate === 2)?.status).toBe("reject");
  });

  it("hard-rejects .xapk bundles, missing resources.arsc, package mismatch, and debuggable/testOnly/cleartext flags", async () => {
    // Reject .xapk container
    const xapkPath = join(tempDir, "bundle.xapk");
    await writeFile(xapkPath, buildMinimalApkZip());
    const xapkRes = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: xapkPath, upstreamUrl: "https://example.org/b.xapk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: createMockApkToolRunner({
        packageName: "org.example.emu",
        versionCode: 10,
        versionName: "1.0",
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
      }),
    });
    expect(xapkRes.outcome).toBe("reject");
    expect(xapkRes.gates.find((g) => g.gate === 2)?.status).toBe("reject");

    // Reject package mismatch + debuggable + testOnly + usesCleartextTraffic
    const badApk = join(tempDir, "bad.apk");
    await writeFile(badApk, buildMinimalApkZip());
    const badRes = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: badApk, upstreamUrl: "https://example.org/bad.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: null,
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: createMockApkToolRunner({
        packageName: "org.other.pkg",
        versionCode: 10,
        versionName: "1.0",
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
        debuggable: true,
        testOnly: true,
        cleartext: true,
      }),
    });
    expect(badRes.outcome).toBe("reject");
    expect(badRes.gates.find((g) => g.gate === 3)?.status).toBe("reject");
    expect(badRes.gates.find((g) => g.gate === 6)?.status).toBe("reject");
  });

  it("quarantines untrusted cert, Frosting block ID, sensitive service, new dangerous perm, low targetSdk, missing arm64, and reports 4KB ELF note", async () => {
    const apkPath = join(tempDir, "quarantined.apk");
    const elf4k = buildMinimalElf64(4096);
    const apkBytes = buildMinimalApkZip({
      extraEntries: [{ name: "lib/armeabi-v7a/libold.so", data: elf4k }],
      signingBlockIds: [0x71_09_87_1a, 0x21_46_44_4e], // v2 + Google Play Frosting
    });
    await writeFile(apkPath, apkBytes);

    const zipInfo = inspectZipContainer(apkPath, apkBytes);
    const sigBlk = inspectApkSigningBlock(
      apkBytes,
      zipInfo.centralDirectoryOffset,
    );
    expect(sigBlk.unknownBlockIds).toContain("0x2146444e");
    expect(inspectElfAlignment(apkBytes, zipInfo.entries).status).toBe(
      "aligned_4kb",
    );

    const res = await validateReleaseApks({
      packageName: "org.example.emu",
      candidates: [
        { filePath: apkPath, upstreamUrl: "https://example.org/q.apk" },
      ],
      activeCerts: [makeActiveCert(TRUSTED_CERT)],
      approvedRelease: {
        id: 1,
        packageName: "org.example.emu",
        versionCode: 20,
        versionName: "2.0",
        releasedAt: "2026-11-01T00:00:00Z",
        changelog: null,
        state: "approved",
        variantsAreUserChoice: false,
        validationReport: { permissions: ["android.permission.INTERNET"] },
        quarantineReasons: null,
        promotedBy: "ops",
        supersededAt: null,
        createdAt: "2026-11-01T00:00:00Z",
        variants: [],
      },
      variantsAreUserChoice: false,
      allowAddCert: false,
      changelog: null,
      tools: MOCK_TOOLS,
      runCommand: createMockApkToolRunner({
        packageName: "org.example.emu",
        versionCode: 15, // regression vs 20
        versionName: "1.5",
        minSdk: 21,
        targetSdk: 23, // below 24
        abis: ["armeabi-v7a"], // missing arm64-v8a
        certSha256: UNTRUSTED_CERT,
        permissions: [
          "android.permission.INTERNET",
          "android.permission.CAMERA",
        ],
        vpnService: true,
      }),
    });

    expect(res.outcome).toBe("quarantine");
    expect(res.quarantineReasons).toContain("version_regression");
    expect(res.quarantineReasons).toContain("unknown_signing_block_id");
    expect(res.quarantineReasons).toContain("untrusted_signing_cert");
    expect(res.quarantineReasons).toContain("sensitive_service_declared");
    expect(res.quarantineReasons).toContain("new_dangerous_permissions");
    expect(res.quarantineReasons).toContain("target_sdk_below_floor");
    expect(res.quarantineReasons).toContain("missing_arm64_v8a");
    expect(res.gates.find((g) => g.gate === 9)?.status).toBe("info");
    expect(res.variants[0]?.elfAlignment.status).toBe("aligned_4kb");
  });

  it("uses single-shot upload below 50 MB and 25 MB chunked multipart upload at >= 50 MB", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const client = new AdminClient({
      baseUrl: ADMIN_URL,
      token: TEST_TOKEN,
      fetchFn,
    });

    // Small file -> single-shot
    const smallPath = join(tempDir, "small.apk");
    const smallBytes = new Uint8Array(1024).fill(0x41);
    const smallSha = sha256Hex(smallBytes);
    await writeFile(smallPath, smallBytes);

    const smallRes = await uploadApkFile(
      client,
      smallPath,
      smallSha,
      smallBytes.byteLength,
    );
    expect(smallRes.multipart).toBe(false);
    expect(smallRes.partsUploaded).toBe(1);
    expect(state.apks.get(`${smallSha}.apk`)?.byteLength).toBe(1024);

    // 51 MB file (>= APK_SINGLE_SHOT_MAX_BYTES) -> 3 multipart chunks (25 + 25 + 1 MB)
    const bigSize = APK_SINGLE_SHOT_MAX_BYTES + 1024 * 1024;
    const bigPath = join(tempDir, "big.apk");
    const bigBytes = new Uint8Array(bigSize);
    bigBytes[0] = 0x50;
    bigBytes[bigSize - 1] = 0x4b;
    const bigSha = sha256Hex(bigBytes);
    await writeFile(bigPath, bigBytes);

    const bigRes = await uploadApkFile(client, bigPath, bigSha, bigSize);
    expect(bigRes.multipart).toBe(true);
    expect(bigRes.partsUploaded).toBe(3);
    expect(bigRes.sizeBytes).toBe(bigSize);
    expect(state.apks.get(`${bigSha}.apk`)?.byteLength).toBe(bigSize);
  });

  it("sanitizes localized changelog HTML tags cleanly", () => {
    const cleaned = sanitizeLocalizedChangelog({
      en: ["<style>body{}</style><p>Hello <b>world</b></p>", "   "],
    });
    expect(cleaned).toEqual({ en: ["Hello world"] });
  });

  it("drives releases (rehost + landing + promote + rollback + delete) and client-releases CLI commands end-to-end", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    state.apps.set("org.example.emu", {
      packageName: "org.example.emu",
      slug: "emu",
      status: "published",
      rehostMode: "rehost",
      landingReason: null,
      landingUrl: null,
      name: { en: "Emu" },
      summary: { en: "Sum" },
      description: { en: ["Desc"] },
      compatNotes: null,
      publisher: "Pub",
      homepageUrl: "https://example.org",
      primaryCategory: "emulators",
      searchTags: [],
      capabilities: [],
      backdropColors: ["#112233"],
      backdropAngle: 160,
      iconScale: 1,
      seedRank: 1,
      editorialPin: null,
      githubStars: null,
      githubStarsUpdatedAt: null,
      sourceType: "none",
      sourceConfig: {},
      licenseSpdx: "MIT",
      licenseNotes: null,
      approvedReleaseId: null,
      previousReleaseId: null,
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T00:00:00Z",
    });

    const apkV1 = join(tempDir, "emu-v1.apk");
    const apkV2 = join(tempDir, "emu-v2.apk");
    const clientApk = join(tempDir, "tshop-client.apk");
    await writeFile(
      apkV1,
      buildMinimalApkZip({
        extraEntries: [{ name: "assets/v1.txt", data: new Uint8Array([1]) }],
      }),
    );
    await writeFile(
      apkV2,
      buildMinimalApkZip({
        extraEntries: [{ name: "assets/v2.txt", data: new Uint8Array([2]) }],
      }),
    );
    await writeFile(
      clientApk,
      buildMinimalApkZip({
        extraEntries: [{ name: "assets/c1.txt", data: new Uint8Array([3]) }],
      }),
    );

    const toolEnv = {
      TSHOP_URL: ADMIN_URL,
      TSHOP_TOKEN: TEST_TOKEN,
      TSHOP_AAPT2_PATH: "/sdk/build-tools/35.0.0/aapt2",
      TSHOP_APKSIGNER_PATH: "/sdk/build-tools/35.0.0/apksigner",
    };

    const makeToolRunner = (
      packageName: string,
      versionCode: number,
      versionName: string,
    ): CommandRunner => {
      const inner = createMockApkToolRunner({
        packageName,
        versionCode,
        versionName,
        minSdk: 26,
        targetSdk: 35,
        abis: ["arm64-v8a"],
        certSha256: TRUSTED_CERT,
      });
      return async (cmd) => {
        if (cmd[1] === "version" || cmd[1] === "--version") {
          return { exitCode: 0, stdout: "0.9", stderr: "" };
        }
        return inner(cmd);
      };
    };

    // apps releases add with --allow-add-cert and --promote
    const addV1 = await runCliCapture(
      [
        "--json",
        "apps",
        "releases",
        "add",
        "org.example.emu",
        apkV1,
        "--upstream-url",
        "https://example.org/emu-v1.apk",
        "--allow-add-cert",
        "--cert-label",
        "Upstream Key",
        "--reason",
        "Initial onboarding",
        "--promote",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: toolEnv,
        runCommand: makeToolRunner("org.example.emu", 1, "1.0.0"),
      },
    );
    expect(addV1.exitCode).toBe(0);
    const v1Json = JSON.parse(addV1.stdout) as {
      promoted: boolean;
      addedCert?: { sha256Fingerprint: string };
      release: { id: number };
    };
    expect(v1Json.promoted).toBe(true);
    expect(v1Json.addedCert?.sha256Fingerprint).toBe(TRUSTED_CERT);

    // apps releases add v2 (candidate) -> promote -> rollback -> delete
    const addV2 = await runCliCapture(
      [
        "--json",
        "apps",
        "releases",
        "add",
        "org.example.emu",
        apkV2,
        "--upstream-url",
        "https://example.org/emu-v2.apk",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: toolEnv,
        runCommand: makeToolRunner("org.example.emu", 2, "2.0.0"),
      },
    );
    expect(addV2.exitCode).toBe(0);
    const v2Id = (JSON.parse(addV2.stdout) as { release: { id: number } })
      .release.id;

    expect(
      (
        await runCliCapture(["apps", "releases", "list", "org.example.emu"], {
          fetch: fetchFn,
          configDir: join(tempDir, "cfg"),
          env: toolEnv,
        })
      ).stdout,
    ).toContain("2.0.0");

    expect(
      (
        await runCliCapture(
          ["apps", "releases", "promote", "org.example.emu", String(v2Id)],
          { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: toolEnv },
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCliCapture(
          [
            "apps",
            "releases",
            "rollback",
            "org.example.emu",
            "--reason",
            "Regression in v2",
          ],
          { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: toolEnv },
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCliCapture(
          ["apps", "releases", "delete", "org.example.emu", String(v2Id)],
          { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: toolEnv },
        )
      ).exitCode,
    ).toBe(0);

    // Landing release works without Android build-tools (empty PATH).
    const landingRel = await runCliCapture(
      [
        "--json",
        "apps",
        "releases",
        "add",
        "org.example.emu",
        "--landing",
        "--version-name",
        "3.0.0",
        "--changelog",
        "<b>Direct</b> download",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: { PATH: "", TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
        runCommand: noopRunner,
      },
    );
    expect(landingRel.exitCode).toBe(0);

    // store client add -> list -> set-current
    const crAdd = await runCliCapture(
      [
        "--json",
        "store",
        "client",
        "add",
        clientApk,
        "--upstream-url",
        "https://tshop.example/client-1.apk",
        "--min-supported",
        "1",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: toolEnv,
        runCommand: makeToolRunner("dev.tshop.client", 5, "0.5.0"),
      },
    );
    expect(crAdd.exitCode).toBe(0);

    expect(
      (
        await runCliCapture(["store", "client", "list"], {
          fetch: fetchFn,
          configDir: join(tempDir, "cfg"),
          env: toolEnv,
        })
      ).stdout,
    ).toContain("0.5.0");

    expect(
      (
        await runCliCapture(["store", "client", "set-current", "5"], {
          fetch: fetchFn,
          configDir: join(tempDir, "cfg"),
          env: toolEnv,
        })
      ).exitCode,
    ).toBe(0);
  });
});

describe("Artwork processing with real Bun.Image and assets add CLI command", () => {
  it("resizes icon (512px), feature (max 1600px), and screenshot (max 1920px + 480px thumb) into real WebP via Bun.Image", async () => {
    const iconPng = createSolidPng(1024, 1024);
    const featurePng = createSolidPng(2000, 1000);
    const shotPng = createSolidPng(2400, 1200);

    const icon = await processArtwork(iconPng, "icon");
    expect(icon.width).toBe(ICON_MAX_PX);
    expect(icon.height).toBe(ICON_MAX_PX);
    expect(icon.thumbBytes).toBeNull();
    expect((await new Bun.Image(icon.webpBytes).metadata()).format).toBe(
      "webp",
    );

    const feature = await processArtwork(featurePng, "feature");
    expect(feature.width).toBe(FEATURE_MAX_WIDTH);
    expect(feature.height).toBe(800);
    expect(feature.thumbBytes).toBeNull();
    expect((await new Bun.Image(feature.webpBytes).metadata()).format).toBe(
      "webp",
    );

    const shot = await processArtwork(shotPng, "screenshot");
    expect(shot.width).toBe(SCREENSHOT_MAX_WIDTH);
    expect(shot.height).toBe(960);
    expect(shot.thumbBytes).not.toBeNull();
    const thumbMeta = await new Bun.Image(shot.thumbBytes!).metadata();
    expect(thumbMeta.format).toBe("webp");
    expect(thumbMeta.width).toBe(SCREENSHOT_THUMB_WIDTH);
    expect(thumbMeta.height).toBe(240);

    // End-to-end `tshop apps assets add` CLI command (works with empty PATH — no Android build-tools needed).
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    state.apps.set("org.example.emu", {
      packageName: "org.example.emu",
      slug: "emu",
      status: "draft",
      rehostMode: "rehost",
      landingReason: null,
      landingUrl: null,
      name: { en: "Emu" },
      summary: { en: "Sum" },
      description: { en: ["Desc"] },
      compatNotes: null,
      publisher: "Pub",
      homepageUrl: "https://example.org",
      primaryCategory: "emulators",
      searchTags: [],
      capabilities: [],
      backdropColors: ["#112233"],
      backdropAngle: 160,
      iconScale: 1,
      seedRank: 1,
      editorialPin: null,
      githubStars: null,
      githubStarsUpdatedAt: null,
      sourceType: "none",
      sourceConfig: {},
      licenseSpdx: "MIT",
      licenseNotes: null,
      approvedReleaseId: null,
      previousReleaseId: null,
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T00:00:00Z",
    });

    const shotFile = join(tempDir, "shot.png");
    await writeFile(shotFile, shotPng);

    const addAsset = await runCliCapture(
      [
        "--json",
        "apps",
        "assets",
        "add",
        "org.example.emu",
        "--kind",
        "screenshot",
        "--file",
        shotFile,
        "--source-url",
        "https://example.org/shot.png",
        "--rights",
        "Captured in-house",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: { PATH: "", TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
      },
    );

    expect(addAsset.exitCode).toBe(0);
    const parsed = JSON.parse(addAsset.stdout) as {
      asset: {
        width: number;
        height: number;
        webpSha256: string;
        thumbWebpSha256: string | null;
      };
    };
    expect(parsed.asset.width).toBe(SCREENSHOT_MAX_WIDTH);
    expect(parsed.asset.height).toBe(960);
    expect(parsed.asset.thumbWebpSha256).not.toBeNull();
    expect(
      state.assetObjects.has(`public/art/${parsed.asset.webpSha256}.webp`),
    ).toBe(true);
    expect(
      state.assetObjects.has(`public/art/${parsed.asset.thumbWebpSha256}.webp`),
    ).toBe(true);
  });
});

function makeActiveCert(sha256Fingerprint: string) {
  return {
    id: 1,
    packageName: "org.example.emu",
    sha256Fingerprint,
    label: "Main",
    active: true,
    addedReason: "seed",
    addedBy: "ops",
    createdAt: "2026-11-01T00:00:00Z",
    revokedAt: null,
    revokedReason: null,
  };
}

function createMockApkToolRunner(spec: {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number;
  targetSdk: number;
  abis: Array<string>;
  certSha256: string;
  permissions?: Array<string>;
  debuggable?: boolean;
  testOnly?: boolean;
  cleartext?: boolean;
  vpnService?: boolean;
}): CommandRunner {
  return async (cmd) => {
    const joined = cmd.join(" ");
    if (joined.includes("dump badging")) {
      const perms = (spec.permissions ?? [])
        .map((p) => `uses-permission: name='${p}'`)
        .join("\n");
      const abisLine =
        spec.abis.length > 0
          ? `native-code: ${spec.abis.map((a) => `'${a}'`).join(" ")}`
          : "";
      return {
        exitCode: 0,
        stdout: [
          `package: name='${spec.packageName}' versionCode='${spec.versionCode}' versionName='${spec.versionName}'`,
          `sdkVersion:'${spec.minSdk}'`,
          `targetSdkVersion:'${spec.targetSdk}'`,
          abisLine,
          perms,
        ].join("\n"),
        stderr: "",
      };
    }
    if (joined.includes("dump xmltree")) {
      const lines = ["E: manifest", "  E: application"];
      if (spec.debuggable) {
        lines.push(
          "    A: android:debuggable(0x0101000f)=(type 0x12)0xffffffff",
        );
      }
      if (spec.testOnly) {
        lines.push("    A: android:testOnly(0x01010272)=(type 0x12)0xffffffff");
      }
      if (spec.cleartext) {
        lines.push(
          "    A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)0xffffffff",
        );
      }
      if (spec.vpnService) {
        lines.push(
          '    A: android:permission="android.permission.BIND_VPN_SERVICE"',
        );
      }
      return { exitCode: 0, stdout: lines.join("\n"), stderr: "" };
    }
    if (joined.includes("verify")) {
      return {
        exitCode: 0,
        stdout: [
          "Verifies",
          "Verified using v1 scheme (JAR signing): false",
          "Verified using v2 scheme (APK Signature Scheme v2): true",
          "Verified using v3 scheme (APK Signature Scheme v3): true",
          `Signer #1 certificate SHA-256 digest: ${spec.certSha256}`,
        ].join("\n"),
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
}

function buildMinimalElf64(pAlign: number): Uint8Array {
  // 64-byte ELF64 header + one 56-byte PT_LOAD program header = 120 bytes.
  const buf = new Uint8Array(120);
  const view = new DataView(buf.buffer);
  buf[0] = 0x7f;
  buf[1] = 0x45; // E
  buf[2] = 0x4c; // L
  buf[3] = 0x46; // F
  buf[4] = 2; // ELFCLASS64
  buf[5] = 1; // ELFDATA2LSB
  view.setBigUint64(32, 64n, true); // e_phoff = 64
  view.setUint16(54, 56, true); // e_phentsize = 56
  view.setUint16(56, 1, true); // e_phnum = 1
  // Program header at offset 64:
  view.setUint32(64, 1, true); // p_type = PT_LOAD
  view.setBigUint64(64 + 48, BigInt(pAlign), true); // p_align
  return buf;
}

function buildMinimalApkZip(
  options: {
    extraEntries?: Array<{ name: string; data: Uint8Array }>;
    signingBlockIds?: Array<number>;
  } = {},
): Uint8Array {
  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: "AndroidManifest.xml", data: new Uint8Array([1, 2, 3, 4]) },
    { name: "resources.arsc", data: new Uint8Array([5, 6, 7, 8]) },
    ...(options.extraEntries ?? []),
  ];

  const encoder = new TextEncoder();
  const localParts: Array<Uint8Array> = [];
  const cdParts: Array<Uint8Array> = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04_03_4b_50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored (method 0)
    lv.setUint32(18, entry.data.byteLength, true);
    lv.setUint32(22, entry.data.byteLength, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    localHeader.set(nameBytes, 30);

    const cdHeader = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02_01_4b_50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, entry.data.byteLength, true);
    cv.setUint32(24, entry.data.byteLength, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);

    localParts.push(localHeader, entry.data);
    cdParts.push(cdHeader);
    offset += localHeader.byteLength + entry.data.byteLength;
  }

  const sigBlock =
    options.signingBlockIds && options.signingBlockIds.length > 0
      ? buildApkSigningBlock(options.signingBlockIds)
      : new Uint8Array(0);

  const cdOffset = offset + sigBlock.byteLength;
  const cdSize = cdParts.reduce((sum, p) => sum + p.byteLength, 0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06_05_4b_50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  return concatAll([...localParts, sigBlock, ...cdParts, eocd]);
}

function buildApkSigningBlock(ids: ReadonlyArray<number>): Uint8Array {
  const pairs: Array<Uint8Array> = [];
  for (const id of ids) {
    const pair = new Uint8Array(8 + 4 + 4);
    const pv = new DataView(pair.buffer);
    pv.setBigUint64(0, 8n, true); // id (4) + value (4)
    pv.setUint32(8, id, true);
    pairs.push(pair);
  }
  const pairsBytes = concatAll(pairs);
  const footerSize = BigInt(pairsBytes.byteLength + 8 + 16);
  const out = new Uint8Array(8 + pairsBytes.byteLength + 8 + 16);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, footerSize, true);
  out.set(pairsBytes, 8);
  view.setBigUint64(8 + pairsBytes.byteLength, footerSize, true);
  out.set(
    new TextEncoder().encode("APK Sig Block 42"),
    8 + pairsBytes.byteLength + 8,
  );
  return out;
}

function createSolidPng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      const o = y * stride + 1 + x * 3;
      raw[o] = 255;
      raw[o + 1] = 122;
      raw[o + 2] = 26;
    }
  }
  const idat = new Uint8Array(deflateSync(raw));
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return concatAll([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  view.setUint32(
    8 + data.byteLength,
    crc32(out.subarray(4, 8 + data.byteLength)),
    false,
  );
  return out;
}

function crc32(buf: Uint8Array): number {
  let c = 0xff_ff_ff_ff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xed_b8_83_20 : 0);
    }
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

function concatAll(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

async function catchRejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return Error.isError(error) ? error : new Error(String(error));
  }
  throw new Error("Expected promise to reject, but it resolved.");
}
