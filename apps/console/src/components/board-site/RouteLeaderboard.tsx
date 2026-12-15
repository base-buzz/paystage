import Link from "next/link";
import type { ReactNode } from "react";
import {
  ROUTE_LEADERBOARD,
  SIZE_HINT_MEANING,
  advertisedPriceLabel,
  countLabel,
  flagReason,
  hostMedianLabel,
  leaderboardView,
  malformedGroups,
  routesHref,
  sizeHintLabel,
  sortRoutes,
  type LeaderboardRoute,
  type RouteLeaderboardSnapshot,
  type RouteSort,
} from "@/lib/route-leaderboard";

const CLEAN_LIMIT = 100;
const FLAGGED_LIMIT = 100;

function routeKey(row: LeaderboardRoute): string {
  return `${row.host}\u0000${row.method}\u0000${row.path}`;
}

function sourceLabel(row: LeaderboardRoute): string {
  const surfaces = row.surfaces.length > 0 ? ` · ${row.surfaces.join(", ")}` : "";
  return `tools atlas${surfaces}`;
}

function methodLabel(method: string): string {
  return method.trim() === "" ? "—" : method;
}

function PriceSortLink({
  sort,
  host,
  children,
  className,
}: {
  sort: RouteSort;
  host: string | null;
  children: ReactNode;
  className?: string;
}) {
  const next: RouteSort = sort === "desc" ? "asc" : "desc";
  return (
    <Link
      className={className}
      href={routesHref({ host, sort: next })}
      title={`Sort the advertised-price column ${next === "asc" ? "lowest first" : "highest first"}`}
      aria-label={`Sort by advertised price ${next === "asc" ? "ascending" : "descending"}`}
    >
      {children}
    </Link>
  );
}

function PriceCell({ row, flagged = false }: { row: LeaderboardRoute; flagged?: boolean }) {
  if (flagged || row.flag !== "clean") {
    return (
      <td data-label="Advertised">
        <div>
          <code className="bs-route-raw">{row.advertised ?? "—"}</code>
          <span className="bs-route-flag">flagged · {flagReason(row)}</span>
          <span className="bs-route-median">host median {hostMedianLabel(row)}</span>
        </div>
      </td>
    );
  }
  return (
    <td data-label="Advertised" className="bs-route-price">
      <div>
        <span className="bs-route-usd">{advertisedPriceLabel(row)}</span>
        <span className="bs-route-median">host median {hostMedianLabel(row)}</span>
      </div>
    </td>
  );
}

function RouteTable({
  rows,
  sort,
  host,
  tableKind,
}: {
  rows: LeaderboardRoute[];
  sort: RouteSort;
  host: string | null;
  tableKind: "clean" | "flagged" | "hints";
}) {
  const flagged = tableKind === "flagged";
  const sortable = tableKind !== "hints";
  return (
    <div className="board-table-wrap bs-routes-wrap">
      <table className="board-table bs-routes-table" data-route-table={tableKind}>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Host</th>
            <th scope="col">Method</th>
            <th scope="col">Path</th>
            <th scope="col" aria-sort={sortable ? (sort === "asc" ? "ascending" : "descending") : undefined}>
              {sortable ? (
                <PriceSortLink sort={sort} host={host} className="bs-sort-link">
                  {flagged ? "Advertised value" : "Advertised price"} {sort === "desc" ? "↓" : "↑"}
                </PriceSortLink>
              ) : (
                "Advertised price"
              )}
            </th>
            <th scope="col">Description</th>
            <th scope="col" className="bs-hint-head">Advertised size hint</th>
            <th scope="col">Source</th>
            <th scope="col">Date</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={routeKey(row)}
              data-route-host={row.host}
              data-route-flag={row.flag}
            >
              <td data-label="#" className="board-rank">
                {index + 1}
              </td>
              <td data-label="Host">
                <Link className="bs-route-host" href={routesHref({ host: row.host, sort })}>
                  {row.host}
                </Link>
              </td>
              <td data-label="Method">
                <code className="bs-route-method">{methodLabel(row.method)}</code>
              </td>
              <td data-label="Path">
                <code className="bs-route-path">{row.path || "—"}</code>
              </td>
              <PriceCell row={row} flagged={flagged || row.flag !== "clean"} />
              <td data-label="Description" className="bs-route-desc">
                {row.description || "—"}
              </td>
              <td
                data-label="Advertised hint"
                className={`bs-route-hint${row.sizeHint ? "" : " bs-route-hint-missing"}`}
              >
                {sizeHintLabel(row)}
              </td>
              <td data-label="Source" className="bs-route-source">
                {sourceLabel(row)}
              </td>
              <td data-label="Date" className="bs-route-date">
                {row.capturedOn}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MalformedTable({
  rows,
  host,
}: {
  rows: LeaderboardRoute[];
  host: string | null;
}) {
  const groups = malformedGroups(rows);
  if (groups.length === 0) return null;
  return (
    <div className="board-table-wrap bs-routes-wrap">
      <table className="board-table bs-routes-table" data-route-table="malformed">
        <thead>
          <tr>
            <th scope="col">Advertised value (raw)</th>
            <th scope="col">Rows</th>
            <th scope="col">Host</th>
            <th scope="col">Method</th>
            <th scope="col">Path</th>
            <th scope="col">Description</th>
            <th scope="col" className="bs-hint-head">Advertised size hint</th>
            <th scope="col">Source</th>
            <th scope="col">Date</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.advertised} data-route-flag="malformed" data-route-value={group.advertised}>
              <td data-label="Raw value">
                <div>
                  <code className="bs-route-raw">{group.advertised}</code>
                  <span className="bs-route-flag">flagged · malformed advertised value</span>
                </div>
              </td>
              <td data-label="Rows" className="board-num">
                {countLabel(group.count)}
              </td>
              <td data-label="Host">
                <Link className="bs-route-host" href={routesHref({ host: group.example.host })}>
                  {group.example.host}
                </Link>
              </td>
              <td data-label="Method">
                <code className="bs-route-method">{methodLabel(group.example.method)}</code>
              </td>
              <td data-label="Path">
                <code className="bs-route-path">{group.example.path || "—"}</code>
              </td>
              <td data-label="Description" className="bs-route-desc">
                {group.example.description || "—"}
              </td>
              <td
                data-label="Advertised hint"
                className={`bs-route-hint${group.example.sizeHint ? "" : " bs-route-hint-missing"}`}
              >
                {sizeHintLabel(group.example)}
              </td>
              <td data-label="Source" className="bs-route-source">
                {sourceLabel(group.example)}
              </td>
              <td data-label="Date" className="bs-route-date">
                {group.example.capturedOn}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RouteLeaderboard({
  search,
  snapshot = ROUTE_LEADERBOARD,
}: {
  search?: { origin?: string | string[] | null; sort?: string | string[] | null };
  snapshot?: RouteLeaderboardSnapshot;
}) {
  // `host` is reserved by Next's host-scoped rewrite on 402board.com (Next resolves searchParams.host to the request
  // hostname), so the host filter parameter is `origin` — never read `host` from a URL.
  const rawHost = Array.isArray(search?.origin) ? search?.origin[0] : search?.origin;
  const rawSort = Array.isArray(search?.sort) ? search?.sort[0] : search?.sort;
  const sort: RouteSort = rawSort === "asc" ? "asc" : "desc";
  const view = leaderboardView(snapshot, rawHost ?? null);
  const { population, sanity, source, summary, host } = view;
  const ratio = sanity.ratio;
  const clean = sortRoutes(view.clean, sort);
  const flagged = sortRoutes(view.flagged, sort);
  const cleanShown = clean.slice(0, host ? 50 : CLEAN_LIMIT);
  const flaggedShown = flagged.slice(0, host ? 50 : FLAGGED_LIMIT);
  const malformedCount = view.malformed.length;
  const hintsShown = view.sizeHints.slice(0, host ? 50 : 50);

  return (
    <main className="board bs-page bs-routes-page">
      <header className="bs-page-head">
        {host ? (
          <p className="bs-eyebrow">
            <Link href={routesHref({ sort })}>← all advertised routes</Link>
          </p>
        ) : (
          <p className="bs-eyebrow">
            <Link href="/">← 402board</Link>
          </p>
        )}
        <h1>The most expensive routes</h1>
        <p>
          {host ? (
            <>
              Showing advertised routes for <strong>{host}</strong>.{" "}
            </>
          ) : null}
          The highest <strong>advertised price</strong> routes in the tools atlas. An advertised price is the quote a
          seller publishes in its own listing — a fact about the listing, not a settled payment and not income. A route
          here is a published price string, not a claim that the endpoint is live or that anyone has paid it.
        </p>
      </header>

      <p className="bs-callout" data-sanity-rule>
        <strong>The sanity rule.</strong> A route is flagged when its advertised value is not a positive decimal
        (malformed), or when its advertised price is more than {ratio}× the median advertised price of the same host. A
        host&apos;s median is the standard median of its positive-decimal advertised prices. Flagged routes stay visible
        below with their reason, and are kept out of the headline ranking so a parse artifact cannot read as the most
        expensive real quote.
      </p>

      <p className="bs-callout" data-size-hint-note>
        <strong>Size hints are prose, not measurements.</strong> {SIZE_HINT_MEANING} A route without a stated count
        says <strong>not stated</strong>.
      </p>

        {host ? (
          <div className="bs-host-summary" data-host-summary={host}>
            <h3>{host} in the atlas</h3>
            {summary ? (
              <>
                <p className="bs-prose">
                  {countLabel(summary.routeCount)} published routes · {countLabel(summary.advertisedCount)} with an
                  advertised value · {countLabel(summary.validCount)} positive-decimal prices · host median advertised
                  price {summary.medianUsd === null ? "not recorded" : `$${summary.medianUsd}`} ·{" "}
                  {countLabel(summary.flaggedCount)} flagged above {ratio}× the host median.
                </p>
                <p className="bs-prose">
                  Dearest advertised route:{" "}
                  {summary.dearest ? (
                    <>
                      <code>{summary.dearest.method || "—"}</code> <code>{summary.dearest.path}</code> at{" "}
                      <code>{summary.dearest.advertised}</code> ({flagReason(summary.dearest, ratio)}).
                    </>
                  ) : (
                    "none with a usable advertised price."
                  )}
                </p>
              </>
            ) : (
              <p className="bs-prose">
                This host is not in the tools atlas snapshot, so it has no recorded advertised routes here. That is a
                coverage gap, not a zero price.
              </p>
            )}
          </div>
        ) : null}

      <section className="bs-section" aria-labelledby="clean-heading">
        <div className="bs-routes-toolbar">
          <h2 id="clean-heading">Top-priced routes</h2>
          <PriceSortLink sort={sort} host={host} className="bs-sort-link">
            Sort by advertised price: {sort === "desc" ? "highest first ↓" : "lowest first ↑"}
          </PriceSortLink>
        </div>
        <p className="bs-prose">
          Showing {countLabel(cleanShown.length)} of{" "}
          {countLabel(host ? (summary?.cleanCount ?? clean.length) : population.cleanRoutes)} clean routes
          {host ? ` for ${host}` : " — the highest advertised prices in the atlas"}. The advertised-price column is
          sortable both ways; reversing it reverses these rows. Flagged routes are not in this ranking.
        </p>
        {cleanShown.length === 0 ? (
          <p className="bs-prose">No route passes the sanity rule for this selection.</p>
        ) : (
          <RouteTable rows={cleanShown} sort={sort} host={host} tableKind="clean" />
        )}
      </section>

      <section className="bs-section" aria-labelledby="flagged-heading">
        <div className="bs-routes-toolbar">
          <h2 id="flagged-heading">Flagged routes — above {ratio}× host median</h2>
          <PriceSortLink sort={sort} host={host} className="bs-sort-link">
            Sort flagged by advertised value: {sort === "desc" ? "highest first ↓" : "lowest first ↑"}
          </PriceSortLink>
        </div>
        <p className="bs-prose">
          {countLabel(host ? flagged.length : population.flaggedRoutes)} routes are flagged because their advertised
          price is more than {ratio}× the median advertised price of their own host. They stay visible with the raw
          advertised value, the flag and the host median, and are never formatted as a headline price. Showing{" "}
          {countLabel(flaggedShown.length)} of {countLabel(flagged.length)}
          {flagged.length > flaggedShown.length ? " (highest advertised value first)" : ""}.
        </p>
        {flaggedShown.length === 0 ? (
          <p className="bs-prose">No route is flagged above the host-median threshold for this selection.</p>
        ) : (
          <RouteTable rows={flaggedShown} sort={sort} host={host} tableKind="flagged" />
        )}
      </section>

      <section className="bs-section" aria-labelledby="size-hint-heading">
        <h2 id="size-hint-heading">Routes that state an advertised size hint</h2>
        <p className="bs-prose">
          {countLabel(view.sizeHints.length)} stored routes quote a count in the seller&apos;s description — for example
          &ldquo;advertised: up to 100 results&rdquo; or &ldquo;advertised: first ~48 items&rdquo;. Size hints are prose,
          not measurements: they are the seller&apos;s own words about pages, results, items or rows, not a measured
          payload size. Rows without a stated count say <strong>not stated</strong>. Showing{" "}
          {countLabel(hintsShown.length)} of {countLabel(view.sizeHints.length)}
          {view.sizeHints.length > hintsShown.length ? " (host, path order)" : ""}.
        </p>
        {hintsShown.length === 0 ? (
          <p className="bs-prose">No stored route in this selection states a count.</p>
        ) : (
          <RouteTable rows={hintsShown} sort={sort} host={host} tableKind="hints" />
        )}
      </section>

      <section className="bs-section" aria-labelledby="malformed-heading">
        <h2 id="malformed-heading">Malformed advertised values</h2>
        <p className="bs-prose">
          {countLabel(host ? malformedCount : population.malformedRoutes)} routes carry an advertised value that is not
          a positive decimal — for example a currency prefix, a unit suffix or a bare zero. They are flagged, kept
          visible here, and excluded from the numeric ranking rather than coerced into a number. The table groups every
          distinct raw value and shows one example row, source and date; descriptions are reproduced as the atlas stored
          them, including any cut-off at the source.
        </p>
        {view.malformed.length === 0 ? (
          <p className="bs-prose">No malformed advertised value for this selection.</p>
        ) : (
          <MalformedTable rows={view.malformed} host={host} />
        )}
      </section>

      <section className="bs-section" aria-labelledby="population-heading">
        <h2 id="population-heading">What the atlas holds</h2>
        <p className="bs-prose">
          {countLabel(source.recordCount)} origin records were read from the tools atlas captured{" "}
          <strong>{source.capturedOn}</strong>. They hold {countLabel(population.routeEntries)} route entries;{" "}
          {countLabel(population.pricedEntries)} of those carry a positive-decimal advertised price. Collapsed to one row
          per host, method and path (newest record wins), the atlas holds {countLabel(population.distinctRoutes)} routes
          across {countLabel(population.hostsWithRoutes)} hosts: {countLabel(population.validRoutes)} have a usable
          advertised price and {countLabel(population.malformedRoutes)} carry a malformed advertised value.
        </p>
        <p className="bs-prose">
          Across the usable advertised prices the median is{" "}
          <strong>${population.medianUsd ?? "—"}</strong>, p90 is <strong>${population.p90Usd ?? "—"}</strong>.{" "}
          {countLabel(population.flaggedRoutes)} priced routes are above {ratio}× their host&apos;s median and are
          flagged below; {countLabel(population.cleanRoutes)} pass the rule. Every row names its source file and the
          atlas date; descriptions are the atlas&apos;s own text and some arrive cut off at the source.
        </p>
      </section>


      <p className="bs-prose bs-routes-foot">
        Source: {source.name} ({source.file}), captured {source.capturedOn}, {countLabel(source.atlasBytes)} bytes, sha256{" "}
        <code>{source.atlasSha256}</code>. An advertised price is one seller&apos;s quote in its own listing; settlement
        is measured separately on the observatory and linked from the board. <Link href="/method">How attribution works →</Link>
      </p>
    </main>
  );
}
