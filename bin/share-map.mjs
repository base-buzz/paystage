#!/usr/bin/env node
/**
 * Regenerate the payee map every published x402 share is measured under, from the newest host
 * sweep (#1837).
 *
 *   node bin/share-map.mjs            # write apps/console/src/lib/share-map.generated.json
 *   node bin/share-map.mjs --check    # re-derive; exit 1 when the artefact is stale or drifted
 *   node bin/share-map.mjs --sweep FILE
 *
 * The map is derived, never retyped: every Base-EVM `payTo` / `acceptPayees[]` on a status-402 row
 * of the newest `docs/state/host-sweep-<date>.json`, unioned with the committed watched-payTo
 * fixture, zero address excluded. `--check` fails when a daily sweep is newer than the one the
 * committed map names, which is exactly the defect this row exists to stop: a share published on a
 * map the market has outgrown.
 *
 * Exit 0 written/valid · 1 stale or drifted · 2 unreadable input · 64 usage.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  deriveShareMap,
  findNewestDailySweep,
  shareMapProblems,
  sha256,
} from "../scripts/lib/share-map.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SWEEP_DIR = "docs/state";
const WATCHLIST = "apps/console/src/lib/payto-watchlist.generated.json";
const OUT = "apps/console/src/lib/share-map.generated.json";

const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--sweep", "--out", "--watchlist", "--check", "--help", "-h"]);
const HELP = `usage: share-map.mjs [--sweep FILE] [--watchlist FILE] [--out FILE] [--check]
  --sweep FILE      daily host sweep (default: the newest ${SWEEP_DIR}/host-sweep-<date>.json)
  --watchlist FILE  committed watched-payTo fixture (default ${WATCHLIST})
  --out FILE        JSON output (default ${OUT})
  --check           fail when the committed map is stale against the newest sweep or drifted
exit: 0 written/valid · 1 stale or drifted · 2 unreadable input · 64 usage`;

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`share-map: unknown option ${argv[i]}`);
    process.exit(64);
  }
}

const watchlistPath = resolve(process.cwd(), value("--watchlist") ?? join(ROOT, WATCHLIST));
const outPath = resolve(process.cwd(), value("--out") ?? join(ROOT, OUT));

let watchlist;
try {
  watchlist = JSON.parse(readFileSync(watchlistPath, "utf8"));
} catch (error) {
  console.error(`share-map: cannot read the watched-payTo fixture at ${watchlistPath}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const watchlistRel = watchlistPath.startsWith(ROOT) ? watchlistPath.slice(ROOT.length + 1) : watchlistPath;

let sweep;
if (value("--sweep")) {
  const path = resolve(process.cwd(), value("--sweep"));
  try {
    const text = readFileSync(path, "utf8");
    sweep = { file: path.startsWith(ROOT) ? path.slice(ROOT.length + 1) : path, at: JSON.parse(text).at, data: JSON.parse(text), sha256: sha256(text) };
  } catch (error) {
    console.error(`share-map: cannot read the sweep at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
} else {
  const newest = findNewestDailySweep(ROOT, SWEEP_DIR);
  if (!newest) {
    console.error(`share-map: no daily host sweep under ${SWEEP_DIR}/host-sweep-<date>.json`);
    process.exit(2);
  }
  sweep = newest;
}
const newestSweep = findNewestDailySweep(ROOT, SWEEP_DIR);

const map = deriveShareMap({
  sweep: sweep.data,
  sweepFile: sweep.file,
  sweepSha256: sweep.sha256 ?? null,
  watchlist,
  watchlistFile: watchlistRel,
});
const text = `${JSON.stringify(map, null, 2)}\n`;
const summary =
  `share-map: ${map.coverage.evmAddresses.toLocaleString("en-US")} Base-EVM payees from ${sweep.file} ` +
  `(${map.coverage.addedFromSweep} added by the sweep, ${map.coverage.retainedNotInSweep} retained from the fixture not in it)`;

if (argv.includes("--check")) {
  if (!existsSync(outPath)) {
    console.error(`share-map: no committed map at ${outPath} — run \`node bin/share-map.mjs\``);
    process.exit(1);
  }
  let committed;
  try {
    committed = JSON.parse(readFileSync(outPath, "utf8"));
  } catch (error) {
    console.error(`share-map: the committed map is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const problems = shareMapProblems(committed, { newestSweep });
  if (committed.sources?.sweep?.sha256 && committed.sources.sweep.sha256 !== map.sources.sweep.sha256) {
    problems.push(`the committed map was derived from a different ${sweep.file} (sha256 changed)`);
  }
  if (problems.length > 0) {
    console.error("share-map --check: FAIL");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error("share-map: run `node bin/share-map.mjs` and review the diff");
    process.exit(1);
  }
  console.log(`share-map --check: ok (${summary.replace(/^share-map: /, "")})`);
  process.exit(0);
}

writeFileSync(outPath, text);
console.log(`${summary} -> ${OUT}`);
