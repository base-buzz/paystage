import type { MarketView, Settlement } from "@/lib/board-model";
import type { ArenaCard } from "@/lib/arena";

const HOUR = 3_600_000;

/**
 * #1098 — the card's moving figure, derived from stored settlements.
 *
 * The card's number is **settlements in the last 24 hours**, not the observatory's 7-day index: a 24h figure can
 * move while a reader watches, and the delta compares it with the 24 hours before. The sparkline is 24 fixed
 * one-hour buckets, oldest first, so a quiet hour is a real zero rather than a smoothed line. When both windows
 * are empty the card returns `moved: false` and the UI prints `no movement`; it never paints a flat line as if
 * something happened.
 */
export interface ArenaCardSeries extends ArenaCard {
  window: "24h";
  value24h: number;
  previous24h: number;
  /** Percentage change against the previous 24h, or null when the previous window is zero. */
  changePct: number | null;
  direction: "up" | "down" | "flat";
  moved: boolean;
  sparkline: number[];
}

/** 24 bucket starts ending at the current hour, oldest first. */
export function hourStarts(now: number): number[] {
  const end = Math.floor(now / HOUR) * HOUR;
  return Array.from({ length: 24 }, (_, i) => end - (23 - i) * HOUR);
}

function bucketOf(at: number, now: number): number | null {
  if (!Number.isFinite(at)) return null;
  const start = Math.floor(now / HOUR) * HOUR - 24 * HOUR;
  const index = Math.floor((at - start) / HOUR);
  return index >= 0 && index < 24 ? index : null;
}

/**
 * One host's 24h line. `payees` is the seller's own set, so a settlement is counted for the seller that owns the
 * receiving address rather than for a host string that happens to appear in a row.
 */
export function seriesFor(payees: string[], settlements: Settlement[] | null, now: number): {
  sparkline: number[];
  previous24h: number;
} {
  const owned = new Set(payees.map((p) => p.toLowerCase()));
  const sparkline = new Array(24).fill(0);
  let previous24h = 0;
  const start = Math.floor(now / HOUR) * HOUR - 24 * HOUR;
  for (const settlement of settlements ?? []) {
    if (!owned.has(settlement.payee.toLowerCase())) continue;
    const index = bucketOf(settlement.at, now);
    if (index !== null) sparkline[index] += 1;
    else if (settlement.at >= start - 24 * HOUR && settlement.at < start) previous24h += 1;
  }
  return { sparkline, previous24h };
}

/** The signed change, rounded to one decimal like every other delta on the deck. */
export function changeFor(value: number, previous: number): { changePct: number | null; direction: "up" | "down" | "flat" } {
  if (previous === 0) return { changePct: null, direction: value > 0 ? "up" : "flat" };
  const changePct = Math.round(((value - previous) / previous) * 1000) / 10;
  return { changePct, direction: value > previous ? "up" : value < previous ? "down" : "flat" };
}

export function deriveCardSeries(
  cards: ArenaCard[],
  market: MarketView | null,
  settlements: Settlement[] | null,
  now: number,
): ArenaCardSeries[] {
  if (!market) return [];
  const payees = new Map<string, string[]>();
  for (const row of market.rows) payees.set(row.host.toLowerCase(), row.payees);
  return cards.map((card) => {
    const { sparkline, previous24h } = seriesFor(payees.get(card.host.toLowerCase()) ?? [], settlements, now);
    const value24h = sparkline.reduce((sum, n) => sum + n, 0);
    const { changePct, direction } = changeFor(value24h, previous24h);
    return {
      ...card,
      window: "24h",
      value24h,
      previous24h,
      changePct,
      direction,
      moved: value24h > 0 || previous24h > 0,
      sparkline,
    };
  });
}
