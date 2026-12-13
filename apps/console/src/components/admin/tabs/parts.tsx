import type { ReactNode } from "react";

import { formatInteger, formatNzt } from "@/lib/admin-format";

/**
 * The panel frame every dashboard tab uses.
 *
 * The rule this encodes is the one the task states in one line: **a number without `as of`, its
 * window and `n` does not ship.** Rather than trusting each card author to remember three sentences,
 * the only way to render a figure is inside a `<Panel>`, whose `data-panel` opening tag carries all
 * three attributes — and `Figure` marks the value itself with `data-figure`. A test can then walk the
 * HTML and fail if any figure sits outside a panel that states all three.
 *
 * An absent source renders **words**, never a zero: pass `absence` and the panel drops its body while
 * still printing the meta line, so a reader can see what would have been measured and why it was not.
 */

export interface PanelMeta {
  /** When the underlying source was read or captured. `null` prints "unknown", never today's clock. */
  asOf: string | null;
  /** The window the figure covers, in words. The page's control is `24h`/`7d`/`30d`. */
  window: string;
  /** How many records the figure was computed from. `null` means the source did not report it. */
  n: number | null;
  /** A short noun for `n`, e.g. "priced hosts". */
  nLabel?: string;
  /** One extra sentence of scope, printed under the meta line. */
  note?: string;
}

export function Panel({
  title,
  meta,
  source,
  absence,
  note,
  children,
  id,
}: {
  title: string;
  meta: PanelMeta;
  source: string;
  absence?: string | null;
  /** One sentence of scope printed under the meta line. */
  note?: string;
  children?: ReactNode;
  id?: string;
}) {
  const nText = meta.n === null ? "n not reported" : `n ${formatInteger(meta.n)}${meta.nLabel ? ` ${meta.nLabel}` : ""}`;
  return (
    <section
      className="admin-card admin-card-pad"
      data-panel={id ?? title}
      data-as-of={meta.asOf ?? "unknown"}
      data-window={meta.window}
      data-n={meta.n === null ? "unknown" : String(meta.n)}
      style={{ display: "grid", gap: "var(--admin-gap-2)", alignContent: "start" }}
    >
      <h2 className="admin-section" style={{ margin: 0 }}>
        {title}
      </h2>
      {absence ? (
        <p className="admin-meta" data-absence style={{ margin: 0 }}>
          {absence}
        </p>
      ) : (
        children
      )}
      <p className="admin-meta" data-panel-meta style={{ margin: 0 }}>
        {source} · window {meta.window} · {nText} · as of {formatNzt(meta.asOf)}
      </p>
      {(note ?? meta.note) && (
        <p className="admin-meta" style={{ margin: 0 }}>
          {note ?? meta.note}
        </p>
      )}
    </section>
  );
}

/** A number the panel is accountable for. `data-figure` is what the structural test looks for. */
export function Figure({
  value,
  label,
  children,
}: {
  /** The raw value as text, so the attribute and the printed value cannot disagree. */
  value: string;
  label?: string;
  children?: ReactNode;
}) {
  return (
    <div style={{ display: "grid", gap: 2 }}>
      <strong
        data-figure
        data-value={value}
        style={{ fontSize: "var(--admin-fs-title)", lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}
      >
        {children ?? value}
      </strong>
      {label && (
        <span className="admin-meta" style={{ margin: 0 }}>
          {label}
        </span>
      )}
    </div>
  );
}

/** The grid the figures sit in. */
export function FigureGrid({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: "var(--admin-gap-3)", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
      {children}
    </div>
  );
}

/** A plain two-column table; the admin table classes are the only ones `check-admin-tables` allows. */
export function AdminTable({ head, children }: { head: readonly string[]; children: ReactNode }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
