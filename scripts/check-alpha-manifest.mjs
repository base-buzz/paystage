#!/usr/bin/env node
/**
 * #685's guard: the committed alpha manifest must stay a manifest of evidence.
 *
 * Offline only. It re-runs `check()` from the scanner and asserts the rules the row names:
 * 150 rows, every row carrying access/robots/resale/history/effort, and **no row presented as
 * publicly redistributable without the quoted sentence, its URL and the read date**. It also
 * mutates a copy of the committed payload, so a rule that silently stopped biting is red here
 * rather than discovered in a later run.
 *
 * Exit 0 valid · 1 invalid · 2 the manifest is missing or unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../bin/alpha-manifest.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/alpha-manifest.json");
const failures = [];

// The manifest is a private artefact since the moat commit; a public tree without it has nothing to check.
if (!existsSync(OUT)) {
  console.log(`check-alpha-manifest: ${OUT.replace(ROOT + "/", "")} is not in the public tree — nothing to check`);
  process.exit(0);
}

let payload;
try {
  payload = JSON.parse(readFileSync(OUT, "utf8"));
} catch (error) {
  console.error(`check-alpha-manifest: cannot read ${OUT}: ${String(error).slice(0, 160)}`);
  process.exit(2);
}

failures.push(...check(payload));

// The evidence rule, exercised: strip the read date and the guard must name it.
const noDate = structuredClone(payload);
const openRow = noDate.rows.find((row) => row.resale?.status === "open");
if (!openRow) failures.push("the manifest holds no open-resale row to test the evidence rule against");
else {
  openRow.resale.readAt = null;
  if (!check(noDate).some((problem) => /without a read date/.test(problem))) failures.push("the read-date rule stopped biting");
}

// "public" is not a status word, and a claim to it without a sentence is the exact failure the row names.
const barePublic = structuredClone(payload);
const bareRow = barePublic.rows[0];
bareRow.resale = { status: "public", sentence: null, sourceUrl: null, readAt: null };
if (!check(barePublic).some((problem) => /"public" is not a resale status/.test(problem))) failures.push("a bare public claim was accepted");

// The score is derived, not typed: a hand-edited rank must be red.
const badRank = structuredClone(payload);
badRank.rows[0].score.rank = (badRank.rows[0].score.rank ?? 0) + 1;
if (!check(badRank).some((problem) => /does not match the formula/.test(problem))) failures.push("a hand-edited rank was accepted");

if (failures.length) {
  console.error(`check-alpha-manifest: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 25)) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `check-alpha-manifest: ${payload.rows.length} rows, ${payload.summary.resale.open} open / ${payload.summary.resale.unknown} unknown, top ten ${payload.topTen.length}, valid`,
);
