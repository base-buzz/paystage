/**
 * The two backlog figures `/llms.txt` and `/llms-full.txt` publish (#952).
 *
 * Both are **counted from the committed mirror** at render time, never typed. The date beside them is the mirror's own
 * `generatedAt`, not the build clock: a page that stamps `new Date()` claims a freshness it does not have, and the
 * mirror is a snapshot that can be days old. The earlier failure this guards against is the one the row names —
 * "derived not typed" — so `scripts/check-llms-txt.mjs` and `tests/loop-counts.test.ts` both fail if either figure
 * becomes a literal in the rendered output.
 *
 * The mirror (`apps/console/src/lib/backlog.generated.json`) carries `items[].done` but no `state` field. "closed" is
 * therefore **rows marked `done: true` in that snapshot**, an exact count of the snapshot and not a live total.
 */
export type BacklogMirrorRow = {
  /** True for a row the backlog marks closed/done; false for an open row. */
  done?: boolean | null;
};

export type BacklogMirror = {
  /** ISO timestamp of the snapshot. Its date part is the only "as of" date this module will use. */
  generatedAt?: string | null;
  /** Human name of the file the snapshot was exported from, e.g. `docs/backlog.md`. */
  source?: string | null;
  items?: ReadonlyArray<BacklogMirrorRow> | null;
};

export type LoopCounts = {
  /** Rows still open in the mirror (`done === false`). */
  openRows: number;
  /** Rows closed in the mirror (`done === true`) — the loop's closed count, exact for this snapshot. */
  closedRows: number;
  /** The mirror's own date, `YYYY-MM-DD`. Never `new Date()`. */
  asOf: string;
  /** The mirror's own source field, or the path we read when it does not name one. */
  source: string;
};

/** The committed artefact this repo carries. The mirror's own `source` field names the ops file it was exported from. */
const MIRROR_PATH = "apps/console/src/lib/backlog.generated.json";
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})/;

/**
 * Count the mirror's rows. Throws rather than guessing: an artefact with no parseable date or no rows cannot support a
 * dated count, and a silent zero would read as "the backlog is empty".
 */
export function deriveLoopCounts(mirror: BacklogMirror): LoopCounts {
  const items = mirror.items;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("loop-counts: the backlog mirror has no items, so there is no count to derive");
  }
  const stamp = ISO_DATE.exec(mirror.generatedAt ?? "");
  if (!stamp) {
    throw new Error("loop-counts: the backlog mirror has no generatedAt date, so the count cannot be dated");
  }
  const openRows = items.filter((row) => row.done === false).length;
  const closedRows = items.filter((row) => row.done === true).length;
  const unstated = items.length - openRows - closedRows;
  if (unstated !== 0) {
    throw new Error(`loop-counts: ${unstated} row(s) have no done flag, so open + closed would not equal the mirror`);
  }
  return {
    openRows,
    closedRows,
    asOf: stamp[1],
    source: mirror.source?.trim() || "an unnamed source",
  };
}

/**
 * One line, rendered identically by both maps so they cannot disagree. `closed` is labelled with the snapshot date
 * because it is the mirror's closed count, not a claim about the live backlog.
 */
export function loopCountsLine(counts: LoopCounts): string {
  return `open rows: ${counts.openRows} · closed: ${counts.closedRows} · derived ${counts.asOf} (mirror generatedAt, UTC) from the committed backlog mirror (${MIRROR_PATH}; its source field names ${counts.source})`;
}
