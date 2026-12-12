/**
 * Derive the board's loop block (#981): the closure count and the witness floor, each with **its own** date.
 *
 * Two artefacts, two measurement dates, and the trap this module exists to close:
 *
 *  - `loop-snapshot.json` — the closure count. Cumulative rows closed / rows recorded, with the snapshot's
 *    own `at` as the measurement date.
 *  - `closures-baseline.json` — the witness floor. `struck` struck rows, `unwitnessed` of them with no
 *    witness, with `recordedAt` as the measurement date. The unwitnessed number is a **ratchet**: it may
 *    fall and must not rise, so it is a floor on witnessed closures, not a count of good closures.
 *
 * The two dates differ by days. They are **never** averaged, and never collapsed into one "as of": a caller
 * that hands this module two identical dates gets an error, because that is the exact failure this row
 * exists to prevent.
 *
 * Nothing here is typed. The closure count is re-counted from the snapshot rows; the floor's two numbers are
 * the committed baseline's own declaration, because the baseline is a recorded decision about a ratchet, not
 * a live measurement this repo can recompute.
 *
 * This module is self-contained on purpose: it does not import the #980 changelog reader, because #980 is a
 * different row and #981 must ship only its own surface.
 */

export const LOOP_BOARD_SCHEMA = "paystage-loop-board/v1";

const ISO = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * Parse and validate the snapshot text. Throws with a named reason; never returns a partial object.
 *
 * A snapshot with no `at` has no provenance, and a snapshot without a `rows` object is not a snapshot. A
 * caller that cannot say when the file was taken must fail rather than publish a count with no date.
 */
export function readLoopSnapshotText(text) {
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch (error) {
    throw new Error(`loop snapshot is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new Error("loop snapshot is not an object");
  }
  if (typeof snapshot.at !== "string" || Number.isNaN(Date.parse(snapshot.at))) {
    throw new Error("loop snapshot has no readable `at` timestamp, so it has no provenance");
  }
  if (!snapshot.rows || typeof snapshot.rows !== "object" || Array.isArray(snapshot.rows)) {
    throw new Error("loop snapshot has no `rows` object");
  }
  return snapshot;
}

/**
 * The closure count over the snapshot: every row the file holds, and the rows whose state is `closed`.
 *
 * `closed` is matched exactly, because a state word that merely contains "close" is a different state and
 * silently rounding it in is how a count grows a category nobody agreed to.
 */
export function countSnapshotRows(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || !snapshot.rows || typeof snapshot.rows !== "object") {
    throw new Error("countSnapshotRows needs the snapshot's rows object");
  }
  const rows = Object.values(snapshot.rows);
  return {
    total: rows.length,
    closed: rows.filter((row) => row && row.state === "closed").length,
  };
}

/**
 * @param {{at: string, rows: Record<string, {state?: string}>}} snapshot
 * @param {{recordedAt: string, struck: number, unwitnessed: number, reason?: string}} baseline
 */
export function deriveLoopBoard(snapshot, baseline) {
  if (!snapshot || typeof snapshot.at !== "string" || Number.isNaN(Date.parse(snapshot.at))) {
    throw new Error("loop-board: the snapshot has no readable `at` timestamp, so the closure count has no measurement date");
  }
  const { total, closed } = countSnapshotRows(snapshot);
  if (total === 0) throw new Error("loop-board: the snapshot holds no rows, so a closure count would be a count of nothing");

  if (!baseline || !ISO(baseline.recordedAt)) {
    throw new Error("loop-board: the baseline has no readable `recordedAt`, so the witness floor has no measurement date");
  }
  if (!Number.isInteger(baseline.struck) || baseline.struck < 0) {
    throw new Error(`loop-board: the baseline struck count ${JSON.stringify(baseline.struck)} is not a non-negative integer`);
  }
  if (!Number.isInteger(baseline.unwitnessed) || baseline.unwitnessed < 0) {
    throw new Error(
      `loop-board: the baseline unwitnessed count ${JSON.stringify(baseline.unwitnessed)} is not a non-negative integer`,
    );
  }
  if (baseline.unwitnessed > baseline.struck) {
    throw new Error(
      `loop-board: the baseline says ${baseline.unwitnessed} unwitnessed of ${baseline.struck} struck rows — unwitnessed cannot exceed struck`,
    );
  }
  if (snapshot.at === baseline.recordedAt) {
    throw new Error(
      "loop-board: the two artefacts carry the same measurement date — they were measured separately and must never be merged into one",
    );
  }

  return {
    schema: LOOP_BOARD_SCHEMA,
    generatedFrom: {
      closure: { path: "loop-snapshot.json", at: snapshot.at },
      witnessFloor: { path: "closures-baseline.json", recordedAt: baseline.recordedAt },
    },
    closure: { closed, total, measuredAt: snapshot.at },
    witnessFloor: {
      struck: baseline.struck,
      unwitnessed: baseline.unwitnessed,
      witnessed: baseline.struck - baseline.unwitnessed,
      measuredAt: baseline.recordedAt,
      basis: typeof baseline.reason === "string" ? baseline.reason : null,
    },
  };
}

/**
 * Shape assertions shared by the generator's `--check`, the console module and the test.
 *
 * The date rules are the load-bearing part: each figure must carry its own readable date, the two dates must
 * differ, and the closure count must re-count from the snapshot it claims. When a snapshot and baseline are
 * supplied, the published numbers are compared to them, so a hand-edited artefact cannot pass.
 */
export function assertLoopBoard(record, { snapshot, baseline } = {}) {
  if (record?.schema !== LOOP_BOARD_SCHEMA) throw new Error(`unexpected schema ${String(record?.schema)}`);
  const closure = record.closure;
  const floor = record.witnessFloor;
  if (!closure || typeof closure !== "object") throw new Error("loop-board: no closure figure");
  if (!floor || typeof floor !== "object") throw new Error("loop-board: no witness floor figure");

  if (typeof closure.measuredAt !== "string" || Number.isNaN(Date.parse(closure.measuredAt))) {
    throw new Error("loop-board: the closure count renders without its measurement date");
  }
  if (typeof floor.measuredAt !== "string" || Number.isNaN(Date.parse(floor.measuredAt))) {
    throw new Error("loop-board: the witness floor renders without its measurement date");
  }
  if (closure.measuredAt === floor.measuredAt) {
    throw new Error("loop-board: the closure count and the witness floor share one measurement date; they must be shown separately");
  }
  if (!Number.isInteger(closure.closed) || !Number.isInteger(closure.total) || closure.closed < 0 || closure.closed > closure.total) {
    throw new Error(`loop-board: closure figure ${JSON.stringify(closure)} is not a closed-out-of-total pair`);
  }
  if (!Number.isInteger(floor.struck) || !Number.isInteger(floor.unwitnessed) || floor.struck < 0 || floor.unwitnessed < 0) {
    throw new Error(`loop-board: witness floor ${JSON.stringify(floor)} is not a struck/unwitnessed pair of counts`);
  }
  if (floor.unwitnessed > floor.struck) {
    throw new Error("loop-board: the witness floor says more rows are unwitnessed than are struck");
  }
  if (floor.witnessed !== floor.struck - floor.unwitnessed) {
    throw new Error("loop-board: the witnessed count is not struck minus unwitnessed");
  }

  const from = record.generatedFrom;
  if (!from || from.closure?.path !== "loop-snapshot.json" || from.witnessFloor?.path !== "closures-baseline.json") {
    throw new Error("loop-board: the record does not name both source artefacts");
  }
  if (from.closure.at !== closure.measuredAt) {
    throw new Error("loop-board: the closure date disagrees with the snapshot it claims to come from");
  }
  if (from.witnessFloor.recordedAt !== floor.measuredAt) {
    throw new Error("loop-board: the witness floor date disagrees with the baseline it claims to come from");
  }

  if (snapshot !== undefined) {
    const fresh = countSnapshotRows(snapshot);
    if (closure.closed !== fresh.closed || closure.total !== fresh.total) {
      throw new Error(
        `loop-board: the published closure count ${closure.closed}/${closure.total} does not match a fresh count ${fresh.closed}/${fresh.total}`,
      );
    }
    if (closure.measuredAt !== snapshot.at) {
      throw new Error("loop-board: the published closure date is not the snapshot's `at`");
    }
  }
  if (baseline !== undefined) {
    if (floor.struck !== baseline.struck || floor.unwitnessed !== baseline.unwitnessed) {
      throw new Error(
        `loop-board: the published witness floor ${floor.struck}/${floor.unwitnessed} does not match the committed baseline ${baseline.struck}/${baseline.unwitnessed}`,
      );
    }
    if (floor.measuredAt !== baseline.recordedAt) {
      throw new Error("loop-board: the published witness date is not the baseline's `recordedAt`");
    }
  }

  return record;
}

/** Stable pretty JSON. One file, reviewable in a diff, byte-comparable in `--check`. */
export function serialiseLoopBoard(record) {
  assertLoopBoard(record);
  return `${JSON.stringify(record, null, 2)}\n`;
}

/**
 * Name the fields where a committed board disagrees with a fresh derivation.
 *
 * The byte comparison in the generator's `--check` says *that* the artefact is stale; this says *which figure*
 * moved. A drift report that only says "does not re-derive" sends the reader to diff two JSON files, which is how
 * a hand-edited count hides in a regenerated date. Every published field is compared by name.
 */
export function boardDrift(committed, derived) {
  const show = (value) => JSON.stringify(value === undefined ? null : value);
  const fields = [
    ["closure.closed", committed?.closure?.closed, derived.closure.closed],
    ["closure.total", committed?.closure?.total, derived.closure.total],
    ["closure.measuredAt", committed?.closure?.measuredAt, derived.closure.measuredAt],
    ["witnessFloor.struck", committed?.witnessFloor?.struck, derived.witnessFloor.struck],
    ["witnessFloor.unwitnessed", committed?.witnessFloor?.unwitnessed, derived.witnessFloor.unwitnessed],
    ["witnessFloor.measuredAt", committed?.witnessFloor?.measuredAt, derived.witnessFloor.measuredAt],
    ["generatedFrom.closure.at", committed?.generatedFrom?.closure?.at, derived.generatedFrom.closure.at],
    [
      "generatedFrom.witnessFloor.recordedAt",
      committed?.generatedFrom?.witnessFloor?.recordedAt,
      derived.generatedFrom.witnessFloor.recordedAt,
    ],
  ];
  const drift = [];
  for (const [name, have, want] of fields) {
    if (have !== want) drift.push(`${name}: committed ${show(have)}, source ${show(want)}`);
  }
  if (drift.length === 0) {
    drift.push("every published figure matches the derivation, so only the file's shape or wording differs");
  }
  return drift;
}
