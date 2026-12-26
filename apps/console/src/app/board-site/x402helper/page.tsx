import type { Metadata } from "next";
import Link from "next/link";
import {
  ORIGIN_UNVERIFIED,
  X402HELPER_APPS,
  formatRouteMethod,
  formatRoutePrice,
  prefixesByRouteCount,
  searchX402helperRoutes,
} from "@/lib/x402helper-apps";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { ROUTE_LEADERBOARD } from "@/lib/route-leaderboard";
import { routesForHostHref } from "@/lib/route-index";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/x402helper")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const count = (value: number) => value.toLocaleString("en-US");
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const asString = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? "") : (value ?? ""));
const suffixLabel = (suffix: string) => (suffix === "" ? "(root)" : suffix);

function helperHref(params: {
  prefix?: string;
  path?: string;
  page?: number;
  duplicates?: boolean;
}): string {
  const query = new URLSearchParams();
  if (params.prefix) query.set("prefix", params.prefix);
  if (params.path) query.set("path", params.path);
  if (params.page && params.page > 1) query.set("page", String(params.page));
  if (params.duplicates) query.set("duplicates", "1");
  const text = query.toString();
  return text ? `/x402helper?${text}` : "/x402helper";
}

/**
 * `/x402helper` — the manifest's 36,082 app-prefixed routes under 1,949 app prefixes.
 *
 * The manifest is app-scoped, not host-scoped: its only `servers` are the proxy's (nginx402.com,
 * x402helper.xyz) and it carries no per-app host or baseUrl. Every route therefore reads
 * `origin unverified`; a prefix is an app, never a domain, and no prefix is counted as a host in the
 * census or the listing. Two prefixes with the same path suffix set are flagged as a duplicate route
 * set rather than counted as distinct sellers.
 */
export default async function X402helperAppsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const prefix = asString(params.prefix);
  const path = asString(params.path);
  const pageNumber = Number.parseInt(asString(params.page), 10);
  const showAllDuplicates = asString(params.duplicates) === "1";
  const result = searchX402helperRoutes({
    prefix,
    path,
    page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
    pageSize: 25,
  });
  const { source, totals } = X402HELPER_APPS;
  const topPrefixes = prefixesByRouteCount(10);
  const duplicateSets = showAllDuplicates
    ? X402HELPER_APPS.duplicateSets
    : X402HELPER_APPS.duplicateSets.slice(0, 12);
  const firstRow = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const lastRow = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + result.rows.length;

  return (
    <main className="board bs-page bs-x402helper-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the board</Link>
        </p>
        <p className="bs-eyebrow" data-x402helper-route-index>
          Published routes in the tools atlas:{" "}
          <strong>
            {(ROUTE_LEADERBOARD.hosts.find((entry) => entry.host === "x402helper.xyz")?.routeCount ?? 0).toLocaleString("en-US")}
          </strong>{" "}
          (atlas {ROUTE_LEADERBOARD.source.capturedOn}) ·{" "}
          <Link href={routesForHostHref("x402helper.xyz")}>browse every published route</Link>{" "}
          <span className="muted">— a published route is not a live route and not a settled payment</span>
        </p>
        <h1>x402helper app prefixes</h1>
        <p>
          x402helper&apos;s manifest is <strong>app-scoped, not host-scoped</strong>:{" "}
          <strong>{count(totals.prefixedRoutes)}</strong> app-prefixed routes sit under{" "}
          <strong>{count(totals.appPrefixes)}</strong> app prefixes (<code>/&lt;prefix&gt;/…</code>) plus{" "}
          {count(totals.plainRoutes)} plain routes — manifest <code>generatedAt</code>{" "}
          <strong className="bs-nowrap">{source.generatedAt}</strong>.
        </p>
      </header>

      <p className="bs-callout" data-x402helper-scope>
        <strong>App-scoped, never host-scoped.</strong> The manifest names only the proxy&apos;s servers (
        {source.servers.join(", ")}) and carries <strong>no per-app host</strong> or baseUrl. A prefix is an app, not a
        domain: every app-prefixed route&apos;s origin reads <strong>{ORIGIN_UNVERIFIED}</strong>. No x402helper prefix
        is counted as a host in the census or the listing, and two prefixes with the same route set are flagged as
        duplicates, not counted as distinct sellers. A published route is a manifest entry, not a live check or a
        settled transfer.
      </p>

      <section className="bs-section" aria-labelledby="x402helper-counts">
        <h2 id="x402helper-counts">What the manifest carries</h2>
        <dl className="bs-kv bs-x402helper-kv">
          <div>
            <dt>Manifest generated at</dt>
            <dd data-x402helper-generated-at>{source.generatedAt}</dd>
          </div>
          <div>
            <dt>Resources</dt>
            <dd>
              {count(totals.resources)} = {count(totals.prefixedRoutes)} app-prefixed routes +{" "}
              {count(totals.plainRoutes)} plain routes
            </dd>
          </div>
          <div>
            <dt>App prefixes</dt>
            <dd>
              {count(totals.appPrefixes)} prefixes (all <code>/&lt;prefix&gt;/&lt;path&gt;</code>, never hosts);{" "}
              {count(totals.singleRoutePrefixes)} have one route; {count(totals.top10Routes)} routes ({percent(totals.top10Share)}) in
              the top 10, {count(totals.top100Routes)} ({percent(totals.top100Share)}) in the top 100.
            </dd>
          </div>
          <div>
            <dt>Route sets</dt>
            <dd>
              {count(totals.distinctRouteSets)} distinct route sets; {count(totals.sharedRouteSets)} sets are shared by{" "}
              {count(totals.duplicatePrefixes)} prefixes ({percent(totals.duplicatePrefixShare)}) and are flagged as
              duplicates.
            </dd>
          </div>
          <div>
            <dt>Proxy servers named</dt>
            <dd>{source.servers.join(", ")}</dd>
          </div>
          <div>
            <dt>Per-app host</dt>
            <dd>none stated in the manifest — every app route is {ORIGIN_UNVERIFIED}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              <code>{source.url}</code> · {count(source.bytes)} bytes · sha256{" "}
              <code>{source.sha256.slice(0, 16)}…</code>
            </dd>
          </div>
        </dl>
      </section>

      <section className="bs-section" aria-labelledby="x402helper-duplicates">
        <div className="bs-x402helper-section-head">
          <h2 id="x402helper-duplicates">Duplicate route sets</h2>
          <span className="bs-x402helper-section-sub">
            {showAllDuplicates ? (
              <Link href={helperHref({ prefix, path })}>← show the largest 12 only</Link>
            ) : (
              <Link href={helperHref({ prefix, path, duplicates: true })}>
                show all {count(totals.sharedRouteSets)} duplicate sets →
              </Link>
            )}
          </span>
        </div>
        <p className="bs-prose">
          A duplicate route set is two or more prefixes whose path suffix sets are identical — same routes, not a
          separate seller. They are flagged here and in the prefix rows; the manifest&apos;s price and method are not
          part of this comparison.
        </p>
        <ul className="bs-x402helper-dups" data-x402helper-duplicates>
          {duplicateSets.map((set) => (
            <li className="bs-x402helper-dup" key={set.routeSetId} data-x402helper-duplicate-set>
              <div className="bs-x402helper-dup-head">
                <span className="bs-x402helper-badge bs-x402helper-badge-dup">duplicate route set</span>
                <span className="bs-x402helper-dup-count">
                  {count(set.prefixCount)} prefix{set.prefixCount === 1 ? "" : "es"} share{" "}
                  {count(set.routeCount)} route{set.routeCount === 1 ? "" : "s"}
                </span>
                <code className="bs-x402helper-setid">{set.routeSetId}</code>
              </div>
              <p className="bs-x402helper-dup-prefixes">
                <span className="bs-x402helper-label">prefixes:</span>{" "}
                <span className="bs-x402helper-prefix-chips">
                  {set.prefixes.map((member) => (
                    <Link className="bs-x402helper-prefix-chip" key={member} href={helperHref({ prefix: member })}>
                      {member}
                    </Link>
                  ))}
                </span>
              </p>
              <p className="bs-x402helper-dup-routes">
                <span className="bs-x402helper-label">route set:</span>{" "}
                <code>{set.routeSuffixes.slice(0, 6).map(suffixLabel).join(", ")}</code>
                {set.routeSuffixes.length > 6 ? (
                  <span> · … {count(set.routeSuffixes.length - 6)} more</span>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="x402helper-top-prefixes">
        <h2 id="x402helper-top-prefixes">Largest app prefixes</h2>
        <ul className="bs-x402helper-prefixes">
          {topPrefixes.map((entry) => (
            <li key={entry.prefix} className="bs-x402helper-prefix-row">
              <Link className="bs-x402helper-prefix-link" href={helperHref({ prefix: entry.prefix })}>
                app prefix <code>{entry.prefix}</code>
              </Link>
              <span className="bs-x402helper-prefix-count">
                {count(entry.routeCount)} route{entry.routeCount === 1 ? "" : "s"}
              </span>
              {entry.duplicate ? (
                <span className="bs-x402helper-badge bs-x402helper-badge-dup">
                  duplicate · {entry.duplicateGroupSize} prefixes
                </span>
              ) : (
                <span className="bs-x402helper-prefix-meta">route set {entry.routeSetId}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="x402helper-routes">
        <div className="bs-x402helper-section-head">
          <h2 id="x402helper-routes">App-scoped routes</h2>
          <span className="bs-x402helper-section-sub">
            manifest generatedAt <span className="bs-nowrap">{source.generatedAt}</span> · every row is {ORIGIN_UNVERIFIED}
          </span>
        </div>
        <form className="bs-x402helper-form" method="get" action="/x402helper">
          <label className="bs-x402helper-field">
            <span>App prefix</span>
            <input
              type="search"
              name="prefix"
              defaultValue={prefix}
              placeholder="c8715d or a partial prefix"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="bs-x402helper-field">
            <span>Route path</span>
            <input
              type="search"
              name="path"
              defaultValue={path}
              placeholder="/c8715d/scan or a partial path"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {showAllDuplicates ? <input type="hidden" name="duplicates" value="1" /> : null}
          <button className="bs-submit" type="submit">
            Search routes
          </button>
        </form>

        <p className="bs-x402helper-status" role="status" data-x402helper-route-total={result.total}>
          Showing {count(firstRow)}–{count(lastRow)} of <strong>{count(result.total)}</strong> matching route
          {result.total === 1 ? "" : "s"} of {count(totals.prefixedRoutes)} app-prefixed routes — manifest{" "}
          <code>generatedAt</code> <span className="bs-nowrap">{source.generatedAt}</span>
        </p>

        {result.total === 0 ? (
          <p className="bs-callout bs-x402helper-empty">
            No app-prefixed route matches those filters. Clear a filter or widen the prefix/path to see more of the{" "}
            {count(totals.prefixedRoutes)} routes.
          </p>
        ) : (
          <>
            <ul className="bs-x402helper-routes" data-x402helper-routes>
              {result.rows.map((row) => (
                <li
                  className="bs-x402helper-route"
                  key={`${row.prefix}:${row.suffix}:${row.method ?? ""}`}
                  data-x402helper-route
                >
                  <div className="bs-x402helper-route-line">
                    <Link className="bs-x402helper-prefix-link" href={helperHref({ prefix: row.prefix })}>
                      app prefix <code>{row.prefix}</code>
                    </Link>
                    {row.duplicate ? (
                      <span className="bs-x402helper-badge bs-x402helper-badge-dup">
                        duplicate prefix · {row.duplicateGroupSize} share this route set
                      </span>
                    ) : null}
                    <span className="bs-x402helper-method">{formatRouteMethod(row.method)}</span>
                    <code className="bs-x402helper-path">{row.path}</code>
                    <span className="bs-x402helper-price">{formatRoutePrice(row.priceUsd)}</span>
                  </div>
                  <p className="bs-x402helper-route-meta">
                    <span>
                      source <code>{row.source}</code>
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="bs-x402helper-origin" data-origin-status>
                      {row.originStatus}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>route set {row.routeSetId}</span>
                  </p>
                </li>
              ))}
            </ul>

            <nav className="bs-x402helper-pager" aria-label="Route result pages">
              {result.page > 1 ? (
                <Link
                  className="bs-x402helper-page-link"
                  href={helperHref({ prefix, path, page: result.page - 1, duplicates: showAllDuplicates })}
                >
                  ← Previous
                </Link>
              ) : (
                <span className="bs-x402helper-page-link bs-x402helper-page-disabled">← Previous</span>
              )}
              <span className="bs-x402helper-page-count">
                Page {count(result.page)} of {count(result.totalPages)}
              </span>
              {result.page < result.totalPages ? (
                <Link
                  className="bs-x402helper-page-link"
                  href={helperHref({ prefix, path, page: result.page + 1, duplicates: showAllDuplicates })}
                >
                  Next →
                </Link>
              ) : (
                <span className="bs-x402helper-page-link bs-x402helper-page-disabled">Next →</span>
              )}
            </nav>
          </>
        )}
      </section>

      <section className="bs-section" aria-labelledby="x402helper-plain">
        <h2 id="x402helper-plain">Plain (unprefixed) routes</h2>
        <p className="bs-prose">
          The {count(totals.plainRoutes)} routes outside the <code>/&lt;prefix&gt;/…</code> namespace are the proxy&apos;s
          own core routes, not app prefixes.
        </p>
        <ul className="bs-x402helper-routes" data-x402helper-plain-routes>
          {X402HELPER_APPS.plainRoutes.map((route) => (
            <li className="bs-x402helper-route" key={`${route.path}:${route.method ?? ""}`}>
              <div className="bs-x402helper-route-line">
                <span className="bs-x402helper-method">{formatRouteMethod(route.method)}</span>
                <code className="bs-x402helper-path">{route.path}</code>
                <span className="bs-x402helper-price">{formatRoutePrice(route.priceUsd)}</span>
              </div>
              <p className="bs-x402helper-route-meta">
                <span>
                  source <code>{route.source}</code>
                </span>
                <span aria-hidden="true"> · </span>
                <span className="bs-x402helper-origin">{route.originStatus}</span>
              </p>
            </li>
          ))}
        </ul>
      </section>

      <p className="bs-prose bs-x402helper-source-note">
        Source snapshot: <code>{source.url}</code> ({count(source.bytes)} bytes, sha256{" "}
        <code>{source.sha256}</code>, manifest generatedAt <strong>{source.generatedAt}</strong>). A published route is a
        manifest entry, not a live check or a settled transfer; the origin host is unverified because the manifest states
        none. The census and the listing count the two proxy server hosts only, never these {count(totals.appPrefixes)} app
        prefixes.
      </p>
    </main>
  );
}
