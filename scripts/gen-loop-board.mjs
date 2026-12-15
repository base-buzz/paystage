#!/usr/bin/env node
/**
 * Generate the board's loop block (#981).
 *
 * Two figures, each with the date **it** was measured:
 *
 *  - **the closure count** — closed rows out of total rows in `loop-snapshot.json`, dated by that file's `at`;
 *  - **the witness floor** — struck rows and the unwitnessed remainder in `closures-baseline.json`, dated by
 *    that file's `recordedAt`, and labelled a floor because the unwitnessed count is a ratchet.
 *
 * Both sources live outside this repo (`/work/ops/docs/state`), so the values reach the build as a committed
 * artefact generated here. The page imports the artefact; it derives nothing at request time, so the numbers a
 * reader sees are the numbers a check verified.
 *
 *   LOOP_SNAPSHOT_PATH        default /work/ops/docs/state/loop-snapshot.json
 *   CLOSURES_BASELINE_PATH    default /work/ops/docs/state/closures-baseline.json
 *   LOOP_BOARD_OUT            default apps/console/src/lib/loop-board.generated.json
 *
 *   node scripts/gen-loop-board.mjs            # write the artefact
 *   node scripts/gen-loop-board.mjs --check    # re-derive; exit 1 when a published figure has moved
 *
 * The store re-takes its snapshot on every loop tick, so a board date may be older than the store's current
 * `at` while the rows are unchanged. That is a dated measurement, not drift: `--check` compares the **figures**
 * exactly and accepts a lagging date, but refuses a date that postdates its source or a board missing a date.
 *
 * **CI does not mount /work/ops.** When either source is absent, `--check` prints a skip line and exits 0 so a
 * clean runner does not go red for a file it was never given. A plain generate with a source missing exits 2,
 * because there is nothing to derive. Both paths name the file they wanted.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertLoopBoard,
  boardDateDrift,
  deriveLoopBoard,
  figureDrift,
  readLoopSnapshotText,
  serialiseLoopBoard,
} from "./lib/loop-board.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_PATH = process.env.LOOP_SNAPSHOT_PATH || "/work/ops/docs/state/loop-snapshot.json";
const BASELINE_PATH = process.env.CLOSURES_BASELINE_PATH || "/work/ops/docs/state/closures-baseline.json";
const OUTPUT_PATH = process.env.LOOP_BOARD_OUT || join(ROOT, "apps/console/src/lib/loop-board.generated.json");

const check = process.argv.includes("--check");

function skip(reason) {
  console.log(`gen-loop-board: skipped — ${reason}`);
  console.log("gen-loop-board: the check is a no-op here rather than a red build; re-run where /work/ops is mounted to verify it.");
  process.exit(0);
}

for (const [label, path, envName] of [
  ["store snapshot", SNAPSHOT_PATH, "LOOP_SNAPSHOT_PATH"],
  ["closures baseline", BASELINE_PATH, "CLOSURES_BASELINE_PATH"],
]) {
  if (existsSync(path)) continue;
  if (check) skip(`the ${label} ${path} is absent (CI does not mount /work/ops)`);
  console.error(`gen-loop-board: the ${label} ${path} is absent, so there is nothing to derive`);
  console.error(`gen-loop-board: set ${envName} to a readable file`);
  process.exit(2);
}

let snapshot;
let baseline;
let record;
try {
  snapshot = readLoopSnapshotText(readFileSync(SNAPSHOT_PATH, "utf8"));
  baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  record = deriveLoopBoard(snapshot, baseline);
  assertLoopBoard(record, { snapshot, baseline });
} catch (error) {
  console.error(`gen-loop-board: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const text = serialiseLoopBoard(record);

if (check) {
  if (!existsSync(OUTPUT_PATH)) {
    console.error(`gen-loop-board: the artefact ${OUTPUT_PATH} is missing — run \`node scripts/gen-loop-board.mjs\``);
    process.exit(1);
  }
  const published = readFileSync(OUTPUT_PATH, "utf8");
  let publishedRecord;
  try {
    publishedRecord = JSON.parse(published);
  } catch (error) {
    console.error(`gen-loop-board: the artefact is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  /**
   * Two questions, with two different answers:
   *
   *  - **did a published figure move?** That is drift, and it is red. The closure count and the witness floor
   *    are the row; a committed number the source no longer shows is a board that lies.
   *  - **did only the store's measurement clock move?** `loop-snapshot.json` is re-taken on every loop tick,
   *    and a new `at` with the same rows is not a new count. The board is a **dated** measurement, so its date
   *    stays the date it was measured and the check says the store has re-measured; it does not call the board
   *    stale for a clock tick. `assertLoopBoard` still refuses a date that postdates its source or lost its
   *    pair, and a figure edit still fails here by name.
   */
  const figureProblems = figureDrift(publishedRecord, record);
  if (figureProblems.length > 0) {
    console.error("gen-loop-board: the committed artefact does not re-derive from the two sources");
    for (const line of figureProblems) console.error(`gen-loop-board:   ${line}`);
    console.error("gen-loop-board: re-run `node scripts/gen-loop-board.mjs` and review the diff");
    process.exit(1);
  }
  try {
    assertLoopBoard(publishedRecord, { snapshot, baseline });
  } catch (error) {
    console.error(`gen-loop-board: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  if (published !== text) {
    console.log(
      "gen-loop-board: the store re-measured since the board was taken — the figures are unchanged, so the dated board is still true:",
    );
    for (const line of boardDateDrift(publishedRecord, record)) console.log(`gen-loop-board:   ${line}`);
    console.log("gen-loop-board: re-run `node scripts/gen-loop-board.mjs` to refresh the measurement date");
  }
  console.log(
    `gen-loop-board: ok — ${publishedRecord.closure.closed}/${publishedRecord.closure.total} rows closed measured ` +
      `${publishedRecord.closure.measuredAt} from ${basename(SNAPSHOT_PATH)}; ${publishedRecord.witnessFloor.struck} struck / ` +
      `${publishedRecord.witnessFloor.unwitnessed} unwitnessed measured ${publishedRecord.witnessFloor.measuredAt} from ` +
      `${basename(BASELINE_PATH)}`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_PATH, text);
console.log(
  `gen-loop-board: wrote ${OUTPUT_PATH} — ${record.closure.closed}/${record.closure.total} closed at ${record.closure.measuredAt}; ` +
    `${record.witnessFloor.struck} struck / ${record.witnessFloor.unwitnessed} unwitnessed at ${record.witnessFloor.measuredAt}`,
);
