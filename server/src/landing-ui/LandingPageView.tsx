import {
  AppIcon,
  DownloadIcon,
  SiteFooter,
  SiteNav,
} from "../site-ui/SiteChrome";
import { SITE_LINKS } from "../site-ui/siteConfig";
import { DemoPlayer } from "./DemoPlayer";
import { HANDHELD_DEVICES, SHOWCASE_TILES } from "./landingData";

const FEATURE_CARDS = [
  {
    id: "curated",
    eyebrow: "Curated catalog",
    title: "One vetted shelf, zero mystery manifests",
    body: "Every app in tShop is verified by hand, matched to its real upstream publisher, and shipped with proper square artwork and screenshots.",
    kind: "shield" as const,
  },
  {
    id: "updates",
    eyebrow: "Boring updates",
    title: "Background checks and one Update All queue",
    body: "tShop tracks upstream releases server-side, checks APK signatures before publishing, and stages pending updates cleanly in your Library.",
    kind: "refresh" as const,
  },
  {
    id: "privacy",
    eyebrow: "Open numbers",
    title: "No accounts, no ads, and a Privacy Mode toggle",
    body: "The only data tShop collects is the anonymized download totals visible on the public stats page. Flip on Privacy Mode to fetch straight from upstream.",
    kind: "chart" as const,
  },
] as const;

type FeatureIconKind = (typeof FEATURE_CARDS)[number]["kind"];

/**
 * Main tShop landing page ("eShop Sunburst").
 * Full-bleed tShop Orange hero above the fold featuring the official app icon
 * front-and-center, with the interactive `/demo` player bridging the orange
 * hero and the pinstriped Day/Night canvas below.
 */
export function LandingPageView() {
  return (
    <div className="ts-root ts-landing">
      <div className="ts-hero">
        <div className="ts-hero__glow" aria-hidden="true" />
        <div className="ts-hero__inner">
          <SiteNav activePage="home" />

          <div className="ts-sb-hero__center">
            <div className="ts-sb-icon-stage">
              <AppIcon size={148} className="ts-sb-hero-icon" />
            </div>

            <h1 className="ts-sb-title">
              The app store for
              <br />
              Android handhelds
            </h1>

            <p className="ts-sb-lead">
              A 3DS-inspired storefront for emulators, launchers, homebrew
              games, and console utilities. Verified releases, proper artwork,
              and controller-first browsing — all in one place.
            </p>

            <div className="ts-sb-actions">
              <a className="ts-btn ts-btn--primary" href={SITE_LINKS.download}>
                <DownloadIcon />
                <span>Download the App</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <main className="ts-sb-body">
        <section
          className="ts-sb-demo-wrap"
          aria-label="Interactive tShop demo"
        >
          <DemoPlayer />
        </section>

        <section className="ts-sb-devices" aria-label="Supported handhelds">
          <span className="ts-sb-devices__label">Built for</span>
          <div className="ts-sb-devices__list">
            {HANDHELD_DEVICES.map((device) => (
              <span className="ts-sb-device-pill" key={device}>
                {device}
              </span>
            ))}
            <span className="ts-sb-device-pill ts-sb-device-pill--muted">
              other Android handhelds or devices
            </span>
          </div>
        </section>

        <section
          className="ts-shelf-card ts-sb-shelf-card"
          aria-label="Curated catalog preview"
        >
          <div className="ts-sb-shelf-card__head">
            <h2>
              Emulators, PC launchers, native ports, and tools — all in one
              shelf.
            </h2>
          </div>

          <div className="ts-lp-tiles">
            {SHOWCASE_TILES.map((entry) => (
              <div className="ts-lp-tiles__item" key={entry.id}>
                <span
                  className="ts-lp-tile"
                  style={{ background: entry.backdrop }}
                  title={`${entry.name} — ${entry.category}`}
                >
                  <span className="ts-lp-tile__clip">
                    <img
                      className="ts-lp-tile__art"
                      src={entry.icon}
                      alt={entry.name}
                      loading="lazy"
                      decoding="async"
                      style={{ transform: `scale(${entry.scale})` }}
                    />
                  </span>
                </span>
                <span className="ts-lp-tiles__name">{entry.name}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="ts-sb-features" aria-label="Key features">
          {FEATURE_CARDS.map((card) => (
            <article className="ts-card ts-sb-feature" key={card.id}>
              <div className="ts-sb-feature__top">
                <FeatureBadge kind={card.kind} />
                <span className="ts-kicker">{card.eyebrow}</span>
              </div>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
              {card.id === "curated" ? (
                <a className="ts-inline-link" href={SITE_LINKS.securityFaq}>
                  How we verify every APK →
                </a>
              ) : null}
              {card.id === "privacy" ? (
                <a className="ts-inline-link" href={SITE_LINKS.stats}>
                  Inspect the public stats dataset →
                </a>
              ) : null}
            </article>
          ))}
        </section>

        <section className="ts-sb-closing" aria-label="Download tShop">
          <div className="ts-sb-closing__copy">
            <AppIcon size={58} decorative />
            <div>
              <h2>Ready to set up your handheld?</h2>
              <p>
                Free Software under AGPL-3.0. Grab the APK directly and start
                browsing in seconds.
              </p>
            </div>
          </div>
          <div className="ts-sb-closing__actions">
            <a className="ts-btn ts-btn--primary" href={SITE_LINKS.download}>
              <DownloadIcon />
              <span>Download the App</span>
            </a>
            <a className="ts-btn ts-btn--ghost" href={SITE_LINKS.faq}>
              FAQ
            </a>
          </div>
        </section>

        <SiteFooter />
      </main>
    </div>
  );
}

function FeatureBadge({ kind }: { kind: FeatureIconKind }) {
  switch (kind) {
    case "shield":
      return (
        <span
          className="ts-sb-icon-pill ts-sb-icon-pill--orange"
          aria-hidden="true"
        >
          <ShieldIcon />
        </span>
      );
    case "refresh":
      return (
        <span
          className="ts-sb-icon-pill ts-sb-icon-pill--green"
          aria-hidden="true"
        >
          <RefreshIcon />
        </span>
      );
    case "chart":
      return (
        <span
          className="ts-sb-icon-pill ts-sb-icon-pill--blue"
          aria-hidden="true"
        >
          <ChartIcon />
        </span>
      );
    default:
      return assertNever(kind);
  }
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M10 2.5 16 5v4.6c0 3.7-2.55 6.85-6 7.9-3.45-1.05-6-4.2-6-7.9V5l6-2.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="m7.4 10.1 1.8 1.8 3.6-3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M15.8 8.2A6.2 6.2 0 0 0 5.3 5.8L4 7m0 0V3.8M4 7h3.2M4.2 11.8a6.2 6.2 0 0 0 10.5 2.4L16 13m0 0v3.2M16 13h-3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChartIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M4 15.5h12M6.2 13V9.5m3.8 3.5V5.5m3.8 7.5V7.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function assertNever(value: never): never {
  throw new Error(`Unexpected feature badge kind: ${String(value)}`);
}
