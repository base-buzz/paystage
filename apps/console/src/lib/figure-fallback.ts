/**
 * One rule for what a figure renders when its input is missing (#1066 / R283).
 *
 * The pages already agreed on the important thing — nothing renders a missing input as `0` — and
 * disagreed on the words: one condition was called "never run", "no measurement yet", "could not
 * read", "no comparable day", "history unavailable" and "—" in different places. Six phrasings for
 * one condition makes an honest zero and a gap indistinguishable.
 *
 * The rule, applied by `figureView`:
 *
 *  1. **A missing control suppresses the figure.** A number whose control failed is not printed,
 *     even when a value is present: the control is what says the value means anything.
 *  2. **A window-dependent count with no window renders no count and the reason.** If the count's
 *     definition includes the window (`transfers/7d`), the count has no meaning without it.
 *  3. **A window-independent count renders the count plus "window unknown, no derived cut".**
 *     Showing the count loses nothing; showing the cut would invent a denominator.
 *  4. **A derived figure with any missing input renders the reason.** The derived figure is the
 *     thing that turns an absence into a number.
 *
 * And zero is a measurement: it renders as `0`, never as "unavailable".
 *
 * The module is pure: no React, no filesystem, no clock. The component is `components/Figure.tsx`,
 * the canonical copy lives here, and `scripts/check-figure-fallbacks.mjs` fails a render path that
 * writes its own fallback sentence instead of using them.
 */

/** The one copy for each condition. A render path imports these; it does not retype them. */
export const FIGURE_COPY = {
  /** The value was never measured (no row, no run). */
  neverRun: "never run",
  /** There is no measurement for this field yet. */
  noMeasurement: "not measured",
  /** A read failed, so the absence is not evidence of an empty market. */
  unreadable: "could not read",
  /** The control that validates the number did not pass. */
  controlFailed: "control failed",
  /** The count exists but the window its definition needs is unknown. */
  windowUnknown: "window unknown",
  /** A window-independent count, printed without its derived cut. */
  noDerivedCut: "window unknown, no derived cut",
  /** Two days cannot be compared because one is missing. */
  noComparableDay: "no comparable day",
  /** There is no history to compare against. */
  historyUnavailable: "history unavailable",
  /** There are no rows at all — distinct from a failed read. */
  noRows: "no rows",
} as const;

/**
 * Why no number is printed. The kind is the machine-readable part (the check and the tests read
 * it); `text` is what a reader sees, and it defaults from the kind when omitted.
 */
export type FigureReasonKind =
  | "control-failed"
  | "unreadable"
  | "not-measured"
  | "never-run"
  | "no-rows"
  | "no-window"
  | "no-comparable-day"
  | "history-unavailable";

export interface FigureReason {
  kind: FigureReasonKind;
  /** Reader-facing sentence. Omit to use the canonical copy for the kind. */
  text?: string;
}

/**
 * The window a count is defined over.
 *
 * - a string (`"7 days"`) when the window is known;
 * - `"independent"` when the count does not depend on a window at all;
 * - `null` when the window is unknown.
 */
export type FigureWindow = string | "independent" | null;

/**
 * What the value is. The window rules are about counts, because a count is the thing whose
 * definition can include a window; a ratio or a share carries its denominator in its own inputs
 * and is not suppressed merely because no window label arrived with it.
 */
export type FigureKind = "count" | "ratio";

export interface FigureInput {
  /** The measured value, or null when there is none. Zero is a value. */
  value: number | null;
  reason?: FigureReason | null;
  window?: FigureWindow;
  /** `count` (default) applies the window rules; `ratio` applies only the suppression rules. */
  kind?: FigureKind;
  /** True when the value is derived from other figures; a derived figure needs all of its inputs. */
  derived?: boolean;
  /** How to print a present value. Defaults to a grouped integer. */
  format?: (value: number) => string;
}

export interface FigureView {
  /** The number to print, already formatted; null when no number may be printed. */
  value: string | null;
  /** The sentence that stands in for the number; null when a number printed. */
  reason: string | null;
  /** A qualifier to print beside a printed number; null when there is nothing to qualify. */
  note: string | null;
}

const CANONICAL_TEXT: Record<FigureReasonKind, string> = {
  "control-failed": FIGURE_COPY.controlFailed,
  unreadable: FIGURE_COPY.unreadable,
  "not-measured": FIGURE_COPY.noMeasurement,
  "never-run": FIGURE_COPY.neverRun,
  "no-rows": FIGURE_COPY.noRows,
  "no-window": FIGURE_COPY.windowUnknown,
  "no-comparable-day": FIGURE_COPY.noComparableDay,
  "history-unavailable": FIGURE_COPY.historyUnavailable,
};

/** The reader-facing sentence for a reason, with the canonical copy when it carries none. */
export function reasonText(reason: FigureReason | null | undefined): string | null {
  if (reason === null || reason === undefined) return null;
  const text = reason.text?.trim();
  return text !== undefined && text !== "" ? text : CANONICAL_TEXT[reason.kind];
}

const defaultFormat = (value: number): string => value.toLocaleString("en-US");

/**
 * Apply the four rules. This is the whole render decision, and it is pure so the test can prove
 * each rule without rendering.
 */
export function figureView(input: FigureInput): FigureView {
  const format = input.format ?? defaultFormat;
  const window = input.window ?? null;
  const reason = reasonText(input.reason);
  const kind = input.kind ?? "count";

  /* 1. A missing control suppresses the figure, even when a value is present. */
  if (input.reason?.kind === "control-failed") {
    return { value: null, reason: reason ?? FIGURE_COPY.controlFailed, note: null };
  }

  /* 4. A derived figure with any missing input renders the reason, never a partial cut. */
  if (input.derived === true && (input.value === null || reason !== null || (kind === "count" && window === null))) {
    const why =
      reason ??
      (kind === "count" && window === null ? FIGURE_COPY.windowUnknown : FIGURE_COPY.noMeasurement);
    return { value: null, reason: why, note: null };
  }

  /* An absent value is a reason, never a zero. */
  if (input.value === null) {
    return { value: null, reason: reason ?? FIGURE_COPY.noMeasurement, note: null };
  }

  /* 2. A window-dependent count with no window has no meaning: no count, the reason. */
  if (kind === "count" && window === null) {
    return { value: null, reason: reason ?? FIGURE_COPY.windowUnknown, note: null };
  }

  /* Zero is a measurement and prints as 0. */
  const value = format(input.value);

  /* 3. A window-independent count prints, and says no derived cut was made. */
  if (kind === "count" && window === "independent") {
    return { value, reason: null, note: FIGURE_COPY.noDerivedCut };
  }

  return { value, reason: null, note: null };
}

/**
 * A capture's window string (`"7 days"`, `"7d"`) as a verified number of days, or null.
 *
 * The defect this replaces is a default: a panel that wrote `Number(window?.match(/\d+/)?.[0] ?? 7)`
 * prints a 7-day definition for a capture that never said 7, so an unknown window reads as a
 * measured one. Null is the honest answer, and `figureView` turns it into the reason.
 */
export function windowDays(window: string | null | undefined): number | null {
  const days = Number(String(window ?? "").match(/\d+/)?.[0] ?? NaN);
  return Number.isInteger(days) && days > 0 ? days : null;
}
