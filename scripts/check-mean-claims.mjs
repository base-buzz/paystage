#!/usr/bin/env node
/**
 * A mean over providers is the wrong statistic until it is labelled (#626).
 *
 * R13, R16 and R41 each published a figure averaged across providers, and each time one operator dominated the tail: **halowerk.com holds 746,118 transfers — 15% of
 * every transfer in the dataset** — so the mean reads 5,545 against a median of 20. The mean is not wrong arithmetic; it is an unlabelled claim about a population
 * where one member is 15% of it.
 *
 * This check does not ban the word. It requires that a published figure described as an average **names itself as a mean and shows the median beside it**, because
 * a reader who sees only the mean cannot tell a typical seller from the tail that moved it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const dirArg = flag("dir");
const SCAN = dirArg ? [resolve(process.cwd(), dirArg)] : ["apps/console/src/app", "apps/hosted/src/routes", "docs"];
if (dirArg && (!existsSync(SCAN[0]) || !statSync(SCAN[0]).isDirectory())) {
  console.error(`mean-claims: scan directory is missing — ${SCAN[0]}`);
  process.exit(2);
}

const files = [];
const walk = (dir) => {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === ".next") continue;
      walk(full);
      continue;
    }
    if (/\.(ts|tsx|md)$/.test(name)) files.push(full);
  }
};
for (const dir of SCAN) walk(dirArg ? dir : join(ROOT, dir));

/**
 * The claim being guarded is a **statistic**, not the verb "to mean".
 *
 * The first version of this pattern flagged "it does not mean the seller has no buyers" and "means the host answered a challenge" — English uses *mean* as a verb
 * far more often than as a statistic, and a check that fires on prose is a check that gets disabled. So the pattern requires the noun forms: "the mean", "a mean
 * of", "on average", or "average X per provider".
 */
const CLAIM =
  /\bthe mean\b|\ba mean of\b|\bon average\b|\baverage\b[^.\n]{0,60}\b(?:provider|seller|operator|host)s?\b|\b(?:provider|seller|operator|host)s?\b[^.\n]{0,60}\baverage\b/i;

const offences = [];
for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    if (!CLAIM.test(line)) return;
    /** An exclusion in the same sentence or the next line is the disclosure this check wants. */
    const context = [line, lines[index + 1] ?? ""].join(" ");
    const disclosed = /median|middle|half of|not the typical/i.test(context);
    if (!disclosed) offences.push(`${file.replace(ROOT, "")}:${index + 1} — ${line.trim().slice(0, 110)}`);
  });
}

if (offences.length) {
  console.error("mean-claims: an average over providers needs the word 'mean' and the median beside it");
  for (const offence of offences.slice(0, 8)) console.error(`  ${offence}`);
  console.error("  R41: one operator holds 15% of every transfer, so the mean describes the tail (#626).");
  process.exit(10);
}

console.log(`mean-claims: none — ${files.length} file(s) scanned, no unlabelled average over providers`);
