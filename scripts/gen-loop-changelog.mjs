#!/usr/bin/env node
/**
 * Generate the machine-readable loop changelog (#980).
 *
 * One line per **closed row that carries a sha**, in ascending id order, served at `/api/loop/changelog`.
 * The entries are derived, never typed: ids, closure timestamps and shas come from the committed store
 * snapshot, the title is joined from the backlog mirror by id. A row with no mirror title keeps
 * `title: null` and carries a note rather than a made-up name.
 *
 * The store lives outside this repo (`/work/ops`), so both inputs can be pointed elsewhere:
 *
 *   LOOP_SNAPSHOT_PATH   default /work/ops/docs/state/loop-snapshot.json
 *   LOOP_MIRROR_PATH     default /work/ops/docs/backlog.md
 *   LOOP_CHANGELOG_OUT   default apps/console/src/lib/loop-changelog.generated.json
 *
 *   node scripts/gen-loop-changelog.mjs            # write the artefact
 *   node scripts/gen-loop-changelog.mjs --check    # re-derive; exit 1 when the artefact is stale
 *
 * **CI does not mount /work/ops.** When the snapshot is absent, `--check` prints a skip line and exits
 * 0 so a clean runner does not go red for a file it was never given. A plain generate with no snapshot
 * exits 2, because there is nothing to derive. Both paths name the file they wanted.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertLoopChangelog,
  deriveLoopChangelog,
  parseBacklogTitles,
  serialiseLoopChangelog,
} from "./lib/loop-changelog.mjs";
import { readLoopSnapshotText } from "./lib/loop-snapshot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_PATH = process.env.LOOP_SNAPSHOT_PATH || "/work/ops/docs/state/loop-snapshot.json";
const MIRROR_PATH = process.env.LOOP_MIRROR_PATH || "/work/ops/docs/backlog.md";
const OUTPUT_PATH = process.env.LOOP_CHANGELOG_OUT || join(ROOT, "apps/console/src/lib/loop-changelog.generated.json");

const check = process.argv.includes("--check");

function skip(reason) {
  console.log(`gen-loop-changelog: skipped — ${reason}`);
  console.log("gen-loop-changelog: the check is a no-op here rather than a red build; re-run where /work/ops is mounted to verify it.");
  process.exit(0);
}

if (!existsSync(SNAPSHOT_PATH)) {
  if (check) skip(`the store snapshot ${SNAPSHOT_PATH} is absent (CI does not mount /work/ops)`);
  console.error(`gen-loop-changelog: the store snapshot ${SNAPSHOT_PATH} is absent, so there is nothing to derive`);
  console.error("gen-loop-changelog: set LOOP_SNAPSHOT_PATH to a readable loop-snapshot.json");
  process.exit(2);
}
if (!existsSync(MIRROR_PATH)) {
  if (check) skip(`the backlog mirror ${MIRROR_PATH} is absent (CI does not mount /work/ops)`);
  console.error(`gen-loop-changelog: the backlog mirror ${MIRROR_PATH} is absent, so titles cannot be joined`);
  console.error("gen-loop-changelog: set LOOP_MIRROR_PATH to a readable docs/backlog.md");
  process.exit(2);
}

let record;
try {
  const snapshot = readLoopSnapshotText(readFileSync(SNAPSHOT_PATH, "utf8"));
  const titles = parseBacklogTitles(readFileSync(MIRROR_PATH, "utf8"));
  record = deriveLoopChangelog(snapshot, titles);
  assertLoopChangelog(record);
} catch (error) {
  console.error(`gen-loop-changelog: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const text = serialiseLoopChangelog(record);

if (check) {
  if (!existsSync(OUTPUT_PATH)) {
    console.error(`gen-loop-changelog: the artefact ${OUTPUT_PATH} is missing — run \`node scripts/gen-loop-changelog.mjs\``);
    process.exit(1);
  }
  const published = readFileSync(OUTPUT_PATH, "utf8");
  if (published !== text) {
    console.error("gen-loop-changelog: the committed artefact does not re-derive from the snapshot and the mirror");
    console.error("gen-loop-changelog: re-run `node scripts/gen-loop-changelog.mjs` and review the diff");
    process.exit(1);
  }
  let publishedRecord;
  try {
    publishedRecord = JSON.parse(published);
  } catch (error) {
    console.error(`gen-loop-changelog: the artefact is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  try {
    assertLoopChangelog(publishedRecord);
  } catch (error) {
    console.error(`gen-loop-changelog: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  console.log(
    `gen-loop-changelog: ok — ${record.count} closed rows with a sha from ${basename(SNAPSHOT_PATH)} ` +
      `(snapshot at ${record.generatedFrom.snapshot.at}), titles joined from ${basename(MIRROR_PATH)}`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_PATH, text);
console.log(
  `gen-loop-changelog: wrote ${OUTPUT_PATH} — ${record.count} closed rows with a sha, in ascending id order ` +
    `(snapshot at ${record.generatedFrom.snapshot.at})`,
);
