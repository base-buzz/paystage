"use client";

/**
 * The prospects table — the reference implementation (admin table guide, 2026-12-12).
 *
 * It keeps the operator-approved behaviour and drops the two things the guide bans: the pager and
 * infinite scroll. Rows are fetched already filtered and sorted by `/api/prospects`
 * (bounded at 500), `AdminTable` renders them, every header is a `<Link>` that puts the sort in the
 * URL, and a whole row opens the prospect.
 *
 * `matchesProspectsFilters` is the pure predicate behind the controls: the test suite calls it with
 * an excluded row and with an empty filter, because "a filter actually filters" is checked by a test,
 * not by eye (guide §2.3).
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { AdminTable, type AdminSort, type Col } from "@/components/admin/AdminTable";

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
  canonical_publisher: boolean | null;
}

export interface ProspectFilters {
  q: string;
  categories: string[];
  verdicts: string[];
  eases: string[];
  minPayers: number;
}

export const EMPTY_PROSPECT_FILTERS: ProspectFilters = {
  q: "",
  categories: [],
  verdicts: [],
  eases: [],
  minPayers: 0,
};

const SORT_KEYS = new Set(["host", "name", "category", "ease", "domain_payers_7d", "verdict", "country"]);
const NUMERIC_SORTS = new Set(["domain_payers_7d"]);

function asFilterList(value: string | null | undefined): string[] {
  return value ? value.split(",").filter(Boolean) : [];
}

/** The one predicate: empty filters keep every row, a set filter must match it (guide §2.3). */
export function matchesProspectsFilters(
  row: Row,
  filters: Partial<ProspectFilters> = {},
): boolean {
  const q = (filters.q ?? "").trim().toLowerCase();
  if (q) {
    const haystack = `${row.name} ${row.host} ${row.dataset}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  const categories = filters.categories ?? [];
  if (categories.length > 0 && !categories.some((value) => value.toLowerCase() === row.category.toLowerCase())) {
    return false;
  }
  const verdicts = filters.verdicts ?? [];
  if (verdicts.length > 0 && !verdicts.some((value) => value.toLowerCase() === (row.verdict ?? "").toLowerCase())) {
    return false;
  }
  const eases = filters.eases ?? [];
  if (eases.length > 0 && !eases.some((value) => value.toLowerCase() === (row.ease ?? "").toLowerCase())) {
    return false;
  }
  const minPayers = filters.minPayers ?? 0;
  if (minPayers > 0 && (row.domain_payers_7d === null || row.domain_payers_7d < minPayers)) return false;
  return true;
}

function filtersAreActive(filters: ProspectFilters): boolean {
  return (
    filters.q.trim() !== "" ||
    filters.categories.length > 0 ||
    filters.verdicts.length > 0 ||
    filters.eases.length > 0 ||
    filters.minPayers > 0
  );
}

function sortFromParams(key: string | null | undefined, dir: string | null | undefined): AdminSort {
  if (!key || !SORT_KEYS.has(key)) return null;
  const fallback = NUMERIC_SORTS.has(key) ? "desc" : "asc";
  return { key, dir: dir === "asc" || dir === "desc" ? dir : fallback };
}

function filterParams(filters: ProspectFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q.trim());
  for (const category of filters.categories) params.append("category", category);
  for (const verdict of filters.verdicts) params.append("verdict", verdict);
  for (const ease of filters.eases) params.append("ease", ease);
  if (filters.minPayers > 0) params.set("minPayers", String(filters.minPayers));
  return params;
}

export function ProspectsTable({
  initialQuery = "",
  initialCategory = "",
  initialVerdict = "",
  initialEase = "",
  initialMinPayers = 0,
  initialSort,
  initialDir,
  categories = [],
}: {
  initialQuery?: string;
  initialCategory?: string;
  initialVerdict?: string;
  initialEase?: string;
  initialMinPayers?: number;
  initialSort?: string | null;
  initialDir?: string | null;
  categories?: readonly string[];
}) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [selectedCategories, setSelectedCategories] = useState<string[]>(asFilterList(initialCategory));
  const [verdicts, setVerdicts] = useState<string[]>(asFilterList(initialVerdict));
  const [eases, setEases] = useState<string[]>(asFilterList(initialEase));
  const [minPayers, setMinPayers] = useState(initialMinPayers);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const sort = sortFromParams(initialSort, initialDir);

  const filters: ProspectFilters = { q, categories: selectedCategories, verdicts, eases, minPayers };
  const active = filtersAreActive(filters);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      try {
        const params = filterParams(filters);
        params.set("pageSize", "500");
        if (sort) {
          params.set("sort", sort.key);
          params.set("dir", sort.dir);
        }
        const res = await fetch(`/api/prospects?${params.toString()}`, { credentials: "include", signal });
        const data = (await res.json()) as { rows: Row[]; total: number; configured: boolean };
        setConfigured(data.configured);
        setTotal(data.total);
        // The endpoint filters server-side; this applies the same predicate so the visible rows and
        // the tested rule cannot drift apart.
        setRows(data.rows.filter((row) => matchesProspectsFilters(row, filters)));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, selectedCategories, verdicts, eases, minPayers, sort?.key, sort?.dir],
  );

  // A filter change restarts from one bounded read; the URL follows so the view is linkable.
  useEffect(() => {
    const controller = new AbortController();
    const params = filterParams(filters);
    if (sort) {
      params.set("sort", sort.key);
      params.set("dir", sort.dir);
    }
    const query = params.toString();
    router.replace(query ? `/prospects?${query}` : "/prospects", { scroll: false });
    void load(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, selectedCategories, verdicts, eases, minPayers, sort?.key, sort?.dir]);

  const sortHref = (key: string): string => {
    const nextDir = sort?.key === key ? (sort.dir === "asc" ? "desc" : "asc") : NUMERIC_SORTS.has(key) ? "desc" : "asc";
    const params = filterParams(filters);
    params.set("sort", key);
    params.set("dir", nextDir);
    return `/prospects?${params.toString()}`;
  };

  const emptyReason = active
    ? `no rows match ${[
        q.trim() ? `"${q.trim()}"` : "",
        selectedCategories.length ? `category=${selectedCategories.join("|")}` : "",
        verdicts.length ? `verdict=${verdicts.join("|")}` : "",
        eases.length ? `ease=${eases.join("|")}` : "",
        minPayers > 0 ? `≥ ${minPayers} payers / 7d` : "",
      ]
        .filter(Boolean)
        .join(" and ")} — clear one filter`
    : "the prospects table is empty — the database answered with no rows";

  const columns: Col<Row>[] = [
    {
      key: "host",
      header: "Host",
      mono: true,
      sortable: true,
      render: (row) => row.host,
    },
    {
      key: "name",
      header: "Name",
      sortable: true,
      render: (row) => <strong>{row.name}</strong>,
    },
    {
      key: "category",
      header: "Category",
      sortable: true,
      render: (row) => row.category,
    },
    {
      key: "dataset",
      header: "Dataset",
      render: (row) => row.dataset,
    },
    {
      key: "country",
      header: "Location",
      sortable: true,
      title: (row) => (row.country ? undefined : "the research has no country for this source"),
      render: (row) => (
        <>
          {row.region ?? (row.jurisdiction_level === "federal" ? "federal" : "—")}
          <div className="admin-cell-sub">
            {row.country ?? "unverified"}
            {row.region_basis ? ` · ${row.region_basis}` : ""}
          </div>
        </>
      ),
    },
    {
      key: "access_route",
      header: "Route to data",
      render: (row) => (
        <>
          {row.access_route ?? "—"}
          {row.http_status && row.http_status !== 200 ? <div className="admin-cell-sub">HTTP {row.http_status}</div> : null}
        </>
      ),
    },
    {
      key: "monetise_class",
      header: "Time to monetise",
      title: (row) => (row.monetise_class ? undefined : "the scan did not classify how this source would monetise"),
      render: (row) => row.monetise_class ?? "—",
    },
    {
      key: "ease",
      header: "Ease",
      sortable: true,
      title: (row) => (row.ease ? undefined : "no ease rating was recorded"),
      render: (row) => (row.ease === "E" ? "easy" : row.ease === "M" ? "medium" : row.ease === "H" ? "hard" : (row.ease ?? "—")),
    },
    {
      key: "domain_payers_7d",
      header: "Demand (proxy)",
      align: "right",
      sortable: true,
      title: (row) => (row.hits_are_proxy ? "domain-level proxy, not a request log" : undefined),
      render: (row) => (
        <>
          {row.domain_payers_7d ?? "—"}
          {row.hits_are_proxy && row.domain_payers_7d !== null ? <div className="admin-cell-sub">domain proxy</div> : null}
        </>
      ),
    },
    {
      key: "verdict",
      header: "Verdict",
      sortable: true,
      title: (row) => (row.verdict ? undefined : "no verdict yet — the source has been scanned, not read"),
      render: (row) =>
        row.verdict ? <span className="badge">{row.verdict}</span> : <span className="admin-meta">unreviewed</span>,
    },
  ];

  return (
    <div>
      <form className="admin-toolbar" onSubmit={(event) => event.preventDefault()}>
        <input
          type="search"
          className="admin-input"
          placeholder="Search name, host or dataset"
          aria-label="Search prospects by name, host or dataset"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          category
          <select
            className="admin-input"
            value={selectedCategories[0] ?? ""}
            onChange={(event) => setSelectedCategories(event.target.value ? [event.target.value] : [])}
            aria-label="Filter by category"
          >
            <option value="">any</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          verdict
          <select
            className="admin-input"
            value={verdicts[0] ?? ""}
            onChange={(event) => setVerdicts(event.target.value ? [event.target.value] : [])}
            aria-label="Filter by verdict"
          >
            <option value="">any</option>
            <option value="approach">approach</option>
            <option value="build">build</option>
            <option value="reject">reject</option>
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          ease
          <select
            className="admin-input"
            value={eases[0] ?? ""}
            onChange={(event) => setEases(event.target.value ? [event.target.value] : [])}
            aria-label="Filter by ease"
          >
            <option value="">any</option>
            <option value="E">easy</option>
            <option value="M">medium</option>
            <option value="H">hard</option>
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          demand
          <select
            className="admin-input"
            value={String(minPayers)}
            onChange={(event) => setMinPayers(Number(event.target.value))}
            aria-label="Minimum paying agents per week"
          >
            <option value="0">any</option>
            <option value="10">≥ 10 / 7d</option>
            <option value="25">≥ 25 / 7d</option>
            <option value="50">≥ 50 / 7d</option>
            <option value="100">≥ 100 / 7d</option>
          </select>
        </label>
        {active ? (
          <button
            type="button"
            className="admin-button"
            onClick={() => {
              setQ("");
              setSelectedCategories([]);
              setVerdicts([]);
              setEases([]);
              setMinPayers(0);
            }}
          >
            Clear filters
          </button>
        ) : null}
      </form>

      {!configured ? (
        <p className="admin-card admin-card-pad">The database is not configured here, so the table cannot be read.</p>
      ) : (
        <AdminTable
          rows={rows}
          columns={columns}
          rowKey={(row) => row.host}
          total={total}
          filtered={active ? total : undefined}
          sort={sort}
          sortHref={sortHref}
          rowHref={(row) => `/prospects/${encodeURIComponent(row.host)}`}
          computedAt={null}
          source="postgres:public.prospects"
          emptyReason={emptyReason}
        />
      )}
      {loading ? <p className="admin-meta">loading…</p> : null}
    </div>
  );
}
