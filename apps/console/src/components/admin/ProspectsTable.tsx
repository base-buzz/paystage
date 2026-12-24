"use client";

/**
 * The prospects table: filters, infinite scroll, whole-row click, and the `Feeds` edge to /products.
 *
 * Client-side because it scrolls rather than paginates — the operator asked for no pager — and because a filter that reloads the page loses
 * the scroll position. It talks to `/api/prospects`, which is gated by the same session as this page, and it keeps the URL in step so a
 * filtered view can be sent to someone.
 *
 * Every row is one click target (`onClick` plus `tabIndex`/Enter) — a table where only the first cell is a link is a table that makes the
 * reader aim. A chip inside a row stops propagation: it opens its product, not the prospect detail.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PRODUCTS, productsForCategory } from "@/lib/product-sources";
import { unservedSentence } from "@/lib/prospect-unserved";

export type ConversionState = "never_minted" | "minted_never_called" | "converted" | "unknown";
export type EndpointProbeState = "live" | "unreachable" | "not_probed" | "not_minted" | "unknown";

/** The conversion fields every row carries; exported so a render test can exercise the cells without a fetch. */
export interface ConversionFields {
  /** Mint-conversion state (#1244): reported as state, never sorted or ranked. */
  state: ConversionState;
  minted: boolean | null;
  mint_kind: "wrapped" | "uploaded" | null;
  minted_at: string | null;
  mint_count: number | null;
  endpoint_url: string | null;
  endpoint_probe: EndpointProbeState;
  endpoint_status: number | null;
  external_paid_calls: number | null;
  last_external_call: string | null;
}

interface Row extends ConversionFields {
  host: string;
  name: string;
  category: string;
  dataset: string;
  ease: string | null;
  domain_payers_7d: number | null;
  hits_are_proxy: boolean;
  verdict: string | null;
  region: string | null;
  region_basis: string | null;
  country: string | null;
  jurisdiction_level: string | null;
  monetise_class: string | null;
  access_route: string | null;
  http_status: number | null;
  evidence_date: string | null;
  canonical_publisher: boolean | null;
  /** #1011: unserved requests in the last 14 days (requests, not callers), or null when the events read failed. */
  requests: number | null;
  last_seen: string | null;
  distinct_utc_days: number | null;
}

type SortKey = "rank" | "requests" | "last_seen";

function initialSort(value: string | undefined): SortKey {
  return value === "requests" || value === "last_seen" ? value : "rank";
}

const SORT_BUTTON_STYLE: CSSProperties = {
  all: "unset",
  cursor: "pointer",
  color: "inherit",
  font: "inherit",
};

function formatUtc(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const text = new Date(ms).toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
}

function mintCell(r: ConversionFields): ReactNode {
  if (r.state === "unknown") {
    return r.minted === true ? (
      <>
        <strong>minted</strong>
        <div className="admin-cell-sub">{(r.mint_kind ?? "wrapped") + " · calls not read"}</div>
      </>
    ) : (
      <span className="admin-meta">mint state not read</span>
    );
  }
  if (r.state === "never_minted") return <span className="admin-meta">never minted</span>;
  return (
    <>
      <strong>minted</strong>
      <div className="admin-cell-sub">
        {(r.mint_kind ?? "wrapped") + " · " + (r.state === "converted" ? "converted" : "never called")}
      </div>
    </>
  );
}

function probeCell(r: ConversionFields): ReactNode {
  switch (r.endpoint_probe) {
    case "live":
      return <span className="badge">live · 402</span>;
    case "unreachable":
      return (
        <>
          <span className="badge badge-bad">unreachable</span>
          <div className="admin-cell-sub" style={{ overflowWrap: "normal" }}>
            {r.endpoint_status !== null ? `HTTP ${r.endpoint_status}` : "no answer"}
          </div>
        </>
      );
    case "not_probed":
      return <span className="admin-meta">not probed</span>;
    case "not_minted":
      return <span className="admin-meta">—</span>;
    case "unknown":
      return <span className="admin-meta">not read</span>;
  }
}

function externalCallsCell(r: ConversionFields): ReactNode {
  if (r.external_paid_calls === null) return <span className="admin-meta">not read</span>;
  if (r.state === "never_minted") return <span className="admin-meta">—</span>;
  return <strong>{r.external_paid_calls}</strong>;
}

function lastExternalCell(r: ConversionFields): ReactNode {
  if (r.external_paid_calls === null) return <span className="admin-meta">not read</span>;
  if (r.last_external_call) return <span style={{ whiteSpace: "nowrap" }}>{formatUtc(r.last_external_call)}</span>;
  if (r.state === "minted_never_called") return <span className="admin-meta">never</span>;
  return <span className="admin-meta">—</span>;
}

/** The four conversion cells, as a fragment so the table and a render test share one implementation. */
export function ProspectConversionCells({ row }: { row: ConversionFields }): ReactNode {
  return (
    <>
      <td data-label="Minted" data-conversion-state={row.state}>{mintCell(row)}</td>
      <td data-label="Endpoint live (probe)" data-endpoint-probe={row.endpoint_probe}>{probeCell(row)}</td>
      <td data-label="External paid calls">{externalCallsCell(row)}</td>
      <td data-label="Last external call">{lastExternalCell(row)}</td>
    </>
  );
}

const PAGE = 100;

export interface ProspectsTableProps {
  initialQuery?: string;
  initialCategories?: string[];
  initialProduct?: string;
  initialVerdicts?: string[];
  initialEases?: string[];
  initialMinPayers?: number;
  initialSort?: string;
}

/**
 * One prospect's `Feeds` cell: one chip per product its category maps to, or a dash when the category has no product yet.
 * The dash is deliberate — an unmapped category is blank, not "unused".
 */
export function FeedsCell({ category }: { category: string }) {
  const products = productsForCategory(category);
  if (products.length === 0) {
    return (
      <span className="admin-meta" data-feeds-empty={category} title="no product yet">
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">no product yet</span>
      </span>
    );
  }
  return (
    <div className="admin-chips" style={{ margin: 0 }}>
      {products.map((product) => (
        <Link
          key={product.slug}
          href={`/products#${product.slug}`}
          className="admin-chip"
          data-feed-chip={product.slug}
          style={{ whiteSpace: "nowrap" }}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {product.label}
        </Link>
      ))}
    </div>
  );
}

export function ProspectsTable({
  initialQuery = "",
  initialCategories = [],
  initialProduct = "",
  initialVerdicts = [],
  initialEases = [],
  initialMinPayers = 0,
  initialSort: initialSortValue,
}: ProspectsTableProps) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [categories, setCategories] = useState<string[]>([...initialCategories]);
  const [product, setProduct] = useState(initialProduct);
  const [verdicts, setVerdicts] = useState<string[]>([...initialVerdicts]);
  const [eases, setEases] = useState<string[]>([...initialEases]);
  const [minPayers, setMinPayers] = useState(initialMinPayers);
  const [sort, setSort] = useState<SortKey>(() => initialSort(initialSortValue));
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const pageRef = useRef(1);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const busy = useRef(false);
  const [facets, setFacets] = useState<{ total: number; byCategory: { category: string; count: number }[]; verdicts: { v: string; n: number }[] }>({
    total: 0,
    byCategory: [],
    verdicts: [],
  });

  const query = useCallback(
    (page: number) => {
      const sp = new URLSearchParams({ page: String(page), pageSize: String(PAGE) });
      if (q.trim()) sp.set("q", q.trim());
      for (const c of categories) sp.append("category", c);
      if (product) sp.set("product", product);
      for (const v of verdicts) sp.append("verdict", v);
      for (const e of eases) sp.append("ease", e);
      if (minPayers > 0) sp.set("minPayers", String(minPayers));
      if (sort !== "rank") sp.set("sort", sort);
      return sp;
    },
    [q, categories, product, verdicts, eases, minPayers, sort],
  );

  const load = useCallback(
    async (page: number, append: boolean) => {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      try {
        const res = await fetch(`/api/prospects?${query(page).toString()}`, { credentials: "include" });
        const data = (await res.json()) as { rows: Row[]; total: number; configured: boolean };
        setConfigured(data.configured);
        setTotal(data.total);
        setRows((prev) => (append ? [...prev, ...data.rows] : data.rows));
        pageRef.current = page;
        if (!append) {
          const all = await fetch("/api/prospects?pageSize=1", { credentials: "include" }).then((r) => r.json());
          setFacets({
            total: all.total ?? 0,
            byCategory: [],
            verdicts: [],
          });
        }
      } finally {
        busy.current = false;
        setLoading(false);
      }
    },
    [query],
  );

  // A filter change restarts from page 1; the URL follows so the view is linkable.
  useEffect(() => {
    const sp = query(1);
    sp.delete("page");
    sp.delete("pageSize");
    const qs = sp.toString();
    router.replace(qs ? `/prospects?${qs}` : "/prospects", { scroll: false });
    void load(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, categories, product, verdicts, eases, minPayers, sort]);

  // Infinite scroll: one observer, one sentinel, and it stops when the total is reached.
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      if (busy.current || rows.length >= total) return;
      void load(pageRef.current + 1, true);
    });
    io.observe(node);
    return () => io.disconnect();
  }, [load, rows.length, total]);

  const toggle = (list: string[], value: string, set: (v: string[]) => void) =>
    set(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  return (
    <div>
      <form className="admin-toolbar" onSubmit={(e) => e.preventDefault()}>
        <input
          type="search"
          className="admin-input"
          style={{ flex: "1 1 260px", minWidth: 0 }}
          placeholder="Search name, host or dataset"
          aria-label="Search prospects by name, host or dataset"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 140px", minWidth: 0 }}>
          product
          <select
            className="admin-input"
            value={product}
            onChange={(e) => setProduct(e.target.value)}
            aria-label="Filter by product"
            style={{ flex: 1, minWidth: 0, width: "100%" }}
          >
            <option value="">any</option>
            {PRODUCTS.map((candidate) => (
              <option key={candidate.slug} value={candidate.slug}>
                {candidate.label}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 140px", minWidth: 0 }}>
          verdict
          <select
            className="admin-input"
            value={verdicts[0] ?? ""}
            onChange={(e) => setVerdicts(e.target.value ? [e.target.value] : [])}
            aria-label="Filter by verdict"
            style={{ flex: 1, minWidth: 0, width: "100%" }}
          >
            <option value="">any</option>
            <option value="approach">approach</option>
            <option value="build">build</option>
            <option value="reject">reject</option>
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 140px", minWidth: 0 }}>
          ease
          <select
            className="admin-input"
            value={eases[0] ?? ""}
            onChange={(e) => setEases(e.target.value ? [e.target.value] : [])}
            aria-label="Filter by ease"
            style={{ flex: 1, minWidth: 0, width: "100%" }}
          >
            <option value="">any</option>
            <option value="E">easy</option>
            <option value="M">medium</option>
            <option value="H">hard</option>
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 140px", minWidth: 0 }}>
          demand
          <select
            className="admin-input"
            value={String(minPayers)}
            onChange={(e) => setMinPayers(Number(e.target.value))}
            aria-label="Minimum paying agents per week"
            style={{ flex: 1, minWidth: 0, width: "100%" }}
          >
            <option value="0">any</option>
            <option value="10">≥ 10 / 7d</option>
            <option value="25">≥ 25 / 7d</option>
            <option value="50">≥ 50 / 7d</option>
            <option value="100">≥ 100 / 7d</option>
          </select>
        </label>
      </form>

      {categories.length > 0 && (
        <div className="admin-chips" aria-label="Active category filters">
          {categories.map((category) => (
            <button
              key={category}
              type="button"
              className="admin-chip"
              aria-pressed="true"
              style={{ background: "transparent", cursor: "pointer" }}
              onClick={() => setCategories((prev) => prev.filter((item) => item !== category))}
            >
              {category} ×
            </button>
          ))}
          <button
            type="button"
            className="admin-chip"
            style={{ background: "transparent", cursor: "pointer" }}
            onClick={() => setCategories([])}
          >
            clear categories
          </button>
        </div>
      )}

      <p className="admin-meta">
        Showing <strong>{rows.length}</strong> of <strong>{total}</strong> · read 2026-12-12
        {categories.length > 0 && ` · ${categories.length} category filter${categories.length === 1 ? "" : "s"}`}
        {product && ` · product ${PRODUCTS.find((candidate) => candidate.slug === product)?.label ?? product}`}
        {loading && " · loading…"}
      </p>

      {!configured && <p className="admin-card admin-card-pad">The database is not configured here, so the table cannot be read.</p>}

      {rows.length > 0 && (
        <div className="admin-card" style={{ overflowX: "auto" }}>
          <table className="admin-table" data-mobile-card>
            <thead>
              <tr>
                <th scope="col" style={{ minWidth: "12rem" }}>Source</th>
                <th scope="col" style={{ minWidth: "11rem" }}>Dataset</th>
                <th scope="col" style={{ minWidth: "13rem" }}>Feeds</th>
                <th scope="col" style={{ minWidth: "8rem" }}>Location</th>
                <th scope="col" style={{ minWidth: "9rem" }}>Route to data</th>
                <th scope="col" style={{ minWidth: "8rem" }}>Time to monetise</th>
                <th scope="col" style={{ minWidth: "5rem" }}>Ease</th>
                <th scope="col" style={{ minWidth: "8rem" }}>Demand (proxy)</th>
                <th scope="col" aria-sort={sort === "requests" ? "descending" : "none"} style={{ minWidth: "9rem" }}>
                  <button
                    type="button"
                    style={SORT_BUTTON_STYLE}
                    title="Sort by unserved requests in the last 14 days (most first)"
                    onClick={() => setSort(sort === "requests" ? "rank" : "requests")}
                  >
                    Unserved requests (14d){sort === "requests" ? " ↓" : " ↕"}
                  </button>
                  <div className="admin-cell-sub" style={{ textTransform: "none", letterSpacing: 0 }}>
                    requests, not callers
                  </div>
                </th>
                <th scope="col" aria-sort={sort === "last_seen" ? "descending" : "none"} style={{ minWidth: "9rem" }}>
                  <button
                    type="button"
                    style={SORT_BUTTON_STYLE}
                    title="Sort by the latest unserved request (newest first)"
                    onClick={() => setSort(sort === "last_seen" ? "rank" : "last_seen")}
                  >
                    Last unserved request{sort === "last_seen" ? " ↓" : " ↕"}
                  </button>
                </th>
                <th scope="col" style={{ minWidth: 90 }}>Minted</th>
                <th scope="col">Endpoint live (probe)</th>
                <th scope="col">External paid calls</th>
                <th scope="col">Last external call</th>
                <th scope="col" style={{ minWidth: "6.5rem" }}>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.host}
                  tabIndex={0}
                  role="link"
                  style={{ cursor: "pointer" }}
                  onClick={() => router.push(`/prospects/${encodeURIComponent(r.host)}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      router.push(`/prospects/${encodeURIComponent(r.host)}`);
                    }
                  }}
                >
                  <td data-label="Source">
                    <strong>{r.name}</strong>
                    <div className="admin-cell-sub">{r.host}</div>
                  </td>
                  <td data-label="Dataset">{r.dataset}</td>
                  <td data-label="Feeds">
                    <FeedsCell category={r.category} />
                  </td>
                  <td data-label="Location">
                    <span style={{ whiteSpace: "nowrap" }}>{r.region ?? (r.jurisdiction_level === "federal" ? "federal" : "—")}</span>
                    <div className="admin-cell-sub">{r.country ?? "unverified"}{r.region_basis ? ` · ${r.region_basis}` : ""}</div>
                  </td>
                  <td data-label="Route to data">
                    {r.access_route ?? "—"}
                    {r.http_status && r.http_status !== 200 ? <div className="admin-cell-sub">HTTP {r.http_status}{r.evidence_date ? ` · read ${r.evidence_date}` : ""}</div> : null}
                  </td>
                  <td data-label="Time to monetise">{r.monetise_class ?? "—"}</td>
                  <td data-label="Ease" style={{ whiteSpace: "nowrap" }}>{r.ease === "E" ? "easy" : r.ease === "M" ? "medium" : r.ease === "H" ? "hard" : (r.ease ?? "—")}</td>
                  <td data-label="Demand (proxy)">
                    {r.domain_payers_7d ?? "—"}
                    {r.hits_are_proxy && <div className="admin-cell-sub">domain proxy</div>}
                  </td>
                  <td data-label="Unserved requests (14d)">
                    {r.requests === null ? (
                      <span className="admin-meta">not read</span>
                    ) : (
                      <>
                        <strong>{r.requests === 0 ? "—" : r.requests}</strong>
                        <div className="admin-cell-sub">
                          {unservedSentence({
                            requests: r.requests,
                            distinct_utc_days: r.distinct_utc_days ?? 0,
                            last_seen: r.last_seen,
                          })}
                        </div>
                      </>
                    )}
                  </td>
                  <td data-label="Last unserved request">
                    {r.requests === null ? (
                      <span className="admin-meta">not read</span>
                    ) : r.last_seen ? (
                      <span style={{ whiteSpace: "nowrap" }}>{formatUtc(r.last_seen)}</span>
                    ) : (
                      <span className="admin-meta">—</span>
                    )}
                  </td>
                  <ProspectConversionCells row={r} />
                  <td data-label="Verdict" style={{ whiteSpace: "nowrap" }}>{r.verdict ? <span className="badge">{r.verdict}</span> : <span className="admin-meta">unreviewed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div ref={sentinel} style={{ height: 1 }} aria-hidden />
      {rows.length < total && <p className="admin-meta">scroll for more · {total - rows.length} left</p>}
    </div>
  );
}
