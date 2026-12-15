import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RouteExplorer } from "@/components/board-site/RouteExplorer";
import {
  BOARD_ROUTES,
  ROUTE_PROVENANCE_NOTICE,
  ROUTE_SNAPSHOT_DATE,
  ROUTE_SOURCE_FILE,
  normalizeRouteHost,
  routeHostSummary,
} from "@/lib/board-routes";
import { boardUrl, routeHostPath } from "@/lib/board-site";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type PageProps = { params: Promise<{ hostname: string }> };

const count = (value: number) => value.toLocaleString("en-US");

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { hostname: raw } = await params;
  const summary = routeHostSummary(decodeURIComponent(raw ?? ""));
  if (!summary) return { title: "Host not in the route atlas", robots: { index: false, follow: true } };
  return {
    title: `${summary.host} — ${count(summary.routeCount)} published routes`,
    description: `${count(summary.routeCount)} routes published by ${summary.host} in the ${ROUTE_SNAPSHOT_DATE} atlas: method, path, quoted price, description, source file and date. Published, not live or settled.`,
    alternates: { canonical: boardUrl(routeHostPath(summary.host)) },
    robots: { index: true, follow: true },
  };
}

/**
 * `/host/[host]` — one origin's published catalogue (#1291).
 *
 * The count is the host's distinct published routes (with the atlas's repeated entries shown beside it), the list is
 * browsable in the browser from that host's static shard, and every row carries the source file and snapshot date.
 * The page links into the full search with this host prefilled.
 */
export default async function HostRoutesPage({ params }: PageProps) {
  const { hostname: raw } = await params;
  let decoded = raw ?? "";
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the raw segment; lookup below normalises and refuses anything unknown
  }
  const clean = normalizeRouteHost(decoded);
  const summary = routeHostSummary(clean);
  if (!summary) notFound();

  const originEntries = BOARD_ROUTES.origins.filter((entry) => entry.host === summary.host);

  return (
    <main className="board bs-page bs-route-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/routes">← all published routes</Link>
        </p>
        <h1>{summary.host}</h1>
        <p>
          <a href={`https://${summary.host}`} rel="nofollow noopener">
            {summary.host}
          </a>{" "}
          publishes <strong>{count(summary.routeCount)}</strong> distinct route{summary.routeCount === 1 ? "" : "s"} in
          the {summary.date} tools atlas ({count(summary.routeEntryCount)} recorded route entries across{" "}
          {summary.entryCount} atlas origin entr{summary.entryCount === 1 ? "y" : "ies"}). Source:{" "}
          <code className="bs-code-inline">{ROUTE_SOURCE_FILE}</code>.
        </p>
      </header>

      <p className="bs-callout" data-route-provenance>
        <strong>Published, not live or settled.</strong> {ROUTE_PROVENANCE_NOTICE}{" "}
        <Link href={`/routes?host=${encodeURIComponent(summary.host)}`}>Search this host in the full route catalogue →</Link>
      </p>

      <section className="bs-section" aria-labelledby="host-routes-heading">
        <div className="board-section-head">
          <h2 id="host-routes-heading">Browsable routes</h2>
          <span className="board-section-sub">
            {count(summary.routeCount)} distinct published routes · snapshot{" "}
            <span className="bs-route-nowrap">{ROUTE_SNAPSHOT_DATE}</span> ·{" "}
            {originEntries.length} origin entr{originEntries.length === 1 ? "y" : "ies"} in{" "}
            {summary.originCount} origin URL{summary.originCount === 1 ? "" : "s"}
          </span>
        </div>
        <RouteExplorer
          mode="host"
          host={summary.host}
          shards={[summary.shard]}
          sourceFile={ROUTE_SOURCE_FILE}
          sourceDate={ROUTE_SNAPSHOT_DATE}
          initialHost={summary.host}
          expectedRouteCount={summary.routeCount}
        />
      </section>

      <p className="bs-prose">
        From: <Link href="/routes">every published route in the atlas</Link> · <Link href="/">the settlement board</Link>{" "}
        — the board counts transfers, not routes.
      </p>
    </main>
  );
}
