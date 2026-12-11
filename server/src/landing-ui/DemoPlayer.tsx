import { useState } from "react";
import {
  DEMO_PREVIEW_DAY_URL,
  DEMO_PREVIEW_NIGHT_URL,
  SITE_LINKS,
} from "../site-ui/siteConfig";
import { useIsSafari, useIsSmallScreen } from "./landingData";

export interface DemoPlayerProps {
  demoSrc?: string;
  forceSmallScreen?: boolean;
}

/**
 * Media-player style interactive `/demo` showcase.
 * Renders a theme-matched screenshot via `<picture>` (auto Day/Night with zero
 * SSR flash) and swaps in an interactive `<iframe src="/demo">` when launched
 * on large screens. On phones and small screens, launches `/demo` directly
 * full-screen instead of embedding an iframe. On Safari, the interactive launch
 * button is omitted entirely.
 */
export function DemoPlayer({
  demoSrc = SITE_LINKS.demo,
  forceSmallScreen,
}: DemoPlayerProps) {
  const isSafari = useIsSafari();
  const isSmallScreen = useIsSmallScreen(forceSmallScreen);
  const [isPlaying, setIsPlaying] = useState(false);
  const activePlaying = isPlaying && !isSafari && !isSmallScreen;

  const playButtonContent = (
    <>
      <span className="ts-lp-player__play-badge" aria-hidden="true">
        <PlayIcon />
      </span>
      <span className="ts-lp-player__play-copy">
        <span className="ts-lp-player__play-label">Try it out</span>
        <span className="ts-lp-player__play-hint">
          {isSmallScreen
            ? "Opens full-screen interactive demo with current catalog"
            : "Interactive demo, displays the current catalog"}
        </span>
      </span>
    </>
  );

  return (
    <div className={`ts-lp-player${activePlaying ? " is-playing" : ""}`}>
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
            <picture className="ts-lp-player__picture">
              <source
                media="(prefers-color-scheme: dark)"
                srcSet={DEMO_PREVIEW_NIGHT_URL}
              />
              <img
                className="ts-lp-player__img"
                src={DEMO_PREVIEW_DAY_URL}
                alt="tShop storefront screenshot showing curated emulator and companion app tiles"
                width={1440}
                height={810}
                decoding="async"
                fetchPriority="high"
              />
            </picture>
            {!isSafari ? (
              <div className="ts-lp-player__overlay">
                {isSmallScreen ? (
                  <a className="ts-lp-player__play-btn" href={demoSrc}>
                    {playButtonContent}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="ts-lp-player__play-btn"
                    onClick={() => setIsPlaying(true)}
                  >
                    {playButtonContent}
                  </button>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="ts-lp-player__bar">
        <div className="ts-lp-player__bar-left">
          <span
            className={`ts-lp-player__status-dot${activePlaying ? " is-live" : ""}`}
            aria-hidden="true"
          />
          <span>
            {activePlaying
              ? "Live interactive web demo - view the current live app catalog."
              : isSafari
                ? "tShop on Android handhelds - Browse, Library, and Settings."
                : "Try out a web demo of the actual app, with the current live app catalog."}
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
                  className="ts-lp-player__bar-action"
                  onClick={() => setIsPlaying(false)}
                >
                  <CloseIcon />
                  Close demo
                </button>
              </>
            ) : isSmallScreen ? (
              <a className="ts-lp-player__bar-link" href={demoSrc}>
                Launch /demo →
              </a>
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
    </div>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path
        d="M6.2 4.3a1 1 0 0 1 1.5-.86l8.5 5.2a1 1 0 0 1 0 1.72l-8.5 5.2a1 1 0 0 1-1.5-.86V4.3Z"
        fill="currentColor"
      />
    </svg>
  );
}

function CloseIcon() {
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
  );
}

function ExternalIcon() {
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
  );
}
