import { defineMiddleware } from "void";
import { jsonResponse } from "../src/http";

const ADMIN_PAGE_PATH = "/admin";
const ADMIN_PAGE_PREFIX = "/admin/";
const ADMIN_API_PREFIX = "/api/admin/";
const AUTH_API_PREFIX = "/api/auth/";
const AUTH_CLI_PATH = "/auth/cli";
const CRASH_REPORTS_PATH = "/api/crash-reports";
const NOT_FOUND_BODY = { error: "not_found" } as const;

export default defineMiddleware(async (c, next) => {
  const pathname = new URL(c.req.raw.url).pathname;

  if (pathname === ADMIN_PAGE_PATH || pathname.startsWith(ADMIN_PAGE_PREFIX)) {
    return applyNoStoreHeaders(jsonResponse(NOT_FOUND_BODY, 404));
  }

  await next();

  if (isAdminOrAuthPath(pathname)) {
    c.res = applyNoStoreHeaders(c.res);
  }
});

export function isAdminOrAuthPath(pathname: string): boolean {
  return (
    pathname === AUTH_CLI_PATH ||
    pathname === CRASH_REPORTS_PATH ||
    pathname.startsWith(ADMIN_API_PREFIX) ||
    pathname.startsWith(AUTH_API_PREFIX)
  );
}

export function applyNoStoreHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
