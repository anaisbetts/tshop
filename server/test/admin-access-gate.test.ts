import type { JsonObject } from "@tshop/shared";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ADMIN_CACHE_CONTROL,
  applyAdminCacheHeaders,
  buildAdminVaryHeader,
  gateAdminPageRequest,
  isAdminPagePath,
} from "../src/admin/access-gate";
import type { CfAccessEnv } from "../src/admin/auth";

const TEST_AUD = "admin-page-test-aud-tag";

interface TestJwtKeyPair {
  kid: string;
  alg: "RS256" | "ES256";
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("admin page Cloudflare Access gate", () => {
  it("matches only /admin and /admin/* paths", () => {
    expect(isAdminPagePath("/admin")).toBe(true);
    expect(isAdminPagePath("/admin/")).toBe(true);
    expect(isAdminPagePath("/admin/apps")).toBe(true);
    expect(isAdminPagePath("/")).toBe(false);
    expect(isAdminPagePath("/administrator")).toBe(false);
    expect(isAdminPagePath("/api/admin/apps")).toBe(false);
    expect(isAdminPagePath("/demo")).toBe(false);
    expect(isAdminPagePath("/health")).toBe(false);
  });

  it("rejects unauthenticated requests with 401 and private no-store headers when CF Access is configured", async () => {
    const env: CfAccessEnv = {
      CF_ACCESS_TEAM_DOMAIN: "tshop-admin-gate-missing.cloudflareaccess.com",
      CF_ACCESS_AUD: TEST_AUD,
    };

    const result = await gateAdminPageRequest(
      new Request("https://staging.tshop.dev/admin"),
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

  it("accepts a valid RS256 Cloudflare Access JWT header and rejects wrong audience", async () => {
    const teamDomain = "tshop-admin-gate-rs256.cloudflareaccess.com";
    const key = await generateTestJwtKey("RS256", "admin-rs256-kid");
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
    const validJwt = await signTestJwt(key, {
      aud: [TEST_AUD],
      email: "admin@tshop.dev",
      iss: `https://${teamDomain}`,
      nbf: nowSec - 30,
      exp: nowSec + 300,
    });

    const allowed = await gateAdminPageRequest(
      new Request("https://staging.tshop.dev/admin", {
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
      new Request("https://staging.tshop.dev/admin", {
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
      new Request("https://staging.tshop.dev/admin", {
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
      new Request("http://127.0.0.1:8787/admin"),
      { DEV_AUTH_MODE: "1" },
    );
    expect(devAllowed.ok).toBe(true);
    if (!devAllowed.ok) {
      throw new Error("Expected DEV_AUTH_MODE=1 to allow /admin locally.");
    }
    expect(devAllowed.actor).toBe("dev@localhost");
    expect(devAllowed.authKind).toBe("dev");

    const failClosed = await gateAdminPageRequest(
      new Request("https://staging.tshop.dev/admin"),
      {},
    );
    expect(failClosed.ok).toBe(false);
    if (failClosed.ok) {
      throw new Error("Expected unconfigured env to fail closed.");
    }
    expect(failClosed.response.status).toBe(401);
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
