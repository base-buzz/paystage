"use client";

import { useMemo, useState } from "react";

/**
 * The queue, as something you can interrogate instead of scroll (#659).
 *
 * Three behaviours, no new dependency: **search** across the title, the gate and the summary; **filters** for the questions actually asked — what is open, what is closed,
 * what is gated, what is next, what changed this week; and **priority pinned first** in every view, because a `priority: top` row that sorts by number is a row the eye
 * lands on third.
 *
 * The page stays a server component and this file stays small on purpose: `apps/console` has no Tailwind, no `components/ui` and no table library, and adding a UI stack
 * to an app serving four live properties is its own decision rather than a page tweak. The shape here swaps to `@tanstack/react-table` later without touching the page.
 */
export interface BacklogItem {
  n: number;
  title: string;
  done: boolean;
  size: string | null;
  summary: string | null;
  doneWhen: string | null;
  gate: string | null;
  priority?: string | null;
  closedAt?: string | null;
  ref: string | null;
}

type Filter = "open" | "done" | "gated" | "priority" | "week" | "all";

const WEEK = 7 * 86_400_000;

export function BacklogFilter({ items, now }: { items: BacklogItem[]; now: number }) {
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [ascending, setAscending] = useState(true);

  const thisWeek = (item: BacklogItem) => Boolean(item.done && item.closedAt && now - Date.parse(item.closedAt) <= WEEK);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (item: BacklogItem) =>
      !q || `${item.n} ${item.title} ${item.gate ?? ""} ${item.summary ?? ""}`.toLowerCase().includes(q);

    const selected = items.filter((item) => {
      if (!matches(item)) return false;
      switch (filter) {
        case "open":
          return !item.done;
        case "done":
          return item.done;
        case "gated":
          return !item.done && Boolean(item.gate);
        case "priority":
          return Boolean(item.priority);
        case "week":
          return thisWeek(item);
        default:
          return true;
      }
    });

    /** Priority first in every view, then the number in the chosen direction. A pinned row is the answer to "what is next". */
    return selected.sort((a, b) => {
      const pinned = Number(Boolean(b.priority)) - Number(Boolean(a.priority));
      if (pinned !== 0) return pinned;
      return ascending ? a.n - b.n : b.n - a.n;
    });
  }, [items, filter, query, ascending, now]);

  const counts = {
    open: items.filter((i) => !i.done).length,
    done: items.filter((i) => i.done).length,
    gated: items.filter((i) => !i.done && i.gate).length,
    priority: items.filter((i) => i.priority).length,
    week: items.filter(thisWeek).length,
    all: items.length,
  };

  const label: Record<Filter, string> = {
    open: "open",
    done: "done",
    gated: "gated",
    priority: "priority",
    week: "closed this week",
    all: "all",
  };

  return (
    <section>
      <div className="lp-note" style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem 0.75rem", alignItems: "center", margin: "1rem 0" }}>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="search title, gate or summary"
          aria-label="Search the backlog"
          style={{ padding: "0.35rem 0.5rem", font: "inherit", border: "1px solid currentColor", borderRadius: 3, minWidth: "16rem" }}
        />
        {(Object.keys(label) as Filter[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            style={{
              padding: "0.3rem 0.55rem",
              font: "inherit",
              borderRadius: 3,
              border: "1px solid currentColor",
              background: filter === key ? "currentColor" : "transparent",
              color: filter === key ? "var(--paper, #fff)" : "inherit",
              cursor: "pointer",
              opacity: filter === key ? 1 : 0.75,
            }}
          >
            {label[key]} ({counts[key]})
          </button>
        ))}
        <button
          type="button"
          onClick={() => setAscending((value) => !value)}
          style={{ padding: "0.3rem 0.55rem", font: "inherit", border: "1px solid currentColor", borderRadius: 3, background: "transparent", cursor: "pointer" }}
        >
          {ascending ? "id ↑" : "id ↓"}
        </button>
      </div>

      <p className="lp-note" aria-live="polite">
        {rows.length} row{rows.length === 1 ? "" : "s"} · showing <strong>{label[filter]}</strong>
        {query ? ` · matching “${query}”` : ""}
      </p>

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.92rem" }}>
        <thead>
          <tr style={{ textAlign: "left", opacity: 0.6 }}>
            <th style={{ padding: "0.4rem 0.5rem" }}>#</th>
            <th style={{ padding: "0.4rem 0.5rem" }}>claim</th>
            <th style={{ padding: "0.4rem 0.5rem" }}>gate</th>
            <th style={{ padding: "0.4rem 0.5rem" }}>status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => (
            <tr key={item.n} id={`n${item.n}`} style={{ borderTop: "1px solid rgba(128,128,128,0.25)", verticalAlign: "top" }}>
              <td style={{ padding: "0.45rem 0.5rem", fontVariantNumeric: "tabular-nums" }}>{item.n}</td>
              <td style={{ padding: "0.45rem 0.5rem" }}>
                <strong>{item.title}</strong>
                {item.priority ? (
                  <span style={{ marginLeft: 6, padding: "0 4px", border: "1px solid currentColor", borderRadius: 3, fontSize: 10.5, textTransform: "uppercase" }}>
                    {item.priority}
                  </span>
                ) : null}
                {item.summary ? <div style={{ opacity: 0.65, marginTop: 2 }}>{item.summary}</div> : null}
                {!item.done && item.doneWhen ? (
                  <div style={{ opacity: 0.65, marginTop: 2 }}>
                    <strong>done when:</strong> {item.doneWhen}
                  </div>
                ) : null}
              </td>
              <td style={{ padding: "0.45rem 0.5rem", opacity: 0.75 }}>{item.done ? "—" : (item.gate ?? "none")}</td>
              <td style={{ padding: "0.45rem 0.5rem", whiteSpace: "nowrap", opacity: 0.75 }}>{item.done ? `done ${item.closedAt ?? ""}` : "open"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
