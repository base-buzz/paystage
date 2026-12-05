#!/usr/bin/env node
/**
 * Derive the three-state visit record from R137's capture (#795).
 *
 * The capture (`scripts/fixtures/r137-host-visits.json`) holds one raw response per never-visited
 * priced host. This script joins it to the listings capture and derives the published record: every
 * priced host with **confirmed**, **visited-unpriced** or **never-visited**, plus the last status seen
 * — code, URL and date where they exist, and the exact failure kind where they do not.
 *
 *   node scripts/gen-host-visits.mjs           # write
 *   node scripts/gen-host-visits.mjs --check   # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 refused or out of step · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditProviderVisits, deriveProviderVisits } from "./lib/host-visits.mjs";
import { renderProvenArtefact, writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURE = join(ROOT, "scripts/fixtures/r137-host-visits.json");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-visits.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

function readJson(path, label) {
  if (!existsSync(path)) fail(2, `host-visits: ${label} is missing at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `host-visits: ${label} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
  }
}

const capture = readJson(CAPTURE, "the R137 capture");
const listings = readJson(LISTINGS, "the listings capture");
if (capture?.id !== "r137") fail(2, `host-visits: the capture is "${capture?.id}", not the R137 capture`);

const derived = deriveProviderVisits({ capture, listings });
const problems = auditProviderVisits(derived, capture, listings);
if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`host-visits: ${problem}`);
  fail(1, `host-visits: refusing to write ${problems.length} unsupported row(s)`);
}

/**
 * #745: the record carries its source's own proof. `sourceTotal` is every unvisited host the capture
 * set out to call; `fetched` is those it actually called. A host left `never-visited` for want of a
 * listed path is a known shortfall, stated in the reason rather than hidden.
 */
const targets = capture.targets.length;
const fetched = capture.targets.filter((target) => target.probe !== null).length;
const proof = {
  at: derived.sampledOn,
  sourceTotal: targets,
  fetched,
  label: "host-visits",
};
if (fetched !== targets) {
  proof.allowPartial = true;
  proof.reason = `${targets - fetched} unvisited hosts had no listed path in the committed provider record; they stay never-visited rather than being called at their root`;
}
const text = renderProvenArtefact({ payload: derived, ...proof });

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `host-visits: ${OUT} is missing — run node scripts/gen-host-visits.mjs`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(1, "host-visits: the committed record is out of step with the R137 capture — run node scripts/gen-host-visits.mjs");
  }
  console.log(
    `host-visits: in step — ${derived.population.priced} priced hosts; ${derived.population.confirmed} confirmed, ` +
      `${derived.population.visitedUnpriced} visited-unpriced, ${derived.population.neverVisited} never-visited; ` +
      `${derived.population.probesAttempted} probes (${derived.population.answered402} answered 402, ${derived.population.errors} errors)`,
  );
} else {
  writeProvenArtefact({ path: OUT, payload: derived, ...proof });
  console.log(
    `host-visits: wrote ${OUT} — ${derived.population.confirmed} confirmed, ${derived.population.visitedUnpriced} ` +
      `visited-unpriced, ${derived.population.neverVisited} never-visited of ${derived.population.priced} priced hosts`,
  );
}
