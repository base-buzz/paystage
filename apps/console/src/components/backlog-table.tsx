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
import type { PirRecord } from "@/lib/pir";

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
  /**
   * The row's PIR (#936), read from its own `raw` block. `null` on an open row with no review, and on a closed
   * row it is `missing` rather than silent — the page shows that state.
   */
  pir: PirRecord | null;
  /** Why a present PIR cannot be read as a pass; empty when it is valid. */
  pirProblems: string[];
};

type State = "all" | "open" | "done";

/** A URL and a row reference are links; a path or a sha is evidence a reader can follow in the repository. */
function evidenceHref(item: string): string | null {
  if (/^https?:\/\//i.test(item)) return item;
  if (/^#\d{1,4}$/.test(item)) return `#n${item.slice(1)}`;
  return null;
}

/**
 * A short label for the evidence list. The whole URL is in the link and its `title`; showing the host keeps a
 * long GitHub run URL from wrapping the column, and a path is shortened only when it is long enough to wrap.
 */
function evidenceLabel(item: string): string {
  if (/^https?:\/\//i.test(item)) {
    try {
      // The host is the readable part; the full URL is the href and the title. A truncated path is what a
      // reviewer reads as a broken link, and the link is not broken.
      return new URL(item).hostname;
    } catch {
      /* fall through to the generic label */
    }
  }
  if (item.length > 48) return `${item.slice(0, 22)}…${item.slice(-22)}`;
  return item;
}

/** The day the PIR rule landed; older closures are labelled `pre-rule` instead of red. */
const PIR_RULE_START = "2026-12-14";

/**
 * The PIR beside a closed row (#936).
 *
 * It shows the verdict first because that is the question the operator asked ("did this pass?"), then the date
 * and reviewer, then the evidence behind a disclosure. A closed row whose block has no PIR says `no PIR` rather
 * than rendering blank: the row's own sentence is that a PIR the page cannot read is the same as no PIR.
 */

/** The card layout's labels, so a stacked mobile cell still says which column it is. */
const COLUMN_LABEL: Record<string, string> = { n: "#", title: "Title", gate: "Gate", size: "Size", done: "State", pir: "PIR" };

function PirCell({ row }: { row: BacklogRow }) {
  if (!row.done) return <span className="muted">—</span>;
  if (!row.pir) {
    if (row.pirProblems.length > 0) {
      return (
        <span className="chip chip-pir-invalid" title={row.pirProblems.join("; ")}>
          invalid
        </span>
      );
    }
    // The 600+ rows struck before the rule are grandfathered by the check, not proof of a review. Saying
    // "no PIR" in red for all of them would make the column noise and hide the one row that matters: a new
    // closure without a review.
    if (row.closedAt && row.closedAt < PIR_RULE_START) {
      return (
        <span className="chip chip-pir-prerule" title="closed before the PIR rule (#936); the check grandfathers it">
          pre-rule
        </span>
      );
    }
    return (
      <span className="chip chip-pir-missing" title="closed with no PIR record in its backlog block">
        no PIR
      </span>
    );
  }
  const invalid = row.pirProblems.length > 0;
  const state = invalid ? "invalid" : row.pir.verdict;
  const reviewedAt = row.pir.reviewed_at.slice(0, 10);
  return (
    <div className="pir-cell">
      <span className={`chip chip-pir-${state}`} title={invalid ? row.pirProblems.join("; ") : undefined}>
        {state}
      </span>
      <span className="muted pir-meta">
        {reviewedAt} · {row.pir.reviewer}
      </span>
      {invalid ? <span className="pir-problem">{row.pirProblems[0]}</span> : null}
      {row.pir.verdict === "fail" && row.pir.remedial ? (
        <span className="pir-remedial" title={row.pir.remedial}>
          remedial: {row.pir.remedial.length > 160 ? `${row.pir.remedial.slice(0, 157)}…` : row.pir.remedial}
        </span>
      ) : null}
      <details className="pir-evidence">
        <summary>{row.pir.evidence.length} evidence</summary>
        <ul>
          {row.pir.evidence.map((item, index) => {
            const href = evidenceHref(item);
            return (
              <li key={`${index}-${item}`}>
                {href ? (
                  <a
                    href={href}
                    title={item}
                    target={href.startsWith("http") ? "_blank" : undefined}
                    rel={href.startsWith("http") ? "noreferrer" : undefined}
                  >
                    {evidenceLabel(item)}
                  </a>
                ) : (
                  <code title={item}>{evidenceLabel(item)}</code>
                )}
              </li>
            );
          })}
        </ul>
        <p className="pir-donewhen" title={row.pir.done_when}>
          done-when re-read: {row.pir.done_when.length > 180 ? `${row.pir.done_when.slice(0, 177)}…` : row.pir.done_when}
        </p>
      </details>
    </div>
  );
}

export function BacklogTable({ rows, initialState = "open" }: { rows: BacklogRow[]; initialState?: State }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "n", desc: false }]);
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [state, setState] = useState<State>(initialState);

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
        size: 130,
      },
      { accessorKey: "size", header: "Size", cell: (c) => c.getValue<string | null>() ?? "—", size: 64 },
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
        size: 120,
      },
      {
        id: "pir",
        header: "PIR",
        accessorFn: (r) => (!r.done ? "—" : r.pirProblems.length ? "invalid" : !r.pir ? "missing" : r.pir.verdict),
        cell: (c) => <PirCell row={c.row.original} />,
        size: 250,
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
      return `${r.n} ${r.title} ${r.gate ?? ""} ${r.summary ?? ""} ${r.closedAt ?? ""} ${r.pir?.verdict ?? ""} ${r.pir?.reviewer ?? ""} ${r.pir?.remedial ?? ""}`.toLowerCase().includes(q);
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
        {/* Fixed widths for the non-title columns, so a long gate chip or an open PIR disclosure cannot
            squeeze the title into a 250px column (#936). The title takes the remaining width. */}
        <colgroup>
          <col style={{ width: "4%" }} />
          <col style={{ width: "58%" }} />
          <col style={{ width: "9%" }} />
          <col style={{ width: "4%" }} />
          <col style={{ width: "8%" }} />
          <col style={{ width: "17%" }} />
        </colgroup>
        <TableHeader>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((h) => (
                <TableHead key={h.id}>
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
                  <TableCell key={cell.id}>
                    <div className="cell" data-label={COLUMN_LABEL[cell.column.id] ?? cell.column.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
