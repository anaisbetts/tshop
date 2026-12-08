import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

const LICENSES_PAGE_CACHE_CONTROL = "public, max-age=3600";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", LICENSES_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>(() => ({
  title: "tShop open-source licenses",
  meta: [
    {
      name: "description",
      content:
        "Open-source licenses for the tShop Flutter client and Cloudflare Worker server.",
    },
  ],
}));
