import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { buildPageHead } from "../src/seo";
import { loadStatsDocument } from "../src/stats-cache";

const STATS_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const loaded = await loadStatsDocument(c.env, c.executionCtx);
  c.header("Cache-Control", STATS_PAGE_CACHE_CONTROL);
  c.header("X-Stats-Cache", loaded.cacheState);
  return {
    document: loaded.document,
  };
});

export const head = defineHead<Props>((c) =>
  buildPageHead("/stats", {
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  }),
);
