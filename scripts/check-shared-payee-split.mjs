#!/usr/bin/env node
/**
 * #1831's guard: the shared-payee split re-derives from committed bytes and every shared provider
 * carries its payee set, with the per-seller own-payee inflow separate from the shared-set total.
 *
 * Static, no network. Exit 0 pass · 1 fail · 2 unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sharedPayeeSplitProblems } from "./lib/shared-payee-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTEFACT = join(ROOT, "apps/console/src/lib/shared-payee-split.generated.json");
const MODEL = join(ROOT, "apps/console/src/lib/shared-payee-split.ts");
const PAGE = join(ROOT, "apps/console/src/app/board-site/shared-payees/page.tsx");
const ROUTE = join(ROOT, "apps/console/src/app/board-site/shared-payees.json/route.ts");

const failures = [];
const fail = (message) => failures.push(message);
if (!existsSync(ARTEFACT)) {
  console.error(`check-shared-payee-split: artefact is missing at ${ARTEFACT}`);
  process.exit(2);
}
const artefact = JSON.parse(readFileSync(ARTEFACT, "utf8"));
for (const problem of sharedPayeeSplitProblems(artefact)) fail(problem);

const moonbeam = artefact.rows?.find((row) => row.host === "next.moonbeam.network");
if (!moonbeam) fail("next.moonbeam.network is missing from the shared-payee split");
else {
  if (moonbeam.payeeSetBasis !== "provider-report") fail("moonbeam does not carry its provider-report payee set");
  if (!moonbeam.reportOnlyPayees?.includes("0x480cd46e6fade651a0437deadda53d5c8e7d846a")) {
    fail("moonbeam does not carry the bitrefill shared address in its report-only payee set");
  }
  if (!(moonbeam.ownBaseInflow?.usd >= 0 && moonbeam.ownBaseInflow.usd < 1)) {
    fail(`moonbeam own Base challenge payee inflow is ${moonbeam.ownBaseInflow?.usd}, expected under $1`);
  }
  if (!(moonbeam.sharedSetBaseInflow?.usd > 100000)) {
    fail(`moonbeam shared-set Base inflow is ${moonbeam.sharedSetBaseInflow?.usd}, expected the shared address total`);
  }
  if (!(moonbeam.deltaUsd > 100000)) fail("moonbeam per-seller delta is missing or not the credited-minus-own gap");
}

for (const [path, label] of [
  [MODEL, "read-side model"],
  [PAGE, "shared-payees page"],
  [ROUTE, "shared-payees JSON route"],
]) {
  if (!existsSync(path)) fail(`${label} is missing at ${path}`);
}
if (existsSync(MODEL) && !/shared-payee-split\.generated\.json/.test(readFileSync(MODEL, "utf8"))) {
  fail("the read-side model does not import the committed artefact");
}
if (existsSync(PAGE)) {
  const source = readFileSync(PAGE, "utf8");
  for (const needle of ["data-shared-payee-row", "sharedSetBaseInflow", "ownBaseInflow", "not measured"]) {
    if (!source.includes(needle)) fail(`the page does not render ${needle}`);
  }
  if (/\$\s*[0-9]/.test(source)) fail("the page holds a typed dollar figure instead of reading the artefact");
}
if (existsSync(ROUTE) && !/SHARED_PAYEE_SPLIT/.test(readFileSync(ROUTE, "utf8"))) {
  fail("the JSON route does not serve the committed artefact");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-shared-payee-split: ${failure}`);
  console.error(`\ncheck-shared-payee-split: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(
  `check-shared-payee-split: pass — ${artefact.summary.sharedProviders} shared providers each carry a payee set; ` +
    `${artefact.summary.withOwnBaseInflowMeasured} own Base payee inflows and ${artefact.summary.withSharedSetBaseInflowMeasured} shared-set Base inflows measured; ` +
    `moonbeam credited $${moonbeam.creditedIncome7dUsd} vs own $${moonbeam.ownBaseInflow.usd} and shared $${moonbeam.sharedSetBaseInflow.usd}`,
);
