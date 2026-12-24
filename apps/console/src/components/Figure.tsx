import type { CSSProperties } from "react";
import {
  figureView,
  type FigureKind,
  type FigureReason,
  type FigureWindow,
} from "@/lib/figure-fallback";

/**
 * The one figure renderer (#1066 / R283).
 *
 * A render path passes `{ value, reason, window, derived }` and gets the rule applied, instead of
 * writing its own fallback sentence. The rule lives in `@/lib/figure-fallback` so the test can prove
 * each branch without rendering, and so the check can name the canonical copy.
 *
 * A zero renders as `0`; a missing value renders its reason; a window-dependent count with no
 * window renders the reason rather than the count; a window-independent count renders with
 * "window unknown, no derived cut"; and a failed control suppresses the figure entirely.
 */
export interface FigureProps {
  value: number | null;
  reason?: FigureReason | null;
  window?: FigureWindow;
  kind?: FigureKind;
  derived?: boolean;
  format?: (value: number) => string;
  /** The register id, when this figure is a registered one. */
  figureId?: string;
  className?: string;
  style?: CSSProperties;
  /** Prefix printed before a present value (a currency sign, a unit word). */
  prefix?: string;
  /** Suffix printed after a present value. */
  suffix?: string;
}

export function Figure({
  value,
  reason = null,
  window = null,
  kind = "count",
  derived = false,
  format,
  figureId,
  className,
  style,
  prefix,
  suffix,
}: FigureProps) {
  const view = figureView({ value, reason, window, kind, derived, format });
  return (
    <span
      className={className}
      style={style}
      data-figure={figureId}
      data-figure-state={view.value === null ? "reason" : "value"}
      data-figure-reason={view.reason ?? undefined}
    >
      {view.value !== null ? (
        <span data-figure-value>
          {prefix}
          {view.value}
          {suffix}
        </span>
      ) : null}
      {view.note !== null ? (
        <span data-figure-note style={{ opacity: 0.65 }}>
          {view.value !== null ? " · " : ""}
          {view.note}
        </span>
      ) : null}
      {view.reason !== null ? (
        <span data-figure-reason-text style={{ opacity: 0.72 }}>
          {view.reason}
        </span>
      ) : null}
    </span>
  );
}
