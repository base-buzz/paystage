"use client";

import { useEffect, useMemo, useState } from "react";
import {
  formatRouteDescription,
  formatRouteMethod,
  formatRoutePrice,
  hostFilterFromSearch,
  parsePriceUsd,
  searchRoutes,
  type RouteHostData,
} from "@/lib/route-search";

const PAGE_SIZE = 25;
const METHOD_OPTIONS = ["", "GET", "POST", "PUT", "DELETE", "MCP", "__none__"];

interface RouteExplorerProps {
  mode: "all" | "host";
  /** Required in host mode: the hostname whose rows are browsed. */
  host?: string;
  shards: string[];
  sourceFile: string;
  sourceDate: string;
  initialHost?: string;
  expectedRouteCount: number;
}

interface PriceFilter {
  min: number | null;
  max: number | null;
  error: string | null;
}

function priceFilter(raw: string, kind: "min" | "max"): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, error: null };
  if (!/^\d+(?:\.\d+)?$/.test(trimmed.replace(/^\$/, ""))) {
    return { value: null, error: `Enter the ${kind} price as a dollar number, not "${trimmed}".` };
  }
  const parsed = parsePriceUsd(trimmed);
  return parsed === null
    ? { value: null, error: `Enter the ${kind} price as a dollar number, not "${trimmed}".` }
    : { value: parsed, error: null };
}

async function fetchShard(name: string): Promise<RouteHostData[]> {
  const response = await fetch(`/board-routes/${name}`, { cache: "force-cache" });
  if (!response.ok) throw new Error(`${name} answered HTTP ${response.status}`);
  if (typeof DecompressionStream === "undefined" || response.body === null) {
    throw new Error("this browser cannot decompress the route catalogue (DecompressionStream unavailable)");
  }
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  const text = await new Response(stream).text();
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error(`${name} is not a route shard`);
  return parsed as RouteHostData[];
}

export function RouteExplorer({
  mode,
  host,
  shards,
  sourceFile,
  sourceDate,
  initialHost,
  expectedRouteCount,
}: RouteExplorerProps) {
  const fixedHost = mode === "host" ? (host ?? "").toLowerCase() : "";
  const [entries, setEntries] = useState<RouteHostData[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadedCount, setLoadedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [hostInput, setHostInput] = useState(mode === "host" ? fixedHost : (initialHost ?? "").toLowerCase());
  const [pathInput, setPathInput] = useState("");
  const [methodInput, setMethodInput] = useState("");
  const [minInput, setMinInput] = useState("");
  const [maxInput, setMaxInput] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (mode !== "all" || initialHost) return;
    const fromQuery = hostFilterFromSearch(window.location.search);
    if (fromQuery !== "") setHostInput(fromQuery);
  }, [mode, initialHost]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEntries(null);
    setLoadedCount(0);

    void (async () => {
      try {
        const loaded = new Array<RouteHostData[]>(shards.length);
        await Promise.all(
          shards.map(async (name, index) => {
            const parsed = await fetchShard(name);
            if (cancelled) return;
            loaded[index] = parsed;
            setLoadedCount((count) => count + 1);
          }),
        );
        if (cancelled) return;
        setEntries(loaded.flat());
        setLoading(false);
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : String(caught));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [shards]);

  const min = priceFilter(minInput, "min");
  const max = priceFilter(maxInput, "max");
  const priceError = min.error ?? max.error;
  const price: PriceFilter = { min: min.value, max: max.value, error: priceError };

  const filters = {
    host: mode === "host" ? fixedHost : hostInput,
    path: pathInput,
    method: methodInput,
    minPrice: price.min,
    maxPrice: price.max,
  };

  const result = useMemo(() => {
    if (entries === null || priceError !== null) return { total: 0, rows: [], nonNumericPrice: 0 };
    return searchRoutes(entries, filters, page * PAGE_SIZE, PAGE_SIZE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, hostInput, pathInput, methodInput, minInput, maxInput, page, priceError, mode, fixedHost]);

  const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  const currentPage = Math.min(page + 1, totalPages);
  const firstRow = result.total === 0 ? 0 : page * PAGE_SIZE + 1;
  const lastRow = page * PAGE_SIZE + result.rows.length;

  const resetPage = () => setPage(0);

  return (
    <section className="bs-route-explorer" aria-label="Published routes" data-route-explorer={mode}>
      <form
        className="bs-route-filters"
        onSubmit={(event) => {
          event.preventDefault();
          resetPage();
        }}
      >
        {mode === "all" ? (
          <label className="bs-route-field bs-route-field-host">
            <span>Host</span>
            <input
              type="search"
              name="host"
              value={hostInput}
              onChange={(event) => {
                setHostInput(event.target.value);
                resetPage();
              }}
              placeholder="x402helper.xyz or a partial hostname"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        ) : null}
        <label className="bs-route-field">
          <span>Path</span>
          <input
            type="search"
            name="path"
            value={pathInput}
            onChange={(event) => {
              setPathInput(event.target.value);
              resetPage();
            }}
            placeholder="/test-billing or a partial path"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="bs-route-field bs-route-field-method">
          <span>Method</span>
          <select
            name="method"
            value={methodInput}
            onChange={(event) => {
              setMethodInput(event.target.value);
              resetPage();
            }}
          >
            <option value="">any</option>
            {METHOD_OPTIONS.slice(1).map((method) => (
              <option key={method} value={method}>
                {method === "__none__" ? "not stated" : method}
              </option>
            ))}
          </select>
        </label>
        <label className="bs-route-field bs-route-field-price">
          <span>Min price (USD)</span>
          <input
            type="text"
            inputMode="decimal"
            name="minPrice"
            value={minInput}
            onChange={(event) => {
              setMinInput(event.target.value);
              resetPage();
            }}
            placeholder="0.001"
            autoComplete="off"
          />
        </label>
        <label className="bs-route-field bs-route-field-price">
          <span>Max price (USD)</span>
          <input
            type="text"
            inputMode="decimal"
            name="maxPrice"
            value={maxInput}
            onChange={(event) => {
              setMaxInput(event.target.value);
              resetPage();
            }}
            placeholder="1"
            autoComplete="off"
          />
        </label>
        <button className="bs-submit bs-route-submit" type="submit">
          Search routes
        </button>
      </form>

      {priceError ? (
        <p className="bs-callout bs-route-warning" role="alert">
          {priceError}
        </p>
      ) : null}

      {loading ? (
        <p className="bs-route-status" role="status" data-route-loading>
          Reading the {sourceDate} route atlas — {loadedCount} of {shards.length} shard{shards.length === 1 ? "" : "s"} loaded.
        </p>
      ) : null}

      {error ? (
        <div className="bs-callout bs-route-error" role="alert" data-route-error>
          <strong>The route catalogue could not be loaded.</strong> Reason: {error}. Nothing is shown rather than an empty
          catalogue.
        </div>
      ) : null}

      {entries !== null && priceError === null ? (
        <>
          <p className="bs-route-count" role="status" data-route-total={result.total}>
            <strong>{result.total.toLocaleString("en-US")}</strong> matching route{result.total === 1 ? "" : "s"} of{" "}
            {expectedRouteCount.toLocaleString("en-US")} distinct route{expectedRouteCount === 1 ? "" : "s"} loaded from the{" "}
            {sourceDate} atlas.
            {result.nonNumericPrice > 0 ? (
              <>
                {" "}
                {result.nonNumericPrice.toLocaleString("en-US")} row{result.nonNumericPrice === 1 ? "" : "s"} with a
                non-numeric quoted price {result.nonNumericPrice === 1 ? "was" : "were"} not matched by the price filter.
              </>
            ) : null}
          </p>
          <p className="bs-route-note">
            Descriptions are the atlas snapshot&apos;s own text. Where the crawler cut one short, the row ends it at a
            word boundary with an ellipsis.
          </p>

          {result.total === 0 ? (
            <p className="bs-route-empty" data-route-empty>
              No published route matches those filters in the {sourceDate} atlas. Clear a filter or widen the price band
              to see more routes. A route absent here may exist on the host today — the atlas is a dated snapshot, not
              a live check.
            </p>
          ) : (
            <>
              <ul className="bs-route-list" data-route-list>
                {result.rows.map((row, index) => (
                  <li className="bs-route-row" key={`${row.host}:${row.method ?? "none"}:${row.path}:${index}`} data-route-row>
                    <div className="bs-route-line">
                      <span className="bs-route-method" data-route-method>
                        {formatRouteMethod(row.method)}
                      </span>
                      <code className="bs-route-path" data-route-path>
                        {row.path}
                      </code>
                      <span className="bs-route-price" data-route-price>
                        {formatRoutePrice(row.price)}
                      </span>
                    </div>
                    <p className="bs-route-desc" data-route-desc>
                      {formatRouteDescription(row.desc, row.method, row.path)}
                    </p>
                    <p className="bs-route-meta" data-route-source>
                      <span className="bs-route-host">{row.host}</span>
                      <span aria-hidden="true"> </span>
                      <span className="bs-route-nowrap">
                        · {sourceFile} · {row.date}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>

              <nav className="bs-route-pager" aria-label="Route result pages">
                <button
                  type="button"
                  className="bs-route-page-button"
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                  disabled={page === 0}
                >
                  ← Previous
                </button>
                <span className="bs-route-page-count" data-route-page>
                  Showing {firstRow.toLocaleString("en-US")}–{lastRow.toLocaleString("en-US")} of{" "}
                  {result.total.toLocaleString("en-US")} · page {currentPage.toLocaleString("en-US")} of{" "}
                  {totalPages.toLocaleString("en-US")}
                </span>
                <button
                  type="button"
                  className="bs-route-page-button"
                  onClick={() => setPage((current) => Math.min(totalPages - 1, current + 1))}
                  disabled={currentPage >= totalPages}
                >
                  Next →
                </button>
              </nav>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
