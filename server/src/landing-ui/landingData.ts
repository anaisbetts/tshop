import { useSyncExternalStore } from "react";
import twoShipIcon from "../site-ui/assets/icons/2ship2harkinian.webp";
import artemisIcon from "../site-ui/assets/icons/artemis.webp";
import azaharIcon from "../site-ui/assets/icons/azahar.webp";
import cemuIcon from "../site-ui/assets/icons/cemu.webp";
import dolphinIcon from "../site-ui/assets/icons/dolphin.webp";
import duckstationIcon from "../site-ui/assets/icons/duckstation.webp";
import edenIcon from "../site-ui/assets/icons/eden.webp";
import gamenativeIcon from "../site-ui/assets/icons/gamenative.webp";
import melondsIcon from "../site-ui/assets/icons/melonds.webp";
import ppssppIcon from "../site-ui/assets/icons/ppsspp.webp";
import retroarchIcon from "../site-ui/assets/icons/retroarch.webp";
import winlatorIcon from "../site-ui/assets/icons/winlator.webp";

export const HANDHELD_DEVICES = [
  "AYN Thor",
  "Retroid Pocket",
  "AYN Odin",
  "Anbernic Android",
  "Ayaneo Pocket",
] as const;

const SAFARI_PATTERN = /safari/i;
const NON_SAFARI_ENGINE_PATTERN =
  /(chrome|chromium|crios|fxios|edg|edgios|edga|opr|opera|firefox|android|vivaldi|duckduckgo)/i;
export const SMALL_SCREEN_MEDIA_QUERY =
  "(max-width: 768px), (max-height: 500px)";

export interface ShowcaseTile {
  id: string;
  name: string;
  category: string;
  backdrop: string;
  scale: number;
  icon: string;
}

export const SHOWCASE_TILES: ReadonlyArray<ShowcaseTile> = [
  {
    id: "dolphin",
    name: "Dolphin",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #1bb9ff 0%, #0a4a66 100%)",
    scale: 1,
    icon: dolphinIcon,
  },
  {
    id: "ppsspp",
    name: "PPSSPP",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #0a1520 0%, #1f4e75 100%)",
    scale: 0.9,
    icon: ppssppIcon,
  },
  {
    id: "duckstation",
    name: "DuckStation",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #2a1608 0%, #8a5a12 100%)",
    scale: 0.9,
    icon: duckstationIcon,
  },
  {
    id: "melonds",
    name: "melonDS",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #0e1b12 0%, #2e5c3a 100%)",
    scale: 1.24,
    icon: melondsIcon,
  },
  {
    id: "azahar",
    name: "Azahar",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #494a46 0%, #1b1c1a 100%)",
    scale: 1,
    icon: azaharIcon,
  },
  {
    id: "eden",
    name: "Eden",
    category: "Emulators",
    backdrop: "linear-gradient(135deg, #ff0080 0%, #60d1f6 100%)",
    scale: 1,
    icon: edenIcon,
  },
  {
    id: "cemu-dual-screen",
    name: "Cemu",
    category: "Emulators",
    backdrop: "linear-gradient(0deg, #0087b5 0%, #00b5ff 100%)",
    scale: 1,
    icon: cemuIcon,
  },
  {
    id: "retroarch-aarch64",
    name: "RetroArch",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #1b1b1b 0%, #3d3d3d 100%)",
    scale: 1,
    icon: retroarchIcon,
  },
  {
    id: "gamenative",
    name: "GameNative",
    category: "PC Gaming",
    backdrop: "linear-gradient(135deg, #d74ee9 0%, #49d0ee 100%)",
    scale: 1,
    icon: gamenativeIcon,
  },
  {
    id: "winlator",
    name: "Winlator",
    category: "PC Gaming",
    backdrop: "linear-gradient(160deg, #0a1220 0%, #14487a 100%)",
    scale: 1,
    icon: winlatorIcon,
  },
  {
    id: "artemis",
    name: "Artemis",
    category: "Cloud Gaming",
    backdrop: "linear-gradient(160deg, #585e66 0%, #23272b 100%)",
    scale: 1,
    icon: artemisIcon,
  },
  {
    id: "2ship2harkinian",
    name: "2 Ship 2 Harkinian",
    category: "Recomps",
    backdrop: "linear-gradient(180deg, #9d6ba7 0%, #915b9b 100%)",
    scale: 1,
    icon: twoShipIcon,
  },
];

/**
 * Returns true when running in desktop or mobile Safari.
 * Excludes Chromium-based and Firefox browsers that include "Safari" in their UA token.
 */
export function isSafariUserAgent(userAgent: string): boolean {
  return (
    SAFARI_PATTERN.test(userAgent) && !NON_SAFARI_ENGINE_PATTERN.test(userAgent)
  );
}

/** SSR-safe Safari detection hook. */
export function useIsSafari(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    getClientIsSafari,
    getServerIsSafari,
  );
}

/**
 * SSR-safe hook that returns true when the viewport is too small (phones in
 * portrait or landscape, or narrow panes) to embed the `/demo` iframe inline.
 */
export function useIsSmallScreen(forceSmallScreen?: boolean): boolean {
  const detected = useSyncExternalStore(
    subscribeSmallScreen,
    getClientIsSmallScreen,
    getServerIsSmallScreen,
  );
  return forceSmallScreen ?? detected;
}

function subscribeNoop(): () => void {
  return () => {};
}

function getClientIsSafari(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  return isSafariUserAgent(navigator.userAgent);
}

function getServerIsSafari(): boolean {
  return false;
}

function subscribeSmallScreen(onChange: () => void): () => void {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }
  const mql = window.matchMedia(SMALL_SCREEN_MEDIA_QUERY);
  mql.addEventListener("change", onChange);
  return () => {
    mql.removeEventListener("change", onChange);
  };
}

function getClientIsSmallScreen(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia(SMALL_SCREEN_MEDIA_QUERY).matches;
}

function getServerIsSmallScreen(): boolean {
  return false;
}
