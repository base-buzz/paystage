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
 *   node scripts/gen-loop-board.mjs --check    # re-derive; exit 1 when the artefact is stale
 *
 * **CI does not mount /work/ops.** When either source is absent, `--check` prints a skip line and exits 0 so a
 * clean runner does not go red for a file it was never given. A plain generate with a source missing exits 2,
 * because there is nothing to derive. Both paths name the file they wanted.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertLoopBoard, deriveLoopBoard, serialiseLoopBoard } from "./lib/loop-board.mjs";
import { readLoopSnapshotText } from "./lib/loop-snapshot.mjs";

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

for (const [label, path] of [
  ["store snapshot", SNAPSHOT_PATH],
  ["closures baseline", BASELINE_PATH],
]) {
  if (existsSync(path)) continue;
  if (check) skip(`the ${label} ${path} is absent (CI does not mount /work/ops)`);
  console.error(`gen-loop-board: the ${label} ${path} is absent, so there is nothing to derive`);
  console.error(`gen-loop-board: set ${label === "store snapshot" ? "LOOP_SNAPSHOT_PATH" : "CLOSURES_BASELINE_PATH"} to a readable file`);
  process.exit(2);
}

let record;
try {
  const snapshot = readLoopSnapshotText(readFileSync(SNAPSHOT_PATH, "utf8"));
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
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
  if (published !== text) {
    console.error("gen-loop-board: the committed artefact does not re-derive from the two sources");
    console.error("gen-loop-board: re-run `node scripts/gen-loop-board.mjs` and review the diff");
    process.exit(1);
  }
  let publishedRecord;
  try {
    publishedRecord = JSON.parse(published);
  } catch (error) {
    console.error(`gen-loop-board: the artefact is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  try {
    assertLoopBoard(publishedRecord, { snapshot: readLoopSnapshotText(readFileSync(SNAPSHOT_PATH, "utf8")), baseline: JSON.parse(readFileSync(BASELINE_PATH, "utf8")) });
  } catch (error) {
    console.error(`gen-loop-board: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  console.log(
    `gen-loop-board: ok — ${record.closure.closed}/${record.closure.total} rows closed measured ${record.closure.measuredAt} ` +
      `from ${basename(SNAPSHOT_PATH)}; ${record.witnessFloor.struck} struck / ${record.witnessFloor.unwitnessed} unwitnessed ` +
      `measured ${record.witnessFloor.measuredAt} from ${basename(BASELINE_PATH)}`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_PATH, text);
console.log(
  `gen-loop-board: wrote ${OUTPUT_PATH} — ${record.closure.closed}/${record.closure.total} closed at ${record.closure.measuredAt}; ` +
    `${record.witnessFloor.struck} struck / ${record.witnessFloor.unwitnessed} unwitnessed at ${record.witnessFloor.measuredAt}`,
);
