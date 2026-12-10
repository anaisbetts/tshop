import {
  APP_SUGGESTION_MAX_DESCRIPTION_CHARS,
  APP_SUGGESTION_MAX_NAME_CHARS,
  APP_SUGGESTION_MAX_URL_CHARS,
  APP_SUGGESTION_PATH,
} from "@tshop/shared/admin-api";
import type { SubmitAppSuggestionRequest } from "@tshop/shared/admin-api";
import { useState } from "react";
import type { FormEvent } from "react";
import { SitePageShell } from "../site-ui/SiteChrome";
import { SITE_LINKS } from "../site-ui/siteConfig";

const FAQ_CRITERIA_HREF = `${SITE_LINKS.faq}#what-criteria-does-an-app-have-to-meet-in-order-to-be-included-in-tshop`;
const SUPPORT_EMAIL = "support@tshop.dev";

const ELIGIBILITY_REQUIREMENTS: ReadonlyArray<EligibilityRequirement> = [
  {
    id: "license",
    title: "Must have an open LICENSE file",
    detail:
      'The repository needs a LICENSE file (or similar terms) allowing binaries to be redistributed. A GitHub repo without a license is legally "All Rights Reserved" - though if an author asks us not to rehost binaries, we can still create a landing-page listing that links to their site.',
  },
  {
    id: "no-patched-commercial",
    title: "No patched commercial software",
    detail:
      "Modified or patched versions of commercial software (like GameHub Lite) don't have a redistributable license, so we can't include them.",
  },
  {
    id: "no-commercial-ip-name",
    title: "No commercial IP as the app name",
    detail:
      'The app name can\'t match a popular commercial IP ("Zelda Minish Cap Recomp" for example) Apps that have "for <NAME>" are allowed.',
  },
];

export interface SuggestAppPageViewProps {
  initialSubmitted?: boolean;
}

type FormStatus = "idle" | "submitting" | "success" | "error";

interface SubmittedSummary {
  appName: string;
  homepageUrl: string;
}

interface EligibilityRequirement {
  id: string;
  title: string;
  detail: string;
}

interface ApiErrorPayload {
  message?: unknown;
}

/**
 * Public "Suggest a new app" page view (`/suggest`).
 * Pairs a simple, account-free submission form with a summary of the
 * legal and compatibility criteria from the FAQ.
 */
export function SuggestAppPageView({
  initialSubmitted = false,
}: SuggestAppPageViewProps) {
  const [appName, setAppName] = useState("");
  const [homepageUrl, setHomepageUrl] = useState("");
  const [whatsCool, setWhatsCool] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [status, setStatus] = useState<FormStatus>(
    initialSubmitted ? "success" : "idle",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedSummary, setSubmittedSummary] =
    useState<SubmittedSummary | null>(null);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (status === "submitting") {
      return;
    }

    const validationError = validateClientFields(
      appName,
      homepageUrl,
      whatsCool,
    );
    if (validationError !== null) {
      setErrorMessage(validationError);
      setStatus("error");
      return;
    }

    const trimmedName = appName.trim();
    const trimmedUrl = homepageUrl.trim();
    const trimmedCool = whatsCool.trim();

    setStatus("submitting");
    setErrorMessage(null);

    const payload: SubmitAppSuggestionRequest = {
      appName: trimmedName,
      homepageUrl: trimmedUrl,
      whatsCool: trimmedCool,
    };
    if (honeypot.length > 0) {
      payload.website = honeypot;
    }

    try {
      const response = await fetch(APP_SUGGESTION_PATH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const message = await readApiErrorMessage(response);
        setErrorMessage(message);
        setStatus("error");
        return;
      }

      setSubmittedSummary({
        appName: trimmedName,
        homepageUrl: trimmedUrl,
      });
      setAppName("");
      setHomepageUrl("");
      setWhatsCool("");
      setHoneypot("");
      setStatus("success");
    } catch {
      setErrorMessage(
        "Couldn't reach the server. Please check your connection and try again.",
      );
      setStatus("error");
    }
  }

  function handleReset(): void {
    setSubmittedSummary(null);
    setErrorMessage(null);
    setStatus("idle");
  }

  const isSubmitting = status === "submitting";

  return (
    <SitePageShell
      activePage="suggest"
      className="ts-suggest"
      title="Suggest a new app"
      subtitle="Know an awesome emulator, launcher, homebrew game, or Android handheld utility? Tell us about it."
      headerActions={
        <a className="ts-subhero__action" href={SITE_LINKS.faq}>
          Read the FAQ →
        </a>
      }
    >
      <div className="ts-suggest__layout">
        <section
          className="ts-card ts-suggest__form-card"
          aria-label="App suggestion form"
        >
          {status === "success" ? (
            <SubmissionSuccessCard
              summary={submittedSummary}
              onSuggestAnother={handleReset}
            />
          ) : (
            <form
              className="ts-suggest__form"
              action={APP_SUGGESTION_PATH}
              method="post"
              onSubmit={(event) => {
                void handleSubmit(event);
              }}
              noValidate
            >
              <div className="ts-suggest__form-head">
                <span className="ts-kicker">App submission</span>
                <h2 className="ts-suggest__heading">Tell us about the app</h2>
                <p className="ts-suggest__intro">
                  Drop the basics below and we&apos;ll take a look. Every app in
                  tShop is reviewed and added by hand.
                </p>
              </div>

              <div className="ts-suggest__field">
                <label className="ts-suggest__label" htmlFor="ts-suggest-name">
                  App name <span className="ts-suggest__req">*</span>
                </label>
                <input
                  id="ts-suggest-name"
                  name="appName"
                  type="text"
                  className="ts-suggest__input"
                  placeholder="e.g. Dusklight, Winlator, Ship of Harkinian"
                  maxLength={APP_SUGGESTION_MAX_NAME_CHARS}
                  required
                  disabled={isSubmitting}
                  value={appName}
                  onChange={(event) => setAppName(event.target.value)}
                />
              </div>

              <div className="ts-suggest__field">
                <label
                  className="ts-suggest__label"
                  htmlFor="ts-suggest-homepage"
                >
                  Homepage or repository URL{" "}
                  <span className="ts-suggest__req">*</span>
                </label>
                <input
                  id="ts-suggest-homepage"
                  name="homepageUrl"
                  type="url"
                  className="ts-suggest__input"
                  placeholder="https://github.com/owner/project"
                  maxLength={APP_SUGGESTION_MAX_URL_CHARS}
                  required
                  disabled={isSubmitting}
                  aria-describedby="ts-suggest-homepage-hint"
                  value={homepageUrl}
                  onChange={(event) => setHomepageUrl(event.target.value)}
                />
                <p id="ts-suggest-homepage-hint" className="ts-suggest__hint">
                  Link to the GitHub, GitLab, Codeberg, or official project
                  page.
                </p>
              </div>

              <div className="ts-suggest__field">
                <div className="ts-suggest__label-row">
                  <label
                    className="ts-suggest__label"
                    htmlFor="ts-suggest-cool"
                  >
                    What&apos;s cool about this app?{" "}
                    <span className="ts-suggest__req">*</span>
                  </label>
                  <span className="ts-suggest__counter" aria-live="polite">
                    {whatsCool.length} / {APP_SUGGESTION_MAX_DESCRIPTION_CHARS}
                  </span>
                </div>
                <textarea
                  id="ts-suggest-cool"
                  name="whatsCool"
                  className="ts-suggest__textarea"
                  rows={5}
                  placeholder="What does it do, and why is it great on an Android handheld? Controller support, standout features, or anything else we should know."
                  maxLength={APP_SUGGESTION_MAX_DESCRIPTION_CHARS}
                  required
                  disabled={isSubmitting}
                  value={whatsCool}
                  onChange={(event) => setWhatsCool(event.target.value)}
                />
              </div>

              <div className="ts-suggest__hp" aria-hidden="true">
                <label htmlFor="ts-suggest-website">Website</label>
                <input
                  id="ts-suggest-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(event) => setHoneypot(event.target.value)}
                />
              </div>

              {errorMessage !== null ? (
                <div className="ts-suggest__alert" role="alert">
                  {errorMessage}
                </div>
              ) : null}

              <div className="ts-suggest__actions">
                <button
                  type="submit"
                  className="ts-suggest__submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Sending suggestion…" : "Suggest this app"}
                </button>
                <span className="ts-suggest__footnote">
                  No account required.
                </span>
              </div>
            </form>
          )}
        </section>

        <aside className="ts-suggest__aside">
          <EligibilityCard />
        </aside>
      </div>
    </SitePageShell>
  );
}

function EligibilityCard() {
  return (
    <section
      className="ts-card ts-suggest__criteria"
      aria-labelledby="ts-suggest-criteria-heading"
    >
      <span className="ts-kicker">Before you suggest</span>
      <h2 id="ts-suggest-criteria-heading" className="ts-suggest__criteria-h">
        Eligibility requirements
      </h2>
      <p className="ts-suggest__criteria-intro">
        There aren&apos;t many requirements to be included in tShop, but a few
        are important for legal and compatibility reasons:
      </p>

      <ul className="ts-suggest__criteria-list">
        {ELIGIBILITY_REQUIREMENTS.map((item) => (
          <li key={item.id} className="ts-suggest__criteria-item">
            <strong className="ts-suggest__criteria-title">{item.title}</strong>
            <p className="ts-suggest__criteria-detail">{item.detail}</p>
          </li>
        ))}
      </ul>

      <div className="ts-suggest__criteria-footer">
        <a className="ts-inline-link" href={FAQ_CRITERIA_HREF}>
          Read the full criteria in the FAQ →
        </a>
        <p className="ts-suggest__author-note">
          Are you an app author with questions or a takedown request? Email{" "}
          <a className="ts-suggest__mail-link" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </div>
    </section>
  );
}

function SubmissionSuccessCard({
  summary,
  onSuggestAnother,
}: {
  summary: SubmittedSummary | null;
  onSuggestAnother: () => void;
}) {
  return (
    <div className="ts-suggest__success" role="status">
      <span className="ts-suggest__success-badge" aria-hidden="true">
        <CheckIcon />
      </span>
      <h2 className="ts-suggest__heading">Thanks for the suggestion!</h2>
      <p className="ts-suggest__success-copy">
        {summary !== null ? (
          <>
            We&apos;ve received your suggestion for{" "}
            <strong>{summary.appName}</strong>. We&apos;ll check out{" "}
            <span className="ts-mono">{summary.homepageUrl}</span> and review it
            against the tShop eligibility criteria.
          </>
        ) : (
          "We've received your suggestion and will review it against the tShop eligibility criteria."
        )}
      </p>
      <div className="ts-suggest__success-actions">
        <button
          type="button"
          className="ts-suggest__submit"
          onClick={onSuggestAnother}
        >
          Suggest another app
        </button>
        <a className="ts-suggest__secondary-link" href={SITE_LINKS.faq}>
          Back to FAQ
        </a>
      </div>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true">
      <path
        d="m4.5 10.5 3.6 3.6 7.4-7.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function validateClientFields(
  appName: string,
  homepageUrl: string,
  whatsCool: string,
): string | null {
  const trimmedName = appName.trim();
  if (trimmedName.length === 0) {
    return "Please enter the app's name.";
  }
  if (trimmedName.length > APP_SUGGESTION_MAX_NAME_CHARS) {
    return `App name must be ${APP_SUGGESTION_MAX_NAME_CHARS} characters or fewer.`;
  }

  const trimmedUrl = homepageUrl.trim();
  if (trimmedUrl.length === 0) {
    return "Please enter the app's homepage or repository URL.";
  }
  if (trimmedUrl.length > APP_SUGGESTION_MAX_URL_CHARS) {
    return `Homepage URL must be ${APP_SUGGESTION_MAX_URL_CHARS} characters or fewer.`;
  }
  if (!isValidHttpUrl(trimmedUrl)) {
    return "Homepage URL must be a valid http:// or https:// link.";
  }

  const trimmedCool = whatsCool.trim();
  if (trimmedCool.length === 0) {
    return "Please tell us what's cool about this app.";
  }
  if (trimmedCool.length > APP_SUGGESTION_MAX_DESCRIPTION_CHARS) {
    return `Description must be ${APP_SUGGESTION_MAX_DESCRIPTION_CHARS} characters or fewer.`;
  }

  return null;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

async function readApiErrorMessage(response: Response): Promise<string> {
  try {
    const data = await response.json<ApiErrorPayload>();
    if (typeof data.message === "string" && data.message.trim().length > 0) {
      return data.message;
    }
  } catch {
    // Fall back to generic message when body is not JSON.
  }
  return "Something went wrong while sending your suggestion. Please try again.";
}
