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
import adminAccessMiddleware, {
  isAdminOrAuthPath,
} from "../middleware/02.admin-access";
import { clearJwksCacheForTests } from "../src/admin/auth";
import worker from "../src/index";
import { createTestHarness } from "./mocks";

const BASE_URL = "https://staging.tshop.dev";
const LOOPBACK_URL = "http://127.0.0.1:8787";
const TEAM_DOMAIN = "tshop-team.cloudflareaccess.com";
const ACCESS_AUD = "aud-tshop-admin-prod";
const SAMPLE_ART_SHA = "b".repeat(64);
const LOOPBACK_CALLBACK = "http://127.0.0.1:4567/callback";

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

describe("admin access middleware (unified host)", () => {
  it("returns 404 with private, no-store on /admin and /admin/*", async () => {
    for (const path of ["/admin", "/admin/", "/admin/apps"]) {
      let nextCalled = false;
      const context = createMiddlewareContext(`${BASE_URL}${path}`);
      const returned = await adminAccessMiddleware(context, async () => {
        nextCalled = true;
      });
      const response = returned ?? context.res;
      expect(nextCalled).toBe(false);
      expect(response.status).toBe(404);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
  });

  it("applies private, no-store to /api/admin/*, /api/auth/*, and /auth/cli while passing public paths through", async () => {
    expect(isAdminOrAuthPath("/auth/cli")).toBe(true);
    expect(isAdminOrAuthPath("/api/admin/apps")).toBe(true);
    expect(isAdminOrAuthPath("/api/auth/whoami")).toBe(true);
    expect(isAdminOrAuthPath("/pointer.json")).toBe(false);
    expect(isAdminOrAuthPath("/demo")).toBe(false);

    const adminContext = createMiddlewareContext(`${BASE_URL}/api/admin/apps`);
    await adminAccessMiddleware(adminContext, async () => {
      adminContext.res = new Response(JSON.stringify({ apps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    expect(adminContext.res.status).toBe(200);
    expect(adminContext.res.headers.get("Cache-Control")).toBe(
      "private, no-store",
    );

    const publicContext = createMiddlewareContext(`${BASE_URL}/pointer.json`);
    await adminAccessMiddleware(publicContext, async () => {
      publicContext.res = new Response("{}", {
        status: 200,
        headers: { "Cache-Control": "public, max-age=60" },
      });
    });
    expect(publicContext.res.headers.get("Cache-Control")).toBe(
      "public, max-age=60",
    );
  });
});

describe("unified worker Cloudflare Access JWT verification on /auth/cli & Bearer-only /api/admin/*", () => {
  it("verifies RS256 and ES256 Cloudflare Access JWTs on /auth/cli and rejects cookie/JWT auth on /api/admin/*", async () => {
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

    const rsaRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=s1&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
        { headers: { "Cf-Access-Jwt-Assertion": rsaJwt } },
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(rsaRes.status).toBe(302);
    const rsaCode = new URL(rsaRes.headers.get("Location")!).searchParams.get(
      "code",
    )!;
    const rsaExchange = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: rsaCode,
          state: "s1",
          redirectUri: LOOPBACK_CALLBACK,
        }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(rsaExchange.status).toBe(200);
    expect((await rsaExchange.json<{ actor: string }>()).actor).toBe(
      "alice@tshop.example",
    );

    // ES256 delivered via CF_Authorization cookie should verify on /auth/cli (hitting cached JWKS).
    const ecJwt = await signTestJwt(ecKey, {
      aud: ACCESS_AUD,
      iss: `https://${TEAM_DOMAIN}`,
      email: "bob@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });

    const ecRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=s2&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
        { headers: { Cookie: `foo=bar; CF_Authorization=${ecJwt}` } },
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(ecRes.status).toBe(302);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // /api/auth/whoami and /api/admin/* must reject CF Access cookies/headers (Bearer-only).
    const rejectedHeaders: Array<Record<string, string>> = [
      { "Cf-Access-Jwt-Assertion": rsaJwt },
      { Cookie: `CF_Authorization=${ecJwt}` },
    ];
    for (const headers of rejectedHeaders) {
      const apiWhoami = await worker.fetch(
        new Request(`${BASE_URL}/api/auth/whoami`, { headers }),
        env,
        ctx.asExecutionContext(),
      );
      expect(apiWhoami.status).toBe(401);

      const apiApps = await worker.fetch(
        new Request(`${BASE_URL}/api/admin/apps`, { headers }),
        env,
        ctx.asExecutionContext(),
      );
      expect(apiApps.status).toBe(401);
    }

    // Expired JWT rejected on /auth/cli.
    const expiredJwt = await signTestJwt(rsaKey, {
      aud: [ACCESS_AUD],
      iss: `https://${TEAM_DOMAIN}`,
      email: "alice@tshop.example",
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    const expiredRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=s3&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
        { headers: { "Cf-Access-Jwt-Assertion": expiredJwt } },
      ),
      env,
      ctx.asExecutionContext(),
    );
    expect(expiredRes.status).toBe(401);

    // Wrong audience rejected on /auth/cli.
    const wrongAudJwt = await signTestJwt(rsaKey, {
      aud: ["wrong-aud"],
      iss: `https://${TEAM_DOMAIN}`,
      email: "alice@tshop.example",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const wrongAudRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=s4&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
        { headers: { "Cf-Access-Jwt-Assertion": wrongAudJwt } },
      ),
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
    const secondaryAudRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=s5&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
        { headers: { "Cf-Access-Jwt-Assertion": secondaryAudJwt } },
      ),
      multiAudHarness.env,
      multiAudHarness.ctx.asExecutionContext(),
    );
    expect(secondaryAudRes.status).toBe(302);
  });

  it("strictly ignores DEV_AUTH_MODE=1 when CF Access env vars are configured and allows loopback DEV_AUTH_MODE=1 only when unconfigured", async () => {
    const cfHarness = createTestHarness({
      DEV_AUTH_MODE: "1",
      CF_ACCESS_AUD: ACCESS_AUD,
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    });

    const cfCliRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=abc123&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
      ),
      cfHarness.env,
      cfHarness.ctx.asExecutionContext(),
    );
    expect(cfCliRes.status).toBe(401);

    const cfLoopbackApi = await worker.fetch(
      new Request(`${LOOPBACK_URL}/api/auth/whoami`),
      cfHarness.env,
      cfHarness.ctx.asExecutionContext(),
    );
    expect(cfLoopbackApi.status).toBe(401);

    // With CF Access unconfigured and DEV_AUTH_MODE=1, loopback requests succeed, non-loopback rejected.
    const devHarness = createTestHarness({ DEV_AUTH_MODE: "1" });
    const devLoopback = await worker.fetch(
      new Request(`${LOOPBACK_URL}/api/auth/whoami`),
      devHarness.env,
      devHarness.ctx.asExecutionContext(),
    );
    expect(devLoopback.status).toBe(200);
    expect(await devLoopback.json()).toEqual({
      actor: "dev@localhost",
      authKind: "dev",
      expiresAt: null,
    });

    const devRemote = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`),
      devHarness.env,
      devHarness.ctx.asExecutionContext(),
    );
    expect(devRemote.status).toBe(401);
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
      const badRes = await worker.fetch(
        new Request(
          `${BASE_URL}/auth/cli?state=s1&redirect_uri=${encodeURIComponent(badRedirect)}`,
        ),
        env,
        ctx.asExecutionContext(),
      );
      expect(badRes.status).toBe(400);
    }

    // Valid loopback redirect succeeds with 302 + one-time code.
    const redirectUri = "http://127.0.0.1:43210/callback";
    const state = "random-csrf-state-xyz";
    const loginRes = await worker.fetch(
      new Request(
        `${BASE_URL}/auth/cli?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}&label=laptop`,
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
    const badStateRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state: "wrong-state", redirectUri }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(badStateRes.status).toBe(401);

    // Valid exchange returns revocable CLI token.
    const exchangeRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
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
    const replayRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state, redirectUri }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(replayRes.status).toBe(401);

    // whoami works with CLI bearer token.
    const whoamiRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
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
    const logoutRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/logout`, {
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
    const afterLogout = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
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

  it("supports mode=manual on /auth/cli for SSH copy-paste login and validates mode parameters", async () => {
    const { env, ctx } = createTestHarness({ DEV_AUTH_MODE: "1" });

    // Reject unknown mode values and combining mode=manual with redirect_uri.
    for (const badQuery of [
      "state=s1&mode=invalid",
      `state=s1&mode=manual&redirect_uri=${encodeURIComponent(LOOPBACK_CALLBACK)}`,
    ]) {
      const badRes = await worker.fetch(
        new Request(`${BASE_URL}/auth/cli?${badQuery}`),
        env,
        ctx.asExecutionContext(),
      );
      expect(badRes.status).toBe(400);
    }

    // Valid manual mode returns HTML with a single-use code bound to state.
    const state = "ssh-manual-state-123";
    const manualRes = await worker.fetch(
      new Request(`${BASE_URL}/auth/cli?state=${state}&mode=manual`),
      env,
      ctx.asExecutionContext(),
    );
    expect(manualRes.status).toBe(200);
    expect(manualRes.headers.get("Content-Type")).toContain("text/html");
    expect(manualRes.headers.get("Cache-Control")).toContain("no-store");
    expect(manualRes.headers.get("Referrer-Policy")).toBe("no-referrer");

    const html = await manualRes.text();
    const policy = manualRes.headers.get("Content-Security-Policy");
    const nonce = /<script nonce="([\w-]+)">/.exec(html)?.[1];
    expect(nonce).toBeTruthy();
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(policy).toContain(`script-src 'nonce-${nonce}'`);
    expect(policy).toContain(`style-src 'nonce-${nonce}'`);
    expect(policy).not.toContain("unsafe-inline");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(manualRes.headers.get("X-Frame-Options")).toBe("DENY");

    const match =
      /<code id="auth-code">(tshop_code_[A-Za-z0-9_-]+)<\/code>/.exec(html);
    expect(match).not.toBeNull();
    const code = match![1];

    // Exchange without redirectUri succeeds and issues a CLI token.
    const exchangeRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state }),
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

    // Replaying the manual auth code fails.
    const replayRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(replayRes.status).toBe(401);
  });
});

describe("publish job_token and CI_CLIENT_RELEASE_TOKEN scoping", () => {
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

    const whoamiRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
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

    const bundleRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/publish/bundle`, {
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

    const artRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/assets/art/${SAMPLE_ART_SHA}.webp`, {
        headers: { Authorization: `Bearer ${jobToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(artRes.status).toBe(200);

    for (const [method, path] of [
      ["GET", "/api/admin/apps"],
      ["POST", "/api/admin/gc"],
      ["GET", "/api/admin/settings/degrade"],
      ["GET", "/api/admin/audit-log"],
    ] as const) {
      const forbidden = await worker.fetch(
        new Request(`${BASE_URL}${path}`, {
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

    const badReceipt = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/publish/receipt`, {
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

    const badRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: "Bearer wrong-token" },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(badRes.status).toBe(401);

    const whoamiRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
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

    const uploadRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/uploads/apk/${apkSha}`, {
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

    const clientRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/client-releases`, {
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

    const bundleRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/publish/bundle`, {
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

    for (const [method, path] of [
      ["GET", "/api/admin/apps"],
      ["POST", "/api/admin/gc"],
      ["GET", "/api/admin/settings/degrade"],
      ["GET", "/api/admin/audit-log"],
      ["GET", "/api/admin/alerts"],
      ["GET", "/api/admin/capability-tags"],
      ["GET", "/api/admin/dump"],
      ["POST", "/api/admin/restore"],
      ["PUT", "/api/admin/uploads/asset?key=raw/test.png"],
    ] as const) {
      const forbidden = await worker.fetch(
        new Request(`${BASE_URL}${path}`, {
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

  it("allows CATALOG_SYNC_TOKEN only on whoami, dump, catalogOnly restore, apk/asset uploads, and publish endpoints", async () => {
    const syncToken = "tshop_catalog_sync_super_secret_token";
    const { env, ctx, assetsBucket } = createTestHarness({
      CATALOG_SYNC_TOKEN: syncToken,
    });
    const apkBytes = new TextEncoder().encode("PK\u0003\u0004synced-app");
    const apkSha = sha256Hex(apkBytes);
    assetsBucket.seed(
      `public/art/${SAMPLE_ART_SHA}.webp`,
      new Uint8Array([1, 2, 3]),
    );

    const whoamiRes = await worker.fetch(
      new Request(`${BASE_URL}/api/auth/whoami`, {
        headers: { Authorization: `Bearer ${syncToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(whoamiRes.status).toBe(200);
    expect(await whoamiRes.json()).toEqual({
      actor: "sync:catalog",
      authKind: "catalog_sync",
      expiresAt: null,
    });

    const dumpRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/dump`, {
        headers: { Authorization: `Bearer ${syncToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(dumpRes.status).toBe(200);

    const uploadApkRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/uploads/apk/${apkSha}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${syncToken}`,
          "Content-Type": "application/vnd.android.package-archive",
        },
        body: apkBytes,
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(uploadApkRes.status).toBe(200);

    const uploadAssetRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/uploads/asset?key=raw/icon.png`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${syncToken}`,
          "Content-Type": "image/png",
        },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(uploadAssetRes.status).toBe(200);

    const checkBlobsRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/restore/check-blobs`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${syncToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          blobs: [
            {
              kind: "apk",
              r2Key: `${apkSha}.apk`,
              expectedSizeBytes: apkBytes.byteLength,
            },
          ],
        }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(checkBlobsRes.status).toBe(200);

    // Full restore (catalogOnly omitted or false) MUST be rejected with 403 forbidden.
    for (const payload of [
      { formatVersion: 1, force: true, catalogTables: {}, analyticsTables: {} },
      {
        formatVersion: 1,
        force: true,
        catalogOnly: false,
        catalogTables: {},
        analyticsTables: {},
      },
    ]) {
      const forbiddenRestore = await worker.fetch(
        new Request(`${BASE_URL}/api/admin/restore`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${syncToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        }),
        env,
        ctx.asExecutionContext(),
      );
      expect(forbiddenRestore.status).toBe(403);
      const body = await forbiddenRestore.json<{ error: string }>();
      expect(body.error).toBe("forbidden");
    }

    // catalogOnly: true restore succeeds.
    const catalogOnlyRestore = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/restore`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${syncToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          formatVersion: 1,
          force: true,
          catalogOnly: true,
          catalogTables: {},
        }),
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(catalogOnlyRestore.status).toBe(200);

    // Publish endpoints succeed.
    const bundleRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/publish/bundle`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${syncToken}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(bundleRes.status).toBe(200);

    const artRes = await worker.fetch(
      new Request(`${BASE_URL}/api/admin/assets/art/${SAMPLE_ART_SHA}.webp`, {
        headers: { Authorization: `Bearer ${syncToken}` },
      }),
      env,
      ctx.asExecutionContext(),
    );
    expect(artRes.status).toBe(200);

    // Client releases and general admin endpoints MUST return 403 forbidden.
    for (const [method, path] of [
      ["GET", "/api/admin/client-releases"],
      ["POST", "/api/admin/client-releases"],
      ["POST", "/api/admin/client-releases/1/set-current"],
      ["GET", "/api/admin/apps"],
      ["POST", "/api/admin/gc"],
      ["GET", "/api/admin/settings/degrade"],
      ["GET", "/api/admin/audit-log"],
      ["GET", "/api/admin/alerts"],
      ["GET", "/api/admin/crash-reports"],
    ] as const) {
      const forbidden = await worker.fetch(
        new Request(`${BASE_URL}${path}`, {
          method,
          headers: { Authorization: `Bearer ${syncToken}` },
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

function createMiddlewareContext(url: string) {
  return {
    req: { raw: new Request(url) },
    res: new Response(null, { status: 404 }),
  } as Parameters<typeof adminAccessMiddleware>[0];
}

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
