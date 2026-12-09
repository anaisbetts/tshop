import { defineConfig } from "void/config";

export default defineConfig({
  target: "cloudflare",
  worker: {
    compatibility_date: "2026-04-01",
    compatibility_flags: ["nodejs_compat"],
  },
  head: {
    htmlAttrs: { lang: "en" },
    meta: [
      // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- HTML <meta charset> requires "utf-8".
      { charset: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
    ],
    link: [
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      {
        rel: "icon",
        type: "image/png",
        href: "/favicon-48.png",
        sizes: "48x48",
      },
      {
        rel: "icon",
        type: "image/png",
        href: "/icon-192.png",
        sizes: "192x192",
      },
      {
        rel: "apple-touch-icon",
        href: "/apple-touch-icon.png",
        sizes: "180x180",
      },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
    title: "tShop",
  },
  routing: {
    notFound: "none",
  },
  cloudflare: {
    name: "tshop-dev-server",
    observability: {
      enabled: true,
    },
    vars: {
      DEV_AUTH_MODE: "1",
    },
    d1_databases: [
      {
        binding: "CATALOG_DB",
        database_name: "tshop-catalog",
        database_id: "CATALOG_DB",
        migrations_dir: "migrations/catalog",
      },
      {
        binding: "ANALYTICS_DB",
        database_name: "tshop-analytics",
        database_id: "ANALYTICS_DB",
        migrations_dir: "migrations/analytics",
      },
    ],
    r2_buckets: [
      {
        binding: "APKS_BUCKET",
        bucket_name: "tshop-apks",
      },
      {
        binding: "ASSETS_BUCKET",
        bucket_name: "tshop-assets",
      },
    ],
  },
});
