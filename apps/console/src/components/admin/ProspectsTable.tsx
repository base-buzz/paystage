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
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PRODUCTS, productsForCategory } from "@/lib/product-sources";

interface Row {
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
}

const PAGE = 100;

export interface ProspectsTableProps {
  initialQuery?: string;
  initialCategories?: string[];
  initialProduct?: string;
  initialVerdicts?: string[];
  initialEases?: string[];
  initialMinPayers?: number;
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
}: ProspectsTableProps) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [categories, setCategories] = useState<string[]>([...initialCategories]);
  const [product, setProduct] = useState(initialProduct);
  const [verdicts, setVerdicts] = useState<string[]>([...initialVerdicts]);
  const [eases, setEases] = useState<string[]>([...initialEases]);
  const [minPayers, setMinPayers] = useState(initialMinPayers);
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
      return sp;
    },
    [q, categories, product, verdicts, eases, minPayers],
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
  }, [q, categories, product, verdicts, eases, minPayers]);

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
        <div className="admin-card">
          <div style={{ padding: "10px 12px 0" }}>
            <h2 className="admin-section" style={{ margin: 0 }}>Prospects</h2>
            <p className="admin-meta" style={{ marginBottom: 0 }}>
              {rows.length} of {total} shown · demand is a domain proxy until #696
            </p>
          </div>
          <div style={{ overflowX: "auto" }}>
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
                    {r.region ?? (r.jurisdiction_level === "federal" ? "federal" : "—")}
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
                  <td data-label="Verdict" style={{ whiteSpace: "nowrap" }}>{r.verdict ? <span className="badge">{r.verdict}</span> : <span className="admin-meta">unreviewed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <div ref={sentinel} style={{ height: 1 }} aria-hidden />
      {rows.length < total && <p className="admin-meta">scroll for more · {total - rows.length} left</p>}
    </div>
  );
}
