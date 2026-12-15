/**
 * #734: the arena's flash rule, kept pure so a test can prove it rather than a screenshot.
 *
 * The row's operator quote is the requirement: pump.fun *"is constantly flashing, it feels alive"* and our page *"is a
 * report"*. The mistake in the other direction is just as bad — a timer that animates a number which did not move is
 * motion pretending to be data. So the client compares the **values** it last rendered with the ones the endpoint just
 * returned, and flashes only the keys that differ. Nothing here reads a clock, so a quiet chain produces no flash.
 *
 * This module is deliberately dependency-free and browser-safe: the client component, the measurement script and the
 * tests all use the same comparison.
 */

/** The values a flash can be keyed on. `block` is the chain height; `newest` is the newest settlement id. */
export interface FlashValues {
  block: string | number | null;
  newest: string | null;
}

/**
 * The keys whose value changed. An identical frame returns `[]`, which is the whole point: an unchanged poll must not
 * re-animate anything. A first frame (no previous values) is a change for every key, because `unknown → 8123456` is a
 * real change and the reader should see it arrive.
 */
export function changedKeys(prev: FlashValues | null, next: FlashValues): Array<keyof FlashValues> {
  if (!prev) return ["block", "newest"];
  const changed: Array<keyof FlashValues> = [];
  if (prev.block !== next.block) changed.push("block");
  if (prev.newest !== next.newest) changed.push("newest");
  return changed;
}

/** The frame the client compares: the chain height and the id of the newest settlement it has rendered. */
export function frameValues(block: number | null, rows: ReadonlyArray<{ id: string }>): FlashValues {
  return { block, newest: rows.length > 0 ? rows[0].id : null };
}

/**
 * The ids that were not on screen before, so only genuinely new rows get the flash class. Order is preserved from
 * `next` (newest first), and a re-created array with the same ids yields `[]`.
 */
export function newIds(prevRows: ReadonlyArray<{ id: string }>, nextRows: ReadonlyArray<{ id: string }>): string[] {
  const seen = new Set(prevRows.map((row) => row.id));
  return nextRows.filter((row) => !seen.has(row.id)).map((row) => row.id);
}
