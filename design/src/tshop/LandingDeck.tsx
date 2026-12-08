import { Pad } from './Chrome.tsx'
import {
  DEFAULT_DEMO_SRC,
  HANDHELD_DEVICES,
  SITE_LINKS,
  type LandingConceptProps,
} from './landingData.ts'
import {
  AppIcon,
  CheckIcon,
  DemoPlayer,
  DownloadIcon,
  XMarkIcon,
} from './landingShared.tsx'

const OLD_WAY_ITEMS = [
  'Copy JSON manifests from Discord threads and hope they still work',
  'Squint at GitHub Releases trying to guess which arm64 APK is right',
  'Scroll a plain text list with missing icons and thin descriptions',
  'Debug broken release regexes whenever upstream renames a tag',
] as const

const TSHOP_WAY_ITEMS = [
  'One curated, human-approved catalog with real artwork and changelogs',
  'Automatic ABI and Android version matching — almost never asks',
  '3DS-inspired square tile grid built from day one for D-pad and buttons',
  'Server-side signature & integrity checks keep updates boring and safe',
] as const

const SETUP_STEPS = [
  {
    num: '01',
    title: 'Install tShop',
    body: 'Download the APK directly onto your handheld and allow installs from tShop once during onboarding.',
  },
  {
    num: '02',
    title: 'Browse with your controls',
    body: 'Glide across Emulators, Frontends, Games, and Utilities using the D-pad, shoulder buttons, or touch.',
  },
  {
    num: '03',
    title: 'Update All in one queue',
    body: 'Return to Library whenever you get an update notification and step through every update cleanly.',
  },
] as const

const TRUST_PILLARS = [
  {
    title: 'No ROMs or piracy',
    body: 'Freely distributable emulators, homebrew, launchers, and tools only.',
    href: SITE_LINKS.faq,
    linkLabel: 'Read FAQ',
  },
  {
    title: 'Verified APK signatures',
    body: 'Every release is checked against the publisher’s signing key before publishing.',
    href: SITE_LINKS.securityFaq,
    linkLabel: 'Security FAQ',
  },
  {
    title: 'Public download counts',
    body: 'Zero accounts, zero ads, and Privacy Mode to fetch straight from upstream.',
    href: SITE_LINKS.stats,
    linkLabel: 'Public Stats',
  },
  {
    title: 'Free Software (AGPL-3.0)',
    body: 'Client, catalog pipeline, and Worker server are all open source.',
    href: SITE_LINKS.licenses,
    linkLabel: 'Licenses',
  },
] as const

/**
 * Concept 2 — "Handheld Deck" (AYN Thor Clamshell).
 * Frames the interactive `/demo` media player inside the top screen of an
 * AYN Thor dual-screen clamshell right above the fold, with the bottom screen
 * showing controller hints and a "Why not Obtainium?" comparison below.
 */
export function LandingDeck({
  mode = 'day',
  viewport = 'desktop',
  demoSrc = DEFAULT_DEMO_SRC,
  forceSafari,
  initialDemoPlaying = false,
}: LandingConceptProps) {
  return (
    <div
      className={`ts-root ts-lp ts-lp--deck${viewport === 'mobile' ? ' ts-lp--mobile' : ''}`}
      data-mode={mode}
    >
      <div className="ts-dk-wrap">
        <header className="ts-dk-topbar">
          <a className="ts-dk-brand" href="/">
            <AppIcon size={30} decorative />
            <span>tShop</span>
          </a>

          <div className="ts-dk-topbar__center">
            <Pad button="L" />
            <nav className="ts-dk-nav" aria-label="Primary navigation">
              <a href={SITE_LINKS.faq}>FAQ</a>
              <a href={SITE_LINKS.securityFaq}>Security FAQ</a>
              <a href={SITE_LINKS.stats}>Public Stats</a>
              <a href={SITE_LINKS.licenses}>Licenses</a>
            </nav>
            <Pad button="R" />
          </div>

          <a className="ts-dk-nav-cta" href={SITE_LINKS.download}>
            <DownloadIcon />
            <span>Download APK</span>
          </a>
        </header>

        <section className="ts-dk-hero">
          <div className="ts-dk-hero__head">
            <AppIcon size={118} className="ts-dk-hero__icon" />
            <div className="ts-dk-hero__copy">
              <span className="ts-lp-kicker">An App Store for Android Handhelds</span>
              <h1 className="ts-dk-title">
                Browse like a console.
                <br />
                Update without a browser.
              </h1>
              <p className="ts-dk-lead">
                Curated emulators, frontends, indie games, and utilities — built for{' '}
                {HANDHELD_DEVICES.slice(0, 3).join(', ')}, and any Android gaming handheld.
              </p>
            </div>
          </div>

          <div className="ts-dk-hero__actions">
            <a className="ts-dk-btn ts-dk-btn--primary" href={SITE_LINKS.download}>
              <DownloadIcon />
              <span>Download the App</span>
              <span className="ts-dk-btn__meta">Android APK</span>
            </a>
            <a className="ts-dk-btn ts-dk-btn--secondary" href={SITE_LINKS.faq}>
              FAQ
            </a>
            <a className="ts-dk-btn ts-dk-btn--secondary" href={SITE_LINKS.securityFaq}>
              Security FAQ
            </a>
          </div>
        </section>

        <section className="ts-thor-stage" aria-label="Interactive AYN Thor handheld demo">
          <div className="ts-thor">
            {/* Top clamshell lid with 16:9 widescreen display */}
            <div className="ts-thor__lid">
              <div className="ts-thor__top-glass">
                <DemoPlayer
                  mode={mode}
                  demoSrc={demoSrc}
                  forceSafari={forceSafari}
                  initialPlaying={initialDemoPlaying}
                  variant="deck"
                  ctaLabel="Launch Live Demo"
                  ctaHint="Runs tShop right inside the top screen"
                  showFooterBar={false}
                />
              </div>
            </div>

            {/* Clamshell barrel hinge */}
            <div className="ts-thor__hinge" aria-hidden="true">
              <span className="ts-thor__hinge-cap ts-thor__hinge-cap--l" />
              <span className="ts-thor__hinge-barrel" />
              <span className="ts-thor__hinge-cap ts-thor__hinge-cap--r" />
            </div>

            {/* Bottom clamshell deck: left stick + D-pad, lower display, ABXY + right stick */}
            <div className="ts-thor__deck">
              <div className="ts-thor__deck-top">
                <div className="ts-thor__controls ts-thor__controls--left" aria-hidden="true">
                  <span className="ts-thor__micro-btn ts-thor__micro-btn--tr" />
                  <span className="ts-thor__stick">
                    <span className="ts-thor__stick-cap" />
                  </span>
                  <span className="ts-thor__dpad">
                    <span className="ts-thor__dpad-v" />
                    <span className="ts-thor__dpad-h" />
                    <span className="ts-thor__dpad-pivot" />
                  </span>
                  <div className="ts-thor__subrow">
                    <span className="ts-thor__speaker" />
                    <span className="ts-thor__round-btn" />
                  </div>
                </div>

                <div className="ts-thor__lower-screen">
                  <div className="ts-thor__lower-sheen" aria-hidden="true" />
                  <div className="ts-thor__lower-content">
                    <div className="ts-thor__lower-head">
                      <AppIcon size={22} decorative />
                      <span className="ts-thor__lower-title">tShop · Demo Controls</span>
                    </div>
                    <div className="ts-thor__lower-hints">
                      <span className="ts-thor__hint">
                        <Pad button="dpad" />
                        <span>Arrow keys / D-pad to move</span>
                      </span>
                      <span className="ts-thor__hint">
                        <Pad button="A" />
                        <span>Enter or click to open</span>
                      </span>
                      <span className="ts-thor__hint">
                        <Pad button="X" />
                        <span>Toggle Icons / Details</span>
                      </span>
                    </div>
                    <span className="ts-thor__lower-foot">
                      Built for AYN Thor, Retroid Pocket, Odin &amp; more
                    </span>
                  </div>
                </div>

                <div className="ts-thor__controls ts-thor__controls--right" aria-hidden="true">
                  <span className="ts-thor__micro-btn ts-thor__micro-btn--tl" />
                  <div className="ts-thor__abxy">
                    <span className="ts-thor__face ts-thor__face--top">X</span>
                    <span className="ts-thor__face ts-thor__face--right">A</span>
                    <span className="ts-thor__face ts-thor__face--bottom">B</span>
                    <span className="ts-thor__face ts-thor__face--left">Y</span>
                  </div>
                  <span className="ts-thor__stick">
                    <span className="ts-thor__stick-cap" />
                  </span>
                  <div className="ts-thor__subrow ts-thor__subrow--right">
                    <span className="ts-thor__round-btn" />
                    <span className="ts-thor__speaker" />
                  </div>
                </div>
              </div>

              {/* Front edge lip with ports, volume, power & clasp notch */}
              <div className="ts-thor__front-lip" aria-hidden="true">
                <div className="ts-thor__lip-group">
                  <span className="ts-thor__vol" />
                  <span className="ts-thor__pwr" />
                </div>
                <span className="ts-thor__clasp">tShop</span>
                <div className="ts-thor__lip-group">
                  <span className="ts-thor__port ts-thor__port--usbc" />
                  <span className="ts-thor__port ts-thor__port--jack" />
                  <span className="ts-thor__tf">TF CARD</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="ts-dk-compare" aria-label="Why tShop instead of Obtainium">
          <div className="ts-dk-section-head">
            <span className="ts-lp-kicker">Why tShop exists</span>
            <h2>Skip the manifest hunting. Keep your whole setup fresh.</h2>
          </div>

          <div className="ts-dk-compare__grid">
            <article className="ts-card ts-dk-compare__col ts-dk-compare__col--old">
              <h3>The old way</h3>
              <ul>
                {OLD_WAY_ITEMS.map((item) => (
                  <li key={item}>
                    <span className="ts-dk-mark ts-dk-mark--bad" aria-hidden="true">
                      <XMarkIcon />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </article>

            <article className="ts-card ts-dk-compare__col ts-dk-compare__col--new">
              <h3>With tShop</h3>
              <ul>
                {TSHOP_WAY_ITEMS.map((item) => (
                  <li key={item}>
                    <span className="ts-dk-mark ts-dk-mark--good" aria-hidden="true">
                      <CheckIcon />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </article>
          </div>
        </section>

        <section className="ts-dk-steps" aria-label="How it works">
          <div className="ts-dk-section-head">
            <span className="ts-lp-kicker">Fresh handheld to playing in minutes</span>
            <h2>Three steps, zero browser wrestling.</h2>
          </div>

          <div className="ts-dk-steps__grid">
            {SETUP_STEPS.map((step) => (
              <article className="ts-card ts-dk-step" key={step.num}>
                <span className="ts-dk-step__num">{step.num}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="ts-dk-trust" aria-label="Trust, security, and transparency">
          {TRUST_PILLARS.map((pillar) => (
            <article className="ts-card ts-dk-trust__card" key={pillar.title}>
              <h3>{pillar.title}</h3>
              <p>{pillar.body}</p>
              <a href={pillar.href}>{pillar.linkLabel} →</a>
            </article>
          ))}
        </section>

        <footer className="ts-lp-footer">
          <div className="ts-lp-footer__brand">
            <AppIcon size={24} decorative />
            <span>tShop — Curated app store for Android handhelds</span>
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
      </div>
    </div>
  )
}
