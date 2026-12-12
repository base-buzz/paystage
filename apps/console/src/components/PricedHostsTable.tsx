"use client";

import { useState } from "react";

import { AdminTable, type Col } from "@/components/admin/AdminTable";
import { visitStatusLabel, type PricedHostRow, type VisitState } from "@/lib/priced-hosts";
import { LISTINGS_FRESHNESS, priceDateLabel } from "@/lib/observatory-freshness";
import { withSettlementCost } from "@/lib/settlement-cost";

/**
 * Every priced host, with its price date, its three-state visit and the last status seen (#794, #795).
 *
 * R137: the observatory's `live` boolean carried a visit and a verdict at once. This table publishes
 * the visit as one of `confirmed` / `visited-unpriced` / `never-visited` and prints the last status
 * that produced it — the HTTP code (or "no HTTP answer"), the URL that was called and the date.
 * A row with no visit is never rendered as a verdict; a failed probe is a visit and says which failure.
 *
 * Rendered inside `<details>` so the page stays readable, but the rows are server-rendered and
 * present for a reader or a text browser even when the disclosure is closed. Nothing is filtered by
 * default: `tests/priced-hosts.test.ts` counts the `data-priced-host` rows against the committed
 * artefact, and `tests/provider-visits.test.ts` renders a fixture host in each of the three states.
 * Because that count is the page's evidence, this public table keeps every row; the 500-row admin
 * bound does not apply to a record whose whole value is its completeness.
 *
 * The price date and the visit date are separate columns on purpose. R125 found `cheapestUsd` moved
 * on 22 of 5,005 hosts while `checkedAt` moved on none, so the price's date is its capture ("price
 * captured 2026-11-30") and the check date is the record of when the observatory last visited
 * ("2026-11-20"). One date cannot stand for both.
 *
 * `matchesPricedHostFilters` is the pure predicate behind the visit/search controls, exercised by
 * `tests/admin-tables.test.ts`.
 */
export interface PricedHostFilters {
  visit?: VisitState | "all";
  q?: string;
}

/** The one predicate: empty filters keep every row, a set filter must match it. */
export function matchesPricedHostFilters(row: PricedHostRow, filters: Partial<PricedHostFilters> = {}): boolean {
  const visit = filters.visit ?? "all";
  if (visit !== "all" && row.visitState !== visit) return false;
  const q = (filters.q ?? "").trim().toLowerCase();
  return q === "" || row.host.toLowerCase().includes(q);
}

export function PricedHostsTable({ rows }: { rows: PricedHostRow[] }) {
  const [visit, setVisit] = useState<VisitState | "all">("all");
  const [q, setQ] = useState("");
  const recordDates = LISTINGS_FRESHNESS.rowDates.length > 0 ? LISTINGS_FRESHNESS.rowDates.join(", ") : "undated";
  const confirmed = rows.filter((row) => row.visitState === "confirmed").length;
  const visitedUnpriced = rows.filter((row) => row.visitState === "visited-unpriced").length;
  const neverVisited = rows.filter((row) => row.visitState === "never-visited").length;

  const filters: PricedHostFilters = { visit, q };
  const visible = rows.filter((row) => matchesPricedHostFilters(row, filters));

  const columns: Col<PricedHostRow>[] = [
    {
      key: "host",
      header: "host",
      mono: true,
      render: (row) => row.host,
    },
    {
      key: "cheapest",
      header: "cheapest call",
      align: "right",
      mono: true,
      render: (row) => withSettlementCost(row.priceText, row.priceUsd),
    },
    {
      key: "priceDate",
      header: "price captured",
      title: (row) => priceDateLabel(row.priceDate),
      render: (row) => (
        <span data-price-date={row.priceDate ?? "unknown"}>
          {row.priceDate ?? "price date unknown"}
        </span>
      ),
    },
    {
      key: "visit",
      header: "visit",
      render: (row) => row.visitState,
    },
    {
      key: "lastStatus",
      header: "last status seen",
      title: (row) => row.lastStatus?.note ?? undefined,
      render: (row) => visitStatusLabel(row),
    },
    {
      key: "checkedOn",
      header: "checked (record)",
      render: (row) => row.checkedOn ?? "no check date",
    },
  ];

  return (
    <details className="mt-4" data-provider-visits>
      <summary className="cursor-pointer text-sm font-bold text-ink">
        Open the full table — {rows.length.toLocaleString("en-US")} priced hosts ({confirmed.toLocaleString("en-US")} confirmed,{" "}
        {visitedUnpriced.toLocaleString("en-US")} visited-unpriced, {neverVisited.toLocaleString("en-US")} never-visited), with
        each price&apos;s capture date and the last status seen
      </summary>
      <div className="admin-toolbar mt-3">
        <input
          type="search"
          className="admin-input"
          placeholder="Search a host"
          aria-label="Search priced hosts by hostname"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <label className="admin-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          visit
          <select
            className="admin-input"
            value={visit}
            onChange={(event) => setVisit(event.target.value as VisitState | "all")}
            aria-label="Filter by visit state"
          >
            <option value="all">all</option>
            <option value="confirmed">confirmed</option>
            <option value="visited-unpriced">visited-unpriced</option>
            <option value="never-visited">never-visited</option>
          </select>
        </label>
      </div>
      <AdminTable
        rows={visible}
        columns={columns}
        rowKey={(row) => row.host}
        total={rows.length}
        filtered={visit !== "all" || q.trim() ? visible.length : undefined}
        maxRows={rows.length}
        rowAttrs={(row) => ({ "data-priced-host": row.host, "data-visit-state": row.visitState })}
        emptyReason={`no priced host matches ${q.trim() ? `"${q.trim()}"` : "that visit"}${visit !== "all" ? ` and visit=${visit}` : ""} — clear one filter`}
        caption={
          <>
            Every priced host in the committed {LISTINGS_FRESHNESS.captureDate ?? "undated"} capture, cheapest call first.
            The <em>price captured</em> column is the price&apos;s own date — the capture that observed it. The{" "}
            <em>visit</em> column is one of confirmed / visited-unpriced / never-visited; the <em>last status seen</em> column
            names the code, URL and date that produced it, or the failure (timeout, DNS, TLS) when no HTTP status answered.
            The <em>checked (record)</em> column is the observatory&apos;s own <code>checkedAt</code> record date
            {LISTINGS_FRESHNESS.rowDate ? ` — here every dated row reads ${LISTINGS_FRESHNESS.rowDate}` : ""}. A host with no
            visit reads <em>never-visited</em>, never as the observatory&apos;s answer from the {recordDates} check.
          </>
        }
      />
    </details>
  );
}
