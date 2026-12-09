import { defineHandler } from "void";
import { buildRobotsTxt } from "../src/seo";

const ROBOTS_CACHE_CONTROL = "public, max-age=3600";

export const GET = defineHandler((c) => {
  const body = buildRobotsTxt({
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": ROBOTS_CACHE_CONTROL,
    },
  });
});
