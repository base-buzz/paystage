"use client";

import { clipCell, EnumChip } from "@/components/admin/tabs/parts";
import type { ActionRow } from "@/lib/admin-actions";

/**
 * The actionable table (plan §3 tier 3), with **whole-row click** — the same pattern `ProspectsTable`
 * uses: one `<tr>` is the target, `tabIndex=0`, Enter/Space activate it. There is no per-cell link, so a
 * reader never has to aim at the first column.
 *
 * The click opens the underlying record (`/backlog#n<id>`, the anchor the public backlog already
 * carries). A row whose destination did not exist would be a fake affordance, which is why guard
 * refusals are not in this table yet — they have no record page to open.
 */
export function ActionTable({ rows }: { rows: readonly ActionRow[] }) {
  // A full-page navigation rather than `useRouter().push`: this component must also render in the
  // static-markup tests that prove the row is the click target, and the Next router hook throws
  // outside a mounted app-router tree. The interaction is the same whole-row target.
  const open = (href: string) => {
    if (typeof window !== "undefined") window.location.assign(href);
  };

  return (
    <div className="admin-table-wrap">
      <table className="admin-table" data-action-table="true" data-mobile-card="true">
        <thead>
          <tr>
            <th scope="col">Row</th>
            <th scope="col">What</th>
            <th scope="col">Gate</th>
            <th scope="col">Why here</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const what = clipCell(row.title);
            return (
            <tr
              key={`${row.kind}-${row.id}`}
              tabIndex={0}
              role="link"
              aria-label={`Open row ${row.id}: ${row.title}`}
              style={{ cursor: "pointer" }}
              data-action-row={row.id}
              data-action-kind={row.kind}
              data-href={row.href}
              onClick={() => open(row.href)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  open(row.href);
                }
              }}
            >
              <td data-label="Row" style={{ fontVariantNumeric: "tabular-nums" }}>
                <span style={{ display: "block" }}>#{row.id}</span>
              </td>
              <td
                data-label="What"
                data-clipped={what.clipped ? "true" : undefined}
                title={what.clipped ? what.full : undefined}
              >
                <span style={{ display: "block" }}>{what.text}</span>
              </td>
              <td data-label="Gate">
                <span style={{ display: "block" }}>
                  {row.gate ? (
                    <span className="admin-chip">{row.gate.split(" — ")[0]}</span>
                  ) : (
                    <span className="admin-meta">none</span>
                  )}
                </span>
              </td>
              <td data-label="Why here">
                <span style={{ display: "block" }}>
                  {row.kind === "blocked" ? `${row.rank} row${row.rank === 1 ? "" : "s"} share this gate` : "Nothing blocks it"}
                </span>
              </td>
              <td data-label="State">
                <span style={{ display: "block" }}>
                  <EnumChip kind="state" value={row.kind === "blocked" ? "blocked" : "claimable"} />
                </span>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
