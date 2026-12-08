import { useMemo, useState } from "react";
import type {
  DependencyRelation,
  LicensePackageEntry,
  LicensesDocument,
  LicenseScope,
  LicenseTextMap,
} from "../licenses/types";

const MAX_LICENSE_PILLS = 7;

type ScopeFilter = "all" | LicenseScope;
type RelationFilter = "all" | "direct";

export interface LicensesPageViewProps {
  document: LicensesDocument;
}

interface LicenseCount {
  license: string;
  count: number;
}

export function LicensesPageView({ document: doc }: LicensesPageViewProps) {
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [relationFilter, setRelationFilter] = useState<RelationFilter>("all");
  const [licenseFilter, setLicenseFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const allPackages = useMemo(
    () => [...doc.client.packages, ...doc.server.packages],
    [doc.client.packages, doc.server.packages],
  );

  const uniqueLicenseCounts = useMemo(
    () => computeLicenseCounts(allPackages),
    [allPackages],
  );

  const scopePackages = useMemo(() => {
    switch (scopeFilter) {
      case "all":
        return allPackages;
      case "client":
        return doc.client.packages;
      case "server":
        return doc.server.packages;
      default:
        return assertNever(scopeFilter);
    }
  }, [scopeFilter, allPackages, doc.client.packages, doc.server.packages]);

  const topLicenses = useMemo(
    () => computeLicenseCounts(scopePackages).slice(0, MAX_LICENSE_PILLS),
    [scopePackages],
  );

  const activeLicenseFilter =
    licenseFilter === "all" ||
    topLicenses.some((item) => item.license === licenseFilter)
      ? licenseFilter
      : "all";

  const filteredClient = useMemo(
    () =>
      filterPackages(
        doc.client.packages,
        searchQuery,
        relationFilter,
        activeLicenseFilter,
      ),
    [doc.client.packages, searchQuery, relationFilter, activeLicenseFilter],
  );

  const filteredServer = useMemo(
    () =>
      filterPackages(
        doc.server.packages,
        searchQuery,
        relationFilter,
        activeLicenseFilter,
      ),
    [doc.server.packages, searchQuery, relationFilter, activeLicenseFilter],
  );

  const clientDirectCount = useMemo(
    () => countDirectOrBundled(doc.client.packages),
    [doc.client.packages],
  );

  const serverDirectCount = useMemo(
    () => countDirectOrBundled(doc.server.packages),
    [doc.server.packages],
  );

  const showClient = scopeFilter === "all" || scopeFilter === "client";
  const showServer = scopeFilter === "all" || scopeFilter === "server";
  const projectLicenseText = doc.licenseTexts[doc.project.licenseTextId] ?? "";

  return (
    <div className="ts-root ts-lic">
      <div className="ts-lic__inner">
        <header className="ts-lic__head">
          <a className="ts-logo" href="/" aria-label="tShop home">
            t
          </a>
          <div className="ts-lic__head-copy">
            <h1 className="ts-lic__title">tShop open-source licenses</h1>
            <p className="ts-lic__sub">
              Third-party software, SDKs, and fonts bundled in the tShop client
              and server, generated statically from project lockfiles.
            </p>
          </div>
          <nav className="ts-lic__nav" aria-label="Site links">
            <a className="ts-lic__action-link" href="/">
              Home
            </a>
            <a className="ts-lic__action-link" href="/stats">
              Public stats
            </a>
            <a
              className="ts-lic__action-link"
              href={doc.project.repositoryUrl}
              rel="noreferrer"
              target="_blank"
            >
              Source code ↗
            </a>
          </nav>
        </header>

        <section className="ts-lic__totals" aria-label="License overview">
          <button
            type="button"
            className={`ts-card ts-lic__total ts-lic__total--btn ts-lic__total--client${
              scopeFilter === "client" ? " is-selected" : ""
            }`}
            onClick={() =>
              setScopeFilter((prev) => (prev === "client" ? "all" : "client"))
            }
          >
            <h3>
              <span
                className="ts-lic__dot ts-lic__dot--client"
                aria-hidden="true"
              />
              Client
            </h3>
            <p className="ts-lic__total-num">
              {doc.client.packages.length.toLocaleString("en-US")}
            </p>
            <p className="ts-lic__total-note">
              Flutter app · {clientDirectCount} direct, SDK &amp; font
            </p>
          </button>

          <button
            type="button"
            className={`ts-card ts-lic__total ts-lic__total--btn ts-lic__total--server${
              scopeFilter === "server" ? " is-selected" : ""
            }`}
            onClick={() =>
              setScopeFilter((prev) => (prev === "server" ? "all" : "server"))
            }
          >
            <h3>
              <span
                className="ts-lic__dot ts-lic__dot--server"
                aria-hidden="true"
              />
              Server
            </h3>
            <p className="ts-lic__total-num">
              {doc.server.packages.length.toLocaleString("en-US")}
            </p>
            <p className="ts-lic__total-note">
              Cloudflare Worker &amp; web · {serverDirectCount} direct
            </p>
          </button>

          <article className="ts-card ts-lic__total">
            <h3>Unique licenses</h3>
            <p className="ts-lic__total-num">
              {uniqueLicenseCounts.length.toLocaleString("en-US")}
            </p>
            <p className="ts-lic__total-note">
              {uniqueLicenseCounts
                .slice(0, 3)
                .map((item) => item.license)
                .join(", ")}
            </p>
          </article>

          <article className="ts-card ts-lic__total">
            <h3>tShop license</h3>
            <p className="ts-lic__total-num ts-lic__total-num--sm">
              {doc.project.license}
            </p>
            <p className="ts-lic__total-note">
              v{doc.project.version} · GNU AGPL v3.0
            </p>
          </article>
        </section>

        <section
          className="ts-card ts-lic__controls-card"
          aria-label="Filter open-source packages"
        >
          <div className="ts-lic__controls-row">
            <div className="ts-pills" role="group" aria-label="Component scope">
              <button
                type="button"
                className={`ts-pill${scopeFilter === "all" ? " is-active" : ""}`}
                onClick={() => setScopeFilter("all")}
              >
                All ({allPackages.length})
              </button>
              <button
                type="button"
                className={`ts-pill${scopeFilter === "client" ? " is-active" : ""}`}
                onClick={() => setScopeFilter("client")}
              >
                Client ({doc.client.packages.length})
              </button>
              <button
                type="button"
                className={`ts-pill${scopeFilter === "server" ? " is-active" : ""}`}
                onClick={() => setScopeFilter("server")}
              >
                Server ({doc.server.packages.length})
              </button>
            </div>

            <div
              className="ts-pills"
              role="group"
              aria-label="Dependency depth"
            >
              <button
                type="button"
                className={`ts-pill${relationFilter === "all" ? " is-active" : ""}`}
                onClick={() => setRelationFilter("all")}
              >
                All deps
              </button>
              <button
                type="button"
                className={`ts-pill${relationFilter === "direct" ? " is-active" : ""}`}
                onClick={() => setRelationFilter("direct")}
              >
                Direct &amp; bundled
              </button>
            </div>

            <label className="ts-sr-only" htmlFor="ts-licenses-search">
              Filter packages
            </label>
            <input
              id="ts-licenses-search"
              type="search"
              className="ts-lic__search"
              placeholder="Filter packages, licenses, or descriptions…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>

          {topLicenses.length > 0 ? (
            <div
              className="ts-pills"
              role="group"
              aria-label="Filter by SPDX license"
            >
              <button
                type="button"
                className={`ts-pill${activeLicenseFilter === "all" ? " is-active" : ""}`}
                onClick={() => setLicenseFilter("all")}
              >
                All licenses
              </button>
              {topLicenses.map((item) => (
                <button
                  key={item.license}
                  type="button"
                  className={`ts-pill${
                    activeLicenseFilter === item.license ? " is-active" : ""
                  }`}
                  onClick={() => setLicenseFilter(item.license)}
                >
                  {item.license} ({item.count})
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {showClient ? (
          <LicenseSectionCard
            id="client"
            title="Client"
            subtitle="Flutter Android and web demo app dependencies (pub.dev packages, Flutter SDK, and bundled M PLUS Rounded 1c font)."
            accent="client"
            totalCount={doc.client.packages.length}
            packages={filteredClient}
            licenseTexts={doc.licenseTexts}
          />
        ) : null}

        {showServer ? (
          <LicenseSectionCard
            id="server"
            title="Server"
            subtitle="Cloudflare Worker backend and web storefront runtime dependencies from server/package.json."
            accent="server"
            totalCount={doc.server.packages.length}
            packages={filteredServer}
            licenseTexts={doc.licenseTexts}
          />
        ) : null}

        <ProjectLicenseCard
          name={doc.project.name}
          version={doc.project.version}
          license={doc.project.license}
          repositoryUrl={doc.project.repositoryUrl}
          licenseText={projectLicenseText}
        />
      </div>
    </div>
  );
}

function LicenseSectionCard({
  id,
  title,
  subtitle,
  accent,
  totalCount,
  packages,
  licenseTexts,
}: {
  id: string;
  title: string;
  subtitle: string;
  accent: LicenseScope;
  totalCount: number;
  packages: ReadonlyArray<LicensePackageEntry>;
  licenseTexts: LicenseTextMap;
}) {
  const countLabel =
    packages.length === totalCount
      ? `${totalCount}`
      : `${packages.length} / ${totalCount}`;

  return (
    <section
      className="ts-card"
      id={id}
      aria-label={`${title} open-source licenses`}
    >
      <div className="ts-lic__section-head">
        <div>
          <h2 className="ts-lic__section-title">
            <span
              className={`ts-lic__dot ts-lic__dot--${accent}`}
              aria-hidden="true"
            />
            {title}
            <span className="ts-lic__count-pill">{countLabel}</span>
          </h2>
          <p className="ts-lic__sub">{subtitle}</p>
        </div>
      </div>

      {packages.length === 0 ? (
        <p className="ts-lic__empty">
          No matching packages in {title.toLowerCase()}.
        </p>
      ) : (
        <div className="ts-lic__list">
          {packages.map((pkg) => (
            <LicenseRow
              key={`${pkg.ecosystem}:${pkg.name}@${pkg.version}`}
              entry={pkg}
              licenseText={
                pkg.licenseTextId !== null
                  ? (licenseTexts[pkg.licenseTextId] ?? null)
                  : null
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

function LicenseRow({
  entry,
  licenseText,
}: {
  entry: LicensePackageEntry;
  licenseText: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const relationBadge = formatRelationBadge(entry.relation);

  return (
    <div className="ts-lic__item">
      <button
        type="button"
        className="ts-lic__summary"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <div className="ts-lic__summary-main">
          <div className="ts-lic__pkg-line">
            <span className="ts-lic__pkg-name">{entry.name}</span>
            <span className="ts-lic__pkg-version">v{entry.version}</span>
            {relationBadge !== null ? (
              <span
                className={`ts-lic__badge ts-lic__badge--${entry.relation}`}
              >
                {relationBadge}
              </span>
            ) : null}
          </div>
          {entry.description !== null ? (
            <p className="ts-lic__pkg-desc">{entry.description}</p>
          ) : null}
        </div>

        <div className="ts-lic__summary-right">
          <span className="ts-lic__badge">{entry.license}</span>
          <span
            className={`ts-lic__chevron${isOpen ? " is-open" : ""}`}
            aria-hidden="true"
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <path
                d="M2.5 4.25L6 7.75L9.5 4.25"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </div>
      </button>

      {isOpen ? (
        <div className="ts-lic__body">
          <div className="ts-lic__meta-bar">
            <span className="ts-mono">
              {entry.ecosystem} · {entry.name}@{entry.version} · {entry.license}
            </span>
            {entry.url !== null ? (
              <a
                className="ts-lic__ext-link"
                href={entry.url}
                rel="noreferrer"
                target="_blank"
              >
                {entry.url} ↗
              </a>
            ) : null}
          </div>

          {licenseText !== null ? (
            <pre className="ts-lic__pre">{licenseText}</pre>
          ) : (
            <p className="ts-lic__no-text">
              Upstream package declares <strong>{entry.license}</strong> in its
              manifest without bundling a standalone LICENSE file.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ProjectLicenseCard({
  name,
  version,
  license,
  repositoryUrl,
  licenseText,
}: {
  name: string;
  version: string;
  license: string;
  repositoryUrl: string;
  licenseText: string;
}) {
  return (
    <section className="ts-card" id="tshop" aria-label="tShop project license">
      <h3>About {name}</h3>
      <p className="ts-lic__sub">
        {name} v{version} is free software licensed under{" "}
        <strong>{license}</strong> (GNU Affero General Public License v3.0).
        Source code is available at{" "}
        <a
          className="ts-lic__ext-link"
          href={repositoryUrl}
          rel="noreferrer"
          target="_blank"
        >
          {repositoryUrl}
        </a>
        .
      </p>
      <details className="ts-lic__project-details">
        <summary className="ts-lic__project-summary">
          View full {name} COPYING license text
        </summary>
        <pre className="ts-lic__pre">{licenseText}</pre>
      </details>
    </section>
  );
}

function filterPackages(
  packages: ReadonlyArray<LicensePackageEntry>,
  searchQuery: string,
  relationFilter: RelationFilter,
  licenseFilter: string,
): ReadonlyArray<LicensePackageEntry> {
  const query = searchQuery.trim().toLowerCase();
  return packages.filter((pkg) => {
    if (relationFilter === "direct" && pkg.relation === "transitive") {
      return false;
    }
    if (licenseFilter !== "all" && pkg.license !== licenseFilter) {
      return false;
    }
    if (query.length === 0) {
      return true;
    }
    return (
      pkg.name.toLowerCase().includes(query) ||
      pkg.license.toLowerCase().includes(query) ||
      (pkg.description !== null &&
        pkg.description.toLowerCase().includes(query))
    );
  });
}

function computeLicenseCounts(
  packages: ReadonlyArray<LicensePackageEntry>,
): ReadonlyArray<LicenseCount> {
  const counts = new Map<string, number>();
  for (const pkg of packages) {
    counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([license, count]) => ({ license, count }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license));
}

function countDirectOrBundled(
  packages: ReadonlyArray<LicensePackageEntry>,
): number {
  return packages.filter((pkg) => pkg.relation !== "transitive").length;
}

function formatRelationBadge(relation: DependencyRelation): string | null {
  switch (relation) {
    case "direct":
      return "Direct";
    case "sdk":
      return "SDK";
    case "asset":
      return "Font";
    case "transitive":
      return null;
    default:
      return assertNever(relation);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
