import type { ReactNode } from "react";
import type { SiteNavId } from "./siteConfig";
import { SITE_LINKS, SITE_NAV_ITEMS, TSHOP_ICON_URL } from "./siteConfig";

export interface SitePageShellProps {
  activePage: SiteNavId;
  title: string;
  subtitle: string;
  headerActions?: ReactNode;
  className?: string;
  children: ReactNode;
}

export interface SiteNavProps {
  activePage: SiteNavId;
}

export interface AppIconProps {
  size?: number;
  className?: string;
  decorative?: boolean;
}

/**
 * Shared subpage shell used by /stats, /licenses, /faq, and /security-faq.
 * Keeps the Sunburst top-bar navigation, compact orange header band,
 * pinstriped Day/Night canvas, and footer identical across the entire site.
 */
export function SitePageShell({
  activePage,
  title,
  subtitle,
  headerActions,
  className = "",
  children,
}: SitePageShellProps) {
  return (
    <div className={`ts-root${className ? ` ${className}` : ""}`}>
      <div className="ts-hero ts-hero--subpage">
        <div className="ts-hero__glow" aria-hidden="true" />
        <div className="ts-hero__inner">
          <SiteNav activePage={activePage} />

          <div className="ts-subhero__head">
            <div className="ts-subhero__copy">
              <h1 className="ts-subhero__title">{title}</h1>
              <p className="ts-subhero__sub">{subtitle}</p>
            </div>
            {headerActions ? (
              <div className="ts-subhero__actions">{headerActions}</div>
            ) : null}
          </div>
        </div>
      </div>

      <main className="ts-site-main">
        {children}
        <SiteFooter />
      </main>
    </div>
  );
}

/** Frosted-glass pill navigation bar reused in both the Sunburst hero and subpages. */
export function SiteNav({ activePage }: SiteNavProps) {
  return (
    <header className="ts-site-nav">
      <a className="ts-site-brand" href={SITE_LINKS.home}>
        <AppIcon size={34} decorative />
        <span>tShop</span>
      </a>

      <nav className="ts-site-nav__links" aria-label="Primary navigation">
        {SITE_NAV_ITEMS.map((item) => {
          const isActive = item.id === activePage;
          return (
            <a
              key={item.id}
              href={item.href}
              className={isActive ? "is-active" : undefined}
              aria-current={isActive ? "page" : undefined}
            >
              {item.label}
            </a>
          );
        })}
      </nav>

      <a className="ts-site-nav__dl" href={SITE_LINKS.download}>
        <DownloadIcon />
        <span>Download</span>
      </a>
    </header>
  );
}

/** Shared site footer across landing and subpages. */
export function SiteFooter() {
  return (
    <footer className="ts-site-footer">
      <div className="ts-site-footer__brand">
        <AppIcon size={24} decorative />
        <span>tShop - Free Software for Android handhelds</span>
      </div>
      <nav className="ts-site-footer__links" aria-label="Footer navigation">
        <a href={SITE_LINKS.download}>Download APK</a>
        <a href={SITE_LINKS.faq}>FAQ</a>
        <a href={SITE_LINKS.securityFaq}>Security FAQ</a>
        <a href={SITE_LINKS.suggest}>Suggest an app</a>
        <a href={SITE_LINKS.stats}>Public Stats</a>
        <a href={SITE_LINKS.licenses}>Licenses</a>
        <a href={SITE_LINKS.github} target="_blank" rel="noreferrer">
          GitHub ↗
        </a>
      </nav>
    </footer>
  );
}

/** High-resolution official tShop orange squircle app icon. */
export function AppIcon({
  size = 44,
  className = "",
  decorative = false,
}: AppIconProps) {
  return (
    <span
      className={`ts-app-icon${className ? ` ${className}` : ""}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.24),
      }}
      aria-hidden={decorative || undefined}
    >
      <img src={TSHOP_ICON_URL} alt={decorative ? "" : "tShop app icon"} />
    </span>
  );
}

export function DownloadIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M10 3.25v9.25m0 0-3.5-3.5m3.5 3.5 3.5-3.5M4 15.75h12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
