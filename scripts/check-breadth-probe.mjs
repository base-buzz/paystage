#!/usr/bin/env node
/**
 * #686's guard: the committed breadth probe must stay a measurement, not a set of assertions.
 *
 * Offline only. It re-runs `validate()` from the probe and asserts the rules the row names:
 * exactly 50 + 50 rows, every row carrying status/api/robots/date/final URL, and **no row marked
 * reusable without a quoted sentence or an explicit "no statement found"**. The mutations at the
 * bottom prove each rule still bites, so a guard that quietly stopped checking is red here.
 *
 * Exit 0 valid · 1 invalid · 2 the state file or population data is missing/unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, guarded, reviewReuse } from "./breadth-probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const POPULATIONS = join(ROOT, "data/breadth-probe/populations.json");
const STATE = join(ROOT, "docs/state/breadth-probe.json");
const failures = [];

let source;
let payload;
try {
  source = JSON.parse(readFileSync(POPULATIONS, "utf8"));
  payload = JSON.parse(readFileSync(STATE, "utf8"));
} catch (error) {
  console.error(`check-breadth-probe: cannot read inputs: ${String(error).slice(0, 160)}`);
  process.exit(2);
}

failures.push(...validate(payload, source.populations));

// Every row claims a read date, and the populations are exactly the two 50-row lists.
if (source.populations.length !== 2) failures.push("population data must hold exactly two populations");
for (const population of source.populations) {
  if (population.rows.length !== 50) failures.push(`${population.id}: population data has ${population.rows.length} rows, expected 50`);
  if (new Set(population.rows.map((r) => r.state)).size !== 50) failures.push(`${population.id}: population data does not cover 50 distinct states`);
}

for (const population of payload.populations) {
  for (const row of population.rows) {
    if (!row.finalUrl) failures.push(`${row.id}: no final URL after redirects`);
    if (!row.api?.evidence?.url || !row.api?.evidence?.readAt) failures.push(`${row.id}: API verdict without evidence URL/date`);
    if (!row.robots?.path) failures.push(`${row.id}: robots verdict without the path it judged`);
  }
}

// ---- The rules, exercised by mutation. A guard that cannot fail is decoration. ----
const clone = () => structuredClone(payload);

const noStatus = clone();
delete noStatus.populations[0].rows[0].status;
if (!validate(noStatus, source.populations).some((f) => /bad status/.test(f))) failures.push("the status rule stopped biting");

const noDate = clone();
delete noDate.populations[0].rows[0].readAt;
if (!validate(noDate, source.populations).some((f) => /no read date/.test(f))) failures.push("the read-date rule stopped biting");

const short = clone();
short.populations[0].rows.pop();
if (!validate(short, source.populations).some((f) => /49 rows, expected 50/.test(f))) failures.push("the 50-row rule stopped biting");

const bareReusable = clone();
const pick = bareReusable.populations[0].rows[0];
pick.reuse = { verdict: "reusable", evidence: { sentence: null, url: null, readAt: null } };
if (!validate(bareReusable, source.populations).some((f) => /reusable without quote\+url\+date|neither a quoted sentence/.test(f))) failures.push("a bare reusable claim was accepted");

const emptyReusable = clone();
const pick2 = emptyReusable.populations[0].rows[1];
pick2.reuse = { verdict: "reusable", evidence: { sentence: "no statement found", url: pick2.finalUrl, readAt: pick2.readAt } };
if (!validate(emptyReusable, source.populations).some((f) => /reusable backed by "no statement found"/.test(f))) failures.push("a reusable row backed by 'no statement found' was accepted");

const badRatio = clone();
badRatio.populations[1].guardedRatio = 0.5;
if (!validate(badRatio, source.populations).some((f) => /guarded ratio does not match rows/.test(f))) failures.push("a hand-edited guarded ratio was accepted");

const badRank = clone();
[badRank.categories[0], badRank.categories[4]] = [badRank.categories[4], badRank.categories[0]];
if (!validate(badRank, source.populations).some((f) => /not ranked by guarded ratio/.test(f))) failures.push("an unranked category list was accepted");

// The offline review is what turns a loosely matched sentence back into `unknown`; prove it.
const looseOk = { reuse: { verdict: "reusable", evidence: { sentence: "the forms may be downloaded from our website", url: "https://example.gov" } } };
if (reviewReuse(looseOk).reuse.verdict !== "unknown") failures.push("the reuse review accepted a non-reuse sentence");

if (failures.length) {
  console.error(`check-breadth-probe: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 30)) console.error(`  - ${failure}`);
  process.exit(1);
}

const open = payload.populations.reduce((n, p) => n + p.rows.filter((r) => !guarded(r)).length, 0);
console.log(
  `check-breadth-probe: ${payload.populations[0].rows.length}+${payload.populations[1].rows.length} rows, ${open}/100 open, ${payload.categories.length} categories ranked, valid`,
);
