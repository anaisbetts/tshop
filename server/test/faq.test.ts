import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import FaqPage from "../pages/faq";
import SecurityFaqPage from "../pages/security-faq";
import {
  MarkdownPageView,
  sanitizeMarkdownHref,
} from "../src/faq-ui/MarkdownPageView";

describe("MarkdownPageView rendering with marked", () => {
  it("renders headings with unique slugs, TOC links, GFM tables, code blocks, lists, and blockquotes", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownPageView, {
        activePage: "faq",
        title: "Frequently Asked Questions",
        subtitle: "Subtitle copy.",
        markdown: `## What is **tShop**?

> Important security note.

- First item
- Second item

\`\`\`bash
sha256sum tshop.apk
\`\`\`

| Check | Status |
| :--- | ---: |
| Signature | Verified |

## What is tShop?

Use [Stats](/stats) or [GitHub](https://github.com/anaisbetts/tshop) or [Bad](javascript:alert(1)).`,
      }),
    );

    expect(html).toContain('id="what-is-tshop"');
    expect(html).toContain('id="what-is-tshop-2"');
    expect(html).toContain('href="#what-is-tshop"');
    expect(html).toContain('href="#what-is-tshop-2"');
    expect(html).toContain("<blockquote");
    expect(html).toContain("<ul");
    expect(html).toContain("sha256sum tshop.apk");
    expect(html).toContain("<table");
    expect(html).toContain("text-align:right");
    expect(html).toContain('href="/stats"');
    expect(html).toContain(
      'href="https://github.com/anaisbetts/tshop" target="_blank" rel="noreferrer"',
    );
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Bad");
  });

  it("sanitizes link hrefs and rejects unsafe schemes", () => {
    expect(sanitizeMarkdownHref("/security-faq")).toBe("/security-faq");
    expect(sanitizeMarkdownHref("#section-1")).toBe("#section-1");
    expect(sanitizeMarkdownHref("https://example.com/a_(b)")).toBe(
      "https://example.com/a_(b)",
    );
    expect(sanitizeMarkdownHref("mailto:security@example.com")).toBe(
      "mailto:security@example.com",
    );
    expect(sanitizeMarkdownHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeMarkdownHref("data:text/html,boom")).toBeNull();
    expect(sanitizeMarkdownHref("//evil.example/path")).toBeNull();
  });

  it("keeps a single h1 on the page even when markdown source contains an h1 heading", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownPageView, {
        activePage: "faq",
        title: "Frequently Asked Questions",
        subtitle: "Subtitle copy.",
        markdown:
          "# Top Heading\n\n## Sub Heading\n\nBody with [link](https://example.com).",
      }),
    );

    const h1Matches = html.match(/<h1\b/g) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(html).toContain('<h2 id="top-heading"');
    expect(html).toContain('<h3 id="sub-heading"');
    expect(html).toContain('target="_blank" rel="noreferrer"');
  });
});

describe("/faq and /security-faq SSR pages", () => {
  it("renders /faq with imported faq.md, shared header/footer chrome, and active FAQ nav item", () => {
    const html = renderToStaticMarkup(createElement(FaqPage));

    expect(html).toContain("Frequently Asked Questions");
    expect(html).toContain("Quick Questions");
    expect(html).toContain(
      "What criteria does an app have to meet in order to be included in tShop?",
    );
    expect(html).toContain('href="/faq" class="is-active" aria-current="page"');
    expect(html).toContain('href="/security-faq"');
    expect(html).toContain('href="/suggest"');
    expect(html).toContain('href="/tshop.apk"');
    expect(html).toContain("On this page");
    expect(html).toContain("tShop — Free Software for Android handhelds");
    expect(html).not.toContain("fonts.googleapis.com");
  });

  it("renders /security-faq with imported security.md, shared header/footer chrome, and active Security FAQ nav item", () => {
    const html = renderToStaticMarkup(createElement(SecurityFaqPage));

    expect(html).toContain("Security FAQ");
    expect(html).toContain("Placeholder Security FAQ");
    expect(html).toContain("server/content/security.md");
    expect(html).toContain(
      'href="/security-faq" class="is-active" aria-current="page"',
    );
    expect(html).toContain('href="/faq"');
    expect(html).toContain('href="/tshop.apk"');
    expect(html).toContain("On this page");
    expect(html).toContain("tShop — Free Software for Android handhelds");
    expect(html).not.toContain("fonts.googleapis.com");
  });
});
