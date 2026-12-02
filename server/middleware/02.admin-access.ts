import { defineMiddleware } from "void";
import type { SharedPageData } from "../src/admin/access-gate";
import {
  applyAdminCacheHeaders,
  gateAdminPageRequest,
  isAdminApiOrCliAuthPath,
  isAdminHost,
  isAdminPagePath,
  isLocalDevLoopbackAdminAllowed,
  isPublicOnlyPath,
  rewriteAdminHostPath,
  stripAdminPrefix,
} from "../src/admin/access-gate";
import { jsonResponse } from "../src/http";

const NOT_FOUND_BODY = { error: "not_found" } as const;

export default defineMiddleware(async (c, next) => {
  const url = new URL(c.req.raw.url);

  if (isAdminHost(url.hostname, c.env)) {
    if (isPublicOnlyPath(url.pathname)) {
      return applyAdminCacheHeaders(jsonResponse(NOT_FOUND_BODY, 404));
    }

    if (isAdminApiOrCliAuthPath(url.pathname)) {
      await next();
      c.res = applyAdminCacheHeaders(c.res);
      return;
    }

    const auth = await gateAdminPageRequest(c.req.raw, c.env);
    if (!auth.ok) {
      return auth.response;
    }

    const effectiveOrigin = (c.originalUrl() ?? url).origin;
    const shared: SharedPageData = {
      origin: effectiveOrigin,
      adminActor: auth.actor,
    };
    c.set("shared", shared);

    if (!c.isRewritten()) {
      const canonicalPath = stripAdminPrefix(url.pathname);
      if (canonicalPath !== null) {
        return applyAdminCacheHeaders(
          c.redirect(`${canonicalPath}${url.search}`, 302),
        );
      }

      const rewriteTarget = rewriteAdminHostPath(url.pathname);
      if (rewriteTarget !== null) {
        return applyAdminCacheHeaders(await c.rewrite(rewriteTarget));
      }
    }

    await next();
    if (c.res.status !== 404) {
      c.res = applyAdminCacheHeaders(c.res);
    }
    return;
  }

  if (
    isAdminPagePath(url.pathname) ||
    (isAdminApiOrCliAuthPath(url.pathname) &&
      !isLocalDevLoopbackAdminAllowed(url.hostname, c.env))
  ) {
    return jsonResponse(NOT_FOUND_BODY, 404);
  }

  const shared: SharedPageData = {
    origin: url.origin,
    adminActor: null,
  };
  c.set("shared", shared);

  await next();
});
