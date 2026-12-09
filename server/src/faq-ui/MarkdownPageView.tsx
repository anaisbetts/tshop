import { marked } from "marked";
import type { MarkedToken, Token, Tokens } from "marked";
import { Fragment, useMemo } from "react";
import type { ReactNode } from "react";
import { SitePageShell } from "../site-ui/SiteChrome";
import type { SiteNavId } from "../site-ui/siteConfig";

const MIN_TOC_HEADINGS = 2;
const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export interface MarkdownRelatedLink {
  label: string;
  href: string;
}

export interface MarkdownPageViewProps {
  activePage: SiteNavId;
  title: string;
  subtitle: string;
  markdown: string;
  relatedLink?: MarkdownRelatedLink;
}

interface MarkdownTocItem {
  id: string;
  text: string;
  depth: number;
}

interface PreparedMarkdown {
  tokens: ReadonlyArray<Token>;
  headingIds: ReadonlyMap<Tokens.Heading, string>;
  toc: ReadonlyArray<MarkdownTocItem>;
  hasH1: boolean;
}

/**
 * Shared documentation / FAQ page renderer used by `/faq` and `/security-faq`.
 * Uses `marked.lexer` to parse CommonMark + GFM into tokens and renders them
 * directly as React elements inside the shared Sunburst subpage chrome.
 */
export function MarkdownPageView({
  activePage,
  title,
  subtitle,
  markdown,
  relatedLink,
}: MarkdownPageViewProps) {
  const prepared = useMemo(() => prepareMarkdown(markdown), [markdown]);
  const showToc = prepared.toc.length >= MIN_TOC_HEADINGS;

  return (
    <SitePageShell
      activePage={activePage}
      className="ts-doc"
      title={title}
      subtitle={subtitle}
      headerActions={
        relatedLink !== undefined ? (
          <a className="ts-subhero__action" href={relatedLink.href}>
            {relatedLink.label}
          </a>
        ) : undefined
      }
    >
      <div
        className={`ts-doc__layout${showToc ? " ts-doc__layout--with-toc" : ""}`}
      >
        {showToc ? <TableOfContents items={prepared.toc} /> : null}

        <article className="ts-card ts-doc__article">
          <div className="ts-md">
            <MarkedTokens
              tokens={prepared.tokens}
              headingIds={prepared.headingIds}
              shiftHeadings={prepared.hasH1}
            />
          </div>
        </article>
      </div>
    </SitePageShell>
  );
}

/** Validates and normalizes link/image URLs, rejecting unsafe schemes. */
export function sanitizeMarkdownHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../")
  ) {
    return trimmed.startsWith("//") ? null : trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    return ALLOWED_URL_PROTOCOLS.has(parsed.protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

function TableOfContents({ items }: { items: ReadonlyArray<MarkdownTocItem> }) {
  return (
    <aside className="ts-doc__aside">
      <nav className="ts-card ts-doc__toc" aria-label="On this page">
        <span className="ts-kicker ts-doc__toc-title">On this page</span>
        <ol className="ts-doc__toc-list">
          {items.map((item) => (
            <li key={item.id}>
              <a className="ts-doc__toc-link" href={`#${item.id}`}>
                {item.text}
              </a>
            </li>
          ))}
        </ol>
      </nav>
    </aside>
  );
}

function MarkedTokens({
  tokens,
  headingIds,
  shiftHeadings,
}: {
  tokens: ReadonlyArray<Token>;
  headingIds: ReadonlyMap<Tokens.Heading, string>;
  shiftHeadings: boolean;
}) {
  return (
    <>
      {tokens.map((token, index) => (
        <Fragment key={`${token.type}-${index}`}>
          {renderToken(token, headingIds, shiftHeadings)}
        </Fragment>
      ))}
    </>
  );
}

function renderToken(
  rawToken: Token,
  headingIds: ReadonlyMap<Tokens.Heading, string>,
  shiftHeadings: boolean,
): ReactNode {
  if (!isMarkedToken(rawToken)) {
    return null;
  }

  const token = rawToken;
  switch (token.type) {
    case "heading": {
      const id = headingIds.get(token) ?? slugifyHeading(token.text);
      const plainText = extractTokenText(token.tokens).trim() || token.text;
      const level = resolveHeadingLevel(token.depth, shiftHeadings);
      const content = (
        <>
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
          <a
            className="ts-md__anchor"
            href={`#${id}`}
            aria-label={`Link to ${plainText}`}
          >
            #
          </a>
        </>
      );
      return renderHeadingTag(level, id, content);
    }

    case "paragraph":
      return (
        <p className="ts-md__p">
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </p>
      );

    case "code": {
      const language = token.lang?.trim() || null;
      return (
        <div className="ts-md__codeblock">
          {language !== null ? (
            <span className="ts-md__code-lang">{language}</span>
          ) : null}
          <pre className="ts-md__pre">
            <code>{token.text}</code>
          </pre>
        </div>
      );
    }

    case "blockquote":
      return (
        <blockquote className="ts-md__blockquote">
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </blockquote>
      );

    case "list": {
      const items = token.items.map((item, idx) => (
        <li key={`item-${idx}`} className="ts-md__li">
          {item.task ? (
            <input
              type="checkbox"
              checked={Boolean(item.checked)}
              disabled
              readOnly
              className="ts-md__checkbox"
            />
          ) : null}
          <MarkedTokens
            tokens={item.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </li>
      ));

      if (token.ordered) {
        const start =
          typeof token.start === "number" && token.start !== 1
            ? token.start
            : undefined;
        return (
          <ol className="ts-md__list ts-md__list--ordered" start={start}>
            {items}
          </ol>
        );
      }
      return <ul className="ts-md__list ts-md__list--unordered">{items}</ul>;
    }

    case "table":
      return (
        <div className="ts-md__table-wrap">
          <table className="ts-md__table">
            <thead>
              <tr>
                {token.header.map((cell, colIdx) => (
                  <th
                    key={`th-${colIdx}`}
                    style={columnAlignmentStyle(token.align[colIdx] ?? null)}
                  >
                    <MarkedTokens
                      tokens={cell.tokens}
                      headingIds={headingIds}
                      shiftHeadings={shiftHeadings}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {token.rows.map((row, rowIdx) => (
                <tr key={`tr-${rowIdx}`}>
                  {row.map((cell, colIdx) => (
                    <td
                      key={`td-${rowIdx}-${colIdx}`}
                      style={columnAlignmentStyle(token.align[colIdx] ?? null)}
                    >
                      <MarkedTokens
                        tokens={cell.tokens}
                        headingIds={headingIds}
                        shiftHeadings={shiftHeadings}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case "hr":
      return <hr className="ts-md__hr" />;

    case "strong":
      return (
        <strong>
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </strong>
      );

    case "em":
      return (
        <em>
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </em>
      );

    case "del":
      return (
        <del>
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        </del>
      );

    case "codespan":
      return <code className="ts-md__inline-code">{token.text}</code>;

    case "link": {
      const safeHref = sanitizeMarkdownHref(token.href);
      const children = (
        <MarkedTokens
          tokens={token.tokens}
          headingIds={headingIds}
          shiftHeadings={shiftHeadings}
        />
      );
      if (safeHref === null) {
        return children;
      }
      const external = isExternalHref(safeHref);
      return (
        <a
          className="ts-md__link"
          href={safeHref}
          title={token.title ?? undefined}
          target={external ? "_blank" : undefined}
          rel={external ? "noreferrer" : undefined}
        >
          {children}
        </a>
      );
    }

    case "image": {
      const safeSrc = sanitizeMarkdownHref(token.href);
      if (safeSrc === null) {
        return token.text;
      }
      return (
        <img
          className="ts-md__img"
          src={safeSrc}
          alt={token.text}
          title={token.title ?? undefined}
        />
      );
    }

    case "br":
      return <br />;

    case "escape":
      return token.text;

    case "text":
      if (token.tokens !== undefined && token.tokens.length > 0) {
        return (
          <MarkedTokens
            tokens={token.tokens}
            headingIds={headingIds}
            shiftHeadings={shiftHeadings}
          />
        );
      }
      return token.text;

    case "space":
    case "def":
    case "html":
    case "checkbox":
    case "list_item":
      return null;

    default:
      return assertNever(token);
  }
}

function prepareMarkdown(source: string): PreparedMarkdown {
  const tokens = marked.lexer(source, { gfm: true });
  const slugCounts = new Map<string, number>();
  const headingIds = new Map<Tokens.Heading, string>();
  const topHeadings: Array<MarkdownTocItem> = [];
  let hasH1 = false;

  const collectHeadings = (
    list: ReadonlyArray<Token>,
    isTopLevel: boolean,
  ): void => {
    for (const token of list) {
      if (!isMarkedToken(token)) {
        continue;
      }
      if (token.type === "heading") {
        const plainText = extractTokenText(token.tokens).trim() || token.text;
        const baseSlug = slugifyHeading(plainText);
        const seen = slugCounts.get(baseSlug) ?? 0;
        slugCounts.set(baseSlug, seen + 1);
        const id = seen === 0 ? baseSlug : `${baseSlug}-${seen + 1}`;
        headingIds.set(token, id);

        if (isTopLevel) {
          if (token.depth === 1) {
            hasH1 = true;
          }
          topHeadings.push({ id, text: plainText, depth: token.depth });
        }
      } else if (token.type === "blockquote") {
        collectHeadings(token.tokens, false);
      } else if (token.type === "list") {
        for (const item of token.items) {
          collectHeadings(item.tokens, false);
        }
      }
    }
  };

  collectHeadings(tokens, true);

  const h2Headings = topHeadings.filter((item) => item.depth === 2);
  const toc =
    h2Headings.length > 0
      ? h2Headings
      : topHeadings.filter((item) => item.depth === 1);

  return {
    tokens,
    headingIds,
    toc,
    hasH1,
  };
}

function extractTokenText(tokens: ReadonlyArray<Token>): string {
  let result = "";
  for (const token of tokens) {
    if (!isMarkedToken(token)) {
      continue;
    }
    switch (token.type) {
      case "text":
      case "codespan":
      case "escape":
        result += token.text;
        break;
      case "strong":
      case "em":
      case "del":
      case "link":
        result += extractTokenText(token.tokens);
        break;
      case "br":
        result += " ";
        break;
      case "blockquote":
      case "checkbox":
      case "code":
      case "def":
      case "heading":
      case "hr":
      case "html":
      case "image":
      case "list":
      case "list_item":
      case "paragraph":
      case "space":
      case "table":
        break;
      default:
        assertNever(token);
    }
  }
  return result;
}

function isMarkedToken(token: Token): token is MarkedToken {
  switch (token.type) {
    case "blockquote":
    case "br":
    case "checkbox":
    case "code":
    case "codespan":
    case "def":
    case "del":
    case "em":
    case "escape":
    case "heading":
    case "hr":
    case "html":
    case "image":
    case "link":
    case "list":
    case "list_item":
    case "paragraph":
    case "space":
    case "strong":
    case "table":
    case "text":
      return true;
    default:
      return false;
  }
}

function slugifyHeading(text: string): string {
  return (
    text
      .toLowerCase()
      .replaceAll(/[^a-z0-9\s-]/g, "")
      .trim()
      .replaceAll(/\s+/g, "-")
      .replaceAll(/-+/g, "-") || "section"
  );
}

function isExternalHref(href: string): boolean {
  return href.startsWith("http://") || href.startsWith("https://");
}

function resolveHeadingLevel(
  depth: number,
  shiftHeadings: boolean,
): 2 | 3 | 4 | 5 | 6 {
  const shifted = shiftHeadings ? Math.min(6, depth + 1) : Math.max(2, depth);
  switch (shifted) {
    case 2:
      return 2;
    case 3:
      return 3;
    case 4:
      return 4;
    case 5:
      return 5;
    default:
      return 6;
  }
}

function renderHeadingTag(
  level: 2 | 3 | 4 | 5 | 6,
  id: string,
  children: ReactNode,
): ReactNode {
  const className = `ts-md__h ts-md__h${level}`;
  switch (level) {
    case 2:
      return (
        <h2 id={id} className={className}>
          {children}
        </h2>
      );
    case 3:
      return (
        <h3 id={id} className={className}>
          {children}
        </h3>
      );
    case 4:
      return (
        <h4 id={id} className={className}>
          {children}
        </h4>
      );
    case 5:
      return (
        <h5 id={id} className={className}>
          {children}
        </h5>
      );
    case 6:
      return (
        <h6 id={id} className={className}>
          {children}
        </h6>
      );
    default:
      return assertNever(level);
  }
}

function columnAlignmentStyle(
  align: "center" | "left" | "right" | null,
): { textAlign: "left" | "center" | "right" } | undefined {
  switch (align) {
    case "left":
    case "center":
    case "right":
      return { textAlign: align };
    case null:
      return undefined;
    default:
      return assertNever(align);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
