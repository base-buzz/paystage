"use client";

/**
 * The backlog as the shared admin table: search, state and gate filters, and a sort that lives in the URL.
 *
 * The behaviour that is ours, not the guide's: **priority rows pin to the top of every sort** (they
 * are the operator's own "do this next"), and a done row keeps its closing date visible — a page
 * that shows what is open without showing what closed is an inventory, not a record.
 *
 * `@tanstack/react-table` is no longer the engine. The table is one bounded list, the filters are a
 * pure predicate the test suite can call, and the sort is a `<Link>` in `AdminTable`; a client-side
 * table engine was doing three jobs the URL now does.
 *
 * `matchesBacklogFilters` is exported for `tests/admin-tables.test.ts`: excluding a row and keeping
 * one are checked there, not by eye.
 */
import { useState } from "react";

import { AdminTable, type AdminSort, type Col } from "@/components/admin/AdminTable";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type BacklogRow = {
  n: number;
  title: string;
  done: boolean;
  size: string | null;
  gate: string | null;
  summary: string | null;
  closedAt: string | null;
  /** the export writes "top" or null */
  priority: string | null;
};

export type BacklogState = "all" | "open" | "done";

export interface BacklogFilters {
  q: string;
  state: BacklogState;
  gatedOnly: boolean;
}

export const EMPTY_BACKLOG_FILTERS: BacklogFilters = { q: "", state: "open", gatedOnly: false };

/** The one predicate: empty filters keep every row, a set filter must match it. */
export function matchesBacklogFilters(row: BacklogRow, filters: Partial<BacklogFilters> = {}): boolean {
  const state = filters.state ?? "all";
  if (state !== "all" && (state === "done") !== row.done) return false;
  if (filters.gatedOnly && (!row.gate || /^none/i.test(row.gate))) return false;
  const q = (filters.q ?? "").trim().toLowerCase();
  if (q) {
    const haystack = `${row.n} ${row.title} ${row.gate ?? ""} ${row.summary ?? ""} ${row.closedAt ?? ""}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

const SORT_KEYS = new Set(["n", "title", "gate", "size", "done"]);

function sortFromParams(key: string | null | undefined, dir: string | null | undefined): AdminSort {
  if (!key || !SORT_KEYS.has(key)) return null;
  return { key, dir: dir === "desc" ? "desc" : "asc" };
}

function compare(a: BacklogRow, b: BacklogRow, sort: AdminSort): number {
  if (!sort) return a.n - b.n;
  const direction = sort.dir === "asc" ? 1 : -1;
  const pick = (row: BacklogRow): string | number | boolean | null => {
    if (sort.key === "n") return row.n;
    if (sort.key === "title") return row.title;
    if (sort.key === "gate") return row.gate;
    if (sort.key === "size") return row.size;
    return row.done;
  };
  const left = pick(a);
  const right = pick(b);
  // A null sorts last in both directions, so "no gate" is never the top of a gate sort.
  if (left === null || left === undefined) return right === null || right === undefined ? a.n - b.n : 1;
  if (right === null || right === undefined) return -1;
  if (left < right) return -1 * direction;
  if (left > right) return 1 * direction;
  return a.n - b.n;
}

export function BacklogTable({
  rows,
  sortKey,
  sortDir,
}: {
  rows: BacklogRow[];
  sortKey?: string | null;
  sortDir?: string | null;
}) {
  const [q, setQ] = useState("");
  const [state, setState] = useState<BacklogState>("open");
  const [gatedOnly, setGatedOnly] = useState(false);
  const sort = sortFromParams(sortKey, sortDir) ?? { key: "n", dir: "asc" as const };
  const filters: BacklogFilters = { q, state, gatedOnly };

  const visible = rows.filter((row) => matchesBacklogFilters(row, filters)).sort((a, b) => {
    // priority pins to the top of whatever sort is active
    const priority = (b.priority ? 1 : 0) - (a.priority ? 1 : 0);
    return priority !== 0 ? priority : compare(a, b, sort);
  });

  const columns: Col<BacklogRow>[] = [
    {
      key: "n",
      header: "#",
      align: "right",
      sortable: true,
      render: (row) => row.n,
    },
    {
      key: "title",
      header: "Title",
      sortable: true,
      render: (row) => (
        <span className="backlog-title">
          <a href={`#n${row.n}`}>{row.title}</a>
          {row.priority ? <span className="chip chip-priority">priority</span> : null}
        </span>
      ),
    },
    {
      key: "gate",
      header: "Gate",
      sortable: true,
      title: (row) => row.gate ?? "no gate recorded",
      render: (row) => {
        if (!row.gate || /^none/i.test(row.gate)) return <span className="muted">—</span>;
        // the gate text is a sentence; the chip carries its first clause and the rest stays in the title attribute
        const short = row.gate.split(" — ")[0].split(" - ")[0].slice(0, 42);
        return (
          <span className="chip chip-gate" title={row.gate}>
            {short}
          </span>
        );
      },
    },
    {
      key: "size",
      header: "Size",
      sortable: true,
      title: (row) => (row.size ? undefined : "the export did not record a size"),
      render: (row) => row.size ?? "—",
    },
    {
      key: "done",
      header: "State",
      sortable: true,
      render: (row) =>
        row.done ? (
          <span className="muted">done{row.closedAt ? ` · ${row.closedAt}` : ""}</span>
        ) : (
          <span className="chip chip-open">open</span>
        ),
    },
  ];

  const sortHref = (key: string): string => {
    const nextDir = sort?.key === key ? (sort.dir === "asc" ? "desc" : "asc") : "asc";
    return `/backlog?sort=${encodeURIComponent(key)}&dir=${nextDir}`;
  };

  const active = q.trim() !== "" || state !== "open" || gatedOnly;
  const emptyReason = `no rows match ${[
    q.trim() ? `"${q.trim()}"` : "",
    state !== "open" ? `state=${state}` : "",
    gatedOnly ? "gated only" : "",
  ]
    .filter(Boolean)
    .join(" and ")} — clear one filter`;

  return (
    <div>
      <div className="admin-toolbar">
        <Input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="search title, gate, summary…"
          aria-label="Search the backlog"
        />
        <div className="segmented" role="tablist" aria-label="Backlog state">
          {(["open", "done", "all"] as BacklogState[]).map((value) => (
            <Button
              key={value}
              variant={state === value ? "default" : "ghost"}
              size="sm"
              role="tab"
              aria-selected={state === value}
              aria-label={`Filter to ${value} rows`}
              onClick={() => setState(value)}
            >
              {value}
            </Button>
          ))}
          <Button
            variant={gatedOnly ? "default" : "ghost"}
            size="sm"
            aria-label="Filter to gated rows only"
            onClick={() => setGatedOnly((value) => !value)}
          >
            gated only
          </Button>
        </div>
      </div>

      <AdminTable
        rows={visible}
        columns={columns}
        rowKey={(row) => String(row.n)}
        rowAttrs={(row) => ({ id: `n${row.n}` })}
        rowHref={(row) => `#n${row.n}`}
        sort={sort}
        sortHref={sortHref}
        filtered={active ? visible.length : undefined}
        emptyReason={emptyReason}
        source="backlog_rows"
      />
      <p className="admin-meta">priority rows pin to the top of every sort · read from the queue&apos;s own table</p>
    </div>
  );
}
