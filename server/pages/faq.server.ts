import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

const FAQ_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", FAQ_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>(() => ({
  title: "tShop FAQ",
  meta: [
    {
      name: "description",
      content:
        "Frequently asked questions about tShop, the app store for Android handhelds.",
    },
  ],
}));
