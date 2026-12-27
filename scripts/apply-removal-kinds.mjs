#!/usr/bin/env node
/**
 * Attach the #2130 removal kind and current entity status to the committed
 * sanctioned-address index without re-fetching the source lists.
 *
 * `scripts/build-sanctioned-address-index.mjs` applies the same classification on a full rebuild;
 * this script is the small, offline way to re-run the classifier over an existing generated module
 * after the #2127 notice join or the name index changes.
 *
 * Inputs:
 *   - packages/preflight/src/sanctioned-address-index.ts (the generated module to enrich)
 *   - docs/state/sanctions/removed-address-notices.json (the #2127 join output, notice wording)
 *   - docs/state/sanctions/index.json (today's names; status lookup, read date recorded)
 *
 * Output: the rewritten generated module (same path unless --out is given). Exit 0 on success;
 * exit 2 on a bad input. This script never reads the network.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  loadRemovedNoticeMeta,
  parseAddressIndexModule,
  renderAddressIndexModule,
} from "./build-sanctioned-address-index.mjs";
import {
  DEFAULT_NAME_INDEX,
  loadCurrentNameIndex,
} from "./join-removed-addresses-fr.mjs";
import { applyRemovalKindsToIndex } from "./lib/removal-kind.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_NOTICES = join(ROOT, "docs", "state", "sanctions", "removed-address-notices.json");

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

export function applyRemovalKindsToModuleText({ moduleText, noticesPath, nameIndexPath }) {
  const parsed = parseAddressIndexModule(moduleText);
  const nameIndex = loadCurrentNameIndex(nameIndexPath);
  const noticeMetaByAddress = loadRemovedNoticeMeta(noticesPath);
  const enriched = applyRemovalKindsToIndex({
    entries: parsed.entries,
    meta: parsed.meta,
    currentNameRecords: nameIndex.records,
    currentStatusAsOf: nameIndex.sourceDate,
    currentStatusSource: "docs/state/sanctions/index.json",
    noticeMetaByAddress,
  });
  return {
    ...enriched,
    text: renderAddressIndexModule({ entries: enriched.entries, meta: enriched.meta }),
    currentStatusAsOf: nameIndex.sourceDate,
  };
}

export function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout }) {
  const indexOption = option(argv, "--index");
  const noticesOption = option(argv, "--notices");
  const nameIndexOption = option(argv, "--name-index");
  const outOption = option(argv, "--out");
  const indexPath = resolve(indexOption ?? DEFAULT_INDEX);
  const noticesPath = resolve(noticesOption ?? DEFAULT_NOTICES);
  const nameIndexPath = resolve(nameIndexOption ?? DEFAULT_NAME_INDEX);
  const outPath = resolve(outOption ?? indexPath);
  if (!existsSync(indexPath)) throw new Error(`index not found: ${indexPath}`);
  if (!existsSync(noticesPath)) throw new Error(`notices join file not found: ${noticesPath}`);

  const result = applyRemovalKindsToModuleText({
    moduleText: readFileSync(indexPath, "utf8"),
    noticesPath,
    nameIndexPath,
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, result.text);
  const removed = result.entries.filter((entry) => entry.listedUntil !== null && entry.listedUntil !== undefined && !entry.correctedTo);
  const counts = result.meta.removalKinds.counts;
  io.stdout.write(
    `apply-removal-kinds: ${removed.length} removed rows; ` +
      `${counts.entity_delisted} entity_delisted, ` +
      `${counts.address_removed_entity_still_listed} address_removed_entity_still_listed, ` +
      `${counts.removed_no_notice_found} removed_no_notice_found; ` +
      `status from docs/state/sanctions/index.json @ ${result.currentStatusAsOf ?? "n/a"}; ` +
      `wrote ${displayPath(outPath)}\n`,
  );
  return 0;
}

function main() {
  try {
    const code = runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`apply-removal-kinds: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
