import { useSyncExternalStore } from "react";
import dolphinIcon from "../site-ui/assets/icons/dolphin.png";
import flycastIcon from "../site-ui/assets/icons/flycast.png";
import lemuroidIcon from "../site-ui/assets/icons/lemuroid.png";
import melondsIcon from "../site-ui/assets/icons/melonds.png";
import mindustryIcon from "../site-ui/assets/icons/mindustry.png";
import moonlightIcon from "../site-ui/assets/icons/moonlight.png";
import pixelDungeonIcon from "../site-ui/assets/icons/pixel-dungeon.png";
import ppssppIcon from "../site-ui/assets/icons/ppsspp.png";
import retroarchIcon from "../site-ui/assets/icons/retroarch.png";
import supertuxkartIcon from "../site-ui/assets/icons/supertuxkart.png";
import syncthingIcon from "../site-ui/assets/icons/syncthing.png";
import uncivIcon from "../site-ui/assets/icons/unciv.png";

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
    backdrop: "linear-gradient(160deg, #0f3b6e 0%, #082447 100%)",
    scale: 0.82,
    icon: dolphinIcon,
  },
  {
    id: "ppsspp",
    name: "PPSSPP",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #35505f 0%, #24363f 100%)",
    scale: 1.14,
    icon: ppssppIcon,
  },
  {
    id: "melonds",
    name: "melonDS",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #f7f3ea 0%, #e6dfcf 100%)",
    scale: 0.86,
    icon: melondsIcon,
  },
  {
    id: "retroarch",
    name: "RetroArch",
    category: "Frontends",
    backdrop: "#333333",
    scale: 1,
    icon: retroarchIcon,
  },
  {
    id: "flycast",
    name: "Flycast",
    category: "Emulators",
    backdrop: "linear-gradient(160deg, #a77cf6 0%, #7445d9 100%)",
    scale: 1.1,
    icon: flycastIcon,
  },
  {
    id: "lemuroid",
    name: "Lemuroid",
    category: "Frontends",
    backdrop: "linear-gradient(160deg, #2ccb63 0%, #18a64c 100%)",
    scale: 1.14,
    icon: lemuroidIcon,
  },
  {
    id: "pixel-dungeon",
    name: "Shattered Pixel Dungeon",
    category: "Games",
    backdrop: "#2b2b28",
    scale: 1.08,
    icon: pixelDungeonIcon,
  },
  {
    id: "mindustry",
    name: "Mindustry",
    category: "Games",
    backdrop: "#989aa4",
    scale: 1,
    icon: mindustryIcon,
  },
  {
    id: "supertuxkart",
    name: "SuperTuxKart",
    category: "Games",
    backdrop: "linear-gradient(170deg, #8fd3ff 0%, #3f93e8 100%)",
    scale: 0.86,
    icon: supertuxkartIcon,
  },
  {
    id: "unciv",
    name: "Unciv",
    category: "Games",
    backdrop: "linear-gradient(160deg, #233a7a 0%, #142453 100%)",
    scale: 0.86,
    icon: uncivIcon,
  },
  {
    id: "moonlight",
    name: "Moonlight",
    category: "Utilities",
    backdrop: "#565c64",
    scale: 1,
    icon: moonlightIcon,
  },
  {
    id: "syncthing",
    name: "Syncthing",
    category: "Utilities",
    backdrop: "linear-gradient(160deg, #ffffff 0%, #e3f1f8 100%)",
    scale: 0.84,
    icon: syncthingIcon,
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
