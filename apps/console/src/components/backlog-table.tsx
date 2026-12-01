"use client";

/**
 * The backlog as a shadcn data table: sort, filter, search, with @tanstack/react-table as the engine.
 *
 * Built from the shadcn Data Table contract — `useReactTable` + `getCoreRowModel` + `getSortedRowModel` + `getFilteredRowModel`, column defs
 * with `accessorKey`, `header` renderers and `sortingFn` — using the local `ui/table`, `ui/input` and `ui/button` primitives. The only new
 * dependency is `@tanstack/react-table`: `class-variance-authority` and `clsx` (the other two shadcn staples) last published 24 and 31 months
 * ago, both exit 2 from `scripts/npm-check.mjs`, so the variant maps are written out instead.
 *
 * Two behaviours that are ours, not shadcn's: **priority rows pin to the top of every sort** (they are the operator's own "do this next"), and
 * **a done row keeps its closing date visible** — a page that shows what is open without showing what closed is an inventory, not a record.
 */
import { useMemo, useState } from "react";
import {
  type ColumnDef,
  type SortingState,
  type ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

type State = "all" | "open" | "done";

export function BacklogTable({ rows }: { rows: BacklogRow[] }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "n", desc: false }]);
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [state, setState] = useState<State>("open");

  const columns = useMemo<ColumnDef<BacklogRow>[]>(
    () => [
      {
        accessorKey: "n",
        header: "#",
        cell: (c) => <span className="num">{c.getValue<number>()}</span>,
        sortingFn: "basic",
        size: 64,
      },
      {
        accessorKey: "title",
        header: "Title",
        cell: (c) => (
          <span className="backlog-title">
            <a href={`#n${c.row.original.n}`}>{c.getValue<string>()}</a>
            {c.row.original.priority ? <span className="chip chip-priority">priority</span> : null}
          </span>
        ),
      },
      {
        accessorKey: "gate",
        header: "Gate",
        cell: (c) => {
          const g = c.getValue<string | null>();
          if (!g || /^none/i.test(g)) return <span className="muted">—</span>;
          // the gate text is a sentence; the chip carries its first clause and the rest stays in the title attribute
          const short = g.split(" — ")[0].split(" - ")[0].slice(0, 42);
          return (
            <span className="chip chip-gate" title={g}>
              {short}
            </span>
          );
        },
        filterFn: (row, id, value: string) => (value === "gated" ? Boolean(row.getValue(id)) && !/^none/i.test(row.getValue(id)) : true),
      },
      { accessorKey: "size", header: "Size", cell: (c) => c.getValue<string | null>() ?? "—", size: 70 },
      {
        accessorKey: "done",
        header: "State",
        cell: (c) => {
          const r = c.row.original;
          return r.done ? (
            <span className="muted">done{r.closedAt ? ` · ${r.closedAt}` : ""}</span>
          ) : (
            <span className="chip chip-open">open</span>
          );
        },
      },
    ],
    [],
  );

  // the state filter is applied before the table sees the data, so "open" is a real filter and not a rendering trick
  const data = useMemo(() => {
    if (state === "all") return rows;
    return rows.filter((r) => (state === "done" ? r.done : !r.done));
  }, [rows, state]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters: filters, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setFilters,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: (row, _id, value: string) => {
      const q = String(value).toLowerCase();
      const r = row.original;
      return `${r.n} ${r.title} ${r.gate ?? ""} ${r.summary ?? ""} ${r.closedAt ?? ""}`.toLowerCase().includes(q);
    },
  });

  // priority pins to the top of whatever sort is active
  // `priority` is the string "top" | null, so compare truthiness — Number("top") is NaN and a NaN comparator silently does nothing
  const displayed = table.getRowModel().rows.slice().sort((a, b) => (b.original.priority ? 1 : 0) - (a.original.priority ? 1 : 0));

  return (
    <div className="backlog-table">
      <div className="backlog-toolbar">
        <Input
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          placeholder="search title, gate, summary…"
          aria-label="Search the backlog"
        />
        <div className="segmented" role="tablist" aria-label="State">
          {(["open", "done", "all"] as State[]).map((s) => (
            <Button
              key={s}
              variant={state === s ? "default" : "ghost"}
              size="sm"
              role="tab"
              aria-selected={state === s}
              onClick={() => setState(s)}
            >
              {s}
            </Button>
          ))}
          <Button
            variant={filters.some((f) => f.id === "gate") ? "default" : "ghost"}
            size="sm"
            onClick={() => setFilters((f) => (f.some((x) => x.id === "gate") ? [] : [{ id: "gate", value: "gated" }]))}
          >
            gated only
          </Button>
        </div>
        <span className="muted">{displayed.length} shown</span>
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
                Nothing matches that search or filter.
              </TableCell>
            </TableRow>
          ) : (
            displayed.map((row) => (
              <TableRow key={row.id} id={`n${row.original.n}`}>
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
