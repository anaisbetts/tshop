import { Pad } from './Chrome.tsx'
import {
  DEFAULT_DEMO_SRC,
  SITE_LINKS,
  type LandingConceptProps,
} from './landingData.ts'
import {
  AppIcon,
  ChartIcon,
  DemoPlayer,
  DownloadIcon,
  ShieldIcon,
  ShowcaseTileGrid,
} from './landingShared.tsx'

const FACT_RIBBON = [
  { value: '100%', label: 'Curated & signed', note: 'Every release checked server-side' },
  { value: 'D-pad', label: 'Controller-native', note: 'Full gamepad + touch support' },
  { value: '0', label: 'Accounts or ads', note: 'Just open, browse, and install' },
  { value: 'AGPL', label: 'Free Software', note: 'Open source client & backend' },
] as const

const BENTO_TILE_IDS = [
  'dolphin',
  'ppsspp',
  'melonds',
  'retroarch',
  'flycast',
  'lemuroid',
  'pixel-dungeon',
  'mindustry',
  'moonlight',
  'syncthing',
] as const

const QUICK_FAQS = [
  {
    q: 'Does tShop host ROMs or copyrighted games?',
    a: 'No. Only freely distributable emulators, launchers, homebrew/indie games, and console utilities.',
  },
  {
    q: 'Which Android handhelds work?',
    a: 'AYN Thor, Retroid Pocket, AYN Odin, Android-based Anbernic devices, and any Android handheld with controls or touch.',
  },
  {
    q: 'How are updates verified?',
    a: 'Every APK is checked for package ID and expected publisher signing certificate before entering the signed catalog.',
  },
] as const

/**
 * Concept 3 — "Editorial Bento".
 * Airy, magazine-sharp bento grid putting a vibrant Orange App Icon hero card
 * side-by-side with the interactive Media-Player Demo right above the fold,
 * followed by curated tiles, security, privacy, and FAQ teaser modules.
 */
export function LandingBento({
  mode = 'day',
  viewport = 'desktop',
  demoSrc = DEFAULT_DEMO_SRC,
  forceSafari,
  initialDemoPlaying = false,
}: LandingConceptProps) {
  return (
    <div
      className={`ts-root ts-lp ts-lp--bento${viewport === 'mobile' ? ' ts-lp--mobile' : ''}`}
      data-mode={mode}
    >
      <div className="ts-bn-wrap">
        <header className="ts-bn-header">
          <a className="ts-bn-brand" href="/">
            <AppIcon size={32} decorative />
            <span>tShop</span>
          </a>

          <nav className="ts-bn-nav" aria-label="Primary navigation">
            <a href={SITE_LINKS.faq}>FAQ</a>
            <a href={SITE_LINKS.securityFaq}>Security FAQ</a>
            <a href={SITE_LINKS.stats}>Public Stats</a>
            <a href={SITE_LINKS.licenses}>Licenses</a>
          </nav>

          <a className="ts-bn-header-cta" href={SITE_LINKS.download}>
            <DownloadIcon />
            <span>Download</span>
          </a>
        </header>

        <section className="ts-bn-hero-grid" aria-label="Hero and live demo">
          <article className="ts-bn-hero-card">
            <div className="ts-bn-hero-card__top">
              <AppIcon size={108} className="ts-bn-hero-card__icon" />
              <span className="ts-bn-hero-card__badge">Android Handhelds</span>
            </div>

            <h1 className="ts-bn-title">A real storefront for Android handhelds.</h1>

            <p className="ts-bn-lead">
              A 3DS-inspired app store for emulators, frontends, homebrew games, and utilities —
              curated by humans, driven by your D-pad, and kept effortlessly up to date.
            </p>

            <div className="ts-bn-hero-card__actions">
              <a className="ts-bn-btn ts-bn-btn--white" href={SITE_LINKS.download}>
                <DownloadIcon />
                <span>Download the App</span>
              </a>
            </div>

            <div className="ts-bn-hero-card__links">
              <a href={SITE_LINKS.faq}>FAQ →</a>
              <a href={SITE_LINKS.securityFaq}>Security FAQ →</a>
              <a href={SITE_LINKS.stats}>Public Stats →</a>
            </div>
          </article>

          <div className="ts-bn-demo-card">
            <DemoPlayer
              mode={mode}
              demoSrc={demoSrc}
              forceSafari={forceSafari}
              initialPlaying={initialDemoPlaying}
              variant="bento"
              ctaLabel="Try interactive demo"
              ctaHint="Browse the real Flutter web app"
            />
          </div>
        </section>

        <section className="ts-bn-facts" aria-label="At a glance">
          {FACT_RIBBON.map((fact) => (
            <div className="ts-card ts-bn-fact" key={fact.label}>
              <span className="ts-bn-fact__value">{fact.value}</span>
              <span className="ts-bn-fact__label">{fact.label}</span>
              <span className="ts-bn-fact__note">{fact.note}</span>
            </div>
          ))}
        </section>

        <section className="ts-bn-bento" aria-label="Storefront highlights">
          <article className="ts-card ts-bn-module ts-bn-module--wide">
            <div className="ts-bn-module__head">
              <div>
                <span className="ts-lp-kicker">Curated shelf</span>
                <h2>Proper artwork, real descriptions, zero guesswork.</h2>
              </div>
              <div className="ts-bn-pad-row" aria-hidden="true">
                <Pad button="dpad" />
                <Pad button="A" />
                <Pad button="B" />
                <Pad button="X" />
                <Pad button="Y" />
              </div>
            </div>
            <p className="ts-bn-module__body">
              Every catalog entry carries a recognizable square tile, screenshots, release notes, and
              compatibility details — ordered by real popularity instead of mystery algorithms.
            </p>
            <ShowcaseTileGrid ids={BENTO_TILE_IDS} tileSize={60} showLabels />
          </article>

          <article className="ts-card ts-bn-module ts-bn-module--security">
            <span className="ts-bn-pill-icon ts-bn-pill-icon--orange" aria-hidden="true">
              <ShieldIcon />
            </span>
            <span className="ts-lp-kicker">Security &amp; trust</span>
            <h2>Every APK is signed and verified.</h2>
            <p className="ts-bn-module__body">
              Before any release reaches your device, tShop confirms its package identity, checks the
              publisher’s signing certificate, and signs the catalog itself. Malformed upstream builds
              never ship.
            </p>
            <ul className="ts-bn-check-list">
              <li>Publisher signing-key continuity enforced</li>
              <li>Ed25519-signed catalog documents</li>
              <li>No commercial piracy, ROMs, or BIOS files</li>
            </ul>
            <a className="ts-bn-module__link" href={SITE_LINKS.securityFaq}>
              Read the Security FAQ →
            </a>
          </article>

          <article className="ts-card ts-bn-module ts-bn-module--privacy">
            <span className="ts-bn-pill-icon ts-bn-pill-icon--blue" aria-hidden="true">
              <ChartIcon />
            </span>
            <span className="ts-lp-kicker">Honest analytics</span>
            <h2>If it’s not on Public Stats, we don’t have it.</h2>
            <p className="ts-bn-module__body">
              tShop counts completed APK downloads to rank the storefront — no user IDs, no IP
              storage, no third-party SDKs. Want even less? Turn on Privacy Mode to download straight
              from the publisher.
            </p>
            <div className="ts-bn-privacy-preview" aria-hidden="true">
              <div>
                <strong>Privacy Mode</strong>
                <span>Fetch APKs directly from upstream publishers</span>
              </div>
              <span className="ts-bn-toggle">
                <span className="ts-bn-toggle__thumb" />
              </span>
            </div>
            <a className="ts-bn-module__link" href={SITE_LINKS.stats}>
              Inspect live Public Stats →
            </a>
          </article>

          <article className="ts-card ts-bn-module ts-bn-module--faq">
            <span className="ts-lp-kicker">Quick answers</span>
            <h2>Common questions, straight answers.</h2>
            <dl className="ts-bn-faq-list">
              {QUICK_FAQS.map((item) => (
                <div key={item.q}>
                  <dt>{item.q}</dt>
                  <dd>{item.a}</dd>
                </div>
              ))}
            </dl>
            <a className="ts-bn-module__link" href={SITE_LINKS.faq}>
              Read the full FAQ →
            </a>
          </article>
        </section>

        <section className="ts-card ts-bn-cta-bar" aria-label="Download tShop">
          <div className="ts-bn-cta-bar__left">
            <AppIcon size={48} decorative />
            <div>
              <h2>Install tShop on your Android handheld</h2>
              <p>Direct APK download · Built for AYN Thor, Retroid Pocket, Odin, and more.</p>
            </div>
          </div>
          <div className="ts-bn-cta-bar__right">
            <a className="ts-bn-btn ts-bn-btn--orange" href={SITE_LINKS.download}>
              <DownloadIcon />
              <span>Download the App</span>
            </a>
          </div>
        </section>

        <footer className="ts-lp-footer">
          <div className="ts-lp-footer__brand">
            <AppIcon size={24} decorative />
            <span>tShop — Free Software (AGPL-3.0)</span>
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
