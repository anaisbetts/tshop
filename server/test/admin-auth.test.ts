import { sha256Hex } from "@tshop/shared";
import type { JsonObject } from "@tshop/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import adminWorker from "../src/admin-worker";
import { clearJwksCacheForTests } from "../src/admin/auth";
import dlWorker from "../src/dl-worker";
import type { DlEnv } from "../src/types";
import { createTestHarness } from "./mocks";

const ADMIN_BASE_URL = "https://admin.tshop.example";
const DL_BASE_URL = "https://dl.tshop.example";
const TEAM_DOMAIN = "tshop-team.cloudflareaccess.com";
const ACCESS_AUD = "aud-tshop-admin-prod";
const SAMPLE_APK_SHA = "a".repeat(64);
const SAMPLE_ART_SHA = "b".repeat(64);

interface TestJwtKeyPair {
  kid: string;
  alg: "RS256" | "ES256";
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string };
}

beforeEach(() => {
  clearJwksCacheForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  clearJwksCacheForTests();
});

describe("dl-worker Trust Boundary #1 isolation", () => {
  it("serves /health and /apk/* with zero CATALOG_DB binding and rejects admin/auth routes with 404", async () => {
    const { env, ctx, apksBucket, analyticsDb } = createTestHarness();
    const apkBytes = new TextEncoder().encode("PK\u0003\u0004dl-worker-apk");
    apksBucket.seed(`${SAMPLE_APK_SHA}.apk`, apkBytes);

    // Strictly DlEnv: no CATALOG_DB property at all.
    const dlEnv: DlEnv = {
      ANALYTICS_DB: env.ANALYTICS_DB,
      APKS_BUCKET: env.APKS_BUCKET,
    };

    const healthRes = await dlWorker.fetch(
      new Request(`${DL_BASE_URL}/health`),
      dlEnv,
      ctx.asExecutionContext(),
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, service: "tshop-dl" });

    const apkRes = await dlWorker.fetch(
      new Request(`${DL_BASE_URL}/apk/${SAMPLE_APK_SHA}.apk?r=install`),
      dlEnv,
      ctx.asExecutionContext(),
    );
    expect(apkRes.status).toBe(200);
    expect(new Uint8Array(await apkRes.arrayBuffer())).toEqual(apkBytes);
    await ctx.flush();
    expect(analyticsDb.queryCompletions()).toHaveLength(1);

    for (const blockedPath of [
      "/auth/cli?state=s&redirect_uri=http://127.0.0.1:9999/callback",
      "/api/auth/whoami",
      "/api/admin/apps",
      "/api/admin/publish/bundle",
    ]) {
      const blocked = await dlWorker.fetch(
        new Request(`${DL_BASE_URL}${blockedPath}`),
        dlEnv,
        ctx.asExecutionContext(),
      );
      expect(blocked.status).toBe(404);
    }
  });
});

describe("admin-worker Cloudflare Access JWT verification", () => {
  it("verifies RS256 and ES256 Cloudflare Access JWTs against mocked JWKS", async () => {
    const rsaKey = await generateTestJwtKey("RS256", "rsa-kid-1");
    const ecKey = await generateTestJwtKey("ES256", "ec-kid-1");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ keys: [rsaKey.publicJwk, ecKey.publicJwk] }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const { env, ctx } = createTestHarness({
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      CF_ACCESS_AUD: ACCESS_AUD,
    });

    const rsaJwt = await signTestJwt(rsaKey, {
      aud: [ACCESS_AUD],
      iss: `https://${TEAM_DOMAIN}`,
      email: "alice@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });

    const rsaRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { "Cf-Access-Jwt-Assertion": rsaJwt },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(rsaRes.status).toBe(200);
    const rsaBody = await rsaRes.json<{
      actor: string;
      authKind: string;
    }>();
    expect(rsaBody.actor).toBe("alice@tshop.example");
    expect(rsaBody.authKind).toBe("cf_access");

    // ES256 delivered via CF_Authorization cookie should also verify (and hit cached JWKS).
    const ecJwt = await signTestJwt(ecKey, {
      aud: ACCESS_AUD,
      iss: `https://${TEAM_DOMAIN}`,
      email: "bob@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });

    const ecRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Cookie: `foo=bar; CF_Authorization=${ecJwt}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(ecRes.status).toBe(200);
    const ecBody = await ecRes.json<{ actor: string; authKind: string }>();
    expect(ecBody.actor).toBe("bob@tshop.example");
    expect(ecBody.authKind).toBe("cf_access");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Expired JWT rejected.
    const expiredJwt = await signTestJwt(rsaKey, {
      aud: [ACCESS_AUD],
      iss: `https://${TEAM_DOMAIN}`,
      email: "alice@tshop.example",
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    const expiredRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { "Cf-Access-Jwt-Assertion": expiredJwt },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(expiredRes.status).toBe(401);

    // Wrong audience rejected.
    const wrongAudJwt = await signTestJwt(rsaKey, {
      aud: ["wrong-aud"],
      iss: `https://${TEAM_DOMAIN}`,
      email: "alice@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const wrongAudRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { "Cf-Access-Jwt-Assertion": wrongAudJwt },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(wrongAudRes.status).toBe(401);

    // Comma-separated CF_ACCESS_AUD accepts any listed audience.
    const multiAudHarness = createTestHarness({
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      CF_ACCESS_AUD: `${ACCESS_AUD}, aud-tshop-admin-secondary`,
    });
    const secondaryAudJwt = await signTestJwt(rsaKey, {
      aud: ["aud-tshop-admin-secondary"],
      iss: `https://${TEAM_DOMAIN}`,
      email: "carol@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const secondaryAudRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { "Cf-Access-Jwt-Assertion": secondaryAudJwt },
      }),
      multiAudHarness.env,
      multiAudHarness.ctx.asExecutionContext(),
    );
    expect(secondaryAudRes.status).toBe(200);
    const secondaryBody = await secondaryAudRes.json<{ actor: string }>();
    expect(secondaryBody.actor).toBe("carol@tshop.example");
  });

  it("strictly ignores DEV_AUTH_MODE=1 when CF Access env vars are configured", async () => {
    const { env, ctx } = createTestHarness({
      DEV_AUTH_MODE: "1",
      CF_ACCESS_AUD: ACCESS_AUD,
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    });

    const res = await adminWorker.fetch(
      new Request(
        `${ADMIN_BASE_URL}/auth/cli?state=abc123&redirect_uri=${encodeURIComponent("http://127.0.0.1:4567/callback")}`,
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(res.status).toBe(401);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("unauthorized");
  });
});

describe("CLI loopback auth, exchange, whoami, and logout revocation", () => {
  it("validates loopback redirect_uri, enforces single-use code + state, and revokes token on logout", async () => {
    const { env, ctx, catalogDb } = createTestHarness({ DEV_AUTH_MODE: "1" });

    // Reject non-loopback redirect_uri values.
    for (const badRedirect of [
      "https://evil.example/callback",
      "http://localhost:8080/callback",
      "http://127.0.0.1:8080/wrong-path",
      "https://127.0.0.1:8080/callback",
    ]) {
      const badRes = await adminWorker.fetch(
        new Request(
          `${ADMIN_BASE_URL}/auth/cli?state=s1&redirect_uri=${encodeURIComponent(badRedirect)}`,
        ),
        env,
        ctx.asExecutionContext(),
      );
      expect(badRes.status).toBe(400);
    }

    // Valid loopback redirect succeeds with 302 + one-time code.
    const redirectUri = "http://127.0.0.1:43210/callback";
    const state = "random-csrf-state-xyz";
    const loginRes = await adminWorker.fetch(
      new Request(
        `${ADMIN_BASE_URL}/auth/cli?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}&label=laptop`,
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(loginRes.status).toBe(302);
    const location = new URL(loginRes.headers.get("Location")!);
    expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
    expect(location.searchParams.get("state")).toBe(state);
    const code = location.searchParams.get("code")!;
    expect(code.startsWith("tshop_code_")).toBe(true);

    // Mismatched state fails without consuming the valid code.
    const badStateRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state: "wrong-state", redirectUri }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(badStateRes.status).toBe(401);

    // Valid exchange returns revocable CLI token.
    const exchangeRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state, redirectUri }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(exchangeRes.status).toBe(200);
    const exchanged = await exchangeRes.json<{
      token: string;
      tokenId: string;
      actor: string;
      expiresAt: string;
    }>();
    expect(exchanged.token.startsWith("tshop_cli_")).toBe(true);
    expect(exchanged.actor).toBe("dev@localhost");

    // Replaying the same code fails (single-use).
    const replayRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state, redirectUri }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(replayRes.status).toBe(401);

    // whoami works with CLI bearer token.
    const whoamiRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: `Bearer ${exchanged.token}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(whoamiRes.status).toBe(200);
    expect(await whoamiRes.json()).toEqual({
      actor: "dev@localhost",
      authKind: "cli_token",
      expiresAt: exchanged.expiresAt,
    });
    await ctx.flush();

    // Logout revokes token server-side.
    const logoutRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${exchanged.token}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({
      ok: true,
      revokedTokenId: exchanged.tokenId,
    });

    // Revoked token is immediately rejected.
    const afterLogout = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: `Bearer ${exchanged.token}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(afterLogout.status).toBe(401);

    // Both issue and revoke are recorded in audit_log.
    const auditActions = catalogDb
      .queryRows<{ action: string }>("SELECT action FROM audit_log ORDER BY id")
      .map((row) => row.action);
    expect(auditActions).toEqual([
      "auth.cli_token_issued",
      "auth.cli_token_revoked",
    ]);
  });
});

describe("publish job_token scoping and 403 isolation", () => {
  it("allows publish endpoints and rejects non-publish admin endpoints with 403", async () => {
    const { env, ctx, catalogDb, assetsBucket } = createTestHarness();
    const jobToken = "tshop_job_secret_token_12345";
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    catalogDb.exec(`
      INSERT INTO jobs (id, kind, status, created_by, created_at, token_hash, token_expires_at)
      VALUES ('job-pub-1', 'publish', 'running', 'signer@tshop.example', '${now}', '${sha256Hex(jobToken)}', '${expiresAt}');
    `);
    assetsBucket.seed(
      `public/art/${SAMPLE_ART_SHA}.webp`,
      new Uint8Array([1, 2, 3]),
    );

    // whoami identifies job_token and jobId.
    const whoamiRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: `Bearer ${jobToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(whoamiRes.status).toBe(200);
    expect(await whoamiRes.json()).toEqual({
      actor: "signer@tshop.example",
      authKind: "job_token",
      jobId: "job-pub-1",
      expiresAt,
    });

    // Publish endpoints are allowed.
    const bundleRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/admin/publish/bundle`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jobToken}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(bundleRes.status).toBe(200);

    const artRes = await adminWorker.fetch(
      new Request(
        `${ADMIN_BASE_URL}/api/admin/assets/art/${SAMPLE_ART_SHA}.webp`,
        {
          headers: { Authorization: `Bearer ${jobToken}` },
        },
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(artRes.status).toBe(200);

    // Non-publish admin endpoints strictly return 403 forbidden.
    for (const [method, path] of [
      ["GET", "/api/admin/apps"],
      ["POST", "/api/admin/gc"],
      ["GET", "/api/admin/settings/degrade"],
      ["GET", "/api/admin/audit-log"],
    ] as const) {
      const forbidden = await adminWorker.fetch(
        new Request(`${ADMIN_BASE_URL}${path}`, {
          method,
          headers: { Authorization: `Bearer ${jobToken}` },
        }),
        env,
        ctx.asExecutionContext(),
      );
      expect(forbidden.status).toBe(403);
      const body = await forbidden.json<{ error: string }>();
      expect(body.error).toBe("forbidden");
    }

    // Mismatched jobId in receipt is also forbidden.
    const badReceipt = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/admin/publish/receipt`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jobToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          generatedAt: new Date().toISOString(),
          schemaVersion: 1,
          minClientVersionCode: 1,
          keyId: "prod-1",
          catalogSha256: "c".repeat(64),
          pagesDeploymentId: null,
          apkBaseUrl: "/apk",
          entryCount: 0,
          trigger: "job",
          jobId: "some-other-job",
        }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(badReceipt.status).toBe(403);
  });

  it("allows CI_CLIENT_RELEASE_TOKEN only on whoami, apk upload, client-releases, and publish endpoints", async () => {
    const ciToken = "tshop_ci_super_secret_token_for_staging";
    const { env, ctx } = createTestHarness({
      CI_CLIENT_RELEASE_TOKEN: ciToken,
    });
    const apkBytes = new TextEncoder().encode("PK\u0003\u0004staging-client");
    const apkSha = sha256Hex(apkBytes);

    // Wrong token is 401 unauthorized.
    const badRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: "Bearer wrong-token" },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(badRes.status).toBe(401);

    // whoami reports ci_client_release.
    const whoamiRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: `Bearer ${ciToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(whoamiRes.status).toBe(200);
    expect(await whoamiRes.json()).toEqual({
      actor: "ci:client-release",
      authKind: "ci_client_release",
      expiresAt: null,
    });

    // APK upload allowed.
    const uploadRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/admin/uploads/apk/${apkSha}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ciToken}`,
          "Content-Type": "application/vnd.android.package-archive",
        },
        body: apkBytes,
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(uploadRes.status).toBe(200);

    // Client release creation allowed.
    const clientRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/admin/client-releases`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ciToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          versionCode: 42,
          versionName: "0.1.0-staging",
          releasedAt: "2026-12-01T00:00:00Z",
          changelog: ["Staging build"],
          sha256: apkSha,
          sizeBytes: apkBytes.byteLength,
          minSdk: 26,
          upstreamUrl: `https://staging.tshop.dev/apk/${apkSha}.apk`,
          minSupportedVersionCode: 1,
          setCurrent: true,
        }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(clientRes.status).toBe(201);

    // Publish bundle allowed.
    const bundleRes = await adminWorker.fetch(
      new Request(`${ADMIN_BASE_URL}/api/admin/publish/bundle`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ciToken}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(bundleRes.status).toBe(200);

    // General admin routes are forbidden (403).
    for (const [method, path] of [
      ["GET", "/api/admin/apps"],
      ["POST", "/api/admin/gc"],
      ["GET", "/api/admin/settings/degrade"],
      ["GET", "/api/admin/audit-log"],
      ["GET", "/api/admin/alerts"],
      ["GET", "/api/admin/capability-tags"],
    ] as const) {
      const forbidden = await adminWorker.fetch(
        new Request(`${ADMIN_BASE_URL}${path}`, {
          method,
          headers: { Authorization: `Bearer ${ciToken}` },
        }),
        env,
        ctx.asExecutionContext(),
      );
      expect(forbidden.status).toBe(403);
      const body = await forbidden.json<{ error: string }>();
      expect(body.error).toBe("forbidden");
    }
  });
});

async function generateTestJwtKey(
  alg: "RS256" | "ES256",
  kid: string,
): Promise<TestJwtKeyPair> {
  const generated =
    alg === "RS256"
      ? await crypto.subtle.generateKey(
          {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          true,
          ["sign", "verify"],
        )
      : await crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["sign", "verify"],
        );

  const keyPair = generated;
  const exported = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  return {
    kid,
    alg,
    privateKey: keyPair.privateKey,
    publicJwk: { ...exported, kid },
  };
}

async function signTestJwt(
  key: TestJwtKeyPair,
  payload: JsonObject,
): Promise<string> {
  const headerB64 = encodeBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: key.alg, kid: key.kid })),
  );
  const payloadB64 = encodeBase64Url(
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);

  const signature =
    key.alg === "RS256"
      ? await crypto.subtle.sign(
          { name: "RSASSA-PKCS1-v1_5" },
          key.privateKey,
          signingInput,
        )
      : await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          key.privateKey,
          signingInput,
        );

  return `${headerB64}.${payloadB64}.${encodeBase64Url(new Uint8Array(signature))}`;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
