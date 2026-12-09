import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { buildPageHead } from "../src/seo";

const SUGGEST_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  const submitted = new URL(c.req.url).searchParams.get("submitted") === "1";
  c.header(
    "Cache-Control",
    submitted ? "no-store" : SUGGEST_PAGE_CACHE_CONTROL,
  );
  return { submitted };
});

export const head = defineHead<Props>((c) =>
  buildPageHead("/suggest", {
    requestUrl: c.req.url,
    tshopEnv: c.env.TSHOP_ENV,
  }),
);
