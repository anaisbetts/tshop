import { defineMiddleware } from "void";
import type { SharedPageData } from "../src/admin/access-gate";
import {
  ADMIN_CACHE_CONTROL,
  applyAdminCacheHeaders,
  buildAdminVaryHeader,
  gateAdminPageRequest,
  isAdminPagePath,
} from "../src/admin/access-gate";

export default defineMiddleware(async (c, next) => {
  const url = new URL(c.req.raw.url);

  if (isAdminPagePath(url.pathname)) {
    const auth = await gateAdminPageRequest(c.req.raw, c.env);
    if (!auth.ok) {
      return auth.response;
    }

    const shared: SharedPageData = {
      origin: url.origin,
      adminActor: auth.actor,
    };
    c.set("shared", shared);

    await next();
    const vary = buildAdminVaryHeader(c.res.headers.get("Vary"));
    c.header("Cache-Control", ADMIN_CACHE_CONTROL);
    c.header("Vary", vary);
    c.res = applyAdminCacheHeaders(c.res);
    return;
  }

  const shared: SharedPageData = {
    origin: url.origin,
    adminActor: null,
  };
  c.set("shared", shared);

  await next();
});
