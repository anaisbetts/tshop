import { defineMiddleware } from "void";
import { adminCorsPreflightResponse, corsPreflightResponse } from "../src/http";

const ADMIN_API_PREFIX = "/api/";
const AUTH_CLI_PATH = "/auth/cli";

export default defineMiddleware(async (c, next) => {
  if (c.req.method === "OPTIONS") {
    const pathname = new URL(c.req.raw.url).pathname;
    if (pathname === AUTH_CLI_PATH || pathname.startsWith(ADMIN_API_PREFIX)) {
      return adminCorsPreflightResponse();
    }
    return corsPreflightResponse();
  }
  await next();
});
