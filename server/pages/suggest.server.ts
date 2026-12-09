import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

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

export const head = defineHead<Props>(() => ({
  title: "Suggest a new app — tShop",
  meta: [
    {
      name: "description",
      content:
        "Suggest a free and open-source Android app, emulator, launcher, or handheld utility for tShop.",
    },
  ],
}));
