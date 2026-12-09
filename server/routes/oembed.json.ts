import { defineHandler } from "void";
import { resolveOEmbedRequest } from "../src/seo";

const OEMBED_CACHE_CONTROL = "public, max-age=3600";

export const GET = defineHandler((c) => {
  const resolution = resolveOEmbedRequest(c.req.url, c.env.TSHOP_ENV);
  return new Response(JSON.stringify(resolution.body), {
    status: resolution.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control":
        resolution.status === 200 ? OEMBED_CACHE_CONTROL : "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
