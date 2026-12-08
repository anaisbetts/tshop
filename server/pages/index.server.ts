import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

const HOME_PAGE_CACHE_CONTROL = "public, max-age=300";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  c.header("Cache-Control", HOME_PAGE_CACHE_CONTROL);
  return {};
});

export const head = defineHead<Props>(() => ({
  title: "tShop — The app store your handheld deserves",
  meta: [
    {
      name: "description",
      content:
        "A 3DS-inspired storefront for Android handhelds. Emulators, launchers, homebrew games, and console utilities — verified releases, proper artwork, and controller-first browsing.",
    },
  ],
}));
