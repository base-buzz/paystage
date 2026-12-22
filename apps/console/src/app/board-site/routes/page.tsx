import type { Metadata } from "next";
import Link from "next/link";
import { RouteExplorer } from "@/components/board-site/RouteExplorer";
import { RouteLeaderboard } from "@/components/board-site/RouteLeaderboard";
import { RouteIndex } from "@/components/board-site/RouteIndex";
import {
  BOARD_ROUTES,
  ROUTE_PROVENANCE_NOTICE,
  ROUTE_SNAPSHOT_DATE,
  ROUTE_SOURCE_FILE,
  largestRouteHosts,
} from "@/lib/board-routes";
import { readRouteIndex, type RouteIndexFilters } from "@/lib/route-index";
import { BOARD_PAGES, boardUrl, routeHostPath } from "@/lib/board-site";

export const dynamic = "force-dynamic";

const page = BOARD_PAGES.find((entry) => entry.path === "/routes")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    url: boardUrl(page.path),
    siteName: "402board",
    title: page.title,
    description: page.description,
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
};

const count = (value: number) => value.toLocaleString("en-US");

/**
 * `/routes` (#1291) — the catalogue the board was missing: what each atlas origin publishes, searchable by host,
 * path and quoted price from the dated snapshot shards the browser searches, plus the server-side route index over
 * `public.routes` when it is configured. The page never claims a published route is live or settled, and every row
 * names its sources and snapshot date.
 */
export default async function RoutesPage({
  searchParams,
}: {
  searchParams: Promise<{
    origin?: string | string[];
    sort?: string | string[];
    path?: string | string[];
    price?: string | string[];
    page?: string | string[];
  }>;
}) {
  const { totals, source } = BOARD_ROUTES;
  const topHosts = largestRouteHosts();
  const params = await searchParams;
  const first = (value: string | string[] | undefined): string =>
    (Array.isArray(value) ? value[0] : value) ?? "";
  const filters: RouteIndexFilters = {
    origin: first(params.origin).trim() || null,
    path: first(params.path).trim() || null,
    price: first(params.price).trim() || null,
  };
  const pageNumber = Math.max(0, Math.floor(Number(first(params.page)) || 0));
  const routeIndex = await readRouteIndex(filters, { page: pageNumber });

  return (
    <main className="board bs-page bs-route-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the board</Link>
        </p>
        <h1>Every route a seller publishes</h1>
        <p>
          The {source.capturedOn} tools atlas records <strong>{count(totals.routeEntries)}</strong> route entries across{" "}
          <strong>{count(totals.originEntries)}</strong> origin entries for {count(totals.hosts)} hostnames —{" "}
          <strong>{count(totals.distinctRoutes)}</strong> distinct routes once repeated atlas rows are collapsed. Search
          them by host, path, method or quoted price.
        </p>
      </header>

      <p className="bs-callout" data-route-provenance>
        <strong>Published, not live or settled.</strong> {ROUTE_PROVENANCE_NOTICE}{" "}
        <Link href="/method">The method and the limits →</Link>
      </p>

      <section className="bs-section" aria-labelledby="route-hosts-heading">
        <div className="board-section-head">
          <h2 id="route-hosts-heading">Hosts with the most published routes</h2>
          <span className="board-section-sub">
            source: {ROUTE_SOURCE_FILE} · snapshot {ROUTE_SNAPSHOT_DATE}
          </span>
        </div>
        <ul className="bs-route-hosts">
          {topHosts.map((entry) => (
            <li key={entry.host}>
              <Link className="bs-route-host-link" href={routeHostPath(entry.host)}>
                {entry.host}
              </Link>
              <span className="bs-route-host-count">{count(entry.routeCount)} route{entry.routeCount === 1 ? "" : "s"}</span>
              <span className="bs-route-host-meta">
                {entry.entryCount} atlas entr{entry.entryCount === 1 ? "y" : "ies"}{" "}
                <span className="bs-route-nowrap">
                  · {ROUTE_SOURCE_FILE} · {entry.date}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="bs-section" aria-labelledby="route-search-heading">
        <div className="board-section-head">
          <h2 id="route-search-heading">Search the route catalogue</h2>
          <span className="board-section-sub">
            {count(totals.shards)} shard{totals.shards === 1 ? "" : "s"} · {count(totals.distinctRoutes)} distinct routes ·
            loaded in the browser from the committed snapshot
          </span>
        </div>
        <RouteExplorer
          mode="all"
          shards={BOARD_ROUTES.shards}
          sourceFile={ROUTE_SOURCE_FILE}
          sourceDate={ROUTE_SNAPSHOT_DATE}
          expectedRouteCount={totals.distinctRoutes}
        />
      </section>

      <p className="bs-prose">
        A host page shows that host&apos;s own count and list. Look up any origin with the host filter above, or open a
        host from the table. The board&apos;s settlement ranking is separate: <Link href="/">the board →</Link>.
      </p>

      <RouteLeaderboard search={params} />
      <RouteIndex read={routeIndex} filters={filters} />
    </main>
  );
}
