"use client";

/**
 * The prospects table: filters, infinite scroll, whole-row click.
 *
 * Client-side because it scrolls rather than paginates — the operator asked for no pager — and because a filter that reloads the page loses
 * the scroll position. It talks to `/api/prospects`, which is gated by the same session as this page, and it keeps the URL in step so a
 * filtered view can be sent to someone.
 *
 * Every row is one click target (`onClick` plus `tabIndex`/Enter) — a table where only the first cell is a link is a table that makes the
 * reader aim.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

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
  /** Joined from `events where decision = 'unserved'`; null means the log could not be read — never a zero. */
  requests: number | null;
  last_seen: string | null;
  chase_condition: "fewer_than_two_requests" | "single_utc_day" | "chased" | null;
}

const PAGE = 100;
const SORTS = [
  { value: "rank", label: "rank" },
  { value: "requests", label: "unserved requests" },
  { value: "payers", label: "domain payers / 7d" },
  { value: "value", label: "value" },
  { value: "name", label: "name" },
  { value: "ease", label: "ease" },
] as const;
type Sort = (typeof SORTS)[number]["value"];

/** The header already says UTC; the cell keeps the full date and time so two days never look like one. */
function utcTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const text = new Date(ms).toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 16)}`;
}

export function ProspectsTable({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [categories, setCategories] = useState<string[]>([]);
  const [verdicts, setVerdicts] = useState<string[]>([]);
  const [eases, setEases] = useState<string[]>([]);
  const [minPayers, setMinPayers] = useState(0);
  const [sort, setSort] = useState<Sort>("rank");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [demandConfigured, setDemandConfigured] = useState(true);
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
      for (const v of verdicts) sp.append("verdict", v);
      for (const e of eases) sp.append("ease", e);
      if (minPayers > 0) sp.set("minPayers", String(minPayers));
      if (sort !== "rank") sp.set("sort", sort);
      return sp;
    },
    [q, categories, verdicts, eases, minPayers, sort],
  );

  const load = useCallback(
    async (page: number, append: boolean) => {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      try {
        const res = await fetch(`/api/prospects?${query(page).toString()}`, { credentials: "include" });
        const data = (await res.json()) as { rows: Row[]; total: number; configured: boolean; demandConfigured?: boolean };
        setConfigured(data.configured);
        setDemandConfigured(data.demandConfigured !== false);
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
  }, [q, categories, verdicts, eases, minPayers, sort]);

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
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          verdict
          <select
            className="admin-input"
            value={verdicts[0] ?? ""}
            onChange={(e) => setVerdicts(e.target.value ? [e.target.value] : [])}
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
            onChange={(e) => setEases(e.target.value ? [e.target.value] : [])}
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
            onChange={(e) => setMinPayers(Number(e.target.value))}
            aria-label="Minimum paying agents per week"
          >
            <option value="0">any</option>
            <option value="10">≥ 10 / 7d</option>
            <option value="25">≥ 25 / 7d</option>
            <option value="50">≥ 50 / 7d</option>
            <option value="100">≥ 100 / 7d</option>
          </select>
        </label>
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          sort
          <select
            className="admin-input"
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort prospects"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </form>

      <p className="admin-meta">
        Showing <strong>{rows.length}</strong> of <strong>{total}</strong> · read 2026-12-12
        {categories.length > 0 && ` · ${categories.length} dataset filter${categories.length === 1 ? "" : "s"}`}
        {sort === "requests" && " · sorted by unserved requests, last 14 days"}
        {loading && " · loading…"}
      </p>

      {!configured && <p className="admin-card admin-card-pad">The database is not configured here, so the table cannot be read.</p>}
      {configured && !demandConfigured && (
        <p className="admin-card admin-card-pad">
          The unserved-request log could not be read here, so the request counts show <strong>—</strong> rather than 0. An unreadable log is not an
          empty one.
        </p>
      )}

      {rows.length > 0 && (
        <div className="admin-card" style={{ overflowX: "auto" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Dataset</th>
                <th scope="col">Location</th>
                <th scope="col">Route to data</th>
                <th scope="col">Time to monetise</th>
                <th scope="col">Ease</th>
                <th scope="col">Demand (proxy)</th>
                <th scope="col">
                  <button
                    type="button"
                    className="admin-sort"
                    onClick={() => setSort(sort === "requests" ? "rank" : "requests")}
                    aria-pressed={sort === "requests"}
                    title="Unserved requests in the last 14 days, excluding our probes, loadgen and operator-agent"
                  >
                    Requests, not callers {sort === "requests" ? "↓" : "↕"}
                  </button>
                </th>
                <th scope="col">Last seen (UTC)</th>
                <th scope="col">Verdict</th>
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
                  <td>
                    <strong>{r.name}</strong>
                    <div className="admin-cell-sub">{r.host}</div>
                  </td>
                  <td>{r.dataset}</td>
                  <td>
                    {r.region ?? (r.jurisdiction_level === "federal" ? "federal" : "—")}
                    <div className="admin-cell-sub">{r.country ?? "unverified"}{r.region_basis ? ` · ${r.region_basis}` : ""}</div>
                  </td>
                  <td>
                    {r.access_route ?? "—"}
                    {r.http_status && r.http_status !== 200 ? <div className="admin-cell-sub">HTTP {r.http_status}{r.evidence_date ? ` · read ${r.evidence_date}` : ""}</div> : null}
                  </td>
                  <td>{r.monetise_class ?? "—"}</td>
                  <td>{r.ease === "E" ? "easy" : r.ease === "M" ? "medium" : r.ease === "H" ? "hard" : (r.ease ?? "—")}</td>
                  <td>
                    {r.domain_payers_7d ?? "—"}
                    {r.hits_are_proxy && <div className="admin-cell-sub">domain proxy</div>}
                  </td>
                  <td>
                    {r.requests == null ? "—" : r.requests}
                    {r.chase_condition === "chased" && <div className="admin-cell-sub">chase threshold met</div>}
                    {r.chase_condition === "single_utc_day" && <div className="admin-cell-sub">one UTC day</div>}
                  </td>
                  <td>{r.last_seen == null ? "—" : utcTimestamp(r.last_seen)}</td>
                  <td>{r.verdict ? <span className="badge">{r.verdict}</span> : <span className="admin-meta">unreviewed</span>}</td>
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
