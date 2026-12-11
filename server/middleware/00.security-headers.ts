import { defineMiddleware } from "void";
import { withSecurityHeaders } from "../src/http";

export default defineMiddleware(async (c, next) => {
  await next();
  c.res = withSecurityHeaders(c.res);
});
