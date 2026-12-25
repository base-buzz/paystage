/**
 * Typed ratios for `/lab` (#1057).
 *
 * The page used to read every tile percentage out of the free-text `headline` with `ratioOf`. That worked until the
 * ingest wrote a 4/12 headline beside a 5/12 tally row, and there was no field that could say which one was the
 * measurement. The ingest now writes `summary.ratio = { numerator, denominator }`; the page prefers it, and falls back
 * to the headline **only when the typed pair is absent**, with the fallback labelled in the markup.
 *
 * A disagreement is never resolved by choosing one: `resolveRatio` returns `mismatch`, which renders as "mismatch"
 * and no percentage. A headline that is not a ratio returns `none`, which renders as "no ratio" — never a zero series.
 */

export type TypedRatio = { numerator: number; denominator: number };

/** The exact label the markup must show beside a fallback percentage. */
export const FALLBACK_LABEL = "parsed from headline" as const;

export type RatioResolution =
  | { kind: "typed"; ratio: TypedRatio; value: number }
  | { kind: "fallback"; ratio: TypedRatio; value: number; label: typeof FALLBACK_LABEL }
  | { kind: "mismatch"; typed: TypedRatio; headline: TypedRatio; headlineText: string }
  | { kind: "invalid"; raw: unknown }
  | { kind: "none" };

export type RatioDisplay = {
  /** What the tile shows instead of a percentage. */
  value: string;
  /** The provenance sentence rendered beside it; `null` when there is no ratio to label. */
  note: string | null;
  source: "typed" | "headline" | "mismatch" | "invalid" | "none";
};

/** A series point that carries where its number came from, so a comparison can label itself too. */
export type LabRatioPoint = {
  day: string;
  value: number;
  headline: string;
  /** Where the point came from — named `origin` so it cannot read as a traffic-provenance `source`. */
  origin: "typed" | "headline";
  summary?: Record<string, unknown>;
};

function asPair(raw: unknown): TypedRatio | null {
  if (!raw || typeof raw !== "object") return null;
  const { numerator, denominator } = raw as Record<string, unknown>;
  if (typeof numerator !== "number" || typeof denominator !== "number") return null;
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) return null;
  if (numerator < 0 || denominator <= 0) return null;
  return { numerator, denominator };
}

/** The typed pair, or null when the summary does not carry a readable `ratio`. */
export function typedRatioOf(summary: Record<string, unknown> | null | undefined): TypedRatio | null {
  return asPair(summary?.ratio);
}

/**
 * "4/12" and "4 of 12" → `{ numerator: 4, denominator: 12 }`; anything else → null.
 *
 * `"4 of 12"` is a ratio a probe may legitimately print, and the fallback is meant to label it as one rather than
 * calling it "no ratio". A zero denominator is not a ratio.
 */
export function ratioOf(headline: string | null | undefined): TypedRatio | null {
  if (typeof headline !== "string") return null;
  const match = /^(\d+)\s*(?:\/|of)\s*(\d+)$/i.exec(headline.trim());
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return null;
  return { numerator, denominator };
}

export function sameRatio(a: TypedRatio, b: TypedRatio): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

function valueOf(ratio: TypedRatio): number {
  return ratio.numerator / ratio.denominator;
}

/**
 * Resolve a row's ratio once, for every reader.
 *
 * Precedence is deliberate: a typed pair wins; the headline is consulted only when no typed pair exists; and when
 * both exist and disagree the answer is `mismatch`, not the more convenient of the two.
 */
export function resolveRatio(
  headline: string | null | undefined,
  summary: Record<string, unknown> | null | undefined,
): RatioResolution {
  const rawRatio = summary?.ratio;
  const typed = asPair(rawRatio);
  const headlineRatio = ratioOf(headline);

  if (rawRatio !== undefined && rawRatio !== null && typed === null) return { kind: "invalid", raw: rawRatio };
  if (typed && headlineRatio && !sameRatio(typed, headlineRatio)) {
    return { kind: "mismatch", typed, headline: headlineRatio, headlineText: headline ?? "" };
  }
  if (typed) return { kind: "typed", ratio: typed, value: valueOf(typed) };
  if (headlineRatio) return { kind: "fallback", ratio: headlineRatio, value: valueOf(headlineRatio), label: FALLBACK_LABEL };
  return { kind: "none" };
}

/** Add a series point only when the row resolves to a number — a non-ratio row is a gap, not zero. */
export function ratioPointOf(
  day: string,
  headline: string | null,
  summary: Record<string, unknown> | null | undefined,
): LabRatioPoint | null {
  const resolution = resolveRatio(headline, summary);
  if (resolution.kind !== "typed" && resolution.kind !== "fallback") return null;
  return {
    day,
    value: resolution.value,
    headline: headline ?? "",
    origin: resolution.kind === "typed" ? "typed" : "headline",
    summary: summary ?? undefined,
  };
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/**
 * What the tile says for a resolution.
 *
 * This is the only place a percentage is produced for a tile, which is what lets `scripts/check-lab-ratio.mjs` fail a
 * page that renders one straight from the headline: the percentage and its provenance come out of the same call.
 */
export function ratioDisplay(resolution: RatioResolution): RatioDisplay {
  switch (resolution.kind) {
    case "typed":
      return { value: pct(resolution.value), note: "typed pair", source: "typed" };
    case "fallback":
      return { value: pct(resolution.value), note: FALLBACK_LABEL, source: "headline" };
    case "mismatch":
      return {
        value: "mismatch",
        note: `headline ${resolution.headline.numerator}/${resolution.headline.denominator} ≠ typed ${resolution.typed.numerator}/${resolution.typed.denominator} — no percentage chosen`,
        source: "mismatch",
      };
    case "invalid":
      return { value: "bad ratio", note: "summary.ratio is not a { numerator, denominator } pair", source: "invalid" };
    case "none":
      return { value: "no ratio", note: null, source: "none" };
  }
}
