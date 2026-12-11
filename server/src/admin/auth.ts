import type {
  AuthExchangeResponse,
  AuthKind,
  AuthLogoutResponse,
  AuthWhoamiResponse,
  JsonObject,
} from "@tshop/shared";
import {
  MANUAL_AUTH_MODE,
  MANUAL_AUTH_REDIRECT_URI,
  isValidLoopbackRedirectUri,
  sha256Hex,
} from "@tshop/shared";
import type { AdminEnv, WaitUntilContext } from "../types";
import { recordAuditLog } from "./audit";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  isPlainObject,
  nowIso,
  parseJsonObjectBody,
  queryOne,
  readOptionalString,
  readRequiredString,
} from "./http";

const AUTH_CODE_TTL_MS = 2 * 60 * 1000;
const CLI_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const RANDOM_SECRET_BYTES = 32;
const CLI_TOKEN_PREFIX = "tshop_cli_";
const AUTH_CODE_PREFIX = "tshop_code_";
const DEV_ACTOR = "dev@localhost";
const CI_CLIENT_RELEASE_ACTOR = "ci:client-release";
const CATALOG_SYNC_ACTOR = "sync:catalog";
const MAX_STATE_LENGTH = 512;
const MAX_LABEL_LENGTH = 128;

const INSERT_AUTH_CODE_SQL = `INSERT INTO cli_auth_codes (
  code_hash,
  actor,
  redirect_uri,
  state,
  label,
  created_at,
  expires_at,
  consumed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`;

const CONSUME_AUTH_CODE_SQL = `UPDATE cli_auth_codes
SET consumed_at = ?
WHERE code_hash = ?
  AND consumed_at IS NULL
  AND state = ?
  AND expires_at > ?
RETURNING actor, redirect_uri, label`;

const CONSUME_AUTH_CODE_WITH_REDIRECT_SQL = `UPDATE cli_auth_codes
SET consumed_at = ?
WHERE code_hash = ?
  AND consumed_at IS NULL
  AND state = ?
  AND redirect_uri = ?
  AND expires_at > ?
RETURNING actor, redirect_uri, label`;

const INSERT_CLI_TOKEN_SQL = `INSERT INTO cli_tokens (
  id,
  token_hash,
  actor,
  label,
  created_at,
  expires_at,
  last_used_at,
  revoked_at
) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`;

const SELECT_CLI_TOKEN_SQL = `SELECT id, actor, expires_at
FROM cli_tokens
WHERE token_hash = ?
  AND revoked_at IS NULL
  AND expires_at > ?
LIMIT 1`;

const TOUCH_CLI_TOKEN_SQL = `UPDATE cli_tokens
SET last_used_at = ?
WHERE id = ?`;

const REVOKE_CLI_TOKEN_SQL = `UPDATE cli_tokens
SET revoked_at = ?
WHERE id = ?
  AND revoked_at IS NULL
RETURNING id`;

const SELECT_PUBLISH_JOB_TOKEN_SQL = `SELECT id, created_by, token_expires_at
FROM jobs
WHERE token_hash = ?
  AND kind = 'publish'
  AND status IN ('pending', 'running')
  AND token_expires_at IS NOT NULL
  AND token_expires_at > ?
LIMIT 1`;

export type AuthScope =
  | "admin"
  | "client_release"
  | "apk_upload"
  | "catalog_sync"
  | "publish"
  | "auth";

export interface AuthContext {
  actor: string;
  authKind: AuthKind;
  tokenId?: string;
  jobId?: string;
  expiresAt: string | null;
}

export type AuthResult =
  | { ok: true; auth: AuthContext }
  | { ok: false; response: Response };

export type CfAccessEnv = Pick<
  AdminEnv,
  "CF_ACCESS_TEAM_DOMAIN" | "CF_ACCESS_AUD" | "DEV_AUTH_MODE"
>;

export type CfAccessPageAuthResult =
  | {
      ok: true;
      actor: string;
      authKind: "cf_access" | "dev";
      expiresAt: string | null;
    }
  | { ok: false; response: Response };

interface AuthCodeRow {
  actor: string;
  redirect_uri: string;
  label: string | null;
}

interface CliTokenRow {
  id: string;
  actor: string;
  expires_at: string;
}

interface JobTokenRow {
  id: string;
  created_by: string;
  token_expires_at: string;
}

interface JwtHeader {
  alg: string;
  kid?: string;
}

interface CfAccessJwtPayload {
  aud: Array<string> | string;
  exp: number;
  nbf?: number;
  iss?: string;
  email?: string;
  sub?: string;
}

interface CfAccessJwk extends JsonWebKey {
  kid?: string;
}

interface CachedJwks {
  keys: Array<CfAccessJwk>;
  fetchedAtMs: number;
}

interface VerifiedCfAccessIdentity {
  actor: string;
  expiresAt: string;
}

type SupportedJwtAlg = "RS256" | "ES256";

const jwksCache = new Map<string, CachedJwks>();

export async function authenticateRequest(
  request: Request,
  env: AdminEnv,
  scope: AuthScope,
  ctx?: WaitUntilContext,
): Promise<AuthResult> {
  const bearerToken = extractBearerToken(request);
  if (bearerToken !== null) {
    if (bearerToken.length === 0) {
      return {
        ok: false,
        response: adminError("unauthorized", "Empty bearer token.", 401),
      };
    }
    return authenticateBearerToken(bearerToken, env, scope, ctx);
  }

  if (
    !hasCfAccessConfigured(env) &&
    isDevAuthEnabled(env) &&
    isLoopbackRequest(request)
  ) {
    return {
      ok: true,
      auth: {
        actor: DEV_ACTOR,
        authKind: "dev",
        expiresAt: null,
      },
    };
  }

  return {
    ok: false,
    response: adminError(
      "unauthorized",
      "Authentication required. Provide an Authorization Bearer token.",
      401,
    ),
  };
}

export async function handleAuthCli(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const state = url.searchParams.get("state")?.trim() ?? "";
  const mode = url.searchParams.get("mode")?.trim() ?? "";
  const redirectUri = url.searchParams.get("redirect_uri")?.trim() ?? "";
  const rawLabel = url.searchParams.get("label");
  const label =
    rawLabel !== null && rawLabel.trim().length > 0 ? rawLabel.trim() : null;

  if (state.length === 0 || state.length > MAX_STATE_LENGTH) {
    return adminError(
      "bad_request",
      'Query parameter "state" is required.',
      400,
    );
  }

  const isManualMode = mode === MANUAL_AUTH_MODE;
  if (mode.length > 0 && !isManualMode) {
    return adminError(
      "bad_request",
      `Query parameter "mode" must be "${MANUAL_AUTH_MODE}" when provided.`,
      400,
    );
  }

  if (isManualMode) {
    if (redirectUri.length > 0) {
      return adminError(
        "bad_request",
        `Query parameter "redirect_uri" cannot be combined with mode="${MANUAL_AUTH_MODE}".`,
        400,
      );
    }
  } else if (!isValidLoopbackRedirectUri(redirectUri)) {
    return adminError(
      "bad_request",
      'Query parameter "redirect_uri" must be a valid http://127.0.0.1:<port>/callback URL.',
      400,
    );
  }

  if (label !== null && label.length > MAX_LABEL_LENGTH) {
    return adminError(
      "bad_request",
      `Query parameter "label" exceeds ${MAX_LABEL_LENGTH} characters.`,
      400,
    );
  }

  const actorResult = await resolveCliLoginActor(request, env);
  if (!actorResult.ok) {
    return actorResult.response;
  }

  const storedRedirectUri = isManualMode
    ? MANUAL_AUTH_REDIRECT_URI
    : redirectUri;
  const code = `${AUTH_CODE_PREFIX}${generateBase64UrlToken(RANDOM_SECRET_BYTES)}`;
  const codeHash = sha256Hex(code);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();

  await executeSql(env.CATALOG_DB, INSERT_AUTH_CODE_SQL, [
    codeHash,
    actorResult.actor,
    storedRedirectUri,
    state,
    label,
    createdAt,
    expiresAt,
  ]);

  if (isManualMode) {
    const nonce = generateBase64UrlToken(RANDOM_SECRET_BYTES);
    const html = renderManualAuthCodeHtml(code, actorResult.actor, nonce);
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": [
          "default-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
          `style-src 'nonce-${nonce}'`,
          `script-src 'nonce-${nonce}'`,
        ].join("; "),
      },
    });
  }

  const target = new URL(redirectUri);
  target.searchParams.set("code", code);
  target.searchParams.set("state", state);

  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      "Cache-Control": "no-store",
    },
  });
}

export async function handleAuthExchange(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const codeResult = readRequiredString(bodyResult.value, "code");
  if (!codeResult.ok) {
    return codeResult.response;
  }

  const stateResult = readRequiredString(bodyResult.value, "state");
  if (!stateResult.ok) {
    return stateResult.response;
  }

  const redirectUriResult = readOptionalString(bodyResult.value, "redirectUri");
  if (!redirectUriResult.ok) {
    return redirectUriResult.response;
  }

  const labelResult = readOptionalString(bodyResult.value, "label");
  if (!labelResult.ok) {
    return labelResult.response;
  }

  const now = nowIso();
  const codeHash = sha256Hex(codeResult.value);

  const consumed =
    redirectUriResult.value !== undefined
      ? await queryOne<AuthCodeRow>(
          env.CATALOG_DB,
          CONSUME_AUTH_CODE_WITH_REDIRECT_SQL,
          [now, codeHash, stateResult.value, redirectUriResult.value, now],
        )
      : await queryOne<AuthCodeRow>(env.CATALOG_DB, CONSUME_AUTH_CODE_SQL, [
          now,
          codeHash,
          stateResult.value,
          now,
        ]);

  if (consumed === null) {
    return adminError(
      "unauthorized",
      "Invalid, expired, mismatched, or already-used auth code.",
      401,
    );
  }

  const token = `${CLI_TOKEN_PREFIX}${generateBase64UrlToken(RANDOM_SECRET_BYTES)}`;
  const tokenHash = sha256Hex(token);
  const tokenId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + CLI_TOKEN_TTL_MS).toISOString();
  const finalLabel =
    labelResult.value !== undefined && labelResult.value.trim().length > 0
      ? labelResult.value.trim().slice(0, MAX_LABEL_LENGTH)
      : consumed.label;

  await executeSql(env.CATALOG_DB, INSERT_CLI_TOKEN_SQL, [
    tokenId,
    tokenHash,
    consumed.actor,
    finalLabel,
    now,
    expiresAt,
  ]);

  await recordAuditLog(env.CATALOG_DB, {
    actor: consumed.actor,
    action: "auth.cli_token_issued",
    targetType: "cli_token",
    targetId: tokenId,
    diff: { label: finalLabel, expiresAt },
    createdAt: now,
  });

  const payload: AuthExchangeResponse = {
    token,
    tokenId,
    actor: consumed.actor,
    expiresAt,
  };
  return adminJson(payload, 200);
}

export async function handleAuthWhoami(
  request: Request,
  env: AdminEnv,
  ctx?: WaitUntilContext,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const authResult = await authenticateRequest(request, env, "auth", ctx);
  if (!authResult.ok) {
    return authResult.response;
  }

  const payload: AuthWhoamiResponse = {
    actor: authResult.auth.actor,
    authKind: authResult.auth.authKind,
    expiresAt: authResult.auth.expiresAt,
  };
  if (authResult.auth.jobId !== undefined) {
    payload.jobId = authResult.auth.jobId;
  }
  return adminJson(payload, 200);
}

export async function handleAuthLogout(
  request: Request,
  env: AdminEnv,
  ctx?: WaitUntilContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const authResult = await authenticateRequest(request, env, "auth", ctx);
  if (!authResult.ok) {
    return authResult.response;
  }

  let revokedTokenId: string | null = null;
  if (
    authResult.auth.authKind === "cli_token" &&
    authResult.auth.tokenId !== undefined
  ) {
    const now = nowIso();
    const revoked = await queryOne<{ id: string }>(
      env.CATALOG_DB,
      REVOKE_CLI_TOKEN_SQL,
      [now, authResult.auth.tokenId],
    );
    if (revoked !== null) {
      revokedTokenId = revoked.id;
      await recordAuditLog(env.CATALOG_DB, {
        actor: authResult.auth.actor,
        action: "auth.cli_token_revoked",
        targetType: "cli_token",
        targetId: revoked.id,
        createdAt: now,
      });
    }
  }

  const payload: AuthLogoutResponse = {
    ok: true,
    revokedTokenId,
  };
  return adminJson(payload, 200);
}

export function clearJwksCacheForTests(): void {
  jwksCache.clear();
}

async function authenticateBearerToken(
  token: string,
  env: AdminEnv,
  scope: AuthScope,
  ctx?: WaitUntilContext,
): Promise<AuthResult> {
  const now = nowIso();
  const tokenHash = sha256Hex(token);

  const cliToken = await queryOne<CliTokenRow>(
    env.CATALOG_DB,
    SELECT_CLI_TOKEN_SQL,
    [tokenHash, now],
  );
  if (cliToken !== null) {
    const touchPromise = executeSql(env.CATALOG_DB, TOUCH_CLI_TOKEN_SQL, [
      now,
      cliToken.id,
    ]).catch(() => undefined);

    if (ctx !== undefined) {
      ctx.waitUntil(touchPromise);
    } else {
      await touchPromise;
    }

    return {
      ok: true,
      auth: {
        actor: cliToken.actor,
        authKind: "cli_token",
        tokenId: cliToken.id,
        expiresAt: cliToken.expires_at,
      },
    };
  }

  const configuredCiToken = env.CI_CLIENT_RELEASE_TOKEN?.trim() ?? "";
  if (
    configuredCiToken.length > 0 &&
    constantTimeHexEqual(tokenHash, sha256Hex(configuredCiToken))
  ) {
    switch (scope) {
      case "client_release":
      case "apk_upload":
      case "publish":
      case "auth":
        return {
          ok: true,
          auth: {
            actor: CI_CLIENT_RELEASE_ACTOR,
            authKind: "ci_client_release",
            expiresAt: null,
          },
        };
      case "admin":
      case "catalog_sync":
        return {
          ok: false,
          response: adminError(
            "forbidden",
            "CI client release tokens are not permitted on general admin or catalog sync endpoints.",
            403,
          ),
        };
      default:
        return assertNever(scope);
    }
  }

  const configuredSyncToken = env.CATALOG_SYNC_TOKEN?.trim() ?? "";
  if (
    configuredSyncToken.length > 0 &&
    constantTimeHexEqual(tokenHash, sha256Hex(configuredSyncToken))
  ) {
    switch (scope) {
      case "catalog_sync":
      case "apk_upload":
      case "publish":
      case "auth":
        return {
          ok: true,
          auth: {
            actor: CATALOG_SYNC_ACTOR,
            authKind: "catalog_sync",
            expiresAt: null,
          },
        };
      case "admin":
      case "client_release":
        return {
          ok: false,
          response: adminError(
            "forbidden",
            "Catalog sync tokens are not permitted on general admin or client release endpoints.",
            403,
          ),
        };
      default:
        return assertNever(scope);
    }
  }

  const jobToken = await queryOne<JobTokenRow>(
    env.CATALOG_DB,
    SELECT_PUBLISH_JOB_TOKEN_SQL,
    [tokenHash, now],
  );
  if (jobToken !== null) {
    switch (scope) {
      case "publish":
      case "auth":
        return {
          ok: true,
          auth: {
            actor: jobToken.created_by,
            authKind: "job_token",
            jobId: jobToken.id,
            expiresAt: jobToken.token_expires_at,
          },
        };
      case "admin":
      case "client_release":
      case "apk_upload":
      case "catalog_sync":
        return {
          ok: false,
          response: adminError(
            "forbidden",
            "Publish job tokens are not permitted on admin endpoints.",
            403,
          ),
        };
      default:
        return assertNever(scope);
    }
  }

  return {
    ok: false,
    response: adminError(
      "unauthorized",
      "Invalid, expired, or revoked bearer token.",
      401,
    ),
  };
}

export async function authenticateCfAccessPageRequest(
  request: Request,
  env: CfAccessEnv,
): Promise<CfAccessPageAuthResult> {
  if (hasCfAccessConfigured(env)) {
    const jwt = extractCfAccessJwt(request);
    if (jwt === null) {
      return {
        ok: false,
        response: adminError(
          "unauthorized",
          "Missing Cloudflare Access JWT assertion.",
          401,
        ),
      };
    }

    const verified = await authenticateCfAccessJwt(jwt, env);
    if (!verified.ok) {
      return verified;
    }
    return {
      ok: true,
      actor: verified.auth.actor,
      authKind: "cf_access",
      expiresAt: verified.auth.expiresAt,
    };
  }

  if (isDevAuthEnabled(env)) {
    return {
      ok: true,
      actor: DEV_ACTOR,
      authKind: "dev",
      expiresAt: null,
    };
  }

  return {
    ok: false,
    response: adminError(
      "unauthorized",
      "Cloudflare Access is not configured and DEV_AUTH_MODE is disabled.",
      401,
    ),
  };
}

async function resolveCliLoginActor(
  request: Request,
  env: AdminEnv,
): Promise<{ ok: true; actor: string } | { ok: false; response: Response }> {
  const result = await authenticateCfAccessPageRequest(request, env);
  if (!result.ok) {
    return result;
  }
  return { ok: true, actor: result.actor };
}

async function authenticateCfAccessJwt(
  jwt: string,
  env: CfAccessEnv,
): Promise<AuthResult> {
  const teamDomain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
  const expectedAudiences = parseCfAccessAudiences(env.CF_ACCESS_AUD);

  if (teamDomain.length === 0 || expectedAudiences.length === 0) {
    return {
      ok: false,
      response: adminError(
        "unauthorized",
        "Cloudflare Access verification is not fully configured.",
        401,
      ),
    };
  }

  const verified = await verifyCfAccessJwt(jwt, teamDomain, expectedAudiences);
  if (verified === null) {
    return {
      ok: false,
      response: adminError(
        "unauthorized",
        "Invalid or expired Cloudflare Access JWT.",
        401,
      ),
    };
  }

  return {
    ok: true,
    auth: {
      actor: verified.actor,
      authKind: "cf_access",
      expiresAt: verified.expiresAt,
    },
  };
}

async function verifyCfAccessJwt(
  token: string,
  teamDomain: string,
  expectedAudiences: ReadonlyArray<string>,
): Promise<VerifiedCfAccessIdentity | null> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = parseJwtHeader(headerB64);
  if (header === null) {
    return null;
  }

  const alg = parseSupportedAlg(header.alg);
  if (alg === null) {
    return null;
  }

  const payload = parseCfAccessPayload(payloadB64);
  if (payload === null) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec >= payload.exp) {
    return null;
  }
  if (payload.nbf !== undefined && nowSec < payload.nbf) {
    return null;
  }

  const expectedIssuer = `https://${teamDomain}`;
  if (payload.iss !== expectedIssuer) {
    return null;
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.some((aud) => expectedAudiences.includes(aud))) {
    return null;
  }

  const actor =
    typeof payload.email === "string" && payload.email.trim().length > 0
      ? payload.email.trim()
      : typeof payload.sub === "string" && payload.sub.trim().length > 0
        ? payload.sub.trim()
        : null;
  if (actor === null) {
    return null;
  }

  const signatureBytes = decodeBase64Url(signatureB64);
  if (signatureBytes === null) {
    return null;
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const keys = await fetchJwksKeys(teamDomain, header.kid);
  for (const jwk of keys) {
    const valid = await verifySignatureWithJwk(
      jwk,
      alg,
      signingInput,
      signatureBytes,
    );
    if (valid) {
      return {
        actor,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
      };
    }
  }

  return null;
}

async function fetchJwksKeys(
  teamDomain: string,
  kid: string | undefined,
): Promise<Array<CfAccessJwk>> {
  const nowMs = Date.now();
  const cached = jwksCache.get(teamDomain);

  if (cached !== undefined && nowMs - cached.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    const matched = filterMatchingKeys(cached.keys, kid);
    if (matched.length > 0 || kid === undefined) {
      return matched;
    }
  }

  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  let response: Response;
  try {
    response = await fetch(certsUrl, {
      headers: { Accept: "application/json" },
    });
  } catch {
    return cached ? filterMatchingKeys(cached.keys, kid) : [];
  }

  if (!response.ok) {
    return cached ? filterMatchingKeys(cached.keys, kid) : [];
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return [];
  }

  if (!isPlainObject(body) || !Array.isArray(body.keys)) {
    return [];
  }

  const keys: Array<CfAccessJwk> = [];
  for (const entry of body.keys) {
    if (isCfAccessJwk(entry)) {
      keys.push(entry);
    }
  }

  jwksCache.set(teamDomain, { keys, fetchedAtMs: nowMs });
  return filterMatchingKeys(keys, kid);
}

async function verifySignatureWithJwk(
  jwk: CfAccessJwk,
  alg: SupportedJwtAlg,
  signingInput: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  try {
    const key = await importVerificationKey(jwk, alg);
    if (key === null) {
      return false;
    }

    switch (alg) {
      case "RS256":
        return await crypto.subtle.verify(
          { name: "RSASSA-PKCS1-v1_5" },
          key,
          signature,
          signingInput,
        );
      case "ES256":
        return await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          signature,
          signingInput,
        );
      default:
        return assertNever(alg);
    }
  } catch {
    return false;
  }
}

async function importVerificationKey(
  jwk: CfAccessJwk,
  alg: SupportedJwtAlg,
): Promise<CryptoKey | null> {
  switch (alg) {
    case "RS256":
      if (jwk.kty !== "RSA") {
        return null;
      }
      return crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
    case "ES256":
      if (jwk.kty !== "EC") {
        return null;
      }
      return crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
    default:
      return assertNever(alg);
  }
}

function hasCfAccessConfigured(env: CfAccessEnv): boolean {
  return (
    (env.CF_ACCESS_AUD?.trim().length ?? 0) > 0 ||
    (env.CF_ACCESS_TEAM_DOMAIN?.trim().length ?? 0) > 0
  );
}

function isDevAuthEnabled(env: CfAccessEnv): boolean {
  const raw = env.DEV_AUTH_MODE?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

function isLoopbackRequest(request: Request): boolean {
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    return (
      hostname === "127.0.0.1" ||
      hostname === "localhost" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function normalizeTeamDomain(raw: string | undefined): string {
  if (raw === undefined) {
    return "";
  }
  return raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

function parseCfAccessAudiences(raw: string | undefined): Array<string> {
  if (raw === undefined) {
    return [];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (header === null) {
    return null;
  }
  const match = /^Bearer\s+(.*)$/i.exec(header.trim());
  if (match === null) {
    return null;
  }
  return match[1].trim();
}

function extractCfAccessJwt(request: Request): string | null {
  const header = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();
  if (header !== undefined && header.length > 0) {
    return header;
  }

  const cookieHeader = request.headers.get("Cookie");
  if (cookieHeader === null) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("CF_Authorization=")) {
      const value = trimmed.slice("CF_Authorization=".length).trim();
      if (value.length > 0) {
        return value;
      }
    }
  }
  return null;
}

function filterMatchingKeys(
  keys: ReadonlyArray<CfAccessJwk>,
  kid: string | undefined,
): Array<CfAccessJwk> {
  if (kid === undefined) {
    return [...keys];
  }
  return keys.filter((key) => key.kid === kid);
}

function parseJwtHeader(segment: string): JwtHeader | null {
  const parsed = decodeJwtJsonSegment(segment);
  if (parsed === null || typeof parsed.alg !== "string") {
    return null;
  }
  const kid = typeof parsed.kid === "string" ? parsed.kid : undefined;
  return { alg: parsed.alg, kid };
}

function parseCfAccessPayload(segment: string): CfAccessJwtPayload | null {
  const parsed = decodeJwtJsonSegment(segment);
  if (parsed === null) {
    return null;
  }

  if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) {
    return null;
  }

  const audValid =
    typeof parsed.aud === "string" ||
    (Array.isArray(parsed.aud) &&
      parsed.aud.every((item) => typeof item === "string"));
  if (!audValid) {
    return null;
  }

  if (
    parsed.nbf !== undefined &&
    (typeof parsed.nbf !== "number" || !Number.isFinite(parsed.nbf))
  ) {
    return null;
  }

  const aud: Array<string> | string = Array.isArray(parsed.aud)
    ? parsed.aud.filter((item): item is string => typeof item === "string")
    : String(parsed.aud);

  return {
    aud,
    exp: parsed.exp,
    nbf: typeof parsed.nbf === "number" ? parsed.nbf : undefined,
    iss: typeof parsed.iss === "string" ? parsed.iss : undefined,
    email: typeof parsed.email === "string" ? parsed.email : undefined,
    sub: typeof parsed.sub === "string" ? parsed.sub : undefined,
  };
}

function decodeJwtJsonSegment(segment: string): JsonObject | null {
  const bytes = decodeBase64Url(segment);
  if (bytes === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseSupportedAlg(raw: string): SupportedJwtAlg | null {
  switch (raw) {
    case "RS256":
    case "ES256":
      return raw;
    default:
      return null;
  }
}

function isCfAccessJwk(value: unknown): value is CfAccessJwk {
  return isPlainObject(value) && typeof value.kty === "string";
}

function generateBase64UrlToken(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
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

function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (encoded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  const padded = encoded
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(encoded.length + ((4 - (encoded.length % 4)) % 4), "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function renderManualAuthCodeHtml(
  code: string,
  actor: string,
  nonce: string,
): string {
  const escapedCode = escapeHtml(code);
  const escapedActor = escapeHtml(actor);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>tShop CLI sign-in</title>
  <style nonce="${nonce}">
    body { font-family: system-ui, -apple-system, sans-serif; padding: 32px 20px; max-width: 560px; margin: 0 auto; color: #111827; line-height: 1.5; }
    h1 { font-size: 1.4rem; margin: 0 0 8px; }
    .meta { color: #4b5563; font-size: 0.92rem; margin: 0 0 20px; }
    .code-box { display: flex; gap: 8px; align-items: stretch; margin: 16px 0; }
    code { flex: 1; padding: 12px; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9rem; word-break: break-all; user-select: all; }
    button { padding: 0 16px; border: 1px solid #111827; background: #111827; color: #fff; border-radius: 6px; font-size: 0.9rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
    button:hover { background: #1f2937; }
    .hint { color: #6b7280; font-size: 0.85rem; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>tShop CLI sign-in</h1>
  <p class="meta">Signed in as <strong>${escapedActor}</strong>. Copy this one-time code and paste it into your terminal.</p>
  <div class="code-box">
    <code id="auth-code">${escapedCode}</code>
    <button id="copy-btn" type="button">Copy code</button>
  </div>
  <p class="hint">This code is single-use and expires in 2 minutes. You can close this tab after pasting it.</p>
  <script nonce="${nonce}">
    const btn = document.getElementById("copy-btn");
    const codeEl = document.getElementById("auth-code");
    if (btn && codeEl) {
      btn.addEventListener("click", async () => {
        const text = codeEl.textContent || "";
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = "Copied!";
          setTimeout(() => { btn.textContent = "Copy code"; }, 2000);
        } catch {
          const range = document.createRange();
          range.selectNodeContents(codeEl);
          const sel = window.getSelection();
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        }
      });
    }
  </script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
