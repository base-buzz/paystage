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
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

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
}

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

export function ProspectsTable({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [categories, setCategories] = useState<string[]>([]);
  const [verdicts, setVerdicts] = useState<string[]>([]);
  const [eases, setEases] = useState<string[]>([]);
  const [minPayers, setMinPayers] = useState(0);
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
      for (const v of verdicts) sp.append("verdict", v);
      for (const e of eases) sp.append("ease", e);
      if (minPayers > 0) sp.set("minPayers", String(minPayers));
      return sp;
    },
    [q, categories, verdicts, eases, minPayers],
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
  }, [q, categories, verdicts, eases, minPayers]);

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
      </form>

      <p className="admin-meta">
        Showing <strong>{rows.length}</strong> of <strong>{total}</strong> · read 2026-12-12
        {categories.length > 0 && ` · ${categories.length} dataset filter${categories.length === 1 ? "" : "s"}`}
        {loading && " · loading…"}
      </p>

      {!configured && <p className="admin-card admin-card-pad">The database is not configured here, so the table cannot be read.</p>}

      {rows.length > 0 && (
        <div className="admin-card" style={{ overflowX: "auto" }}>
          <table className="admin-table" data-prospects-table>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Dataset</th>
                <th scope="col">Location</th>
                <th scope="col">Route to data</th>
                <th scope="col">Time to monetise</th>
                <th scope="col">Ease</th>
                <th scope="col">Demand (proxy)</th>
                <th scope="col" style={{ minWidth: 90 }}>Minted</th>
                <th scope="col">Endpoint live (probe)</th>
                <th scope="col">External paid calls</th>
                <th scope="col">Last external call</th>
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
                  <td data-label="Source">
                    <strong>{r.name}</strong>
                    <div className="admin-cell-sub">{r.host}</div>
                  </td>
                  <td data-label="Dataset">{r.dataset}</td>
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
