import { handleAdminRequest } from "./admin/router";
import {
  adminCorsPreflightResponse,
  jsonResponse,
  methodNotAllowedResponse,
} from "./http";
import type { AdminEnv } from "./types";

const SERVICE_NAME = "tshop-admin";
const HEALTH_PATH = "/health";
const AUTH_CLI_PATH = "/auth/cli";
const API_PREFIX = "/api/";

type AdminRouteKind = "health" | "admin" | "not_found";

export default {
  async fetch(
    request: Request,
    env: AdminEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return adminCorsPreflightResponse();
    }

    const url = new URL(request.url);
    const route = classifyRoute(url.pathname);

    switch (route) {
      case "health":
        return handleHealthRequest(request);
      case "admin":
        return handleAdminRequest(request, env, ctx);
      case "not_found":
        return jsonResponse({ error: "not_found" }, 404);
      default:
        return assertNever(route);
    }
  },
} satisfies ExportedHandler<AdminEnv>;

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

function classifyRoute(pathname: string): AdminRouteKind {
  if (pathname === HEALTH_PATH) {
    return "health";
  }
  if (pathname === AUTH_CLI_PATH || pathname.startsWith(API_PREFIX)) {
    return "admin";
  }
  return "not_found";
}

function assertNever(value: never): never {
  throw new Error(`Unexpected route: ${String(value)}`);
}
