#!/usr/bin/env node
/**
 * `mint <catalogue file> --out <dir> [--dry-run] [--pay-to 0x…]`
 *
 * One command from an existing business's catalogue to x402 route definitions and a refusal list.
 * The seller reviews a single diff, then runs again without `--dry-run` to write **one directory**.
 *
 * This command never prices an item, never defaults a price, never claims a buyer and never
 * deploys or lists anything. `--dry-run` is the review: it prints the same diff and writes nothing.
 * Without it, `routes.json`, `refusals.json` and `manifest.json` are written into `--out` (which
 * must not already exist — a seller's directory is not silently overwritten).
 *
 *   node scripts/mint.mjs scripts/fixtures/mint-catalogue.csv --out ./mint-out --dry-run
 *   node scripts/mint.mjs catalogue.json --out ./mint-out --pay-to 0x…
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  buildManifest,
  buildRefusals,
  buildRoutes,
  planCatalogue,
  renderDiff,
  rowsFromCatalogue,
  validatePayTo,
} from "./lib/mint.mjs";

const USAGE = `mint <catalogue file> --out <dir> [--dry-run] [--pay-to 0x…]

Reads a CSV or JSON catalogue (name, description, price) and prints one diff:
what will be listed, and what was refused and why. Nothing is priced at a default.

  --out <dir>    where routes.json, refusals.json and manifest.json are written
  --dry-run      print the diff and write nothing
  --pay-to 0x…   payout address placed on every accepts[] entry (optional)
  --help         this text

Without --dry-run the write is a single directory that must not already exist.
`;

const MAX_CATALOGUE_BYTES = 8 * 1024 * 1024;

function parseArgs(argv) {
  const options = { file: null, out: null, dryRun: false, payTo: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--out") {
      options.out = argv[++i];
      if (options.out === undefined) throw new Error("--out needs a directory");
    } else if (arg.startsWith("--out=")) {
      options.out = arg.slice("--out=".length);
    } else if (arg === "--pay-to") {
      options.payTo = argv[++i];
      if (options.payTo === undefined) throw new Error("--pay-to needs an address");
    } else if (arg.startsWith("--pay-to=")) {
      options.payTo = arg.slice("--pay-to=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown flag ${arg}`);
    } else if (options.file === null) {
      options.file = arg;
    } else {
      throw new Error(`unexpected extra argument ${arg} — one catalogue file per run`);
    }
  }
  return options;
}

/**
 * Write the three files into a staging directory and rename it into place. The rename is what makes
 * "one directory" true: a failed run cannot leave a half-written catalogue behind.
 */
export function writeMintDirectory(outDir, files) {
  const target = resolve(outDir);
  if (existsSync(target)) {
    throw new Error(`refusing to overwrite existing path ${target} — choose a new --out directory`);
  }
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, `.mint-${basename(target)}-`));
  try {
    for (const [name, contents] of Object.entries(files)) {
      writeFileSync(join(staging, name), `${JSON.stringify(contents, null, 2)}\n`, "utf8");
    }
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  return target;
}

export function runMint({ file, out, dryRun = false, payTo = null, log = console.log, error = console.error }) {
  if (file === undefined || file === null) throw new Error("a catalogue file is required");
  if (out === undefined || out === null || out === "") throw new Error("--out <dir> is required");

  const sourcePath = resolve(file);
  if (!existsSync(sourcePath)) throw new Error(`catalogue file not found: ${sourcePath}`);
  const stats = statSync(sourcePath);
  if (!stats.isFile()) throw new Error(`catalogue path is not a file: ${sourcePath}`);
  if (stats.size > MAX_CATALOGUE_BYTES) {
    throw new Error(`catalogue is larger than ${MAX_CATALOGUE_BYTES} bytes; mint reads catalogue files, not bulk exports`);
  }

  const checkedPayTo = validatePayTo(payTo);
  const rows = rowsFromCatalogue(readFileSync(sourcePath, "utf8"), sourcePath);
  const plan = planCatalogue(rows, { payTo: checkedPayTo });
  const source = basename(sourcePath);

  log(renderDiff(plan, { source, outDir: out, dryRun, payTo: checkedPayTo }));

  if (plan.listed.length === 0) {
    error("mint: nothing to list — no directory written");
    return { exitCode: 1, plan };
  }
  if (dryRun) return { exitCode: 0, plan };

  const target = writeMintDirectory(out, {
    "routes.json": buildRoutes(plan, { payTo: checkedPayTo }),
    "refusals.json": buildRefusals(plan),
    "manifest.json": buildManifest(plan, { source, payTo: checkedPayTo }),
  });
  log(`wrote ${target}`);
  return { exitCode: 0, plan, target };
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    return runMint(options).exitCode;
  } catch (error) {
    process.stderr.write(`mint: ${error.message}\n`);
    if (options === undefined || options.help === false) process.stderr.write(`\n${USAGE}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
