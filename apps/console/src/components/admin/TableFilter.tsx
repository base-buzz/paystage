"use client";

/**
 * One filter bar for every admin table (operator, 2026-12-19): a free-text search over the rendered rows plus a
 * select per low-cardinality column, built from the cells' own `data-label` attributes so a caller adds nothing.
 * The filtering is DOM-local: rows are toggled with `hidden`, so no data is re-fetched and the server render is
 * unchanged.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

const MAX_OPTIONS = 14;
const MAX_SELECTS = 4;

interface ColumnOption {
  label: string;
  values: string[];
}

export function TableFilter({
  head,
  children,
}: {
  head: readonly string[];
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [columns, setColumns] = useState<ColumnOption[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [counts, setCounts] = useState<{ shown: number; total: number } | null>(null);

  // Read the distinct per-column values from the rendered rows once (after mount).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rows = Array.from(root.querySelectorAll("tbody tr"));
    const byLabel = new Map<string, Map<string, number>>();
    for (const row of rows) {
      for (const cell of Array.from(row.querySelectorAll("td[data-label]"))) {
        const label = cell.getAttribute("data-label") ?? "";
        const text = (cell.textContent ?? "").trim();
        if (!label || !text || text === "—") continue;
        const countsForCell = byLabel.get(label) ?? new Map<string, number>();
        countsForCell.set(text, (countsForCell.get(text) ?? 0) + 1);
        byLabel.set(label, countsForCell);
      }
    }
    const found: ColumnOption[] = [];
    for (const [label, valueCounts] of byLabel) {
      if (valueCounts.size < 2 || valueCounts.size > MAX_OPTIONS) continue;
      found.push({ label, values: Array.from(valueCounts.keys()).sort((a, b) => a.localeCompare(b)) });
    }
    setColumns(found.slice(0, MAX_SELECTS));
  }, [children]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    const needle = query.trim().toLowerCase();
    const active = Object.entries(selected).filter(([, value]) => value !== "");
    let shown = 0;
    for (const row of rows) {
      let match = !needle || (row.textContent ?? "").toLowerCase().includes(needle);
      if (match) {
        for (const [label, value] of active) {
          const cell = row.querySelector(`td[data-label="${label.replace(/"/g, '\\"')}"]`);
          if ((cell?.textContent ?? "").trim() !== value) {
            match = false;
            break;
          }
        }
      }
      row.hidden = !match;
      if (match) shown += 1;
    }
    setCounts({ shown, total: rows.length });
  }, [query, selected, children]);

  const active = useMemo(() => Object.values(selected).some((value) => value !== "") || query.trim() !== "", [selected, query]);

  return (
    <>
      <div className="admin-filterbar" role="search" data-table-filter>
        <input
          type="search"
          aria-label="Filter table rows"
          placeholder="Filter…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="admin-filterbar-input"
        />
        {columns.map((column) => (
          <select
            key={column.label}
            aria-label={`Filter by ${column.label}`}
            value={selected[column.label] ?? ""}
            onChange={(event) => setSelected((prev) => ({ ...prev, [column.label]: event.target.value }))}
            className="admin-filterbar-select"
          >
            <option value="">{column.label}: all</option>
            {column.values.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        ))}
        {active ? (
          <button
            type="button"
            className="admin-filterbar-reset"
            onClick={() => {
              setQuery("");
              setSelected({});
            }}
          >
            Reset
          </button>
        ) : null}
        {counts && active ? (
          <span className="admin-filterbar-count" data-table-filter-count>
            {counts.shown} of {counts.total} rows
          </span>
        ) : null}
      </div>
      <div ref={rootRef}>{children}</div>
    </>
  );
}
