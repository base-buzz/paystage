/**
 * The arena's provenance vocabulary — one definition, shared by the market panels and the social ladders.
 *
 * #654: provenance is a **label, never an eligibility rule**. A settlement is `external`, `self-funded` or
 * `unknown`; points are identical either way, and no ladder filters on the label. What the label buys is
 * disclosure: every rank renders the composition of its score.
 *
 * This module is deliberately dependency-free. `arena.ts` re-exports all of it, so server code keeps its existing
 * imports, while a client panel can read `rankComposition` without pulling the committed listings snapshot (1.9 MB)
 * into the browser bundle through `arena.ts`'s `MARKET_SOURCE` import.
 */

/** A settlement figure is only ever shown with this label beside it. */
export type Provenance = "external" | "self-funded" | "unknown";

export interface Split {
  external: number;
  selfFunded: number;
  /** Settlements whose payer we did not record. Counted here so neither side silently absorbs them. */
  unknown: number;
}

export function emptySplit(): Split {
  return { external: 0, selfFunded: 0, unknown: 0 };
}

export function splitTotal(split: Split): number {
  return split.external + split.selfFunded + split.unknown;
}

/** Add two compositions element-wise; used to carry a player's split across seasons and into a guild. */
export function addSplit(a: Split, b: Split): Split {
  return {
    external: a.external + b.external,
    selfFunded: a.selfFunded + b.selfFunded,
    unknown: a.unknown + b.unknown,
  };
}

/** A value outside the closed vocabulary is `unknown`, never a guess and never a zero. */
export function normaliseProvenance(value: unknown): Provenance {
  return value === "external" || value === "self-funded" ? value : "unknown";
}

/** `92% external / 8% self-funded` — the shape the decisions file asks for, or `unknown` when nothing is attributable. */
export function splitLabel(split: Split): string {
  const attributed = split.external + split.selfFunded;
  if (attributed === 0) return "external unknown / self-funded unknown";
  const pct = (n: number) => Math.round((n / attributed) * 100);
  return `${pct(split.external)}% external / ${pct(split.selfFunded)}% self-funded`;
}

/**
 * The exact string every rank renders:
 *
 *   `#1 · 14,200 pts · 92% external / 8% self-funded`
 *
 * One formatter for solo, class, guild, league and all-time rows, so the composition cannot drift between boards.
 */
export function rankComposition(rank: number, points: number, split: Split): string {
  const base = `#${rank} · ${points.toLocaleString("en-US")} pts · ${splitLabel(split)}`;
  // A partly attributed score must not hide the unattributed remainder behind two 100%-looking percentages.
  const attributed = split.external + split.selfFunded;
  if (attributed > 0 && split.unknown > 0) {
    return `${base} · ${split.unknown.toLocaleString("en-US")} pts unknown`;
  }
  return base;
}

/** What `external` means, in the reader's words. Reused verbatim by the market panel. */
export const EXTERNAL_DEFINITION =
  "External means the payer address is not one the same seller controls.";

/**
 * What `self-funded` means, in the reader's words. The second clause is the rule from the decisions file: the
 * transaction is real and recorded; it is never blocked, and it is never called fake.
 */
export const SELF_FUNDED_DEFINITION =
  "Self-funded means the payer address is one the same seller controls: a real transaction, recorded, never blocked and never called fake.";
