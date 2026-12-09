import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  buildPageHead,
  buildRobotsTxt,
  buildSitemapXml,
  CANONICAL_ORIGIN,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  PUBLIC_PAGES,
  resolveOEmbedRequest,
} from "../src/seo";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "../public");

interface ParsedJsonLdOffer {
  "@type": string;
  price: string;
  priceCurrency: string;
}

interface ParsedJsonLdNode {
  "@type": string;
  url?: string;
  operatingSystem?: string;
  applicationCategory?: string;
  downloadUrl?: string;
  offers?: ParsedJsonLdOffer;
}

interface ParsedJsonLdGraph {
  "@context": string;
  "@graph": Array<ParsedJsonLdNode>;
}

describe("SEO head metadata, Open Graph, Twitter Cards, oEmbed, and JSON-LD", () => {
  it("builds complete production head metadata for the landing page", () => {
    const head = buildPageHead("/", {
      requestUrl: "https://tshop.dev/",
      tshopEnv: "production",
    });

    expect(head.title).toBe("tShop — The app store for Android handhelds");

    const meta = head.meta ?? [];
    const byName = (name: string) =>
      meta.find((entry) => entry.name === name)?.content;
    const byProp = (property: string) =>
      meta.find((entry) => entry.property === property)?.content;

    expect(byName("description")).toContain("Android handhelds");
    expect(byName("keywords")).toContain("Android handheld app store");
    expect(byName("theme-color")).toBe("#ff7a1a");
    expect(byName("color-scheme")).toBe("light dark");
    expect(byName("robots")).toBe(
      "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
    );

    expect(byProp("og:type")).toBe("website");
    expect(byProp("og:site_name")).toBe("tShop");
    expect(byProp("og:locale")).toBe("en_US");
    expect(byProp("og:url")).toBe("https://tshop.dev/");
    expect(byProp("og:title")).toBe(head.title);
    expect(byProp("og:description")).toBe(byName("description"));
    expect(byProp("og:image")).toBe("https://tshop.dev/og-image.png");
    expect(byProp("og:image:type")).toBe("image/png");
    expect(byProp("og:image:width")).toBe(String(OG_IMAGE_WIDTH));
    expect(byProp("og:image:height")).toBe(String(OG_IMAGE_HEIGHT));
    expect(byProp("og:image:alt")).toBeTruthy();

    expect(byName("twitter:card")).toBe("summary_large_image");
    expect(byName("twitter:title")).toBe(head.title);
    expect(byName("twitter:description")).toBe(byName("description"));
    expect(byName("twitter:image")).toBe("https://tshop.dev/og-image.png");
    expect(byName("twitter:image:alt")).toBeTruthy();

    const links = head.link ?? [];
    expect(links).toContainEqual({
      rel: "canonical",
      href: "https://tshop.dev/",
    });
    expect(links).toContainEqual({
      rel: "alternate",
      type: "application/json+oembed",
      href: "https://tshop.dev/oembed.json?url=https%3A%2F%2Ftshop.dev%2F&format=json",
      title: head.title,
    });

    const ldScript = (head.script ?? []).find(
      (entry) => entry.type === "application/ld+json",
    );
    expect(ldScript?.innerHTML).toBeTruthy();

    const parsed = JSON.parse(ldScript?.innerHTML ?? "{}") as ParsedJsonLdGraph;
    expect(parsed["@context"]).toBe("https://schema.org");
    const types = parsed["@graph"].map((node) => node["@type"]);
    expect(types).toEqual(["Organization", "WebSite", "SoftwareApplication"]);

    const appNode = parsed["@graph"].find(
      (node) => node["@type"] === "SoftwareApplication",
    );
    expect(appNode?.operatingSystem).toBe("Android");
    expect(appNode?.applicationCategory).toBe("UtilitiesApplication");
    expect(appNode?.downloadUrl).toBe("https://tshop.dev/tshop.apk");
    expect(appNode?.offers).toEqual({
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    });
  });

  it("emits noindex, nofollow on staging and dev origins", () => {
    const head = buildPageHead("/", {
      requestUrl: "https://staging.tshop.dev/",
      tshopEnv: "staging",
    });

    const robots = (head.meta ?? []).find(
      (entry) => entry.name === "robots",
    )?.content;
    expect(robots).toBe("noindex, nofollow");

    const ogImage = (head.meta ?? []).find(
      (entry) => entry.property === "og:image",
    )?.content;
    expect(ogImage).toBe("https://staging.tshop.dev/og-image.png");
  });

  it("produces unique titles, descriptions, self-referential canonicals, and WebPage JSON-LD for subpages", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const page of PUBLIC_PAGES) {
      const head = buildPageHead(page.path, {
        requestUrl: `${CANONICAL_ORIGIN}${page.path}`,
        tshopEnv: "production",
      });

      expect(head.title).toBeTruthy();
      titles.add(head.title ?? "");

      const description = (head.meta ?? []).find(
        (entry) => entry.name === "description",
      )?.content;
      expect(description).toBeTruthy();
      descriptions.add(description ?? "");

      const expectedUrl = new URL(page.path, CANONICAL_ORIGIN).toString();
      expect(head.link).toContainEqual({
        rel: "canonical",
        href: expectedUrl,
      });

      if (page.path !== "/") {
        const ldScript = (head.script ?? []).find(
          (entry) => entry.type === "application/ld+json",
        );
        const parsed = JSON.parse(
          ldScript?.innerHTML ?? "{}",
        ) as ParsedJsonLdGraph;
        expect(parsed["@graph"][0]?.["@type"]).toBe("WebPage");
        expect(parsed["@graph"][0]?.url).toBe(expectedUrl);
      }
    }

    expect(titles.size).toBe(PUBLIC_PAGES.length);
    expect(descriptions.size).toBe(PUBLIC_PAGES.length);
  });
});

describe("oEmbed endpoint resolution", () => {
  it("returns valid oEmbed 1.0 JSON for known pages and respects maxwidth/maxheight", () => {
    const rootRes = resolveOEmbedRequest(
      "https://tshop.dev/oembed.json?url=https%3A%2F%2Ftshop.dev%2F&format=json",
      "production",
    );
    expect(rootRes.status).toBe(200);
    expect(rootRes.body).toEqual({
      version: "1.0",
      type: "link",
      title: "tShop — The app store for Android handhelds",
      author_name: "tShop",
      author_url: "https://tshop.dev/",
      provider_name: "tShop",
      provider_url: "https://tshop.dev/",
      cache_age: 3600,
      thumbnail_url: "https://tshop.dev/og-image.png",
      thumbnail_width: OG_IMAGE_WIDTH,
      thumbnail_height: OG_IMAGE_HEIGHT,
    });

    const clampedRes = resolveOEmbedRequest(
      "https://tshop.dev/oembed.json?url=https%3A%2F%2Ftshop.dev%2Ffaq%2F&maxwidth=600&maxheight=400",
      "production",
    );
    expect(clampedRes.status).toBe(200);
    if ("thumbnail_width" in clampedRes.body) {
      expect(clampedRes.body.thumbnail_width).toBe(600);
      expect(clampedRes.body.thumbnail_height).toBe(315);
    }
  });

  it("returns spec-compliant error statuses for invalid or unsupported oEmbed requests", () => {
    expect(
      resolveOEmbedRequest("https://tshop.dev/oembed.json", "production")
        .status,
    ).toBe(400);
    expect(
      resolveOEmbedRequest(
        "https://tshop.dev/oembed.json?url=not-a-url",
        "production",
      ).status,
    ).toBe(400);
    expect(
      resolveOEmbedRequest(
        "https://tshop.dev/oembed.json?url=https%3A%2F%2Ftshop.dev%2F&format=xml",
        "production",
      ).status,
    ).toBe(501);
    expect(
      resolveOEmbedRequest(
        "https://tshop.dev/oembed.json?url=https%3A%2F%2Fevil.example%2F",
        "production",
      ).status,
    ).toBe(404);
    expect(
      resolveOEmbedRequest(
        "https://tshop.dev/oembed.json?url=https%3A%2F%2Ftshop.dev%2Funknown",
        "production",
      ).status,
    ).toBe(404);
  });
});

describe("robots.txt and sitemap.xml generation", () => {
  it("allows crawling and declares sitemap on production, and disallows all on staging", () => {
    const prodRobots = buildRobotsTxt({
      requestUrl: "https://tshop.dev/robots.txt",
      tshopEnv: "production",
    });
    expect(prodRobots).toContain("Allow: /");
    expect(prodRobots).toContain("Disallow: /api/");
    expect(prodRobots).toContain("Disallow: /admin/");
    expect(prodRobots).toContain("Sitemap: https://tshop.dev/sitemap.xml");

    const stagingRobots = buildRobotsTxt({
      requestUrl: "https://staging.tshop.dev/robots.txt",
      tshopEnv: "staging",
    });
    expect(stagingRobots).toBe("User-agent: *\nDisallow: /\n");
  });

  it("generates a valid XML sitemap containing all canonical public URLs", () => {
    const xml = buildSitemapXml({
      requestUrl: "https://tshop.dev/sitemap.xml",
      tshopEnv: "production",
    });
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    );
    for (const page of PUBLIC_PAGES) {
      expect(xml).toContain(
        `<loc>${new URL(page.path, CANONICAL_ORIGIN).toString()}</loc>`,
      );
    }
  });
});

describe("static SEO assets in server/public", () => {
  it("ships favicons, apple-touch-icon, OG social image, and valid web manifest", () => {
    for (const filename of [
      "favicon.ico",
      "favicon-48.png",
      "apple-touch-icon.png",
      "icon-192.png",
      "icon-512.png",
      "og-image.png",
      "site.webmanifest",
    ]) {
      expect(existsSync(path.join(PUBLIC_DIR, filename))).toBe(true);
    }

    const manifest = JSON.parse(
      readFileSync(path.join(PUBLIC_DIR, "site.webmanifest"), "utf8"),
    ) as {
      name: string;
      short_name: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(manifest.short_name).toBe("tShop");
    expect(manifest.theme_color).toBe("#ff7a1a");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  });
});
