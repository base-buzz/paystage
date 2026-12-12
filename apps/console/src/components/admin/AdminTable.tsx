"use client";

/**
 * The one admin table — `docs/plan/admin-table-guide.md` §1–§2, implemented once.
 *
 * A page names its columns and hands over rows that are **already filtered, sorted and counted**
 * server-side. The component does the four things every admin table must do and nothing else:
 *
 *  1. bounded rows: at most `maxRows` (500 by default), with `showing N of M — narrow the filter`
 *     in the footer instead of a pager or an infinite scroll;
 *  2. sortable headers as `<Link>`s, so the sort lives in the URL (`?sort=ease&dir=asc`) and a
 *     filtered/sorted view can be sent to someone;
 *  3. one click target per row (`onClick` + `tabIndex` + Enter/Space), never a link in one cell;
 *  4. a footer line that says what the reader is looking at without hovering: row count, whether a
 *     filter narrowed it, the sort, the source and the compute time in NZ.
 *
 * Cells are text-left, numbers right-aligned and tabular, identifiers mono. A null is the caller's
 * job: `render` returns `—` with a `title` saying why (guide §2.8), because only the caller knows
 * the reason.
 *
 * No hooks are used on purpose: the table renders the same on the server and the client, so it can
 * be rendered by a server page (through a client wrapper that owns the column definitions) and by
 * `renderToStaticMarkup` in the tests without a router context.
 */
import Link from "next/link";
import type { ReactNode } from "react";

export type SortDir = "asc" | "desc";

export type Col<T> = {
  /** stable id, used in `?sort=` */
  key: string;
  header: string;
  align?: "left" | "right";
  mono?: boolean;
  sortable?: boolean;
  render: (row: T) => ReactNode;
  /** why a cell is null, as a tooltip (guide §2.8) */
  title?: (row: T) => string | undefined;
};

export type AdminSort = { key: string; dir: SortDir } | null;

export interface AdminTableProps<T> {
  rows: readonly T[];
  columns: readonly Col<T>[];
  rowKey: (row: T) => string;
  /** count before the 500-row bound; when larger than `rows.length` the footer says so */
  total?: number;
  /** count after filtering, for the footer's `filtered N` */
  filtered?: number;
  /** the sort the rows are already in; headers mark it and links toggle it */
  sort?: AdminSort;
  /** build the href for a sortable header; when absent a `sortable` column stays plain text */
  sortHref?: (key: string) => string;
  /** a destination for the whole row; when present the row is a click target */
  rowHref?: (row: T) => string;
  /** attributes on the `<tr>` (data hooks the page's own tests read) */
  rowAttrs?: (row: T) => Record<string, string | number | boolean | undefined> | undefined;
  /** extra `<tr>`s rendered in a `<tfoot>` (totals rows) */
  footerRows?: ReactNode;
  /** attributes on the `<table>` */
  tableAttrs?: Record<string, string | undefined>;
  caption?: ReactNode;
  /** footer provenance, e.g. "postgres:public.prospects" */
  source?: string;
  /** ISO timestamp; rendered as NZ local time with the zone named */
  computedAt?: string | null;
  /** one sentence for the empty state, with the reason and the way out (guide §2.6) */
  emptyReason?: string;
  /** hard bound; 500 by default per guide §2.1 */
  maxRows?: number;
}

const MAX_ROWS = 500;

const NZ_TIME = new Intl.DateTimeFormat("en-NZ", {
  timeZone: "Pacific/Auckland",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZoneName: "short",
});

function computedLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return NZ_TIME.format(new Date(ms));
}

export function AdminTable<T>({
  rows,
  columns,
  rowKey,
  total,
  filtered,
  sort = null,
  sortHref,
  rowHref,
  rowAttrs,
  footerRows,
  tableAttrs,
  caption,
  source,
  computedAt,
  emptyReason,
  maxRows = MAX_ROWS,
}: AdminTableProps<T>) {
  const shown = maxRows > 0 ? rows.slice(0, maxRows) : rows;
  const bounded = shown.length < rows.length;
  const cap = total ?? rows.length;
  const overBound = shown.length < cap;
  const sortedCol = sort ? columns.find((column) => column.key === sort.key) : undefined;
  const computed = computedLabel(computedAt);

  return (
    <>
      <div className="admin-table-wrap">
        <table className="admin-table" {...tableAttrs}>
          {caption ? <caption className="visually-hidden">{caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((column) => {
                const active = sort?.key === column.key;
                const indicator = active ? (sort?.dir === "asc" ? " ↑" : " ↓") : "";
                const order = active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none";
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={column.sortable ? order : undefined}
                    className={column.align === "right" ? "admin-num" : undefined}
                  >
                    {column.sortable && sortHref ? (
                      <Link href={sortHref(column.key)}>
                        {column.header}
                        <span aria-hidden="true">{indicator}</span>
                      </Link>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="admin-meta">
                  {emptyReason ?? "no rows to show — clear one filter"}
                </td>
              </tr>
            ) : (
              shown.map((row) => {
                const href = rowHref?.(row);
                const attrs = rowAttrs?.(row) ?? {};
                return (
                  <tr
                    key={rowKey(row)}
                    className={href ? "admin-row" : undefined}
                    tabIndex={href ? 0 : undefined}
                    role={href ? "link" : undefined}
                    onClick={
                      href
                        ? () => {
                            window.location.assign(href);
                          }
                        : undefined
                    }
                    onKeyDown={
                      href
                        ? (event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              window.location.assign(href);
                            }
                          }
                        : undefined
                    }
                    {...attrs}
                  >
                    {columns.map((column) => {
                      const title = column.title?.(row);
                      return (
                        <td
                          key={column.key}
                          title={title}
                          className={[column.align === "right" ? "admin-num" : "", column.mono ? "admin-mono" : ""]
                            .filter(Boolean)
                            .join(" ") || undefined}
                        >
                          {column.render(row)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
          {footerRows ? <tfoot>{footerRows}</tfoot> : null}
        </table>
      </div>

      <p className="admin-meta">
        {bounded || overBound
          ? `showing ${shown.length.toLocaleString("en-NZ")} of ${cap.toLocaleString("en-NZ")} — narrow the filter`
          : `${shown.length.toLocaleString("en-NZ")} ${shown.length === 1 ? "row" : "rows"}`}
        {typeof filtered === "number" ? ` · filtered ${filtered.toLocaleString("en-NZ")}` : ""}
        {sortedCol && sort ? ` · sorted ${sortedCol.header.toLowerCase()} ${sort.dir === "asc" ? "↑" : "↓"}` : ""}
        {source ? ` · ${source}` : ""}
        {computed ? ` · computed ${computed}` : ""}
      </p>
    </>
  );
}
