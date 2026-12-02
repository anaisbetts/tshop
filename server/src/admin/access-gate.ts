import type { CfAccessEnv, CfAccessPageAuthResult } from "./auth";
import { authenticateCfAccessPageRequest } from "./auth";

const ADMIN_PAGE_PATH = "/admin";
const ADMIN_PAGE_PREFIX = "/admin/";
export const ADMIN_CACHE_CONTROL = "private, no-store";
const ADMIN_VARY_HEADERS = ["Cookie", "Cf-Access-Jwt-Assertion"] as const;

export interface SharedPageData {
  origin: string;
  adminActor: string | null;
}

export function isAdminPagePath(pathname: string): boolean {
  return pathname === ADMIN_PAGE_PATH || pathname.startsWith(ADMIN_PAGE_PREFIX);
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
