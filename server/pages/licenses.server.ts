import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { buildPageHead } from "../src/seo";

const LICENSES_PAGE_CACHE_CONTROL = "public, max-age=3600";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", LICENSES_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>((c) =>
  buildPageHead("/licenses", {
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  }),
);
