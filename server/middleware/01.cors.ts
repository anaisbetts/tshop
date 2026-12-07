import { defineMiddleware } from "void";
import {
  adminCorsPreflightResponse,
  analyticsCorsPreflightResponse,
  corsPreflightResponse,
} from "../src/http";

const ADMIN_API_PREFIX = "/api/";
const ANALYTICS_PREFIX = "/analytics/";
const AUTH_CLI_PATH = "/auth/cli";

export default defineMiddleware(async (c, next) => {
  if (c.req.method === "OPTIONS") {
    const pathname = new URL(c.req.raw.url).pathname;
    if (pathname === AUTH_CLI_PATH || pathname.startsWith(ADMIN_API_PREFIX)) {
      return adminCorsPreflightResponse();
    }
    if (pathname.startsWith(ANALYTICS_PREFIX)) {
      return analyticsCorsPreflightResponse();
    }
    return corsPreflightResponse();
  }
  await next();
});
