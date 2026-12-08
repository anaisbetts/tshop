import { CRASH_REPORT_PATH } from "@tshop/shared";
import { handleAdminRequest } from "./admin/router";
import {
  adminCorsPreflightResponse,
  analyticsCorsPreflightResponse,
  corsPreflightResponse,
  jsonResponse,
  methodNotAllowedResponse,
} from "./http";
import { handleInstallFailureRequest } from "./routes/analytics";
import { handleApkRequest } from "./routes/apk";
import { handlePublicCrashReport } from "./routes/crash-reports";
import { handleStaticRequest } from "./routes/static";
import { handleStatsJsonRequest } from "./stats-cache";
import type { Env } from "./types";

const SERVICE_NAME = "tshop-dev-server";
const HEALTH_PATH = "/health";
const CURRENT_CLIENT_APK_PATH = "/tshop.apk";
const APK_PREFIX = "/apk/";
const INSTALL_FAILURE_PATH = "/analytics/install-failure";
const POINTER_PATH = "/pointer.json";
const CATALOG_PREFIX = "/catalog/";
const ART_PREFIX = "/art/";
const STATS_PATH = "/stats";
const STATS_JSON_PATH = "/stats/stats.json";
const STATS_PREFIX = "/stats/";
const AUTH_CLI_PATH = "/auth/cli";
const API_PREFIX = "/api/";

type RouteKind =
  | "health"
  | "apk"
  | "analytics"
  | "stats_json"
  | "static"
  | "crash_reports"
  | "admin"
  | "not_found";

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const route = classifyRoute(url.pathname);

    if (request.method === "OPTIONS") {
      switch (route) {
        case "admin":
        case "crash_reports":
          return adminCorsPreflightResponse();
        case "analytics":
          return analyticsCorsPreflightResponse();
        case "health":
        case "apk":
        case "stats_json":
        case "static":
        case "not_found":
          return corsPreflightResponse();
        default:
          return assertNever(route);
      }
    }

    switch (route) {
      case "health":
        return handleHealthRequest(request);
      case "apk":
        return handleApkRequest(request, env, ctx);
      case "analytics":
        return handleInstallFailureRequest(request, env, ctx);
      case "stats_json":
        return handleStatsJsonRequest(request, env, ctx);
      case "static":
        return handleStaticRequest(request, env);
      case "crash_reports":
        return handlePublicCrashReport(request, env);
      case "admin":
        return handleAdminRequest(request, env, ctx);
      case "not_found":
        return jsonResponse({ error: "not_found" }, 404);
      default:
        return assertNever(route);
    }
  },
} satisfies ExportedHandler<Env>;

function handleHealthRequest(request: Request): Response {
  if (request.method === "HEAD") {
    const response = jsonResponse({ ok: true, service: SERVICE_NAME }, 200, {
      "Cache-Control": "no-store",
    });
    return new Response(null, { status: 200, headers: response.headers });
  }
  if (request.method !== "GET") {
    return methodNotAllowedResponse();
  }
  return jsonResponse({ ok: true, service: SERVICE_NAME }, 200, {
    "Cache-Control": "no-store",
  });
}

function classifyRoute(pathname: string): RouteKind {
  if (pathname === HEALTH_PATH) {
    return "health";
  }
  if (pathname === CURRENT_CLIENT_APK_PATH || pathname.startsWith(APK_PREFIX)) {
    return "apk";
  }
  if (pathname === INSTALL_FAILURE_PATH) {
    return "analytics";
  }
  if (pathname === STATS_JSON_PATH) {
    return "stats_json";
  }
  if (
    pathname === POINTER_PATH ||
    pathname.startsWith(CATALOG_PREFIX) ||
    pathname.startsWith(ART_PREFIX) ||
    pathname === STATS_PATH ||
    pathname.startsWith(STATS_PREFIX)
  ) {
    return "static";
  }
  if (pathname === CRASH_REPORT_PATH) {
    return "crash_reports";
  }
  if (pathname === AUTH_CLI_PATH || pathname.startsWith(API_PREFIX)) {
    return "admin";
  }
  return "not_found";
}

function assertNever(value: never): never {
  throw new Error(`Unexpected route: ${String(value)}`);
}
