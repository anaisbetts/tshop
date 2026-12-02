import type { AdminEnv } from "../types";
import type { CfAccessEnv, CfAccessPageAuthResult } from "./auth";
import { authenticateCfAccessPageRequest } from "./auth";

const ADMIN_PAGE_PATH = "/admin";
const ADMIN_PAGE_PREFIX = "/admin/";
const API_PREFIX = "/api/";
const AUTH_CLI_PATH = "/auth/cli";
const ADMIN_HOST_PREFIX = "admin.";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const PUBLIC_ONLY_EXACT_PATHS = new Set([
  "/pointer.json",
  "/tshop.apk",
  "/stats",
  "/demo",
]);
const PUBLIC_ONLY_PREFIXES = [
  "/catalog/",
  "/art/",
  "/apk/",
  "/stats/",
  "/demo/",
] as const;
const ADMIN_UNREWRITTEN_EXACT_PATHS = new Set([
  ADMIN_PAGE_PATH,
  AUTH_CLI_PATH,
  "/fate",
  "/health",
]);
const ADMIN_UNREWRITTEN_PREFIXES = [
  ADMIN_PAGE_PREFIX,
  API_PREFIX,
  "/fate/",
  "/assets/",
  "/cdn-cgi/",
  "/_void/",
  "/__",
  "/@",
  "/src/",
  "/pages/",
  "/node_modules/",
] as const;
const STATIC_ASSET_EXTENSION_RE =
  /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|json|ico|png|jpg|jpeg|webp|svg|gif|avif|woff|woff2|ttf|wasm|txt|xml)$/i;

export const ADMIN_CACHE_CONTROL = "private, no-store";
const ADMIN_VARY_HEADERS = ["Cookie", "Cf-Access-Jwt-Assertion"] as const;

export type AdminHostEnv = Pick<
  AdminEnv,
  "TSHOP_ADMIN_HOSTS" | "TSHOP_ADMIN_ORIGIN"
>;

export type LocalDevLoopbackEnv = Pick<AdminEnv, "DEV_AUTH_MODE">;

export interface SharedPageData {
  origin: string;
  adminActor: string | null;
}

export function isAdminHost(hostname: string, env?: AdminHostEnv): boolean {
  const normalized = normalizeHostname(hostname);
  if (normalized.length === 0) {
    return false;
  }

  if (
    normalized.startsWith(ADMIN_HOST_PREFIX) &&
    normalized.length > ADMIN_HOST_PREFIX.length
  ) {
    return true;
  }

  const configured = parseConfiguredAdminHosts(env);
  return configured.has(normalized);
}

export async function gateAdminPageRequest(
  request: Request,
  env: CfAccessEnv,
): Promise<CfAccessPageAuthResult> {
  const auth = await authenticateCfAccessPageRequest(request, env);
  if (auth.ok) {
    return auth;
  }
  return {
    ok: false,
    response: applyAdminCacheHeaders(auth.response),
  };
}

export function rewriteAdminHostPath(pathname: string): string | null {
  if (pathname === "/") {
    return ADMIN_PAGE_PATH;
  }

  if (
    ADMIN_UNREWRITTEN_EXACT_PATHS.has(pathname) ||
    ADMIN_UNREWRITTEN_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    STATIC_ASSET_EXTENSION_RE.test(pathname)
  ) {
    return null;
  }

  return `${ADMIN_PAGE_PATH}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
}

export function stripAdminPrefix(pathname: string): string | null {
  if (pathname === ADMIN_PAGE_PATH || pathname === ADMIN_PAGE_PREFIX) {
    return "/";
  }
  if (pathname.startsWith(ADMIN_PAGE_PREFIX)) {
    return pathname.slice(ADMIN_PAGE_PATH.length);
  }
  return null;
}

export function isAdminPagePath(pathname: string): boolean {
  return pathname === ADMIN_PAGE_PATH || pathname.startsWith(ADMIN_PAGE_PREFIX);
}

export function isAdminApiOrCliAuthPath(pathname: string): boolean {
  return pathname === AUTH_CLI_PATH || pathname.startsWith(API_PREFIX);
}

export function isPublicOnlyPath(pathname: string): boolean {
  return (
    PUBLIC_ONLY_EXACT_PATHS.has(pathname) ||
    PUBLIC_ONLY_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHostname(hostname));
}

export function isLocalDevLoopbackAdminAllowed(
  hostname: string,
  env: LocalDevLoopbackEnv,
): boolean {
  const raw = env.DEV_AUTH_MODE?.trim().toLowerCase();
  return (raw === "1" || raw === "true") && isLoopbackHost(hostname);
}

export function buildAdminVaryHeader(existingVary: string | null): string {
  const values = (existingVary ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const seenLower = new Set(values.map((value) => value.toLowerCase()));

  for (const varyHeader of ADMIN_VARY_HEADERS) {
    if (!seenLower.has(varyHeader.toLowerCase())) {
      values.push(varyHeader);
      seenLower.add(varyHeader.toLowerCase());
    }
  }

  return values.join(", ");
}

export function applyAdminCacheHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", ADMIN_CACHE_CONTROL);
  headers.set("Vary", buildAdminVaryHeader(headers.get("Vary")));

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function parseConfiguredAdminHosts(env?: AdminHostEnv): Set<string> {
  const hosts = new Set<string>();
  if (env === undefined) {
    return hosts;
  }

  if (env.TSHOP_ADMIN_HOSTS !== undefined) {
    for (const entry of env.TSHOP_ADMIN_HOSTS.split(",")) {
      const host = extractHostname(entry);
      if (host.length > 0) {
        hosts.add(host);
      }
    }
  }

  if (env.TSHOP_ADMIN_ORIGIN !== undefined) {
    const originHost = extractHostname(env.TSHOP_ADMIN_ORIGIN);
    if (originHost.length > 0) {
      hosts.add(originHost);
    }
  }

  return hosts;
}

function extractHostname(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return normalizeHostname(new URL(trimmed).hostname);
    } catch {
      return "";
    }
  }
  const withoutPath = trimmed.split("/")[0] ?? "";
  const withoutPort = withoutPath.startsWith("[")
    ? withoutPath.replace(/:\d+$/, "")
    : (withoutPath.split(":")[0] ?? "");
  return normalizeHostname(withoutPort);
}

function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.+$/, "");
}
