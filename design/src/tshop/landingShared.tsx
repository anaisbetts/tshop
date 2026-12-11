import { useState } from 'react'

import { CATALOG, type Entry } from './catalog.ts'
import type { Mode } from './Chrome.tsx'
import {
  DEFAULT_DEMO_SRC,
  DEMO_PREVIEW_DAY_URL,
  DEMO_PREVIEW_NIGHT_URL,
  SHOWCASE_TILE_IDS,
  TSHOP_ICON_URL,
  useIsSafari,
  type DemoPlayerVariant,
} from './landingData.ts'

export interface DemoPlayerProps {
  mode: Mode
  demoSrc?: string
  forceSafari?: boolean
  initialPlaying?: boolean
  variant?: DemoPlayerVariant
  ctaLabel?: string
  ctaHint?: string
  showFooterBar?: boolean
}

/**
 * Media-player style demo showcase.
 * Shows a crisp screenshot of tShop matching the active theme, with a centered
 * play button that swaps the image in-place for an iframe pointing at `/demo`.
 * On Safari, the interactive launch button is omitted entirely.
 */
export function DemoPlayer({
  mode,
  demoSrc = DEFAULT_DEMO_SRC,
  forceSafari,
  initialPlaying = false,
  variant = 'sunburst',
  ctaLabel = 'Try it out',
  ctaHint = 'Interactive demo · D-pad, arrows, or click',
  showFooterBar = true,
}: DemoPlayerProps) {
  const isSafari = useIsSafari(forceSafari)
  const [isPlaying, setIsPlaying] = useState(initialPlaying)
  const activePlaying = isPlaying && !isSafari
  const previewSrc = mode === 'night' ? DEMO_PREVIEW_NIGHT_URL : DEMO_PREVIEW_DAY_URL

  return (
    <div className={`ts-lp-player ts-lp-player--${variant}${activePlaying ? ' is-playing' : ''}`}>
      <div className="ts-lp-player__stage">
        {activePlaying ? (
          <iframe
            className="ts-lp-player__iframe"
            src={demoSrc}
            title="tShop interactive web demo"
            allow="gamepad; fullscreen"
          />
        ) : (
          <div className="ts-lp-player__poster">
            <img
              className="ts-lp-player__img"
              src={previewSrc}
              alt="tShop storefront screenshot showing curated emulator and companion app tiles"
            />
            {!isSafari ? (
              <div className="ts-lp-player__overlay">
                <button
                  type="button"
                  className="ts-lp-player__play-btn"
                  onClick={() => setIsPlaying(true)}
                >
                  <span className="ts-lp-player__play-badge" aria-hidden="true">
                    <PlayIcon />
                  </span>
                  <span className="ts-lp-player__play-copy">
                    <span className="ts-lp-player__play-label">{ctaLabel}</span>
                    {ctaHint ? <span className="ts-lp-player__play-hint">{ctaHint}</span> : null}
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {showFooterBar || activePlaying ? (
        <div className="ts-lp-player__bar">
          <div className="ts-lp-player__bar-left">
            <span className={`ts-lp-player__status-dot${activePlaying ? ' is-live' : ''}`} aria-hidden="true" />
            <span>
              {activePlaying
                ? 'Live Flutter web demo - Android installs are stubbed in browser.'
                : isSafari
                  ? 'tShop on Android handhelds - Browse, Library, and Settings.'
                  : 'Try out a web demo of the actual app, with the current live app catalog.'}
            </span>
          </div>
          {!isSafari ? (
            <div className="ts-lp-player__bar-right">
              {activePlaying ? (
                <>
                  <a
                    className="ts-lp-player__bar-action"
                    href={demoSrc}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Full screen
                    <ExternalIcon />
                  </a>
                  <button
                    type="button"
                    className="ts-lp-player__bar-action ts-lp-player__bar-action--close"
                    onClick={() => setIsPlaying(false)}
                  >
                    <CloseIcon />
                    Close demo
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ts-lp-player__bar-link"
                  onClick={() => setIsPlaying(true)}
                >
                  Launch /demo →
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** High-resolution official tShop orange squircle app icon. */
export function AppIcon({
  size = 44,
  className = '',
  decorative = false,
}: {
  size?: number
  className?: string
  decorative?: boolean
}) {
  return (
    <span
      className={`ts-lp-icon${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}
      aria-hidden={decorative || undefined}
    >
      <img src={TSHOP_ICON_URL} alt={decorative ? '' : 'tShop app icon'} />
    </span>
  )
}

/** Row or grid of real glossy square app tiles pulled from the design catalog. */
export function ShowcaseTileGrid({
  ids = SHOWCASE_TILE_IDS,
  tileSize = 68,
  showLabels = false,
  className = '',
}: {
  ids?: ReadonlyArray<string>
  tileSize?: number
  showLabels?: boolean
  className?: string
}) {
  const entries = ids
    .map((id) => CATALOG.find((item) => item.id === id))
    .filter((item): item is Entry => item !== undefined)

  return (
    <div
      className={`ts-lp-tiles${showLabels ? ' ts-lp-tiles--labeled' : ''}${className ? ` ${className}` : ''}`}
      style={{ ['--ts-lp-tile-size' as string]: `${tileSize}px` }}
    >
      {entries.map((entry) => (
        <div className="ts-lp-tiles__item" key={entry.id}>
          <span
            className="ts-lp-tile"
            style={{
              background: entry.backdrop,
              ['--ts-tile-scale' as string]: entry.scale,
            }}
            title={`${entry.name} - ${entry.category}`}
          >
            <span className="ts-lp-tile__clip">
              <img className="ts-lp-tile__art" src={entry.icon} alt={entry.name} />
            </span>
          </span>
          {showLabels ? <span className="ts-lp-tiles__name">{entry.name}</span> : null}
        </div>
      ))}
    </div>
  )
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
  )
}

export function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path d="M6.2 4.3a1 1 0 0 1 1.5-.86l8.5 5.2a1 1 0 0 1 0 1.72l-8.5 5.2a1 1 0 0 1-1.5-.86V4.3Z" fill="currentColor" />
    </svg>
  )
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path
        d="M4.25 4.25 11.75 11.75m0-7.5-7.5 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function ExternalIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <path
        d="M6.5 3.5h6v6m0-6-7.5 7.5M12 10.5v2a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ShieldIcon() {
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
  )
}

export function RefreshIcon() {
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
  )
}

export function ChartIcon() {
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
  )
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="m3.5 8.3 2.9 2.9 6.1-6.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function XMarkIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="m4.5 4.5 7 7m0-7-7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
