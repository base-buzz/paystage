"use client";

/**
 * The manifest as a data table — the same contract as the shipped backlog table (`backlog-table.tsx`):
 * `@tanstack/react-table` with core/sorted/filtered row models, the local `ui/table`, `ui/input` and
 * `ui/button` primitives, and the page's own table styles. No second table pattern.
 *
 * The columns are the plan's: `id · lever · question · settled_by · status · produced_rows`. Every column
 * sorts; lever and status filter; the search box covers the question and what settles it. `produced_rows`
 * is the provenance link — a seed that produced backlog rows can be read backwards from here.
 */
import { useMemo, useState } from "react";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type ManifestRow = {
  id: string;
  lever: "D" | "R" | "T" | "P";
  question: string;
  settled_by: string;
  status: "open" | "promoted" | "rejected" | "answered";
  produced_rows: string[] | null;
  feeds: string | null;
  promoted_to: string | null;
  rejected_reason: string | null;
};

const LEVERS = ["D", "R", "T", "P"] as const;
const STATUSES = ["open", "promoted", "rejected", "answered"] as const;

const LEVER_LABEL: Record<(typeof LEVERS)[number], string> = {
  D: "D · demand",
  R: "R · reach",
  T: "T · trust",
  P: "P · price",
};

/** `#665` and `665` both address the backlog row whose anchor is `n665`. */
function backlogHref(id: string): string | null {
  const bare = id.replace(/^#/, "");
  return /^\d+$/.test(bare) ? `/backlog#n${bare}` : null;
}

export function ManifestTable({ rows }: { rows: ManifestRow[] }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "id", desc: false }]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [lever, setLever] = useState<(typeof LEVERS)[number] | "all">("all");
  const [status, setStatus] = useState<(typeof STATUSES)[number] | "all">("all");

  const columns = useMemo<ColumnDef<ManifestRow>[]>(
    () => [
      {
        accessorKey: "id",
        header: "id",
        cell: (c) => <span className="num">{c.getValue<string>()}</span>,
        size: 90,
      },
      {
        accessorKey: "lever",
        header: "lever",
        cell: (c) => <span className="chip">{LEVER_LABEL[c.getValue<ManifestRow["lever"]>()]}</span>,
        size: 110,
      },
      {
        accessorKey: "question",
        header: "question",
        cell: (c) => <span>{c.getValue<string>()}</span>,
      },
      {
        accessorKey: "settled_by",
        header: "settled_by",
        cell: (c) => <span className="muted">{c.getValue<string>()}</span>,
      },
      {
        accessorKey: "status",
        header: "status",
        cell: (c) => {
          const s = c.getValue<ManifestRow["status"]>();
          return <span className={`chip chip-${s}`}>{s}</span>;
        },
        size: 110,
      },
      {
        id: "produced_rows",
        accessorFn: (row) => (row.produced_rows ?? []).join(" "),
        header: "produced_rows",
        cell: (c) => {
          const list = c.row.original.produced_rows ?? [];
          if (list.length === 0) return <span className="muted">—</span>;
          return (
            <span className="manifest-rows">
              {list.map((id) => {
                const href = backlogHref(id);
                return href ? (
                  <a key={id} href={href} className="chip">
                    {id}
                  </a>
                ) : (
                  <span key={id} className="chip">
                    {id}
                  </span>
                );
              })}
            </span>
          );
        },
        size: 140,
      },
    ],
    [],
  );

  // The two filters are applied before the table sees the data, so a filtered view is a real filter.
  const data = useMemo(
    () =>
      rows.filter(
        (row) => (lever === "all" || row.lever === lever) && (status === "all" || row.status === status),
      ),
    [rows, lever, status],
  );

  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: (row, _id, value: string) => {
      const q = String(value).toLowerCase();
      const r = row.original;
      return `${r.question} ${r.settled_by}`.toLowerCase().includes(q);
    },
  });

  const displayed = table.getRowModel().rows;
  const counts = {
    D: rows.filter((r) => r.lever === "D").length,
    R: rows.filter((r) => r.lever === "R").length,
    T: rows.filter((r) => r.lever === "T").length,
    P: rows.filter((r) => r.lever === "P").length,
    open: rows.filter((r) => r.status === "open").length,
    promoted: rows.filter((r) => r.status === "promoted").length,
    rejected: rows.filter((r) => r.status === "rejected").length,
    answered: rows.filter((r) => r.status === "answered").length,
  };

  return (
    <div className="backlog-table">
      <div className="backlog-toolbar">
        <Input
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          placeholder="search question and settled_by…"
          aria-label="Search the manifest"
        />
        <span className="muted">{displayed.length} shown</span>
      </div>

      <div className="manifest-filters">
        <div className="segmented" role="group" aria-label="Lever">
          <Button variant={lever === "all" ? "default" : "ghost"} size="sm" onClick={() => setLever("all")}>
            all levers
          </Button>
          {LEVERS.map((l) => (
            <Button key={l} variant={lever === l ? "default" : "ghost"} size="sm" onClick={() => setLever(l)}>
              {l} ({counts[l]})
            </Button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Status">
          <Button variant={status === "all" ? "default" : "ghost"} size="sm" onClick={() => setStatus("all")}>
            all status
          </Button>
          {STATUSES.map((s) => (
            <Button key={s} variant={status === s ? "default" : "ghost"} size="sm" onClick={() => setStatus(s)}>
              {s} ({counts[s]})
            </Button>
          ))}
        </div>
      </div>

      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((h) => (
                <TableHead key={h.id} style={{ width: h.column.columnDef.size }}>
                  {h.isPlaceholder ? null : (
                    <button
                      type="button"
                      className={h.column.getCanSort() ? "sortable" : undefined}
                      onClick={h.column.getToggleSortingHandler()}
                    >
                      {flexRender(h.column.columnDef.header, h.getContext())}
                      {{ asc: " ▲", desc: " ▼" }[h.column.getIsSorted() as string] ?? ""}
                    </button>
                  )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {displayed.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="muted">
                {rows.length === 0
                  ? "The seed table returned no rows. That is a read result, not an error — check the import has run."
                  : "Nothing matches that search or filter."}
              </TableCell>
            </TableRow>
          ) : (
            displayed.map((row) => (
              <TableRow key={row.id} id={row.original.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
