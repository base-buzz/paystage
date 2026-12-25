import type { CSSProperties, ReactNode } from "react";

import { TableFilter } from "@/components/admin/TableFilter";

import { formatInteger, formatNzt } from "@/lib/admin-format";
import { PROVENANCE_LABELS, PROVENANCE_TITLES, type ProvenanceLabel } from "@/lib/provenance";

/**
 * The frame every dashboard tab uses. Three rules are encoded here rather than left to each card:
 *
 *  1. **An absent source is one banner, not N empty cards.** A tab renders `<AbsenceBanner>` once per
 *     missing source at the top and does not render the panels that would have read it. A sentence
 *     repeated inside four panels is the rendering bug this exists to stop.
 *  2. **A card is title + one-line meaning + its as-of/window/n.** `Panel` requires all three, and
 *     `data-panel-meta` is what the structural test walks.
 *  3. **No table cell holds a sentence.** `TextCell` clips at `CELL_MAX` on a word boundary, adds an
 *     ellipsis and keeps the full value in `title`. Enums go through `EnumChip`: a value outside the
 *     fixed set renders `unknown` and the raw text becomes the chip's tooltip, so a reason such as
 *     `identity — https://…` can never masquerade as an enum.
 */

/** The hard limit for any rendered table cell, measured in characters. */
export const CELL_MAX = 40;

/** Clip to a whole-word prefix inside the limit, with an ellipsis. Never splits mid-word unless a single token overflows. */
export function clipCell(value: string, max: number = CELL_MAX): { text: string; full: string; clipped: boolean } {
  const full = value.trim();
  const characters = Array.from(full);
  if (characters.length <= max) return { text: full, full, clipped: false };
  const room = max - 1;
  const prefix = characters.slice(0, room).join("");
  const lastSpace = prefix.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(room * 0.55) ? prefix.slice(0, lastSpace) : prefix;
  return { text: `${cut.trimEnd()}…`, full, clipped: true };
}

export type EnumKind = "gate" | "state" | "decision" | "status" | "source";

/**
 * The fixed values each enum column may render. Anything outside the set is `unknown`, with the raw
 * value in the tooltip — the screenshot's gate column held a full reason, which is prose, not an enum.
 */
export const ENUMS: Record<EnumKind, readonly string[]> = {
  gate: ["none", "identity", "money", "external", "date", "master", "loop", "unassessed", "human"],
  state: ["open", "claimed", "blocked", "claimable", "closed", "failed", "done", "queued", "parked", "running"],
  decision: ["pay", "review", "do_not_pay", "settled", "refused"],
  status: [
    "ok",
    "attention",
    "unknown",
    "answered",
    "rejected",
    "promoted",
    "open",
    "closed",
    "success",
    "failure",
    "cancelled",
    "skipped",
    "neutral",
    "timed_out",
    "action_required",
    "in_progress",
    "queued",
    "completed",
    "waiting",
    "requested",
    "healthy",
    "unhealthy",
  ],
  source: ["dev-loadgen", "our-probe", "operator-agent", "unknown-agent", "test"],
};

/** One enum cell: a chip from the set, or `unknown` carrying the raw value as its title. */
export function EnumChip({ kind, value }: { kind: EnumKind; value: string | null | undefined }) {
  const raw = (value ?? "").trim();
  const normalised = raw.toLowerCase();
  const known = raw !== "" && ENUMS[kind].includes(normalised);
  const label = known ? normalised : "unknown";
  return (
    <span className="admin-chip" data-enum={kind} data-enum-value={label} title={known ? raw : raw || "the source reported no value"}>
      {label}
    </span>
  );
}

export interface PanelMeta {
  /** When the underlying source was read or captured. `null` prints "unknown", never today's clock. */
  asOf: string | null;
  /** The window the figure covers, in words. The page's control is `24h`/`7d`/`30d`. */
  window: string;
  /** How many records the figure was computed from. `null` means the source did not report it. */
  n: number | null;
  /** A short noun for `n`, e.g. "priced hosts". */
  nLabel?: string;
}

export function Panel({
  title,
  meaning,
  meta,
  source,
  note,
  children,
  id,
  wide = false,
}: {
  title: string;
  /** One line saying what the card measures. A card without it is decoration. */
  meaning: string;
  meta: PanelMeta;
  source: string;
  /** One extra sentence of scope, printed under the meta line. */
  note?: string;
  children?: ReactNode;
  id?: string;
  /** Span both columns at ≥1200px, for a table with more columns than half the grid can hold. */
  wide?: boolean;
}) {
  const nText = meta.n === null ? "n not reported" : `n ${formatInteger(meta.n)}${meta.nLabel ? ` ${meta.nLabel}` : ""}`;
  return (
    <section
      className={`admin-card admin-card-pad admin-panel${wide ? " admin-panel-wide" : ""}`}
      data-panel={id ?? title}
      data-as-of={meta.asOf ?? "unknown"}
      data-window={meta.window}
      data-n={meta.n === null ? "unknown" : String(meta.n)}
    >
      <h2 className="admin-section" style={{ margin: 0 }}>
        {title}
      </h2>
      <p className="admin-meaning" data-panel-meaning>
        {meaning}
      </p>
      <div className="admin-panel-body">{children}</div>
      <p className="admin-meta" data-panel-meta style={{ margin: 0 }}>
        {source} · window {meta.window} · {nText} · as of {formatNzt(meta.asOf)}
      </p>
      {note && (
        <p className="admin-meta" data-panel-note style={{ margin: 0 }}>
          {note}
        </p>
      )}
    </section>
  );
}

/** Two-up at ≥1200px, one-up below. Written once; every tab uses it. */
export function PanelGrid({ children }: { children: ReactNode }) {
  return <div className="admin-panel-grid">{children}</div>;
}

/**
 * The one banner a tab renders for a missing source. `what` names the panels it replaces, so a reader
 * knows what the screen would have shown rather than only that something is absent.
 */
export function AbsenceBanner({ source, what }: { source: string; what: string }) {
  return (
    <section className="admin-banner" data-absence-banner={source} role="status">
      <span className="admin-label">Source unavailable</span>
      <h2 className="admin-banner-title">{source}</h2>
      <p className="admin-banner-body">{what}</p>
    </section>
  );
}

/** A readable empty tab: one card, one sentence, no chart-shaped holes. */
export function EmptyTab({ id, title, meaning }: { id: string; title: string; meaning: string }) {
  return (
    <section className="admin-card admin-card-pad admin-empty" data-empty-tab={id}>
      <h2 className="admin-section" style={{ margin: 0 }}>
        {title}
      </h2>
      <p className="admin-meaning" style={{ margin: 0 }}>
        {meaning}
      </p>
    </section>
  );
}


/** One row of a four-label provenance split: the canonical label and its formatted value. */
export interface ProvenanceSplitRow {
  label: ProvenanceLabel;
  value: string;
}

/**
 * The four-label provenance split, always all four labels in canonical order (including zeros).
 *
 * `data-provenance-split` and `data-provenance-label` are structural: the money-figure test walks
 * the rendered markup and fails if a `data-money-figure` is rendered without exactly these four labels.
 */
export function ProvenanceSplit({
  id,
  rows,
  label = "Provenance split",
}: {
  id: string;
  rows: readonly ProvenanceSplitRow[];
  label?: string;
}) {
  const byLabel = new Map(rows.map((row) => [row.label, row.value]));
  return (
    <div className="admin-provenance-split" data-provenance-split={id} role="group" aria-label={label}>
      {PROVENANCE_LABELS.map((item) => (
        <span key={item} className="admin-chip" data-provenance-label={item} title={`${PROVENANCE_TITLES[item]}: ${byLabel.get(item) ?? "0"}`}>
          <span>{PROVENANCE_TITLES[item]}</span> <strong>{byLabel.get(item) ?? "0"}</strong>
        </span>
      ))}
    </div>
  );
}

/** Turn a four-label record into ordered split rows with a formatter. */
export function provenanceSplitRows(
  values: Record<ProvenanceLabel, number>,
  format: (value: number) => string,
): ProvenanceSplitRow[] {
  return (PROVENANCE_LABELS as readonly ProvenanceLabel[]).map((label) => ({ label, value: format(values[label]) }));
}

/**
 * A money figure: a value, its label, and the four-label provenance split **in the same figure**.
 * `split` is required by the type, so a new money figure cannot be added without a split; the
 * rendered-markup guard in `tests/admin-money-provenance.test.ts` catches any figure that bypasses
 * this component or renders an incomplete split.
 */
export function MoneyFigure({
  id,
  value,
  label,
  split,
}: {
  id: string;
  value: string;
  label: string;
  split: readonly ProvenanceSplitRow[];
}) {
  return (
    <figure className="admin-money-figure" data-money-figure={id}>
      <strong data-figure data-value={value} className="admin-figure-value">
        {value}
      </strong>
      <figcaption className="admin-meta" style={{ margin: 0 }}>
        {label}
      </figcaption>
      <ProvenanceSplit id={id} rows={split} label={`Provenance split for ${id}`} />
    </figure>
  );
}

/** A number the panel is accountable for. `data-figure` is what the structural test looks for. */
export function Figure({
  value,
  label,
  children,
  state,
  id,
  style,
}: {
  value: string;
  label?: string;
  children?: ReactNode;
  /** For the `0` vs `never` distinction: `zero`, `never`, `positive` or `unknown`, in words beside the value. */
  state?: "positive" | "zero" | "never" | "unknown";
  id?: string;
  style?: CSSProperties;
}) {
  return (
    <div className="admin-figure" data-count-id={id} style={style}>
      <strong data-figure data-value={value} data-count-state={state} className="admin-figure-value">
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
  return <div className="admin-figure-grid">{children}</div>;
}

/** A text cell that cannot hold a sentence: clipped at `CELL_MAX`, full value in `title`. */
export function TextCell({ label, value, title, mono = false, num = false }: { label: string; value: string | null | undefined; title?: string; mono?: boolean; num?: boolean }) {
  const { text, full, clipped } = clipCell(value ?? "—");
  return (
    <td className={num ? "admin-num" : undefined} data-label={label} data-cell={mono ? "mono" : undefined} data-clipped={clipped ? "true" : undefined} title={title ?? (clipped ? full : undefined)}>
      {text}
    </td>
  );
}

/** A non-text cell (a chip, a link) that still carries the mobile label. */
export function Cell({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <td data-label={label} title={title}>
      {children}
    </td>
  );
}

/** A plain table; the admin table classes are the only ones `check-admin-tables` allows. */
export function AdminTable({
  head,
  numeric = [],
  children,
}: {
  head: readonly string[];
  /** Headers whose column is right-aligned, so a numeric header sits over its digits instead of its whitespace. */
  numeric?: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="admin-table-wrap">
      <TableFilter head={head}>
        <table className="admin-table">
          <thead>
            <tr>
              {head.map((cell) => (
                <th key={cell} scope="col" className={numeric.includes(cell) ? "admin-num" : undefined}>
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </TableFilter>
    </div>
  );
}

/**
 * A zero state, as the plan requires (§8.5): one compact pill, never an empty card drawn where a
 * series would be. `data-zero-pill` is what the structural test walks, so "every zero is a pill" is
 * checkable across the page rather than remembered per panel.
 */
export function ZeroPill({
  id,
  label,
  children,
  title,
}: {
  id: string;
  /** The count/label, e.g. `Incidents: 0 — no open alerts`. */
  label: string;
  children?: ReactNode;
  title?: string;
}) {
  return (
    <span className="admin-chip" data-zero-pill={id} title={title ?? label}>
      {children ?? label}
    </span>
  );
}
