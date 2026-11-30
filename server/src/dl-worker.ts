import {
  corsPreflightResponse,
  jsonResponse,
  methodNotAllowedResponse,
} from "./http";
import { handleApkRequest } from "./routes/apk";
import type { DlEnv } from "./types";

const SERVICE_NAME = "tshop-dl";
const HEALTH_PATH = "/health";
const CURRENT_CLIENT_APK_PATH = "/tshop.apk";
const APK_PREFIX = "/apk/";

type DlRouteKind = "health" | "apk" | "not_found";

export default {
  async fetch(
    request: Request,
    env: DlEnv,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return corsPreflightResponse();
    }

    const url = new URL(request.url);
    const route = classifyRoute(url.pathname);

    switch (route) {
      case "health":
        return handleHealthRequest(request);
      case "apk":
        return handleApkRequest(request, env, ctx);
      case "not_found":
        return jsonResponse({ error: "not_found" }, 404);
      default:
        return assertNever(route);
    }
  },
} satisfies ExportedHandler<DlEnv>;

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

function classifyRoute(pathname: string): DlRouteKind {
  if (pathname === HEALTH_PATH) {
    return "health";
  }
  if (pathname === CURRENT_CLIENT_APK_PATH || pathname.startsWith(APK_PREFIX)) {
    return "apk";
  }
  return "not_found";
}

function assertNever(value: never): never {
  throw new Error(`Unexpected route: ${String(value)}`);
}
