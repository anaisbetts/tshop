import type {
  Graph,
  Organization,
  SoftwareApplication,
  WebPage,
  WebSite,
} from "schema-dts";
import type { HeadConfig } from "void";

export const CANONICAL_ORIGIN = "https://tshop.dev";
export const SITE_NAME = "tShop";
export const SITE_THEME_COLOR = "#ff7a1a";
export const OG_IMAGE_PATH = "/og-image.png";
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT =
  "tShop storefront showing curated Android handheld emulators, launchers, and homebrew games";
export const ICON_512_PATH = "/icon-512.png";
export const OEMBED_ENDPOINT_PATH = "/oembed.json";
export const GITHUB_REPO_URL = "https://github.com/anaisbetts/tshop";
export const AGPL_LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.en.html";

const ROBOTS_INDEX_CONTENT =
  "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";
const ROBOTS_NOINDEX_CONTENT = "noindex, nofollow";
const OEMBED_CACHE_AGE_SECONDS = 3600;
const PRODUCTION_ENV_VALUE = "production";
const SITEMAP_XMLNS = "http://www.sitemaps.org/schemas/sitemap/0.9";

const DEFAULT_KEYWORDS = [
  "tShop",
  "Android handheld app store",
  "Android emulator store",
  "AYN Odin",
  "AYN Thor",
  "Retroid Pocket",
  "Anbernic Android",
  "Ayaneo Pocket",
  "controller-first app store",
  "open source APK store",
  "homebrew games",
  "Dolphin",
  "PPSSPP",
  "RetroArch",
  "DuckStation",
  "Winlator",
  "GameNative",
] as const;

export type PublicPagePath =
  | "/"
  | "/faq"
  | "/security-faq"
  | "/suggest"
  | "/stats"
  | "/licenses";

export interface PublicPageSeoDefinition {
  path: PublicPagePath;
  title: string;
  description: string;
  keywords: ReadonlyArray<string>;
}

export interface SeoRequestContext {
  requestUrl: string;
  tshopEnv?: string;
}

export interface OEmbedLinkResponse {
  version: "1.0";
  type: "link";
  title: string;
  author_name: string;
  author_url: string;
  provider_name: string;
  provider_url: string;
  cache_age: number;
  thumbnail_url: string;
  thumbnail_width: number;
  thumbnail_height: number;
}

export interface OEmbedResolution {
  status: 200 | 400 | 404 | 501;
  body: OEmbedLinkResponse | { error: string };
}

interface ThumbnailDimensions {
  width: number;
  height: number;
}

export const PUBLIC_PAGES: ReadonlyArray<PublicPageSeoDefinition> = [
  {
    path: "/",
    title: "tShop - The app store for Android handhelds",
    description:
      "A 3DS-inspired storefront for Android handhelds. Emulators, launchers, homebrew games, and console utilities - verified releases, proper artwork, and controller-first browsing.",
    keywords: DEFAULT_KEYWORDS,
  },
  {
    path: "/faq",
    title: "tShop FAQ - Android handheld app store",
    description:
      "Frequently asked questions about tShop, the curated open-source app store for Android gaming handhelds like AYN Odin, Retroid Pocket, and Anbernic.",
    keywords: [
      "tShop FAQ",
      "Android handhelds",
      "APK installation",
      "Android emulators",
    ],
  },
  {
    path: "/security-faq",
    title: "tShop Security FAQ - APK verification and privacy",
    description:
      "How tShop verifies upstream APK signatures, tracks releases, signs its catalog, and protects your privacy with zero accounts and Privacy Mode.",
    keywords: [
      "tShop security",
      "APK signature verification",
      "open source app store",
      "Privacy Mode",
    ],
  },
  {
    path: "/suggest",
    title: "Suggest an app - tShop",
    description:
      "Suggest a free and open-source Android emulator, launcher, homebrew game, or handheld utility for the tShop catalog.",
    keywords: [
      "suggest Android app",
      "tShop catalog",
      "Android handheld apps",
      "FOSS emulators",
    ],
  },
  {
    path: "/stats",
    title: "tShop public stats - Download totals and install telemetry",
    description:
      "Public, anonymized APK download totals and install failure telemetry across every published app in the tShop catalog.",
    keywords: [
      "tShop stats",
      "open download stats",
      "Android handheld emulators",
    ],
  },
  {
    path: "/licenses",
    title: "tShop open-source licenses",
    description:
      "AGPL-3.0 and third-party open-source licenses for the tShop Flutter client and Cloudflare Worker server.",
    keywords: [
      "tShop licenses",
      "AGPL-3.0",
      "open source software",
      "Flutter licenses",
    ],
  },
];

const PUBLIC_PAGES_BY_PATH = new Map<string, PublicPageSeoDefinition>(
  PUBLIC_PAGES.map((page) => [page.path, page]),
);

/**
 * Builds complete SEO, Open Graph, Twitter Card, oEmbed discovery, canonical,
 * and Schema.org JSON-LD head metadata for a public tShop page.
 */
export function buildPageHead(
  path: PublicPagePath,
  context: SeoRequestContext,
): HeadConfig {
  const page = getPublicPageDefinition(path);
  const origin = resolveSiteOrigin(context);
  const canonicalUrl = buildAbsoluteUrl(origin, page.path);
  const ogImageUrl = buildAbsoluteUrl(origin, OG_IMAGE_PATH);
  const oembedUrl = buildOEmbedDiscoveryUrl(origin, canonicalUrl);
  const isProd = isProductionSite(context);
  const jsonLd =
    page.path === "/"
      ? buildLandingJsonLd(origin, page)
      : buildWebPageJsonLd(origin, page);

  return {
    title: page.title,
    meta: [
      { name: "description", content: page.description },
      { name: "keywords", content: page.keywords.join(", ") },
      { name: "application-name", content: SITE_NAME },
      { name: "author", content: SITE_NAME },
      { name: "theme-color", content: SITE_THEME_COLOR },
      { name: "color-scheme", content: "light dark" },
      {
        name: "robots",
        content: isProd ? ROBOTS_INDEX_CONTENT : ROBOTS_NOINDEX_CONTENT,
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: SITE_NAME },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: canonicalUrl },
      { property: "og:title", content: page.title },
      { property: "og:description", content: page.description },
      { property: "og:image", content: ogImageUrl },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: String(OG_IMAGE_WIDTH) },
      { property: "og:image:height", content: String(OG_IMAGE_HEIGHT) },
      { property: "og:image:alt", content: OG_IMAGE_ALT },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: page.title },
      { name: "twitter:description", content: page.description },
      { name: "twitter:image", content: ogImageUrl },
      { name: "twitter:image:alt", content: OG_IMAGE_ALT },
    ],
    link: [
      { rel: "canonical", href: canonicalUrl },
      {
        rel: "alternate",
        type: "application/json+oembed",
        href: oembedUrl,
        title: page.title,
      },
    ],
    script: [
      {
        type: "application/ld+json",
        innerHTML: serializeJsonLd(jsonLd),
      },
    ],
  };
}

/**
 * Resolves an oEmbed 1.0 JSON request (`GET /oembed.json?url=...&format=json`).
 */
export function resolveOEmbedRequest(
  requestUrl: string,
  tshopEnv?: string,
): OEmbedResolution {
  const parsedRequest = new URL(requestUrl);
  const format = parsedRequest.searchParams.get("format");
  if (format !== null && format !== "" && format !== "json") {
    return {
      status: 501,
      body: { error: "unsupported_format" },
    };
  }

  const rawTargetUrl = parsedRequest.searchParams.get("url");
  if (!rawTargetUrl) {
    return {
      status: 400,
      body: { error: "missing_url" },
    };
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(rawTargetUrl);
  } catch {
    return {
      status: 400,
      body: { error: "invalid_url" },
    };
  }

  const origin = resolveSiteOrigin({ requestUrl, tshopEnv });
  const allowedOrigins = new Set([
    CANONICAL_ORIGIN,
    parsedRequest.origin,
    origin,
  ]);
  if (!allowedOrigins.has(targetUrl.origin)) {
    return {
      status: 404,
      body: { error: "not_found" },
    };
  }

  const normalizedPath = normalizePublicPathname(targetUrl.pathname);
  const page = PUBLIC_PAGES_BY_PATH.get(normalizedPath);
  if (!page) {
    return {
      status: 404,
      body: { error: "not_found" },
    };
  }

  const maxWidth = parsePositiveInt(parsedRequest.searchParams.get("maxwidth"));
  const maxHeight = parsePositiveInt(
    parsedRequest.searchParams.get("maxheight"),
  );
  const dimensions = clampThumbnailDimensions(
    OG_IMAGE_WIDTH,
    OG_IMAGE_HEIGHT,
    maxWidth,
    maxHeight,
  );

  return {
    status: 200,
    body: {
      version: "1.0",
      type: "link",
      title: page.title,
      author_name: SITE_NAME,
      author_url: buildAbsoluteUrl(origin, "/"),
      provider_name: SITE_NAME,
      provider_url: buildAbsoluteUrl(origin, "/"),
      cache_age: OEMBED_CACHE_AGE_SECONDS,
      thumbnail_url: buildAbsoluteUrl(origin, OG_IMAGE_PATH),
      thumbnail_width: dimensions.width,
      thumbnail_height: dimensions.height,
    },
  };
}

/**
 * Generates robots.txt tailored to production vs. staging/dev environments.
 */
export function buildRobotsTxt(context: SeoRequestContext): string {
  if (!isProductionSite(context)) {
    return "User-agent: *\nDisallow: /\n";
  }

  const origin = resolveSiteOrigin(context);
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /auth/",
    "Disallow: /analytics/",
    "Disallow: /admin/",
    "",
    `Sitemap: ${buildAbsoluteUrl(origin, "/sitemap.xml")}`,
    "",
  ].join("\n");
}

/**
 * Generates a UTF-8 XML sitemap listing all canonical public tShop pages.
 */
export function buildSitemapXml(context: SeoRequestContext): string {
  const origin = resolveSiteOrigin(context);
  const urls = PUBLIC_PAGES.map(
    (page) =>
      `  <url>\n    <loc>${escapeXml(buildAbsoluteUrl(origin, page.path))}</loc>\n  </url>`,
  ).join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<urlset xmlns="${SITEMAP_XMLNS}">`,
    urls,
    "</urlset>",
    "",
  ].join("\n");
}

export function isProductionSite(context: SeoRequestContext): boolean {
  if (context.tshopEnv === PRODUCTION_ENV_VALUE) {
    return true;
  }
  try {
    return new URL(context.requestUrl).origin === CANONICAL_ORIGIN;
  } catch {
    return false;
  }
}

export function resolveSiteOrigin(context: SeoRequestContext): string {
  if (context.tshopEnv === PRODUCTION_ENV_VALUE) {
    return CANONICAL_ORIGIN;
  }
  try {
    return new URL(context.requestUrl).origin;
  } catch {
    return CANONICAL_ORIGIN;
  }
}

function buildLandingJsonLd(
  origin: string,
  page: PublicPageSeoDefinition,
): Graph {
  const siteUrl = buildAbsoluteUrl(origin, "/");
  const logoUrl = buildAbsoluteUrl(origin, ICON_512_PATH);
  const ogImageUrl = buildAbsoluteUrl(origin, OG_IMAGE_PATH);
  const downloadUrl = buildAbsoluteUrl(origin, "/tshop.apk");
  const websiteId = `${siteUrl}#website`;
  const organizationId = `${siteUrl}#organization`;

  const organization: Organization = {
    "@type": "Organization",
    "@id": organizationId,
    name: SITE_NAME,
    url: siteUrl,
    logo: {
      "@type": "ImageObject",
      url: logoUrl,
      width: "512",
      height: "512",
    },
    sameAs: [GITHUB_REPO_URL],
  };

  const website: WebSite = {
    "@type": "WebSite",
    "@id": websiteId,
    name: SITE_NAME,
    url: siteUrl,
    description: page.description,
    inLanguage: "en",
    publisher: { "@id": organizationId },
  };

  const softwareApp: SoftwareApplication = {
    "@type": "SoftwareApplication",
    "@id": `${siteUrl}#app`,
    name: SITE_NAME,
    description: page.description,
    url: siteUrl,
    downloadUrl,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Android",
    isAccessibleForFree: true,
    license: AGPL_LICENSE_URL,
    image: ogImageUrl,
    screenshot: ogImageUrl,
    publisher: { "@id": organizationId },
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  };

  return {
    "@context": "https://schema.org",
    "@graph": [organization, website, softwareApp],
  };
}

function buildWebPageJsonLd(
  origin: string,
  page: PublicPageSeoDefinition,
): Graph {
  const siteUrl = buildAbsoluteUrl(origin, "/");
  const pageUrl = buildAbsoluteUrl(origin, page.path);

  const webPage: WebPage = {
    "@type": "WebPage",
    "@id": `${pageUrl}#webpage`,
    url: pageUrl,
    name: page.title,
    description: page.description,
    inLanguage: "en",
    isPartOf: { "@id": `${siteUrl}#website` },
  };

  return {
    "@context": "https://schema.org",
    "@graph": [webPage],
  };
}

function getPublicPageDefinition(
  path: PublicPagePath,
): PublicPageSeoDefinition {
  const page = PUBLIC_PAGES_BY_PATH.get(path);
  if (!page) {
    throw new Error(`Unknown public SEO page path: ${path}`);
  }
  return page;
}

function buildAbsoluteUrl(origin: string, path: string): string {
  return new URL(path, origin).toString();
}

function buildOEmbedDiscoveryUrl(origin: string, canonicalUrl: string): string {
  const url = new URL(OEMBED_ENDPOINT_PATH, origin);
  url.searchParams.set("url", canonicalUrl);
  url.searchParams.set("format", "json");
  return url.toString();
}

function normalizePublicPathname(pathname: string): string {
  if (pathname === "/" || pathname === "") {
    return "/";
  }
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

function parsePositiveInt(raw: string | null): number | null {
  if (raw === null || raw === "") {
    return null;
  }
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function clampThumbnailDimensions(
  width: number,
  height: number,
  maxWidth: number | null,
  maxHeight: number | null,
): ThumbnailDimensions {
  let scale = 1;
  if (maxWidth !== null && width > maxWidth) {
    scale = Math.min(scale, maxWidth / width);
  }
  if (maxHeight !== null && height > maxHeight) {
    scale = Math.min(scale, maxHeight / height);
  }
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function serializeJsonLd(data: Graph): string {
  return JSON.stringify(data)
    .replaceAll("<", String.raw`\u003c`)
    .replaceAll(">", String.raw`\u003e`)
    .replaceAll("&", String.raw`\u0026`)
    .replaceAll("\u2028", String.raw`\u2028`)
    .replaceAll("\u2029", String.raw`\u2029`);
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
