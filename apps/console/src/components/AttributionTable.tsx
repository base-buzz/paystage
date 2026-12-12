"use client";

import { useEffect, useMemo, useState } from "react";

import { AdminTable, type Col } from "@/components/admin/AdminTable";

/**
 * Per-seller attribution, computed **in the browser from the same CSV the index publishes** (#653).
 *
 * Deliberately not a server-side aggregate: the console Worker hit its CPU limit once tonight, and a page that re-queries the database to show numbers the CSV already
 * carries would add load to answer a question whose evidence is a file. Here the file *is* the input — if the two ever disagree, the CSV wins, because it is the thing
 * a reader can keep.
 *
 * The table itself is the shared `AdminTable` (admin table guide §2): whole-row click to the payee
 * on Basescan, numbers right-aligned and tabular, and a search that filters by payee. The predicate
 * is exported so `tests/admin-tables.test.ts` can prove a filter excludes a row and an empty filter
 * keeps it.
 */
interface TransferRow {
  tx_hash: string;
  settled_at: string;
  amount_usdc: string;
  pay_to: string;
}

export interface AttributionRow {
  payee: string;
  count: number;
  usdc: number;
  last: string;
}

export interface AttributionFilters {
  q: string;
}

/** The one predicate: an empty query keeps every row, a query must match the payee. */
export function matchesAttributionFilters(row: AttributionRow, filters: Partial<AttributionFilters> = {}): boolean {
  const q = (filters.q ?? "").trim().toLowerCase();
  return q === "" || row.payee.toLowerCase().includes(q);
}

export function AttributionTable() {
  const [rows, setRows] = useState<TransferRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    fetch("/api/index-transfers")
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const text = await res.text();
        const [header, ...lines] = text.trim().split("\n");
        const columns = header.split(",");
        const index = (name: string) => columns.indexOf(name);
        const parsed = lines.map((line) => {
          /** The CSV is written by us and has no embedded commas in these columns; a full parser would be the wrong complexity for a 4-field subset. */
          const cells = line.split(",");
          return {
            tx_hash: cells[index("tx_hash")] ?? "",
            settled_at: cells[index("settled_at")] ?? "",
            amount_usdc: cells[index("amount_usdc")] ?? "0",
            pay_to: cells[index("pay_to")] ?? "",
          };
        });
        setRows(parsed);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  const sellers = useMemo<AttributionRow[]>(() => {
    if (!rows) return [];
    const bySeller = new Map<string, { count: number; usdc: number; last: string }>();
    for (const row of rows) {
      const key = row.pay_to.toLowerCase();
      const entry = bySeller.get(key) ?? { count: 0, usdc: 0, last: row.settled_at };
      entry.count += 1;
      entry.usdc += Number(row.amount_usdc) || 0;
      if (row.settled_at > entry.last) entry.last = row.settled_at;
      bySeller.set(key, entry);
    }
    return [...bySeller.entries()]
      .map(([payee, entry]) => ({ payee, ...entry }))
      .sort((a, b) => b.count - a.count);
  }, [rows]);

  if (error) {
    return (
      <p className="admin-meta">
        The transfer list could not be read ({error}) — so this page shows nothing rather than a total it cannot support.
      </p>
    );
  }
  if (!rows) return <p className="admin-meta">Reading the transfer list…</p>;
  if (sellers.length === 0) {
    return <p className="admin-meta">No attributed transfers in the window — an empty list, not a missing one.</p>;
  }

  const filters: AttributionFilters = { q };
  const visible = sellers.filter((row) => matchesAttributionFilters(row, filters));

  const columns: Col<AttributionRow>[] = [
    {
      key: "payee",
      header: "payee",
      mono: true,
      render: (row) => `${row.payee.slice(0, 10)}…${row.payee.slice(-6)}`,
    },
    {
      key: "transfers",
      header: "transfers",
      align: "right",
      render: (row) => row.count,
    },
    {
      key: "usdc",
      header: "USDC",
      align: "right",
      mono: true,
      render: (row) => row.usdc.toFixed(6),
    },
    {
      key: "latest",
      header: "latest",
      render: (row) => `${row.last.replace("T", " ").slice(0, 16)} UTC`,
    },
  ];

  return (
    <>
      <p className="admin-meta">
        {rows.length} counted transfer{rows.length === 1 ? "" : "s"} across {sellers.length} payee
        {sellers.length === 1 ? "" : "s"}, from the same CSV this page links.
      </p>
      <form className="admin-toolbar" onSubmit={(event) => event.preventDefault()} role="search">
        <input
          type="search"
          className="admin-input"
          placeholder="Search a payee address"
          aria-label="Search attribution by payee address"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
      </form>
      <AdminTable
        rows={visible}
        columns={columns}
        rowKey={(row) => row.payee}
        rowHref={(row) => `https://basescan.org/address/${row.payee}`}
        filtered={q.trim() ? visible.length : undefined}
        emptyReason={`no payee matches "${q.trim()}" — clear the search`}
        source="api/index-transfers CSV"
      />
    </>
  );
}
