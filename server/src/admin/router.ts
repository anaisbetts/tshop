import { adminCorsPreflightResponse, jsonResponse } from "../http";
import type { AdminEnv, WaitUntilContext } from "../types";

const AUTH_CLI_PATH = "/auth/cli";
const API_PREFIX = "/api/";

export async function handleAdminRequest(
  request: Request,
  _env: AdminEnv,
  _ctx?: WaitUntilContext,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return adminCorsPreflightResponse();
  }

  const url = new URL(request.url);
  if (url.pathname === AUTH_CLI_PATH || url.pathname.startsWith(API_PREFIX)) {
    return jsonResponse(
      {
        error: "not_implemented",
        message: "Admin API routes are not yet implemented.",
      },
      501,
      { "Cache-Control": "no-store" },
    );
  }

  return jsonResponse({ error: "not_found" }, 404);
}
