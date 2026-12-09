import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { buildPageHead } from "../src/seo";

const SECURITY_FAQ_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", SECURITY_FAQ_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>((c) =>
  buildPageHead("/security-faq", {
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  }),
);
