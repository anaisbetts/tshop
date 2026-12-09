import demoPreviewDayUrl from "./assets/demo-preview-day.webp";
import demoPreviewNightUrl from "./assets/demo-preview-night.webp";
import tshopIconUrl from "./assets/tshop-icon.png";

export const SITE_LINKS = {
  home: "/",
  download: "/tshop.apk",
  demo: "/demo",
  faq: "/faq",
  securityFaq: "/security-faq",
  suggest: "/suggest",
  stats: "/stats",
  licenses: "/licenses",
  github: "https://github.com/anaisbetts/tshop",
} as const;

export const TSHOP_ICON_URL = tshopIconUrl;
export const DEMO_PREVIEW_DAY_URL = demoPreviewDayUrl;
export const DEMO_PREVIEW_NIGHT_URL = demoPreviewNightUrl;

export type SiteNavId =
  | "home"
  | "faq"
  | "security-faq"
  | "suggest"
  | "stats"
  | "licenses";

export interface SiteNavItem {
  id: Exclude<SiteNavId, "home">;
  label: string;
  href: string;
}

export const SITE_NAV_ITEMS: ReadonlyArray<SiteNavItem> = [
  { id: "faq", label: "FAQ", href: SITE_LINKS.faq },
  { id: "security-faq", label: "Security FAQ", href: SITE_LINKS.securityFaq },
  { id: "suggest", label: "Suggest an app", href: SITE_LINKS.suggest },
  { id: "stats", label: "Stats", href: SITE_LINKS.stats },
  { id: "licenses", label: "Licenses", href: SITE_LINKS.licenses },
];
