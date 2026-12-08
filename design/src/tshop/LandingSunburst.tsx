import {
  DEFAULT_DEMO_SRC,
  HANDHELD_DEVICES,
  SHOWCASE_TILE_IDS,
  SITE_LINKS,
  type LandingConceptProps,
} from './landingData.ts'
import {
  AppIcon,
  ChartIcon,
  DemoPlayer,
  DownloadIcon,
  RefreshIcon,
  ShieldIcon,
  ShowcaseTileGrid,
} from './landingShared.tsx'

const FEATURE_CARDS = [
  {
    id: 'curated',
    eyebrow: 'Curated catalog',
    title: 'One vetted shelf, zero mystery manifests',
    body: 'Every app in tShop is verified by hand, matched to its real upstream publisher, and shipped with proper square artwork and screenshots.',
    kind: 'shield' as const,
  },
  {
    id: 'updates',
    eyebrow: 'Boring updates',
    title: 'Background checks and one Update All queue',
    body: 'tShop tracks upstream releases server-side, checks APK signatures before publishing, and stages pending updates cleanly in your Library.',
    kind: 'refresh' as const,
  },
  {
    id: 'privacy',
    eyebrow: 'Open numbers',
    title: 'No accounts, no ads, and a Privacy Mode toggle',
    body: 'The only data tShop collects is the anonymized download totals visible on the public stats page. Flip on Privacy Mode to fetch straight from upstream.',
    kind: 'chart' as const,
  },
] as const

type FeatureIconKind = (typeof FEATURE_CARDS)[number]['kind']

/**
 * Concept 1 — "eShop Sunburst".
 * Full-bleed signature tShop Orange hero above the fold featuring the glossy
 * app icon front-and-center, with the interactive Media-Player Demo bridging
 * the orange hero and the pinstriped Day/Night canvas below.
 */
export function LandingSunburst({
  mode = 'day',
  viewport = 'desktop',
  demoSrc = DEFAULT_DEMO_SRC,
  forceSafari,
  initialDemoPlaying = false,
}: LandingConceptProps) {
  return (
    <div
      className={`ts-root ts-lp ts-lp--sunburst${viewport === 'mobile' ? ' ts-lp--mobile' : ''}`}
      data-mode={mode}
    >
      <div className="ts-sb-hero">
        <div className="ts-sb-hero__glow" aria-hidden="true" />
        <div className="ts-sb-hero__inner">
          <header className="ts-sb-nav">
            <a className="ts-sb-brand" href="/">
              <AppIcon size={34} decorative />
              <span>tShop</span>
            </a>

            <nav className="ts-sb-nav__links" aria-label="Primary navigation">
              <a href={SITE_LINKS.faq}>FAQ</a>
              <a href={SITE_LINKS.securityFaq}>Security FAQ</a>
              <a href={SITE_LINKS.stats}>Stats</a>
              <a href={SITE_LINKS.licenses}>Licenses</a>
            </nav>

            <a className="ts-sb-nav__dl" href={SITE_LINKS.download}>
              <DownloadIcon />
              <span>Download</span>
            </a>
          </header>

          <div className="ts-sb-hero__center">
            <div className="ts-sb-icon-stage">
              <AppIcon size={148} className="ts-sb-hero-icon" />
            </div>

            <h1 className="ts-sb-title">
              The app store your
              <br />
              handheld deserves.
            </h1>

            <p className="ts-sb-lead">
              A 3DS-inspired storefront for emulators, launchers, homebrew games, and console utilities.
              Verified releases, proper artwork, and controller-first browsing — all in one place.
            </p>

            <div className="ts-sb-actions">
              <a className="ts-sb-btn ts-sb-btn--primary" href={SITE_LINKS.download}>
                <DownloadIcon />
                <span>Download the App</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <main className="ts-sb-body">
        <section className="ts-sb-demo-wrap" aria-label="Interactive tShop demo">
          <DemoPlayer
            mode={mode}
            demoSrc={demoSrc}
            forceSafari={forceSafari}
            initialPlaying={initialDemoPlaying}
            variant="sunburst"
            ctaLabel="Try it out"
            ctaHint="Interactive Flutter demo · D-pad, arrows, or click"
          />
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

        <section className="ts-sb-shelf-card" aria-label="Curated catalog preview">
          <div className="ts-sb-shelf-card__head">
            <h2>Emulators, frontends, indie games, and tools — all in one shelf.</h2>
          </div>
          <ShowcaseTileGrid ids={SHOWCASE_TILE_IDS} tileSize={68} showLabels />
        </section>

        <section className="ts-sb-features" aria-label="Key features">
          {FEATURE_CARDS.map((card) => (
            <article className="ts-card ts-sb-feature" key={card.id}>
              <div className="ts-sb-feature__top">
                <FeatureBadge kind={card.kind} />
                <span className="ts-lp-kicker">{card.eyebrow}</span>
              </div>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
              {card.id === 'curated' ? (
                <a className="ts-sb-inline-link" href={SITE_LINKS.securityFaq}>
                  How we verify every APK →
                </a>
              ) : null}
              {card.id === 'privacy' ? (
                <a className="ts-sb-inline-link" href={SITE_LINKS.stats}>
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
              <p>Free Software under AGPL-3.0. Grab the APK directly and start browsing in seconds.</p>
            </div>
          </div>
          <div className="ts-sb-closing__actions">
            <a className="ts-sb-btn ts-sb-btn--primary" href={SITE_LINKS.download}>
              <DownloadIcon />
              <span>Download the App</span>
            </a>
            <a className="ts-sb-btn ts-sb-btn--ghost" href={SITE_LINKS.faq}>
              FAQ
            </a>
          </div>
        </section>

        <footer className="ts-lp-footer">
          <div className="ts-lp-footer__brand">
            <AppIcon size={24} decorative />
            <span>tShop — Free Software for Android handhelds</span>
          </div>
          <nav className="ts-lp-footer__links" aria-label="Footer navigation">
            <a href={SITE_LINKS.download}>Download APK</a>
            <a href={SITE_LINKS.faq}>FAQ</a>
            <a href={SITE_LINKS.securityFaq}>Security FAQ</a>
            <a href={SITE_LINKS.stats}>Public Stats</a>
            <a href={SITE_LINKS.licenses}>Licenses</a>
            <a href={SITE_LINKS.github} target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </nav>
        </footer>
      </main>
    </div>
  )
}

function FeatureBadge({ kind }: { kind: FeatureIconKind }) {
  switch (kind) {
    case 'shield':
      return (
        <span className="ts-sb-icon-pill ts-sb-icon-pill--orange" aria-hidden="true">
          <ShieldIcon />
        </span>
      )
    case 'refresh':
      return (
        <span className="ts-sb-icon-pill ts-sb-icon-pill--green" aria-hidden="true">
          <RefreshIcon />
        </span>
      )
    case 'chart':
      return (
        <span className="ts-sb-icon-pill ts-sb-icon-pill--blue" aria-hidden="true">
          <ChartIcon />
        </span>
      )
    default: {
      const never: never = kind
      return never
    }
  }
}
