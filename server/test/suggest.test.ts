import {
  APP_SUGGESTION_MAX_BODY_BYTES,
  APP_SUGGESTION_MAX_NAME_CHARS,
  APP_SUGGESTION_PATH,
} from "@tshop/shared";
import type { SubmitAppSuggestionResponse } from "@tshop/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import SuggestPage from "../pages/suggest";
import { createTestHarness } from "./mocks";
import worker from "./void-worker";

const BASE_URL = "https://tshop.example";

interface StoredSuggestionRow {
  id: number;
  app_name: string;
  homepage_url: string;
  whats_cool: string;
  email_status: string;
  email_error: string | null;
  created_at: string;
}

describe("/suggest SSR page", () => {
  it("renders the Suggest a new app form, eligibility checklist, and active nav item", () => {
    const html = renderToStaticMarkup(createElement(SuggestPage));

    const h1Matches = html.match(/<h1\b/g) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(html).toContain("Suggest a new app");
    expect(html).toContain('name="appName"');
    expect(html).toContain('name="homepageUrl"');
    expect(html).toContain('name="whatsCool"');
    expect(html).toContain("What&#x27;s cool about this app?");
    expect(html).toContain("Eligibility requirements");
    expect(html).toContain("Must have an open LICENSE file");
    expect(html).toContain("No patched commercial software");
    expect(html).toContain("No commercial IP as the app name");
    expect(html).toContain("support@tshop.dev");
    expect(html).toContain(
      'href="/suggest" class="is-active" aria-current="page"',
    );
    expect(html).toContain(
      'href="/faq#what-criteria-does-an-app-have-to-meet-in-order-to-be-included-in-tshop"',
    );
    expect(html).not.toContain("fonts.googleapis.com");
  });

  it("renders the submitted confirmation state when initialSubmitted is true", () => {
    const html = renderToStaticMarkup(
      createElement(SuggestPage, { submitted: true }),
    );

    expect(html).toContain("Thanks for the suggestion!");
    expect(html).toContain("Suggest another app");
    expect(html).not.toContain('name="appName"');
  });
});

describe("public app suggestion API (POST /api/app-suggestions)", () => {
  it("persists a valid JSON suggestion to D1 and marks email skipped when EMAIL binding is unset", async () => {
    const harness = createTestHarness();

    const res = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: "  Dusklight  ",
          homepageUrl: "https://github.com/example/dusklight",
          whatsCool:
            "Great controller navigation and native handheld performance.",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(res.status).toBe(201);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cache-Control")).toContain("no-store");

    const body = await res.json<SubmitAppSuggestionResponse>();
    expect(body.id).toBeGreaterThan(0);
    expect(Date.parse(body.createdAt)).not.toBeNaN();

    const rows = harness.catalogDb.queryRows<StoredSuggestionRow>(
      "SELECT id, app_name, homepage_url, whats_cool, email_status, email_error, created_at FROM app_suggestions",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: body.id,
      app_name: "Dusklight",
      homepage_url: "https://github.com/example/dusklight",
      whats_cool:
        "Great controller navigation and native handheld performance.",
      email_status: "skipped",
      email_error: null,
    });
  });

  it("forwards a copy to support@tshop.dev when EMAIL binding is configured", async () => {
    const sentMessages: Array<EmailMessageBuilder> = [];
    const mockEmailBinding: SendEmail = {
      send: async (message: EmailMessage | EmailMessageBuilder) => {
        if ("subject" in message) {
          sentMessages.push(message);
        }
        return { messageId: "msg-test-123" };
      },
    };
    const harness = createTestHarness({ EMAIL: mockEmailBinding });

    const res = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: "Cool <Launcher>",
          homepageUrl: "https://example.org/cool-launcher",
          whatsCool: "Boots straight into games & supports <d-pad>.",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(res.status).toBe(201);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]?.to).toBe("support@tshop.dev");
    expect(sentMessages[0]?.subject).toBe(
      "[tShop] New app suggestion: Cool <Launcher>",
    );
    expect(sentMessages[0]?.text).toContain("Cool <Launcher>");
    expect(sentMessages[0]?.text).toContain(
      "https://example.org/cool-launcher",
    );
    expect(sentMessages[0]?.html).toContain("Cool &lt;Launcher&gt;");
    expect(sentMessages[0]?.html).not.toContain("<d-pad>");

    const rows = harness.catalogDb.queryRows<StoredSuggestionRow>(
      "SELECT email_status, email_error FROM app_suggestions",
    );
    expect(rows[0]).toEqual({ email_status: "sent", email_error: null });
  });

  it("still persists suggestion and returns 201 if EMAIL.send throws", async () => {
    const failingEmailBinding: SendEmail = {
      send: async () => {
        throw new Error("Destination not verified");
      },
    };
    const harness = createTestHarness({ EMAIL: failingEmailBinding });

    const res = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: "Handheld Helper",
          homepageUrl: "https://codeberg.org/example/handheld-helper",
          whatsCool: "Remaps back paddles without root.",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(res.status).toBe(201);
    const rows = harness.catalogDb.queryRows<StoredSuggestionRow>(
      "SELECT app_name, email_status, email_error FROM app_suggestions",
    );
    expect(rows).toEqual([
      {
        app_name: "Handheld Helper",
        email_status: "failed",
        email_error: "Destination not verified",
      },
    ]);
  });

  it("supports progressive-enhancement form POSTs with 303 redirect", async () => {
    const harness = createTestHarness();
    const formBody = new URLSearchParams({
      appName: "Retro Tool",
      homepageUrl: "https://github.com/example/retro-tool",
      whatsCool: "Syncs saves cleanly over Syncthing.",
    });

    const res = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html,application/xhtml+xml",
        },
        body: formBody.toString(),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/suggest?submitted=1");

    const rows = harness.catalogDb.queryRows<StoredSuggestionRow>(
      "SELECT app_name FROM app_suggestions",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.app_name).toBe("Retro Tool");
  });

  it("silently ignores honeypot submissions without storing or emailing", async () => {
    let emailCalled = false;
    const mockEmailBinding: SendEmail = {
      send: async () => {
        emailCalled = true;
        return { messageId: "never" };
      },
    };
    const harness = createTestHarness({ EMAIL: mockEmailBinding });

    const res = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: "Spam App",
          homepageUrl: "https://spam.example",
          whatsCool: "Buy now!",
          website: "https://bot.example",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(res.status).toBe(201);
    expect(emailCalled).toBe(false);
    const rows = harness.catalogDb.queryRows<StoredSuggestionRow>(
      "SELECT id FROM app_suggestions",
    );
    expect(rows).toHaveLength(0);
  });

  it("validates fields, rejects unsafe URLs, enforces size limits, and handles OPTIONS/405", async () => {
    const harness = createTestHarness();

    const optionsRes = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, { method: "OPTIONS" }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get("Access-Control-Allow-Methods")).toContain(
      "POST",
    );

    const getRes = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, { method: "GET" }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toBe("POST");

    const badPayloads = [
      {
        appName: "",
        homepageUrl: "https://example.com",
        whatsCool: "Nice app",
      },
      {
        appName: "a".repeat(APP_SUGGESTION_MAX_NAME_CHARS + 1),
        homepageUrl: "https://example.com",
        whatsCool: "Nice app",
      },
      {
        appName: "Cool App",
        homepageUrl: "javascript:alert(1)",
        whatsCool: "Nice app",
      },
      {
        appName: "Cool App",
        homepageUrl: "not-a-url",
        whatsCool: "Nice app",
      },
      {
        appName: "Cool App",
        homepageUrl: "https://example.com",
        whatsCool: "   ",
      },
    ];

    for (const payload of badPayloads) {
      const res = await worker.fetch(
        new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        harness.env,
        harness.ctx.asExecutionContext(),
      );
      expect(res.status).toBe(400);
    }

    const oversizedRes = await worker.fetch(
      new Request(`${BASE_URL}${APP_SUGGESTION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: "Big App",
          homepageUrl: "https://example.com",
          whatsCool: "x".repeat(APP_SUGGESTION_MAX_BODY_BYTES + 256),
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(oversizedRes.status).toBe(413);
  });
});
