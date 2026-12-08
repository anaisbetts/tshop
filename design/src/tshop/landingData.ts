import { useSyncExternalStore } from 'react'

import demoPreviewDayUrl from './art/demo-preview-day.webp'
import demoPreviewNightUrl from './art/demo-preview-night.webp'
import tshopIconUrl from './art/tshop-icon.png'
import type { Mode } from './Chrome.tsx'

export const DEFAULT_DEMO_SRC = '/demo'
export const APK_DOWNLOAD_HREF = '/tshop.apk'
export const SITE_LINKS = {
  download: APK_DOWNLOAD_HREF,
  faq: '/faq',
  securityFaq: '/security-faq',
  stats: '/stats',
  licenses: '/licenses',
  github: 'https://github.com/anaisbetts/tshop',
} as const

export const TSHOP_ICON_URL = tshopIconUrl
export const DEMO_PREVIEW_DAY_URL = demoPreviewDayUrl
export const DEMO_PREVIEW_NIGHT_URL = demoPreviewNightUrl

export const HANDHELD_DEVICES = [
  'AYN Thor',
  'Retroid Pocket',
  'AYN Odin',
  'Anbernic Android',
  'Ayaneo Pocket',
] as const

export const SHOWCASE_TILE_IDS = [
  'dolphin',
  'ppsspp',
  'melonds',
  'retroarch',
  'flycast',
  'lemuroid',
  'pixel-dungeon',
  'mindustry',
  'supertuxkart',
  'unciv',
  'moonlight',
  'syncthing',
] as const

const SAFARI_PATTERN = /safari/i
const NON_SAFARI_ENGINE_PATTERN =
  /(chrome|chromium|crios|fxios|edg|edgios|edga|opr|opera|firefox|android|vivaldi|duckduckgo)/i

export type LandingViewport = 'desktop' | 'mobile'

export type DemoPlayerVariant = 'sunburst' | 'deck' | 'bento'

export interface LandingConceptProps {
  mode?: Mode
  viewport?: LandingViewport
  demoSrc?: string
  /** Override automatic Safari detection (useful for previewing Safari behavior in Storybook). */
  forceSafari?: boolean
  /** Start with the `/demo` iframe already mounted (ignored when Safari is active). */
  initialDemoPlaying?: boolean
}

/**
 * Returns true when running in desktop or mobile Safari.
 * Excludes Chromium-based and Firefox browsers that include "Safari" in their UA token.
 */
export function isSafariUserAgent(userAgent: string): boolean {
  return SAFARI_PATTERN.test(userAgent) && !NON_SAFARI_ENGINE_PATTERN.test(userAgent)
}

/** SSR-safe Safari detection hook with optional explicit override for Storybook/tests. */
export function useIsSafari(forceSafari?: boolean): boolean {
  const detected = useSyncExternalStore(
    subscribeNoop,
    getClientIsSafari,
    getServerIsSafari,
  )
  return forceSafari ?? detected
}

function subscribeNoop(): () => void {
  return () => {}
}

function getClientIsSafari(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  return isSafariUserAgent(navigator.userAgent)
}

function getServerIsSafari(): boolean {
  return false
}
