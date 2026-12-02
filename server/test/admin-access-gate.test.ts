import type { JsonObject } from "@tshop/shared";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import adminAccessMiddleware from "../middleware/02.admin-access";
import {
  ADMIN_CACHE_CONTROL,
  applyAdminCacheHeaders,
  buildAdminVaryHeader,
  gateAdminPageRequest,
  isAdminApiOrCliAuthPath,
  isAdminHost,
  isAdminPagePath,
  isLocalDevLoopbackAdminAllowed,
  isPublicOnlyPath,
  rewriteAdminHostPath,
  stripAdminPrefix,
} from "../src/admin/access-gate";
import type { SharedPageData } from "../src/admin/access-gate";
import type { CfAccessEnv } from "../src/admin/auth";

const TEST_AUD = "admin-page-test-aud-tag";
const SECOND_TEST_AUD = "admin-page-second-aud-tag";

interface TestJwtKeyPair {
  kid: string;
  alg: "RS256" | "ES256";
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string };
}

interface MockMiddlewareRun {
  response: Response | null;
  nextCalled: boolean;
  rewrittenTo: string | null;
  shared: SharedPageData | undefined;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("admin subdomain routing and Cloudflare Access gate", () => {
  it("identifies admin hosts by admin.* prefix or configured env vars", () => {
    expect(isAdminHost("admin.staging.tshop.dev")).toBe(true);
    expect(isAdminHost("admin.tshop.dev")).toBe(true);
    expect(isAdminHost("ADMIN.LOCALHOST.")).toBe(true);
    expect(isAdminHost("staging.tshop.dev")).toBe(false);
    expect(isAdminHost("tshop.dev")).toBe(false);
    expect(isAdminHost("administrator.tshop.dev")).toBe(false);
    expect(isAdminHost("admin.")).toBe(false);
    expect(
      isAdminHost("ops.staging.tshop.dev", {
        TSHOP_ADMIN_HOSTS: "console.tshop.dev, https://ops.staging.tshop.dev/",
      }),
    ).toBe(true);
    expect(
      isAdminHost("control.tshop.dev", {
        TSHOP_ADMIN_ORIGIN: "https://control.tshop.dev:443",
      }),
    ).toBe(true);
  });

  it("rewrites admin page paths, strips /admin prefixes, and classifies routes", () => {
    expect(rewriteAdminHostPath("/")).toBe("/admin");
    expect(rewriteAdminHostPath("/apps")).toBe("/admin/apps");
    expect(rewriteAdminHostPath("/apps/org.example.retro")).toBe(
      "/admin/apps/org.example.retro",
    );
    expect(rewriteAdminHostPath("/admin")).toBeNull();
    expect(rewriteAdminHostPath("/admin/apps")).toBeNull();
    expect(rewriteAdminHostPath("/api/admin/apps")).toBeNull();
    expect(rewriteAdminHostPath("/auth/cli")).toBeNull();
    expect(rewriteAdminHostPath("/fate")).toBeNull();
    expect(rewriteAdminHostPath("/assets/pages-client-abc.js")).toBeNull();
    expect(rewriteAdminHostPath("/@vite/client")).toBeNull();
    expect(rewriteAdminHostPath("/favicon.ico")).toBeNull();
    expect(rewriteAdminHostPath("/health")).toBeNull();

    expect(stripAdminPrefix("/admin")).toBe("/");
    expect(stripAdminPrefix("/admin/")).toBe("/");
    expect(stripAdminPrefix("/admin/apps")).toBe("/apps");
    expect(stripAdminPrefix("/")).toBeNull();
    expect(stripAdminPrefix("/administrator")).toBeNull();

    expect(isAdminPagePath("/admin")).toBe(true);
    expect(isAdminPagePath("/admin/apps")).toBe(true);
    expect(isAdminPagePath("/administrator")).toBe(false);

    expect(isAdminApiOrCliAuthPath("/auth/cli")).toBe(true);
    expect(isAdminApiOrCliAuthPath("/api/admin/apps")).toBe(true);
    expect(isAdminApiOrCliAuthPath("/api/auth/whoami")).toBe(true);
    expect(isAdminApiOrCliAuthPath("/fate")).toBe(false);

    expect(isPublicOnlyPath("/pointer.json")).toBe(true);
    expect(isPublicOnlyPath("/catalog/catalog-abc.json")).toBe(true);
    expect(isPublicOnlyPath("/art/icon.webp")).toBe(true);
    expect(isPublicOnlyPath("/apk/abc.apk")).toBe(true);
    expect(isPublicOnlyPath("/tshop.apk")).toBe(true);
    expect(isPublicOnlyPath("/stats")).toBe(true);
    expect(isPublicOnlyPath("/stats/stats.json")).toBe(true);
    expect(isPublicOnlyPath("/demo")).toBe(true);
    expect(isPublicOnlyPath("/demo/index.html")).toBe(true);
    expect(isPublicOnlyPath("/")).toBe(false);
    expect(isPublicOnlyPath("/api/admin/apps")).toBe(false);

    expect(
      isLocalDevLoopbackAdminAllowed("127.0.0.1", { DEV_AUTH_MODE: "1" }),
    ).toBe(true);
    expect(
      isLocalDevLoopbackAdminAllowed("localhost", { DEV_AUTH_MODE: "true" }),
    ).toBe(true);
    expect(
      isLocalDevLoopbackAdminAllowed("127.0.0.1", { DEV_AUTH_MODE: "0" }),
    ).toBe(false);
    expect(
      isLocalDevLoopbackAdminAllowed("staging.tshop.dev", {
        DEV_AUTH_MODE: "1",
      }),
    ).toBe(false);
  });

  it("rejects unauthenticated requests with 401 and private no-store headers when CF Access is configured", async () => {
    const env: CfAccessEnv = {
      CF_ACCESS_TEAM_DOMAIN: "tshop-admin-gate-missing.cloudflareaccess.com",
      CF_ACCESS_AUD: TEST_AUD,
    };

    const result = await gateAdminPageRequest(
      new Request("https://admin.staging.tshop.dev/"),
      env,
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("Expected unauthorized result.");
    }
    expect(result.response.status).toBe(401);
    expect(result.response.headers.get("Cache-Control")).toBe(
      ADMIN_CACHE_CONTROL,
    );
    expect(result.response.headers.get("Vary")).toContain("Cookie");
    expect(result.response.headers.get("Vary")).toContain(
      "Cf-Access-Jwt-Assertion",
    );
  });

  it("accepts a valid RS256 JWT matching any comma-separated audience and rejects wrong audience", async () => {
    const teamDomain = "tshop-admin-gate-rs256.cloudflareaccess.com";
    const key = await generateTestJwtKey("RS256", "admin-rs256-kid");
    const env: CfAccessEnv = {
      CF_ACCESS_TEAM_DOMAIN: teamDomain,
      CF_ACCESS_AUD: `${TEST_AUD}, ${SECOND_TEST_AUD}`,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `https://${teamDomain}/cdn-cgi/access/certs`) {
        return new Response(JSON.stringify({ keys: [key.publicJwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const validJwt = await signTestJwt(key, {
      aud: [SECOND_TEST_AUD],
      email: "admin@tshop.dev",
      iss: `https://${teamDomain}`,
      nbf: nowSec - 30,
      exp: nowSec + 300,
    });

    const allowed = await gateAdminPageRequest(
      new Request("https://admin.staging.tshop.dev/", {
        headers: { "Cf-Access-Jwt-Assertion": validJwt },
      }),
      env,
    );

    expect(allowed.ok).toBe(true);
    if (!allowed.ok) {
      throw new Error("Expected authorized result.");
    }
    expect(allowed.actor).toBe("admin@tshop.dev");
    expect(allowed.authKind).toBe("cf_access");

    const wrongAudJwt = await signTestJwt(key, {
      aud: ["wrong-aud"],
      email: "admin@tshop.dev",
      iss: `https://${teamDomain}`,
      nbf: nowSec - 30,
      exp: nowSec + 300,
    });

    const rejected = await gateAdminPageRequest(
      new Request("https://admin.staging.tshop.dev/", {
        headers: { "Cf-Access-Jwt-Assertion": wrongAudJwt },
      }),
      env,
    );
    expect(rejected.ok).toBe(false);
    if (rejected.ok) {
      throw new Error("Expected unauthorized result for wrong audience.");
    }
    expect(rejected.response.status).toBe(401);
  });

  it("accepts a valid ES256 Cloudflare Access JWT in the CF_Authorization cookie", async () => {
    const teamDomain = "tshop-admin-gate-es256.cloudflareaccess.com";
    const key = await generateTestJwtKey("ES256", "admin-es256-kid");
    const env: CfAccessEnv = {
      CF_ACCESS_TEAM_DOMAIN: teamDomain,
      CF_ACCESS_AUD: TEST_AUD,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `https://${teamDomain}/cdn-cgi/access/certs`) {
        return new Response(JSON.stringify({ keys: [key.publicJwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const cookieJwt = await signTestJwt(key, {
      aud: [TEST_AUD],
      email: "cookie-admin@tshop.dev",
      iss: `https://${teamDomain}`,
      nbf: nowSec - 30,
      exp: nowSec + 300,
    });

    const allowed = await gateAdminPageRequest(
      new Request("https://admin.staging.tshop.dev/", {
        headers: { Cookie: `foo=bar; CF_Authorization=${cookieJwt}` },
      }),
      env,
    );

    expect(allowed.ok).toBe(true);
    if (!allowed.ok) {
      throw new Error(
        "Expected authorized result for CF_Authorization cookie.",
      );
    }
    expect(allowed.actor).toBe("cookie-admin@tshop.dev");
    expect(allowed.authKind).toBe("cf_access");
  });

  it("allows dev@localhost when DEV_AUTH_MODE=1 and fails closed when unconfigured", async () => {
    const devAllowed = await gateAdminPageRequest(
      new Request("http://admin.localhost:8787/"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(devAllowed.ok).toBe(true);
    if (!devAllowed.ok) {
      throw new Error("Expected DEV_AUTH_MODE=1 to allow admin host locally.");
    }
    expect(devAllowed.actor).toBe("dev@localhost");
    expect(devAllowed.authKind).toBe("dev");

    const failClosed = await gateAdminPageRequest(
      new Request("https://admin.staging.tshop.dev/"),
      {},
    );
    expect(failClosed.ok).toBe(false);
    if (failClosed.ok) {
      throw new Error("Expected unconfigured env to fail closed.");
    }
    expect(failClosed.response.status).toBe(401);
  });

  it("enforces host separation and rewrites in 02.admin-access middleware", async () => {
    const prodEnv: CfAccessEnv = {
      CF_ACCESS_TEAM_DOMAIN: "anaisbetts.cloudflareaccess.com",
      CF_ACCESS_AUD: TEST_AUD,
    };

    // Public host blocks /admin, /auth/cli, and /api/* with 404.
    for (const blockedPath of [
      "/admin",
      "/admin/apps",
      "/auth/cli",
      "/api/auth/whoami",
      "/api/admin/apps",
    ]) {
      const run = await runAdminMiddleware(
        new Request(`https://staging.tshop.dev${blockedPath}`),
        prodEnv,
      );
      expect(run.nextCalled).toBe(false);
      expect(run.response?.status).toBe(404);
    }

    // Public host serves / with adminActor = null.
    const pubHome = await runAdminMiddleware(
      new Request("https://staging.tshop.dev/"),
      prodEnv,
    );
    expect(pubHome.nextCalled).toBe(true);
    expect(pubHome.shared).toEqual({
      origin: "https://staging.tshop.dev",
      adminActor: null,
    });

    // Local loopback with DEV_AUTH_MODE=1 still allows /api/* and /auth/cli, but blocks /admin.
    const devApi = await runAdminMiddleware(
      new Request("http://127.0.0.1:8787/api/admin/apps"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(devApi.nextCalled).toBe(true);
    const devAdminPath = await runAdminMiddleware(
      new Request("http://127.0.0.1:8787/admin"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(devAdminPath.nextCalled).toBe(false);
    expect(devAdminPath.response?.status).toBe(404);

    // Admin host blocks public catalog/demo paths with 404.
    for (const publicPath of ["/pointer.json", "/demo", "/apk/a.apk"]) {
      const run = await runAdminMiddleware(
        new Request(`https://admin.staging.tshop.dev${publicPath}`),
        prodEnv,
      );
      expect(run.nextCalled).toBe(false);
      expect(run.response?.status).toBe(404);
      expect(run.response?.headers.get("Cache-Control")).toBe(
        ADMIN_CACHE_CONTROL,
      );
    }

    // Admin host passes /api/* directly to route handler without page gate.
    const adminApi = await runAdminMiddleware(
      new Request("https://admin.staging.tshop.dev/api/auth/whoami"),
      prodEnv,
    );
    expect(adminApi.nextCalled).toBe(true);
    expect(adminApi.response?.headers.get("Cache-Control")).toBe(
      ADMIN_CACHE_CONTROL,
    );

    // Admin host rejects unauthenticated / and /fate with 401.
    for (const gatedPath of ["/", "/fate"]) {
      const run = await runAdminMiddleware(
        new Request(`https://admin.staging.tshop.dev${gatedPath}`),
        prodEnv,
      );
      expect(run.nextCalled).toBe(false);
      expect(run.response?.status).toBe(401);
    }

    // Admin host in DEV_AUTH_MODE rewrites / -> /admin and redirects /admin -> /.
    const adminRoot = await runAdminMiddleware(
      new Request("http://admin.localhost:8787/"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(adminRoot.rewrittenTo).toBe("/admin");
    expect(adminRoot.shared).toEqual({
      origin: "http://admin.localhost:8787",
      adminActor: "dev@localhost",
    });
    expect(adminRoot.response?.headers.get("Cache-Control")).toBe(
      ADMIN_CACHE_CONTROL,
    );

    const adminRedirect = await runAdminMiddleware(
      new Request("http://admin.localhost:8787/admin/apps?page=2"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(adminRedirect.response?.status).toBe(302);
    expect(adminRedirect.response?.headers.get("Location")).toBe(
      "/apps?page=2",
    );

    // Rewritten pass sets shared data from originalUrl and does not loop.
    const rewrittenPass = await runAdminMiddleware(
      new Request("http://admin.localhost:8787/admin"),
      { DEV_AUTH_MODE: "1" },
      {
        isRewritten: true,
        originalUrl: new URL("http://admin.localhost:8787/"),
      },
    );
    expect(rewrittenPass.nextCalled).toBe(true);
    expect(rewrittenPass.rewrittenTo).toBeNull();
    expect(rewrittenPass.shared).toEqual({
      origin: "http://admin.localhost:8787",
      adminActor: "dev@localhost",
    });
  });

  it("merges Vary headers without duplicating entries and forces private no-store", () => {
    expect(buildAdminVaryHeader("X-VoidPages, Cookie")).toBe(
      "X-VoidPages, Cookie, Cf-Access-Jwt-Assertion",
    );

    const response = applyAdminCacheHeaders(
      new Response("<main></main>", {
        status: 200,
        headers: {
          "Cache-Control": "public, max-age=3600",
          Vary: "X-VoidPages, X-VoidPages-Version",
        },
      }),
    );

    expect(response.headers.get("Cache-Control")).toBe(ADMIN_CACHE_CONTROL);
    expect(response.headers.get("Vary")).toBe(
      "X-VoidPages, X-VoidPages-Version, Cookie, Cf-Access-Jwt-Assertion",
    );
  });
});

async function runAdminMiddleware(
  request: Request,
  env: CfAccessEnv,
  options?: { isRewritten?: boolean; originalUrl?: URL | null },
): Promise<MockMiddlewareRun> {
  const store = new Map<string, unknown>();
  let nextCalled = false;
  let rewrittenTo: string | null = null;
  let currentRes = new Response("<main></main>", { status: 200 });

  const ctx = {
    req: { raw: request },
    env,
    get res(): Response {
      return currentRes;
    },
    set res(nextRes: Response) {
      currentRes = nextRes;
    },
    set(key: string, value: unknown) {
      store.set(key, value);
    },
    get(key: string) {
      return store.get(key);
    },
    originalUrl() {
      return options?.originalUrl ?? null;
    },
    isRewritten() {
      return options?.isRewritten ?? false;
    },
    redirect(location: string, status = 302) {
      return new Response(null, { status, headers: { Location: location } });
    },
    async rewrite(destination: string) {
      rewrittenTo = destination;
      return new Response("<main>admin</main>", { status: 200 });
    },
  };

  const middleware = adminAccessMiddleware as unknown as (
    c: typeof ctx,
    next: () => Promise<void>,
  ) => Promise<Response | undefined>;

  const returned = await middleware(ctx, async () => {
    nextCalled = true;
  });

  return {
    response: returned ?? currentRes,
    nextCalled,
    rewrittenTo,
    shared: store.get("shared") as SharedPageData | undefined,
  };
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

  const exported = await crypto.subtle.exportKey("jwk", generated.publicKey);
  return {
    kid,
    alg,
    privateKey: generated.privateKey,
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
