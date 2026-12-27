#!/usr/bin/env node
/**
 * Apply the #2136 listed-from notice join to the committed sanctioned-address index without
 * re-fetching the source lists.
 *
 * `scripts/build-sanctioned-address-index.mjs` applies the same rule on a full rebuild with
 * `--join-fr`; this script is the offline way to update an existing generated module after
 * `docs/state/sanctions/listed-from-notices.json` changes.
 *
 * A gained OFAC SDN address with a confirming notice gets the notice's action date in listedFrom
 * (and its prefixHistory), with listedFromSource "fr-notice" and listedFromNotice
 * {documentNumber, publicationDate, actionDate}. A gained address with no confirming notice keeps
 * the snapshot first-seen and gets listedFromEstimated true. Every gain in the index must have a
 * record in the join file; a missing record is an error, never a silent estimate.
 *
 * Inputs:
 *   - packages/preflight/src/sanctioned-address-index.ts (the generated module to update)
 *   - docs/state/sanctions/listed-from-notices.json (the #2136 join output)
 *
 * Output: the rewritten generated module (same path unless --out is given). Exit 0 on success;
 * exit 2 on a bad input. This script never reads the network.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseAddressIndexModule, renderAddressIndexModule } from "./build-sanctioned-address-index.mjs";
import {
  DEFAULT_LISTED_FROM_OUT,
  applyListedFromToIndex,
  gainedOfacEntries,
  listedFromNoticeMap,
} from "./lib/fr-listed-from.mjs";
import { addressKey } from "./lib/fr-ofac-notice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");

function option(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function displayPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

export function applyListedFromToModuleText({ moduleText, noticesPath }) {
  const parsed = parseAddressIndexModule(moduleText);
  if (!existsSync(noticesPath)) throw new Error(`listed-from notices join file not found: ${noticesPath}`);
  let data;
  try {
    data = JSON.parse(readFileSync(noticesPath, "utf8"));
  } catch (error) {
    throw new Error(`listed-from notices is not readable JSON: ${noticesPath} (${error?.message ?? error})`);
  }
  const records = Array.isArray(data?.addresses) ? data.addresses : [];
  const map = listedFromNoticeMap(records);
  const gains = gainedOfacEntries(parsed.entries);
  const missing = gains.filter(
    (entry) => map[addressKey(entry.address)] === undefined && map[entry.address] === undefined,
  );
  if (missing.length > 0) {
    throw new Error(
      `listed-from notices has no record for ${missing.length} gained address(es): ` +
        missing.map((entry) => entry.address).join(", "),
    );
  }
  const applied = applyListedFromToIndex({
    entries: parsed.entries,
    meta: parsed.meta,
    listedFromNotices: map,
  });
  return {
    ...applied,
    text: renderAddressIndexModule({ entries: applied.entries, meta: applied.meta }),
  };
}

export function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout }) {
  const indexOption = option(argv, "--index");
  const noticesOption = option(argv, "--notices");
  const outOption = option(argv, "--out");
  const indexPath = resolve(indexOption ?? DEFAULT_INDEX);
  const noticesPath = resolve(noticesOption ?? DEFAULT_LISTED_FROM_OUT);
  const outPath = resolve(outOption ?? indexPath);
  if (!existsSync(indexPath)) throw new Error(`index not found: ${indexPath}`);

  const result = applyListedFromToModuleText({
    moduleText: readFileSync(indexPath, "utf8"),
    noticesPath,
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, result.text);
  io.stdout.write(
    `apply-listed-from: ${result.meta.listedFromFromNotice} gained addresses dated from a notice, ` +
      `${result.meta.listedFromEstimated} estimated; wrote ${displayPath(outPath)}\n`,
  );
  return 0;
}

function main() {
  try {
    const code = runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`apply-listed-from: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
