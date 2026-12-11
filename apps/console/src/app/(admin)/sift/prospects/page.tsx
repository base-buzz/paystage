import type { Metadata } from "next";
import Link from "next/link";

import "../../../landing.css";
import { categoryCounts, parseSort, queryProspects, type ProspectRow, type ProspectSort } from "@/lib/prospects-query";

/**
 * Prospects — the 106 researched targets, read from Postgres.
 *
 * The page is a server component with URL-addressed controls: search, category chips, sort and paging are all query parameters, so every
 * view is linkable and the back button works, and there is no client-side state to disagree with the server (the 2026-12-11 standard:
 * the data is the table, the view is the URL).
 *
 * Every demand figure is a domain-level proxy and the column header says so — the label is the credibility of the list, and a footnote is
 * where a label goes to be lost.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

interface SearchParams {
  q?: string;
  category?: string | string[];
  sort?: string;
  page?: string;
}

function href(params: { q?: string; categories?: string[]; sort?: string; page?: number }): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  for (const c of params.categories ?? []) sp.append("category", c);
  if (params.sort && params.sort !== "rank") sp.set("sort", params.sort);
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  const s = sp.toString();
  return s ? `/sift/prospects?${s}` : "/sift/prospects";
}

const easeLabel = (e: string | null) => (e === "E" ? "easy" : e === "M" ? "medium" : e === "H" ? "hard" : (e ?? "—"));

function SortHeader({
  label,
  field,
  active,
  direction,
  q,
  categories,
}: {
  label: string;
  field: ProspectSort;
  active: boolean;
  direction: "asc" | "desc";
  q: string;
  categories: string[];
}) {
  return (
    <th
      scope="col"
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
      style={{ padding: "8px 10px", fontSize: 11, textTransform: "uppercase", color: "var(--muted)", whiteSpace: "nowrap" }}
    >
      <Link href={href({ q, categories, sort: field })} style={{ color: "inherit" }}>
        {label}
        {active ? (direction === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const sort = parseSort(sp.sort);
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  const rawCats = sp.category;
  const categories = (Array.isArray(rawCats) ? rawCats : rawCats ? [rawCats] : []).filter(Boolean);

  const [result, counts] = await Promise.all([
    queryProspects({ q, categories, sort, page }),
    categoryCounts(),
  ]);
  const totalAll = counts.reduce((n, c) => n + c.count, 0);
  const direction: "asc" | "desc" = sort === "rank" || sort === "name" || sort === "ease" ? "asc" : "desc";
  const anyProxy = result.rows.some((r: ProspectRow) => r.hits_are_proxy);

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <p className="lp-note" style={{ marginBottom: 4 }}>
          Sift · private dashboard
        </p>
        <h1>Prospects</h1>
        <p className="lp-lead">
          {totalAll} public sources that hold valuable data and publish no API. These are <strong>targets, not customers</strong> — most
          have no seller at all. The market view lives under <Link href="/sift/sellers">Sellers</Link>.
        </p>
      </div>

      <form method="get" action="/sift/prospects" style={{ display: "flex", gap: 8, margin: "0 0 12px", flexWrap: "wrap" }}>
        {categories.map((c) => (
          <input key={c} type="hidden" name="category" value={c} />
        ))}
        {sort !== "rank" && <input type="hidden" name="sort" value={sort} />}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search name, host or dataset"
          aria-label="Search prospects by name, host or dataset"
          style={{ flex: "1 1 260px", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)" }}
        />
        <button type="submit" style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)" }}>
          Search
        </button>
        {(q || categories.length) && <Link href="/sift/prospects" style={{ alignSelf: "center", fontSize: 12 }}>clear</Link>}
      </form>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        <Link
          href={href({ q, sort })}
          className={categories.length ? "badge" : "badge"}
          style={{ textDecoration: "none", borderColor: categories.length ? "var(--border)" : "var(--accent)", color: categories.length ? "var(--muted)" : "var(--text)" }}
        >
          all {totalAll}
        </Link>
        {counts.map((c) => {
          const on = categories.includes(c.category);
          const next = on ? categories.filter((x) => x !== c.category) : [...categories, c.category];
          return (
            <Link
              key={c.category}
              href={href({ q, categories: next, sort })}
              className="badge"
              style={{ textDecoration: "none", borderColor: on ? "var(--accent)" : "var(--border)", color: on ? "var(--text)" : "var(--muted)" }}
            >
              {c.category} {c.count}
            </Link>
          );
        })}
      </div>

      <p className="lp-note" style={{ margin: "0 0 8px" }}>
        Showing <strong>{result.showing.from}–{result.showing.to}</strong> of <strong>{result.total}</strong>
        {anyProxy && " · the demand column is a domain-level proxy, not a request log (#696 replaces it with real hits)"}
      </p>

      {!result.configured && (
        <p className="panel" style={{ padding: 16 }}>
          The database is not configured in this environment, so the table cannot be read.
        </p>
      )}

      {result.configured && result.rows.length === 0 && <p className="panel" style={{ padding: 16 }}>No prospect matches that search.</p>}

      {result.rows.length > 0 && (
        <div className="panel" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <SortHeader label="#" field="rank" active={sort === "rank"} direction={direction} q={q} categories={categories} />
                <SortHeader label="Source" field="name" active={sort === "name"} direction={direction} q={q} categories={categories} />
                <th scope="col" style={{ padding: "8px 10px", fontSize: 11, textTransform: "uppercase", color: "var(--muted)" }}>Dataset</th>
                <SortHeader label="Ease" field="ease" active={sort === "ease"} direction={direction} q={q} categories={categories} />
                <SortHeader label="Demand (proxy)" field="payers" active={sort === "payers"} direction={direction} q={q} categories={categories} />
                <th scope="col" style={{ padding: "8px 10px", fontSize: 11, textTransform: "uppercase", color: "var(--muted)" }}>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((t) => (
                <tr key={t.host} data-prospect={t.host}>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)" }}>{t.rank}</td>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)" }}>
                    <Link href={`/sift/prospects/${encodeURIComponent(t.host)}`}>
                      <strong>{t.name}</strong>
                    </Link>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>{t.host}</div>
                  </td>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 13 }}>{t.dataset}</td>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 13 }}>{easeLabel(t.ease)}</td>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                    {t.domain_payers_7d ?? "—"}
                    {t.hits_are_proxy && <div style={{ fontSize: 11, color: "var(--muted)" }}>domain proxy</div>}
                  </td>
                  <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                    {t.verdict ? <span className="badge">{t.verdict}</span> : <span style={{ fontSize: 11, color: "var(--muted)" }}>unreviewed</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result.total > result.rows.length && (
        <p style={{ marginTop: 12, display: "flex", gap: 12 }}>
          {page > 1 && <Link href={href({ q, categories, sort, page: page - 1 })}>← previous</Link>}
          {result.showing.to < result.total && <Link href={href({ q, categories, sort, page: page + 1 })}>next →</Link>}
        </p>
      )}
    </main>
  );
}
