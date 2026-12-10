/**
 * The board's loop block (#981), on the reading side.
 *
 * Two figures with two dates, and the copy is a function of the committed artefact — never of a typed number:
 *
 *  - **the closure count** — closed rows out of total rows, measured when `loop-snapshot.json` was taken;
 *  - **the witness floor** — struck rows and the unwitnessed remainder, measured when the baseline was recorded.
 *
 * The floor is labelled a floor on purpose. `unwitnessed` is a **ratchet**: it may fall and must not rise, so a
 * low number is a bound on how many struck rows are unproven, not evidence that the rest are good closures.
 *
 * `assertSeparateDates` is the guard, not a comment. A record whose two figures share one measurement date, or
 * whose figure has no date at all, throws before any copy is produced — so a page cannot render one merged
 * "as of" even if a future artefact is regenerated wrongly.
 */
import artefact from "./loop-board.generated.json";

export interface LoopBoardRecord {
  schema: string;
  generatedFrom: {
    closure: { path: string; at: string };
    witnessFloor: { path: string; recordedAt: string };
  };
  closure: { closed: number; total: number; measuredAt: string };
  witnessFloor: {
    struck: number;
    unwitnessed: number;
    witnessed: number;
    measuredAt: string;
    basis: string | null;
  };
}

export const LOOP_BOARD_SCHEMA = "paystage-loop-board/v1";
export const LOOP_BOARD = artefact as LoopBoardRecord;

/** The one-line heading the block uses, so the label cannot drift between the page and its test. */
export const LOOP_BOARD_HEADING = "The loop";

/**
 * The witness floor's own label. This is part of the row: the number is a ratchet, and a reader who is not told
 * that will read it as "the other 560 closures are good", which is a claim the baseline does not make.
 */
export const WITNESS_FLOOR_LABEL = "a floor, not a count of good closures";

export const WITNESS_FLOOR_NOTE =
  "It is a ratchet: the number of struck rows without a witness may fall and must not rise, so this bounds the " +
  "unproven closures rather than proving the witnessed ones";

const readable = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * The date guard. It refuses a missing date and it refuses **one date shared by both figures**.
 *
 * The two artefacts in the store were taken on different days (the snapshot on 2026-12-10, the baseline on
 * 2026-12-09). A merge of those dates into one "as of" is exactly the failure this row was filed to prevent, so
 * equality is an error here even if a future edit makes it true by accident.
 */
export function assertSeparateDates(record: LoopBoardRecord = LOOP_BOARD): void {
  if (!readable(record?.closure?.measuredAt)) {
    throw new Error("loop-board: the closure count has no measurement date");
  }
  if (!readable(record?.witnessFloor?.measuredAt)) {
    throw new Error("loop-board: the witness floor has no measurement date");
  }
  if (record.closure.measuredAt === record.witnessFloor.measuredAt) {
    throw new Error(
      "loop-board: the closure count and the witness floor were measured separately; rendering them with one date merges two measurements",
    );
  }
}

/** `627 of 743 rows closed — measured 2026-12-10T15:21:26.334Z` */
export function closureSentence(record: LoopBoardRecord = LOOP_BOARD): string {
  assertSeparateDates(record);
  return `${record.closure.closed} of ${record.closure.total} rows closed — measured ${record.closure.measuredAt}`;
}

/** `599 struck rows, 39 without a witness — measured 2026-12-09T12:13:50.592Z` */
export function witnessFloorSentence(record: LoopBoardRecord = LOOP_BOARD): string {
  assertSeparateDates(record);
  return `${record.witnessFloor.struck} struck rows, ${record.witnessFloor.unwitnessed} without a witness — measured ${record.witnessFloor.measuredAt}`;
}

/** The source line, so a reader can find the two artefacts this block was derived from. */
export function sourcesSentence(record: LoopBoardRecord = LOOP_BOARD): string {
  return (
    `Derived from ${record.generatedFrom.closure.path} (snapshot at ${record.generatedFrom.closure.at}) and ` +
    `${record.generatedFrom.witnessFloor.path} (recorded ${record.generatedFrom.witnessFloor.recordedAt}); ` +
    "committed as a generated artefact, not typed into the page."
  );
}
