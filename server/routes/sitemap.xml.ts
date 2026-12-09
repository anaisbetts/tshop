import { defineHandler } from "void";
import { buildSitemapXml } from "../src/seo";

const SITEMAP_CACHE_CONTROL = "public, max-age=3600";

export const GET = defineHandler((c) => {
  const body = buildSitemapXml({
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": SITEMAP_CACHE_CONTROL,
    },
  });
});
