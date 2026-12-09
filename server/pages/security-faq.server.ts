import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

const SECURITY_FAQ_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", SECURITY_FAQ_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>(() => ({
  title: "tShop Security FAQ",
  meta: [
    {
      name: "description",
      content:
        "Security, APK verification, signing, and privacy details for tShop.",
    },
  ],
}));
