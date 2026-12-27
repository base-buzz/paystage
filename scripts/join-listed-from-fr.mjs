#!/usr/bin/env node
/**
 * Join addresses gained on already-listed OFAC SDN entities to the Federal Register notice that
 * announced them (#2136) and write docs/state/sanctions/listed-from-notices.json.
 *
 * A gain is a present OFAC SDN address whose entity (ent_num when known) has another present
 * address with an earlier listedFrom. The 2024-01 → 2026-12 address-set changes on already-listed
 * entities are GARANTEX's 7 gains (FR 2025-15668, action 2025-08-14) and SIM Hyon Sop's 8 (FR
 * 2026-05114, action 2026-03-12).
 *
 * For each gain the join searches the FR API by the address; when the address search returns no
 * confirming notice it searches by the entity name and reads each candidate's full text. The
 * address must be in the notice body, never inferred from the entity alone. This is what catches
 * the Tron address the search index misses: the SDN prints GARANTEX's
 * TFwjPScaJRCbSWVAywE1S1WgaU (26 chars), the FR search for it returns 0, and the 2025-15668 notice
 * prints the full TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD.
 *
 * Usage:
 *   node scripts/join-listed-from-fr.mjs --index packages/preflight/src/sanctioned-address-index.ts \
 *     --offline-dir scripts/fixtures/fr-ofac-notice
 *   node scripts/join-listed-from-fr.mjs --index packages/preflight/src/sanctioned-address-index.ts --live
 *
 * `--offline-dir` reads the committed FR fixtures and makes no network request. `--live` is the
 * only mode that calls the Federal Register API. If neither is given the script exits non-zero.
 * A fetch error aborts before anything is written. Exit 0 means the file was written; exit 2 is a
 * bad argument, an input error or a fetch failure.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseAddressIndexModule } from "./build-sanctioned-address-index.mjs";
import { createLiveFetch } from "./join-removed-addresses-fr.mjs";
import {
  DEFAULT_LISTED_FROM_OUT,
  gainedOfacEntries,
  joinListedFromAddresses,
  renderListedFromOutput,
} from "./lib/fr-listed-from.mjs";
import { FR_FIXTURE_DIR, createOfflineFetch } from "./lib/fr-ofac-notice.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
export const DEFAULT_OFFLINE_DIR = FR_FIXTURE_DIR;
export const GENERATOR = "scripts/join-listed-from-fr.mjs";

function option(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

function hasFlag(args, flag) {
  return args.includes(flag);
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function displayPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const indexPath = resolve(option(argv, "--index") ?? DEFAULT_INDEX);
  const offlineDirOption = option(argv, "--offline-dir");
  const outPath = resolve(option(argv, "--out") ?? DEFAULT_LISTED_FROM_OUT);
  const readDateOption = option(argv, "--read-date");
  const live = hasFlag(argv, "--live");

  if (live && offlineDirOption) throw new Error("use either --offline-dir or --live, not both");
  if (!live && !offlineDirOption) {
    throw new Error("choose a source: --offline-dir <dir> for committed fixtures or --live for the Federal Register API");
  }
  if (!existsSync(indexPath)) throw new Error(`--index file not found: ${indexPath}`);

  const parsed = parseAddressIndexModule(readFileSync(indexPath, "utf8"));
  const gains = gainedOfacEntries(parsed.entries);
  const input = {
    kind: "index",
    path: displayPath(indexPath),
    entries: parsed.entries.length,
    gains: gains.length,
  };
  if (gains.length === 0) {
    io.stdout.write(`join-listed-from-fr: no gained addresses in ${input.path}; nothing written\n`);
    return 0;
  }

  const offlineDir = offlineDirOption ? resolve(offlineDirOption) : null;
  let fetchImpl;
  let readDate = readDateOption;
  let mode;
  let offline = null;
  if (live) {
    fetchImpl = createLiveFetch();
    mode = "live";
    readDate = readDate ?? todayUtc();
  } else {
    offline = createOfflineFetch(offlineDir ?? DEFAULT_OFFLINE_DIR);
    fetchImpl = offline.fetch;
    mode = "offline";
    readDate = readDate ?? offline.readDate;
  }

  const records = await joinListedFromAddresses({ entries: parsed.entries, fetch: fetchImpl, readDate });
  const output = renderListedFromOutput({
    records,
    readDate,
    mode,
    offlineDir,
    input,
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);

  const { gains: total, withNotice, withoutNotice, fromEntityBody } = output.counts;
  io.stdout.write(
    `join-listed-from-fr: ${total} gained addresses; ${withNotice} with notice, ${withoutNotice} no notice; ` +
      `${fromEntityBody} confirmed through the entity search/body read; wrote ${displayPath(outPath)}\n`,
  );
  if (offline && offline.fallbacks.length) {
    io.stdout.write(
      `  offline: reused the first cached FR search fixture for ${offline.fallbacks.length} address search(es) with no per-address fixture\n`,
    );
  }
  return 0;
}

async function main() {
  try {
    const code = await runCli();
    if (code !== 0) process.exit(code);
  } catch (error) {
    console.error(`join-listed-from-fr: ${error?.stack ?? error}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
