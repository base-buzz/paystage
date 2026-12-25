import Link from "next/link";
import { RouteAcceptsLine } from "@/components/RouteAcceptsLine";
import {
  ROUTE_INDEX_NOTE,
  routeIndexFailureSentence,
  type RouteIndexFilters,
  type RouteIndexRead,
} from "@/lib/route-index";
import {
  SIZE_HINT_NOTE,
  SIZE_HINT_NOT_STATED,
  sizeHintLabel,
} from "@/lib/route-size-hint";

/** The query string for one page of the route index, carrying the filters forward. */
export function routeIndexHref(filters: RouteIndexFilters, page = 0): string {
  const params = new URLSearchParams();
  if (filters.origin) params.set("origin", filters.origin);
  if (filters.path) params.set("path", filters.path);
  if (filters.price) params.set("price", filters.price);
  if (page > 0) params.set("page", String(page));
  const query = params.toString();
  return query === "" ? "/routes" : `/routes?${query}`;
}

/**
 * #1291 — every route a seller publishes, from `public.routes` (the route index), below the advertised-price
 * leaderboard. A published route is not live and not settled: every row prints its sources, the snapshot date and
 * the advertised price string exactly as the seller published it.
 */
export function RouteIndex({ read, filters }: { read: RouteIndexRead; filters: RouteIndexFilters }) {
  const ok = read.state === "ok";
  const n = read.total ?? read.n;
  return (
    <section className="bs-section" id="route-index" aria-labelledby="route-index-heading" data-route-index>
      <h2 id="route-index-heading">Every published route</h2>
      <p className="bs-callout">
        <strong>A published route is not a live route and not a settled payment.</strong> {ROUTE_INDEX_NOTE}
        {" "}
        {SIZE_HINT_NOTE}
      </p>
      <form className="scan-form" action="/routes" method="get" role="search">
        <label htmlFor="route-index-origin">
          Every route the tools atlas holds, searchable by host, path or advertised price
        </label>
        <div className="scan-form-row">
          <input
            id="route-index-origin"
            name="origin"
            type="search"
            defaultValue={filters.origin ?? ""}
            placeholder="x402helper.xyz"
            aria-label="Host"
            autoComplete="off"
            spellCheck={false}
          />
          <input
            name="path"
            type="search"
            defaultValue={filters.path ?? ""}
            placeholder="/api/"
            aria-label="Path fragment"
            autoComplete="off"
            spellCheck={false}
          />
          <input
            name="price"
            type="search"
            defaultValue={filters.price ?? ""}
            placeholder="0.005"
            aria-label="Advertised price fragment"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit">Find routes</button>
        </div>
      </form>
      {!ok ? (
        <p className="bs-callout" data-absence data-route-index-absent>
          {routeIndexFailureSentence(read.state === "ok" ? "unreachable" : read.state)}. The published routes of every atlas origin would be listed here.
        </p>
      ) : (
        <>
          <p className="bs-eyebrow" data-route-index-total>
            {n === null
              ? `showing ${read.n ?? 0} published route${(read.n ?? 0) === 1 ? "" : "s"}`
              : `${Number(n).toLocaleString("en-US")} published route${n === 1 ? "" : "s"} match`}{" "}
            · page {read.page + 1}
          </p>
          {read.rows.length === 0 ? (
            <p data-route-index-empty>No published route matches these filters.</p>
          ) : (
            <div className="board-table-wrap">
              <table className="board-table" data-route-index-table>
                <caption className="board-caption">
                  Published routes from the tools atlas — the sources and the snapshot date are printed on every row.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Host</th>
                    <th scope="col">Method</th>
                    <th scope="col">Path</th>
                    <th scope="col">Advertised price</th>
                    <th scope="col">Sources</th>
                    <th scope="col">Date</th>
                    <th scope="col">Advertised size</th>
                    <th scope="col">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {read.rows.map((row) => (
                    <tr key={`${row.origin}\u0000${row.method}\u0000${row.path}`} data-route-row>
                      <td>{row.origin}</td>
                      <td>{row.method === "" ? "—" : row.method}</td>
                      <td>
                        <code>{row.path}</code>
                      </td>
                      <td>{row.price === null ? "no price advertised" : row.price}</td>
                      <td>{row.sources.length === 0 ? "unknown" : row.sources.join(", ")}</td>
                      <td>{row.snapshotDate ?? "undated"}</td>
                      <td data-size-hint>
                        {row.sizeHint ? sizeHintLabel(row.sizeHint) : SIZE_HINT_NOT_STATED}
                      </td>
                      <td>
                        {row.description}
                        <RouteAcceptsLine
                          networks={row.network ? [row.network] : []}
                          readAt={row.snapshotDate}
                          className="bs-eyebrow"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="bs-eyebrow" data-route-index-pager>
            {read.page > 0 ? <Link href={routeIndexHref(filters, read.page - 1)}>← previous</Link> : null}{" "}
            {read.rows.length >= read.pageSize ? <Link href={routeIndexHref(filters, read.page + 1)}>next →</Link> : null}
          </p>
        </>
      )}
    </section>
  );
}
