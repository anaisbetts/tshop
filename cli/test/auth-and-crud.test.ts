import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEV_KEY_ID,
  DEV_PRIVATE_SEED_BASE64,
  DEV_PUBLIC_KEY_BASE64,
  derivePublicKeyBase64,
  signPointer,
} from "@tshop/shared";
import type { JsonObject } from "@tshop/shared";
import type { LoopbackCallbackResult } from "../src/args";
import {
  credentialsFilePath,
  deleteCredentials,
  loadCredentials,
  loadCredentialsStore,
  resolveConnection,
  saveCredentials,
} from "../src/config";
import { createMockAdminHarness, runCliCapture } from "./mock-admin-server";

const ADMIN_URL = "http://127.0.0.1:8787";
const TEST_TOKEN = "tshop_cli_test_token";
const CERT_SHA = "a".repeat(64);

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tshop-cli-auth-crud-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("CLI auth, credentials permissions, and global overrides", () => {
  it("completes browser loopback login, stores 0600 credentials in 0700 dir, runs whoami, and revokes on logout", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const configDir = join(tempDir, "cfg");
    let capturedCallback: LoopbackCallbackResult = {};

    const loginRes = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "login"],
      {
        fetch: fetchFn,
        configDir,
        env: {},
        serveLoopback: () => ({
          port: 49_152,
          waitForCallback: async () => capturedCallback,
          stop: () => undefined,
        }),
        openBrowser: async (loginUrl) => {
          // Simulate browser following /auth/cli redirect to loopback callback.
          const redirectRes = await fetchFn(loginUrl);
          expect(redirectRes.status).toBe(302);
          const loc = new URL(redirectRes.headers.get("Location")!);
          capturedCallback = {
            code: loc.searchParams.get("code") ?? undefined,
            state: loc.searchParams.get("state") ?? undefined,
          };
        },
      },
    );

    expect(loginRes.exitCode).toBe(0);
    const loginJson = JSON.parse(loginRes.stdout) as {
      actor: string;
      credentialsPath: string;
    };
    expect(loginJson.actor).toBe("dev@localhost");

    // Verify 0700 dir and 0600 credentials file permissions.
    const dirMode = (await stat(configDir)).mode & 0o777;
    const fileMode = (await stat(credentialsFilePath(configDir))).mode & 0o777;
    expect(dirMode).toBe(0o700);
    expect(fileMode).toBe(0o600);

    // whoami reads stored credentials.
    const whoami = await runCliCapture(["--json", "whoami"], {
      fetch: fetchFn,
      configDir,
      env: {},
    });
    expect(whoami.exitCode).toBe(0);
    const whoamiJson = JSON.parse(whoami.stdout) as {
      actor: string;
      authSource: string;
      authKind: string;
    };
    expect(whoamiJson.actor).toBe("dev@localhost");
    expect(whoamiJson.authSource).toBe("credentials");
    expect(whoamiJson.authKind).toBe("cli_token");

    // logout revokes token on server and deletes local credentials.json.
    const logout = await runCliCapture(["--json", "logout"], {
      fetch: fetchFn,
      configDir,
      env: {},
    });
    expect(logout.exitCode).toBe(0);
    const logoutJson = JSON.parse(logout.stdout) as {
      remoteRevoked: boolean;
      removedLocal: boolean;
    };
    expect(logoutJson.remoteRevoked).toBe(true);
    expect(logoutJson.removedLocal).toBe(true);
    expect(state.revokedTokens.size).toBe(1);
  });

  it("auto-selects manual code login over SSH without opening browser or binding loopback, and supports --manual/--loopback overrides", async () => {
    const { fetchFn } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const configDir = join(tempDir, "cfg-ssh");
    let browserOpened = false;
    let loopbackStarted = false;

    const sshLogin = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "login"],
      {
        fetch: fetchFn,
        configDir,
        env: { SSH_CONNECTION: "100.64.0.2 51234 100.64.0.1 22" },
        serveLoopback: () => {
          loopbackStarted = true;
          return {
            port: 49_153,
            waitForCallback: async () => ({}),
            stop: () => undefined,
          };
        },
        openBrowser: () => {
          browserOpened = true;
        },
        promptLine: async () => {
          // Simulate opening the printed manual login URL from another machine's browser.
          return "";
        },
      },
    );
    // Empty input aborts cleanly without starting loopback or opening browser.
    expect(sshLogin.exitCode).toBe(1);
    expect(browserOpened).toBe(false);
    expect(loopbackStarted).toBe(false);
    expect(sshLogin.stderr).toContain("SSH session detected");
    expect(sshLogin.stderr).toContain("mode=manual");

    // Full end-to-end SSH login: follow printed manual URL, paste code into prompt.
    let printedUrl = "";
    const stderrLines: Array<string> = [];
    const sshSuccess = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "login"],
      {
        fetch: fetchFn,
        configDir,
        env: { SSH_TTY: "/dev/pts/1" },
        stderr: (line) => {
          stderrLines.push(line);
          const urlMatch = /(https?:\/\/[^\s]+)/.exec(line);
          if (urlMatch) {
            printedUrl = urlMatch[1];
          }
        },
        openBrowser: () => {
          browserOpened = true;
        },
        serveLoopback: () => {
          loopbackStarted = true;
          return {
            port: 49_154,
            waitForCallback: async () => ({}),
            stop: () => undefined,
          };
        },
        promptLine: async () => {
          expect(printedUrl).toContain("mode=manual");
          const pageRes = await fetchFn(printedUrl);
          expect(pageRes.status).toBe(200);
          const html = await pageRes.text();
          const codeMatch = /<code id="auth-code">([^<]+)<\/code>/.exec(html);
          expect(codeMatch).not.toBeNull();
          return `  ${codeMatch![1]}  `;
        },
      },
    );

    expect(sshSuccess.exitCode).toBe(0);
    expect(browserOpened).toBe(false);
    expect(loopbackStarted).toBe(false);
    const sshJson = JSON.parse(sshSuccess.stdout) as { actor: string };
    expect(sshJson.actor).toBe("dev@localhost");

    // --loopback overrides SSH auto-detection.
    let capturedCallback: LoopbackCallbackResult = {};
    const loopbackOverride = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "login", "--loopback"],
      {
        fetch: fetchFn,
        configDir,
        env: { SSH_CLIENT: "100.64.0.2 51234 22" },
        serveLoopback: () => {
          loopbackStarted = true;
          return {
            port: 49_155,
            waitForCallback: async () => capturedCallback,
            stop: () => undefined,
          };
        },
        openBrowser: async (loginUrl) => {
          const redirectRes = await fetchFn(loginUrl);
          expect(redirectRes.status).toBe(302);
          const loc = new URL(redirectRes.headers.get("Location")!);
          capturedCallback = {
            code: loc.searchParams.get("code") ?? undefined,
            state: loc.searchParams.get("state") ?? undefined,
          };
        },
      },
    );
    expect(loopbackOverride.exitCode).toBe(0);
    expect(loopbackStarted).toBe(true);

    // Passing both --manual and --loopback fails with usage error (exit 2).
    const conflicting = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "login", "--manual", "--loopback"],
      {
        fetch: fetchFn,
        configDir,
        env: {},
      },
    );
    expect(conflicting.exitCode).toBe(2);
  });

  it("supports login --token and global env/flag overrides (--token, --job-token)", async () => {
    const { fetchFn } = createMockAdminHarness({
      cliToken: TEST_TOKEN,
      job: {
        id: "job-7",
        token: "tshop_job_xyz",
        actor: "signer@tshop.example",
        status: "running",
      },
    });
    const configDir = join(tempDir, "cfg-token");

    const loginToken = await runCliCapture(
      ["--json", "--url", ADMIN_URL, "--token", TEST_TOKEN, "login"],
      { fetch: fetchFn, configDir, env: {} },
    );
    expect(loginToken.exitCode).toBe(0);

    const jobWhoami = await runCliCapture(["--json", "whoami"], {
      fetch: fetchFn,
      configDir,
      env: { TSHOP_JOB_TOKEN: "tshop_job_xyz" },
    });
    expect(jobWhoami.exitCode).toBe(0);
    const parsed = JSON.parse(jobWhoami.stdout) as {
      authKind: string;
      authSource: string;
      jobId: string;
    };
    expect(parsed.authKind).toBe("job_token");
    expect(parsed.authSource).toBe("job-token");
    expect(parsed.jobId).toBe("job-7");
  });

  it("stores per-origin credentials without clobbering or leaking tokens and migrates v1 format", async () => {
    const configDir = join(tempDir, "cfg-multi");

    // 1. Legacy v1 single-origin credentials migrate transparently on read and save.
    await Bun.write(
      credentialsFilePath(configDir),
      JSON.stringify({
        url: "https://staging.tshop.dev/",
        token: "tok_staging_v1",
        actor: "anais@staging",
        expiresAt: "2026-12-31T00:00:00Z",
      }),
    );

    const migrated = await loadCredentials(configDir);
    expect(migrated).toEqual({
      url: "https://staging.tshop.dev",
      token: "tok_staging_v1",
      actor: "anais@staging",
      expiresAt: "2026-12-31T00:00:00Z",
    });

    // 2. Saving prod credentials keeps staging intact in v2 format.
    await saveCredentials(configDir, {
      url: "https://tshop.dev",
      token: "tok_prod_v2",
      actor: "anais@prod",
      expiresAt: "2026-12-31T00:00:00Z",
    });

    const store = await loadCredentialsStore(configDir);
    expect(store?.version).toBe(2);
    expect(store?.defaultUrl).toBe("https://tshop.dev");
    expect(Object.keys(store?.origins ?? {}).sort()).toEqual([
      "https://staging.tshop.dev",
      "https://tshop.dev",
    ]);

    // 3. resolveConnection matches exact origin and does NOT leak default token to unknown origins.
    const stagingConn = await resolveConnection(
      { url: "https://staging.tshop.dev", json: false },
      {},
      configDir,
    );
    expect(stagingConn.token).toBe("tok_staging_v1");
    expect(stagingConn.authSource).toBe("credentials");

    const localConn = await resolveConnection(
      { url: "http://127.0.0.1:8787", json: false },
      {},
      configDir,
    );
    expect(localConn.token).toBeNull();
    expect(localConn.authSource).toBe("none");

    // 4. Deleting one origin preserves the other.
    expect(await deleteCredentials(configDir, "https://tshop.dev")).toBe(true);
    expect(await loadCredentials(configDir, "https://tshop.dev")).toBeNull();
    expect(
      (await loadCredentials(configDir, "https://staging.tshop.dev"))?.token,
    ).toBe("tok_staging_v1");
  });
});

describe("CLI apps, certs, ops, and keys commands", () => {
  it("runs apps add/list/get/apply/edit/set/publish/delist/delete and certs CRUD", async () => {
    const { fetchFn } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const deps = {
      fetch: fetchFn,
      configDir: join(tempDir, "cfg"),
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
    };

    // apps add via flags (auto-wraps plain strings to { en: ... }).
    const addRes = await runCliCapture(
      [
        "--json",
        "apps",
        "add",
        "--package",
        "org.example.app",
        "--slug",
        "example-app",
        "--name",
        "Example App",
        "--summary",
        "Short summary",
        "--description",
        "Line one",
        "--publisher",
        "Example Org",
        "--homepage",
        "https://example.org",
        "--category",
        "utilities",
        "--license",
        "MIT",
        "--seed-rank",
        "5",
      ],
      deps,
    );
    expect(addRes.exitCode).toBe(0);
    const added = JSON.parse(addRes.stdout) as {
      app: { name: { en: string }; seedRank: number };
    };
    expect(added.app.name).toEqual({ en: "Example App" });
    expect(added.app.seedRank).toBe(5);

    // apps apply -f <file> updates existing app idempotently and creates new app.
    const applyFile = join(tempDir, "app.json");
    await writeFile(
      applyFile,
      JSON.stringify({
        packageName: "org.example.app",
        slug: "example-app",
        name: "Example App Updated",
        summary: "Updated summary",
        description: ["Updated paragraph."],
        publisher: "Example Org",
        homepageUrl: "https://example.org",
        primaryCategory: "utilities",
        backdropColors: ["#112233"],
        seedRank: 3,
        licenseSpdx: "MIT",
      }),
      "utf8",
    );

    const applyUpdate = await runCliCapture(
      ["--json", "apps", "apply", "-f", applyFile],
      deps,
    );
    expect(applyUpdate.exitCode).toBe(0);
    expect((JSON.parse(applyUpdate.stdout) as { action: string }).action).toBe(
      "updated",
    );

    // apps edit with mocked $EDITOR command modifying temp JSON file.
    const editRes = await runCliCapture(
      ["--json", "apps", "edit", "org.example.app"],
      {
        ...deps,
        env: { ...deps.env, EDITOR: "mock-editor" },
        runCommand: async (cmd) => {
          const tempFile = cmd.at(-1) ?? "";
          const doc = JSON.parse(
            await readFile(tempFile, "utf8"),
          ) as JsonObject;
          doc.seedRank = 9;
          await writeFile(
            tempFile,
            `${JSON.stringify(doc, null, 2)}\n`,
            "utf8",
          );
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(editRes.exitCode).toBe(0);
    expect(
      (JSON.parse(editRes.stdout) as { app: { seedRank: number } }).app
        .seedRank,
    ).toBe(9);

    // apps set --pin 1, then --clear-pin, publish, delist --immediate-gc.
    const setPin = await runCliCapture(
      ["--json", "apps", "set", "org.example.app", "--pin", "1"],
      deps,
    );
    expect(setPin.exitCode).toBe(0);
    expect(
      (JSON.parse(setPin.stdout) as { app: { editorialPin: number | null } })
        .app.editorialPin,
    ).toBe(1);

    const clearPin = await runCliCapture(
      ["--json", "apps", "set", "org.example.app", "--clear-pin"],
      deps,
    );
    expect(clearPin.exitCode).toBe(0);
    expect(
      (JSON.parse(clearPin.stdout) as { app: { editorialPin: number | null } })
        .app.editorialPin,
    ).toBeNull();

    expect((await runCliCapture(["apps", "list"], deps)).stdout).toContain(
      "org.example.app",
    );
    expect(
      (await runCliCapture(["apps", "get", "org.example.app"], deps)).stdout,
    ).toContain("Example App Updated");
    expect(
      (await runCliCapture(["apps", "publish", "org.example.app"], deps))
        .exitCode,
    ).toBe(0);

    // apps certs add (colon-separated uppercase normalized) -> list -> revoke.
    const colonCert = CERT_SHA.toUpperCase().match(/.{2}/g)!.join(":");
    const certAdd = await runCliCapture(
      [
        "--json",
        "apps",
        "certs",
        "add",
        "org.example.app",
        colonCert,
        "--label",
        "Upstream Key",
        "--reason",
        "Initial onboarding",
      ],
      deps,
    );
    expect(certAdd.exitCode).toBe(0);
    const certId = (
      JSON.parse(certAdd.stdout) as {
        cert: { id: number; sha256Fingerprint: string };
      }
    ).cert.id;
    expect(
      (JSON.parse(certAdd.stdout) as { cert: { sha256Fingerprint: string } })
        .cert.sha256Fingerprint,
    ).toBe(CERT_SHA);

    expect(
      (await runCliCapture(["apps", "certs", "list", "org.example.app"], deps))
        .stdout,
    ).toContain("Upstream Key");
    expect(
      (
        await runCliCapture(
          [
            "apps",
            "certs",
            "revoke",
            "org.example.app",
            String(certId),
            "--reason",
            "Key rotated",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCliCapture(
          [
            "apps",
            "delist",
            "org.example.app",
            "--reason",
            "Unmaintained",
            "--immediate-gc",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCliCapture(
          ["apps", "delete", "org.example.app", "--reason", "Removed"],
          deps,
        )
      ).exitCode,
    ).toBe(0);
  });

  it("runs store (tags, degrade, gc, audit, alerts) and publish (history, keys) commands", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    state.alerts.push({
      id: 42,
      severity: "warning",
      kind: "popularity_anomaly_clamped",
      packageName: "org.example.app",
      summary: "Spike clamped",
      details: {},
      status: "open",
      emailedAt: null,
      createdAt: "2026-11-30T00:00:00Z",
      resolvedAt: null,
    });

    const deps = {
      fetch: fetchFn,
      configDir: join(tempDir, "cfg"),
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
    };

    expect(
      (await runCliCapture(["store", "categories", "list"], deps)).stdout,
    ).toContain("emulators");
    expect(
      (
        await runCliCapture(
          [
            "store",
            "categories",
            "add",
            "pc-emulation",
            "--name",
            "PC Emulation",
            "--description",
            "x86 runners",
            "--order",
            "15",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCliCapture(
          ["store", "categories", "get", "pc-emulation"],
          deps,
        )
      ).stdout,
    ).toContain("PC Emulation");
    expect(
      (
        await runCliCapture(
          [
            "store",
            "categories",
            "set",
            "pc-emulation",
            "--name",
            "PC & Windows",
            "--clear-description",
            "--order",
            "12",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCliCapture(
          ["store", "categories", "remove", "pc-emulation"],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCliCapture(
          [
            "store",
            "tags",
            "add",
            "vulkan:1.1",
            "--label",
            "Vulkan 1.1",
            "--min-client",
            "1",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (await runCliCapture(["store", "tags", "list"], deps)).stdout,
    ).toContain("vulkan:1.1");
    expect(
      (
        await runCliCapture(
          [
            "store",
            "tags",
            "set",
            "vulkan:1.1",
            "--label",
            "Vulkan 1.1+",
            "--min-client",
            "2",
            "--reason",
            "Clarify label",
          ],
          deps,
        )
      ).stdout,
    ).toContain("Vulkan 1.1+");
    expect(
      (await runCliCapture(["store", "tags", "remove", "vulkan:1.1"], deps))
        .exitCode,
    ).toBe(0);

    // store status (overview) + store tokens list/revoke
    expect((await runCliCapture(["store", "status"], deps)).stdout).toContain(
      "Open alerts:",
    );
    const tokensList = await runCliCapture(
      ["--json", "store", "tokens", "list"],
      deps,
    );
    expect(tokensList.exitCode).toBe(0);
    const listedTokens = (
      JSON.parse(tokensList.stdout) as { tokens: Array<{ id: string }> }
    ).tokens;
    expect(listedTokens.length).toBeGreaterThan(0);

    // apps assets reorder & apps releases reject
    await runCliCapture(
      [
        "apps",
        "add",
        "--package",
        "org.example.parity",
        "--slug",
        "parity-app",
        "--name",
        "Parity App",
        "--summary",
        "Summary",
        "--description",
        "Desc",
        "--publisher",
        "Org",
        "--homepage",
        "https://example.org",
        "--category",
        "utilities",
        "--license",
        "MIT",
      ],
      deps,
    );
    state.assets.set("org.example.parity", [
      {
        id: 501,
        packageName: "org.example.parity",
        kind: "screenshot",
        sortOrder: 0,
        rawR2Key: "raw/a.png",
        webpSha256: "a".repeat(64),
        thumbWebpSha256: "b".repeat(64),
        width: 1280,
        height: 720,
        sourceUrl: "https://example.org/a.png",
        rightsBasis: "upstream",
        createdAt: "2026-12-01T00:00:00Z",
      },
      {
        id: 502,
        packageName: "org.example.parity",
        kind: "screenshot",
        sortOrder: 1,
        rawR2Key: "raw/b.png",
        webpSha256: "c".repeat(64),
        thumbWebpSha256: "d".repeat(64),
        width: 1280,
        height: 720,
        sourceUrl: "https://example.org/b.png",
        rightsBasis: "upstream",
        createdAt: "2026-12-01T00:00:00Z",
      },
    ]);
    const reorderRes = await runCliCapture(
      [
        "--json",
        "apps",
        "assets",
        "reorder",
        "org.example.parity",
        "502",
        "501",
        "--asset-id",
        "502",
        "--rights",
        "CC-BY-4.0",
      ],
      deps,
    );
    expect(reorderRes.exitCode).toBe(0);
    const reordered = (
      JSON.parse(reorderRes.stdout) as {
        assets: Array<{ id: number; rightsBasis: string }>;
      }
    ).assets;
    expect(reordered.map((a) => a.id)).toEqual([502, 501]);
    expect(reordered[0]?.rightsBasis).toBe("CC-BY-4.0");

    state.releases.set("org.example.parity", [
      {
        id: 701,
        packageName: "org.example.parity",
        versionCode: 1,
        versionName: "1.0.0",
        releasedAt: "2026-12-01T00:00:00Z",
        changelog: null,
        state: "quarantined",
        variantsAreUserChoice: false,
        validationReport: {},
        quarantineReasons: ["untrusted_cert"],
        promotedBy: null,
        supersededAt: null,
        createdAt: "2026-12-01T00:00:00Z",
        variants: [],
      },
    ]);
    const rejectRes = await runCliCapture(
      [
        "--json",
        "apps",
        "releases",
        "reject",
        "org.example.parity",
        "701",
        "--reason",
        "Wrong signing key",
      ],
      deps,
    );
    expect(rejectRes.exitCode).toBe(0);
    expect(
      (JSON.parse(rejectRes.stdout) as { release: { state: string } }).release
        .state,
    ).toBe("rejected");

    const revokeTokRes = await runCliCapture(
      ["--json", "store", "tokens", "revoke", listedTokens[0].id],
      deps,
    );
    expect(revokeTokRes.exitCode).toBe(0);
    // Re-add TEST_TOKEN so subsequent commands in this test keep working.
    state.revokedTokens.delete(TEST_TOKEN);

    expect(
      (
        await runCliCapture(
          ["store", "degrade", "on", "--reason", "Origin failover"],
          deps,
        )
      ).stdout,
    ).toContain("ENABLED");
    expect(
      (await runCliCapture(["store", "degrade", "status"], deps)).stdout,
    ).toContain("degrade");
    expect(
      (
        await runCliCapture(
          ["store", "degrade", "off", "--reason", "Recovered"],
          deps,
        )
      ).stdout,
    ).toContain("DISABLED");

    const gcDry = await runCliCapture(["store", "gc", "--dry-run"], deps);
    expect(gcDry.stdout).toContain("GC dry-run");
    expect(gcDry.stdout).toContain("Pruned client builds:");
    expect(gcDry.stdout).toContain("Stale catalogs:");
    expect(gcDry.stdout).toContain("Old backup objects:");
    expect(gcDry.stdout).toContain("Orphaned art/raw keys:");

    const gcJson = await runCliCapture(["--json", "store", "gc"], deps);
    expect(gcJson.exitCode).toBe(0);
    const gcParsed = JSON.parse(gcJson.stdout) as {
      dryRun: boolean;
      orphanedApkKeys: Array<string>;
      prunedReleases: Array<unknown>;
      prunedClientReleases: Array<unknown>;
      prunedCatalogKeys: Array<string>;
      prunedBackupKeys: Array<string>;
      orphanedAssetKeys: Array<string>;
    };
    expect(gcParsed.dryRun).toBe(false);
    expect(gcParsed.prunedClientReleases).toEqual([]);
    expect(gcParsed.prunedCatalogKeys).toEqual([]);
    expect(gcParsed.prunedBackupKeys).toEqual([]);
    expect(gcParsed.orphanedAssetKeys).toEqual([]);
    expect((await runCliCapture(["publish", "history"], deps)).exitCode).toBe(
      0,
    );
    expect((await runCliCapture(["store", "audit"], deps)).exitCode).toBe(0);

    expect(
      (await runCliCapture(["store", "alerts", "list"], deps)).stdout,
    ).toContain("Spike clamped");
    expect(
      (await runCliCapture(["store", "alerts", "ack", "42"], deps)).stdout,
    ).toContain("acknowledged");
    expect(
      (await runCliCapture(["store", "alerts", "resolve", "42"], deps)).stdout,
    ).toContain("resolved");

    // publish keys generate, pubkey, verify
    const gen = await runCliCapture(
      ["--json", "publish", "keys", "generate"],
      deps,
    );
    expect(gen.exitCode).toBe(0);
    const pair = JSON.parse(gen.stdout) as {
      privateSeedBase64: string;
      publicKeyBase64: string;
    };
    expect(derivePublicKeyBase64(pair.privateSeedBase64)).toBe(
      pair.publicKeyBase64,
    );

    const pub = await runCliCapture(
      ["--json", "publish", "keys", "pubkey", "--key", DEV_PRIVATE_SEED_BASE64],
      deps,
    );
    expect(
      (JSON.parse(pub.stdout) as { publicKeyBase64: string }).publicKeyBase64,
    ).toBe(DEV_PUBLIC_KEY_BASE64);

    const signedPointer = signPointer(
      {
        schemaVersion: 1,
        minClientVersionCode: 1,
        generatedAt: "2026-11-30T12:00:00Z",
        keyId: DEV_KEY_ID,
        catalogUrl: `/catalog/catalog-${"b".repeat(64)}.json`,
        catalogSha256: "b".repeat(64),
        catalogSize: 100,
        statsUrl: "https://stats.tshop.local/",
      },
      DEV_PRIVATE_SEED_BASE64,
    );

    const pointerFile = join(tempDir, "pointer.json");
    await writeFile(pointerFile, JSON.stringify(signedPointer), "utf8");
    const verifyOk = await runCliCapture(
      ["--json", "publish", "keys", "verify", pointerFile],
      deps,
    );
    expect(verifyOk.exitCode).toBe(0);
    expect((JSON.parse(verifyOk.stdout) as { valid: boolean }).valid).toBe(
      true,
    );

    const tamperedFile = join(tempDir, "bad-pointer.json");
    await writeFile(
      tamperedFile,
      JSON.stringify({ ...signedPointer, catalogSize: 999 }),
      "utf8",
    );
    const verifyBad = await runCliCapture(
      ["--json", "publish", "keys", "verify", tamperedFile],
      deps,
    );
    expect(verifyBad.exitCode).toBe(1);
  });

  it("prints exhaustive --help and help docs with exit 0 across top-level, groups, and subcommands", async () => {
    const top = await runCliCapture(["--help"]);
    expect(top.exitCode).toBe(0);
    expect(top.stderr).toBe("");
    expect(top.stdout).toContain("EXHAUSTIVE COMMAND TREE");
    expect(top.stdout).toContain("tshop apps releases add");
    expect(top.stdout).toContain("tshop publish keys verify");
    expect(top.stdout).toContain("tshop store degrade");
    expect(top.stdout).toContain("TSHOP_SIGNING_PRIVATE_KEY");

    const appsHelp = await runCliCapture(["apps", "--help"]);
    expect(appsHelp.exitCode).toBe(0);
    expect(appsHelp.stdout).toContain("JSON DOCUMENT SCHEMA");
    expect(appsHelp.stdout).toContain("tshop apps assets");
    expect(appsHelp.stdout).toContain("tshop apps certs");
    expect(appsHelp.stdout).toContain("tshop apps releases");
    expect(appsHelp.stdout).toContain("11-GATE LOCAL APK VALIDATION PIPELINE");

    const bareApps = await runCliCapture(["apps"]);
    expect(bareApps.exitCode).toBe(0);
    expect(bareApps.stdout).toBe(appsHelp.stdout);

    const publishHelp = await runCliCapture(["publish", "--help"]);
    expect(publishHelp.exitCode).toBe(0);
    expect(publishHelp.stdout).toContain("THE 6 HARD PUBLISH INVARIANTS");
    expect(publishHelp.stdout).toContain("tshop publish history");
    expect(publishHelp.stdout).toContain("tshop publish keys");

    const storeHelp = await runCliCapture(["store", "--help"]);
    expect(storeHelp.exitCode).toBe(0);
    expect(storeHelp.stdout).toContain("tshop store tags");
    expect(storeHelp.stdout).toContain("tshop store client");
    expect(storeHelp.stdout).toContain("tshop store degrade");
    expect(storeHelp.stdout).toContain("tshop store gc");
    expect(storeHelp.stdout).toContain("tshop store audit");
    expect(storeHelp.stdout).toContain("tshop store alerts");

    const nestedViaHelp = await runCliCapture(["help", "apps", "releases"]);
    expect(nestedViaHelp.exitCode).toBe(0);
    expect(nestedViaHelp.stdout).toContain("--allow-add-cert");

    const leafHelp = await runCliCapture([
      "apps",
      "get",
      "org.example.app",
      "--help",
    ]);
    expect(leafHelp.exitCode).toBe(0);
    expect(leafHelp.stdout).toContain("APP LIFECYCLE SUBCOMMANDS");

    const loginHelp = await runCliCapture(["login", "-h"]);
    expect(loginHelp.exitCode).toBe(0);
    expect(loginHelp.stdout).toContain("--no-open");

    const bogusHelp = await runCliCapture(["apps", "nonexistent", "--help"]);
    expect(bogusHelp.exitCode).toBe(2);
    expect(bogusHelp.stderr).toContain("Unknown command");

    const keywordsHelp = await runCliCapture(["apps", "keywords", "--help"]);
    expect(keywordsHelp.exitCode).toBe(0);
    expect(keywordsHelp.stdout).toContain("tshop apps keywords backfill");
    expect(appsHelp.stdout).toContain("tshop apps keywords");
  });

  it("manages and bulk-backfills hidden search alias keywords via apps set and apps keywords", async () => {
    const harness = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const deps = {
      fetch: harness.fetchFn,
      configDir: join(tempDir, "cfg-keywords"),
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
    };

    // Create two catalog apps: Dolphin (with initial tags) and PPSSPP (missing tags).
    const addDolphin = await runCliCapture(
      [
        "apps",
        "add",
        "--package",
        "org.dolphinemu.dolphinemu",
        "--slug",
        "dolphin",
        "--name",
        "Dolphin",
        "--summary",
        "Console emulator",
        "--description",
        "Runs console games.",
        "--publisher",
        "Dolphin Team",
        "--homepage",
        "https://dolphin-emu.org",
        "--category",
        "emulators",
        "--license",
        "GPL-2.0-or-later",
        "--keywords",
        "gamecube,wii",
      ],
      deps,
    );
    expect(addDolphin.exitCode).toBe(0);

    const addPpsspp = await runCliCapture(
      [
        "apps",
        "add",
        "--package",
        "org.ppsspp.ppsspp",
        "--slug",
        "ppsspp",
        "--name",
        "PPSSPP",
        "--summary",
        "Handheld emulator",
        "--description",
        "Runs handheld games.",
        "--publisher",
        "Henrik Rydgard",
        "--homepage",
        "https://ppsspp.org",
        "--category",
        "emulators",
        "--license",
        "GPL-2.0-or-later",
      ],
      deps,
    );
    expect(addPpsspp.exitCode).toBe(0);

    // apps get shows Search tags.
    const getDolphin = await runCliCapture(
      ["apps", "get", "org.dolphinemu.dolphinemu"],
      deps,
    );
    expect(getDolphin.exitCode).toBe(0);
    expect(getDolphin.stdout).toContain("Search tags: gamecube, wii");

    // Incremental apps set --add-keywords and --remove-keywords.
    const incSet = await runCliCapture(
      [
        "apps",
        "set",
        "org.dolphinemu.dolphinemu",
        "--add-keywords",
        "gcn,nintendo",
        "--remove-keywords",
        "wii",
      ],
      deps,
    );
    expect(incSet.exitCode).toBe(0);
    expect(
      harness.state.apps.get("org.dolphinemu.dolphinemu")?.searchTags,
    ).toEqual(["gamecube", "gcn", "nintendo"]);

    // Conflicting --keywords and --add-keywords is rejected by CLI.
    const conflictSet = await runCliCapture(
      [
        "apps",
        "set",
        "org.dolphinemu.dolphinemu",
        "--keywords",
        "gamecube",
        "--add-keywords",
        "wii",
      ],
      deps,
    );
    expect(conflictSet.exitCode).toBe(2);

    // apps keywords list --missing identifies PPSSPP only.
    const listMissing = await runCliCapture(
      ["--json", "apps", "keywords", "list", "--missing"],
      deps,
    );
    expect(listMissing.exitCode).toBe(0);
    const missingRows = JSON.parse(listMissing.stdout) as {
      apps: Array<{ packageName: string; searchTags: Array<string> }>;
    };
    expect(missingRows.apps).toHaveLength(1);
    expect(missingRows.apps[0]?.packageName).toBe("org.ppsspp.ppsspp");

    // apps keywords export --missing emits a backfill-ready JSON map.
    const exported = await runCliCapture(
      ["apps", "keywords", "export", "--missing"],
      deps,
    );
    expect(exported.exitCode).toBe(0);
    expect(JSON.parse(exported.stdout)).toEqual({
      "org.ppsspp.ppsspp": [],
    });

    // apps keywords add / remove / set on a single app.
    const kwAdd = await runCliCapture(
      ["apps", "keywords", "add", "org.dolphinemu.dolphinemu", "wii", "ngc"],
      deps,
    );
    expect(kwAdd.exitCode).toBe(0);
    expect(
      harness.state.apps.get("org.dolphinemu.dolphinemu")?.searchTags,
    ).toEqual(["gamecube", "gcn", "nintendo", "wii", "ngc"]);

    const kwRemove = await runCliCapture(
      ["apps", "keywords", "remove", "org.dolphinemu.dolphinemu", "NGC"],
      deps,
    );
    expect(kwRemove.exitCode).toBe(0);
    expect(
      harness.state.apps.get("org.dolphinemu.dolphinemu")?.searchTags,
    ).toEqual(["gamecube", "gcn", "nintendo", "wii"]);

    // Bulk backfill from a simple map JSON file with --dry-run first, then apply.
    const mapFile = join(tempDir, "keywords-map.json");
    await writeFile(
      mapFile,
      JSON.stringify({
        dolphin: ["gamecube", "dolphin-emu"],
        "org.ppsspp.ppsspp": ["psp", "playstation portable", "sony"],
        "com.unknown.app": ["foo"],
      }),
      "utf8",
    );

    const dryBackfill = await runCliCapture(
      ["--json", "apps", "keywords", "backfill", "-f", mapFile, "--dry-run"],
      deps,
    );
    expect(dryBackfill.exitCode).toBe(0);
    const dryJson = JSON.parse(dryBackfill.stdout) as {
      dryRun: boolean;
      updatedCount: number;
      notFoundCount: number;
    };
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.updatedCount).toBe(2);
    expect(dryJson.notFoundCount).toBe(1);
    expect(harness.state.apps.get("org.ppsspp.ppsspp")?.searchTags).toEqual([]);

    const applyBackfill = await runCliCapture(
      [
        "--json",
        "apps",
        "keywords",
        "backfill",
        "-f",
        mapFile,
        "--reason",
        "Backfill console aliases",
      ],
      deps,
    );
    expect(applyBackfill.exitCode).toBe(0);
    expect(
      harness.state.apps.get("org.dolphinemu.dolphinemu")?.searchTags,
    ).toEqual(["gamecube", "gcn", "nintendo", "wii", "dolphin-emu"]);
    expect(harness.state.apps.get("org.ppsspp.ppsspp")?.searchTags).toEqual([
      "psp",
      "playstation portable",
      "sony",
    ]);

    // Bulk backfill structured format with --replace.
    const itemsFile = join(tempDir, "keywords-items.json");
    await writeFile(
      itemsFile,
      JSON.stringify({
        items: [{ slug: "ppsspp", keywords: ["psp", "sony psp"] }],
      }),
      "utf8",
    );
    const replaceBackfill = await runCliCapture(
      ["apps", "keywords", "backfill", "-f", itemsFile, "--replace"],
      deps,
    );
    expect(replaceBackfill.exitCode).toBe(0);
    expect(harness.state.apps.get("org.ppsspp.ppsspp")?.searchTags).toEqual([
      "psp",
      "sony psp",
    ]);

    // apps keywords set --clear empties keywords cleanly.
    const clearKw = await runCliCapture(
      ["apps", "keywords", "set", "org.ppsspp.ppsspp", "--clear"],
      deps,
    );
    expect(clearKw.exitCode).toBe(0);
    expect(harness.state.apps.get("org.ppsspp.ppsspp")?.searchTags).toEqual([]);
  });

  it("manages and syncs GitHub stars via apps add/set and apps stars list/set/sync", async () => {
    const harness = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const mockFetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url =
        typeof input === "string"
          ? input
          : "url" in input
            ? input.url
            : input.toString();
      if (url === "https://api.github.com/repos/dolphin-emu/dolphin") {
        return new Response(JSON.stringify({ stargazers_count: 14_500 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (
        url === "https://api.github.com/repos/Thor-Wayfinder/thor-wayfinder"
      ) {
        return new Response(JSON.stringify({ stargazers_count: 620 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return harness.fetchFn(input, init);
    }) as typeof fetch;

    const deps = {
      fetch: mockFetch,
      configDir: join(tempDir, "cfg-stars"),
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
    };

    // 1. GitHub release app (resolved via sourceConfig.repo) with initial --github-stars
    expect(
      (
        await runCliCapture(
          [
            "apps",
            "add",
            "--package",
            "org.dolphinemu.dolphinemu",
            "--slug",
            "dolphin",
            "--name",
            "Dolphin",
            "--summary",
            "GC/Wii",
            "--description",
            "Emulator",
            "--publisher",
            "Dolphin Team",
            "--homepage",
            "https://dolphin-emu.org",
            "--category",
            "emulators",
            "--license",
            "GPL-2.0-or-later",
            "--source-type",
            "github_release",
            "--source-config",
            '{"repo":"dolphin-emu/dolphin"}',
            "--github-stars",
            "10000",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    // 2. Landing page with GitHub homepageUrl (resolved via homepageUrl fallback)
    expect(
      (
        await runCliCapture(
          [
            "apps",
            "add",
            "--package",
            "app.wayfinder",
            "--slug",
            "wayfinder",
            "--rehost-mode",
            "landing",
            "--name",
            "Wayfinder",
            "--summary",
            "Dual-screen utility",
            "--description",
            "Utility",
            "--publisher",
            "Thor-Wayfinder",
            "--homepage",
            "https://github.com/Thor-Wayfinder/thor-wayfinder",
            "--category",
            "utilities",
            "--license",
            "PolyForm-Strict-1.0.0",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    // 3. Non-GitHub landing page (should be cleanly skipped by sync)
    expect(
      (
        await runCliCapture(
          [
            "apps",
            "add",
            "--package",
            "org.es_de.frontend",
            "--slug",
            "es-de",
            "--rehost-mode",
            "landing",
            "--name",
            "ES-DE",
            "--summary",
            "Frontend",
            "--description",
            "Frontend",
            "--publisher",
            "ES-DE",
            "--homepage",
            "https://es-de.org",
            "--category",
            "frontends",
            "--license",
            "MIT",
          ],
          deps,
        )
      ).exitCode,
    ).toBe(0);

    // apps stars list --missing lists only wayfinder and es-de
    const missingList = await runCliCapture(
      ["--json", "apps", "stars", "list", "--missing"],
      deps,
    );
    expect(missingList.exitCode).toBe(0);
    const missingApps = (
      JSON.parse(missingList.stdout) as {
        apps: Array<{ packageName: string; githubRepo: string | null }>;
      }
    ).apps;
    expect(missingApps.map((a) => [a.packageName, a.githubRepo])).toEqual([
      ["app.wayfinder", "Thor-Wayfinder/thor-wayfinder"],
      ["org.es_de.frontend", null],
    ]);

    // apps stars sync --dry-run does not mutate state
    const drySync = await runCliCapture(
      ["--json", "apps", "stars", "sync", "--dry-run"],
      deps,
    );
    expect(drySync.exitCode).toBe(0);
    const dryReport = JSON.parse(drySync.stdout) as {
      dryRun: boolean;
      updatedCount: number;
      skippedCount: number;
      failedCount: number;
    };
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.updatedCount).toBe(2);
    expect(dryReport.skippedCount).toBe(1);
    expect(dryReport.failedCount).toBe(0);
    expect(harness.state.apps.get("app.wayfinder")?.githubStars).toBeNull();

    // Live apps stars sync updates dolphin + wayfinder and skips es-de
    const liveSync = await runCliCapture(
      ["--json", "apps", "stars", "sync"],
      deps,
    );
    expect(liveSync.exitCode).toBe(0);
    expect(
      harness.state.apps.get("org.dolphinemu.dolphinemu")?.githubStars,
    ).toBe(14_500);
    expect(harness.state.apps.get("app.wayfinder")?.githubStars).toBe(620);
    expect(
      harness.state.apps.get("org.es_de.frontend")?.githubStars,
    ).toBeNull();

    // apps stars set + apps set --clear-github-stars + help
    expect(
      (
        await runCliCapture(
          ["apps", "stars", "set", "app.wayfinder", "700"],
          deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(harness.state.apps.get("app.wayfinder")?.githubStars).toBe(700);

    expect(
      (
        await runCliCapture(
          ["apps", "set", "app.wayfinder", "--clear-github-stars"],
          deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(harness.state.apps.get("app.wayfinder")?.githubStars).toBeNull();

    const starsHelp = await runCliCapture(["apps", "stars", "--help"], deps);
    expect(starsHelp.exitCode).toBe(0);
    expect(starsHelp.stdout).toContain("tshop apps stars");
  });
});
