#!/usr/bin/env node
/**
 * Build the priced-host population and the R136 re-probe record behind `/price-index` (#794).
 *
 * Two committed inputs, no network:
 *
 *  - `apps/console/src/lib/listings.generated.json` — the listings capture. **Every row that carries a
 *    price is counted**, whether `live` is true, false or absent; the page may not filter to live.
 *  - `scripts/fixtures/r136-not-live-probe.json` — R136's re-probe table of 98 not-live-but-priced
 *    hosts. The fixture is a transcription of the report's result table, because the raw per-host
 *    responses were not committed; the report and date are carried in the record.
 *
 * Writes `apps/console/src/lib/not-live-probe.generated.json`. Nothing in that file is typed by the page.
 *
 *   node scripts/gen-not-live-probe.mjs          # write
 *   node scripts/gen-not-live-probe.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 out of step or invalid · 2 an input is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const FIXTURE = join(ROOT, "scripts/fixtures/r136-not-live-probe.json");
const OUT = join(ROOT, "apps/console/src/lib/not-live-probe.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `priced-hosts: no ${label} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `priced-hosts: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const listings = readJson(LISTINGS, "listings capture");
const fixture = readJson(FIXTURE, "R136 fixture");
const rows = Array.isArray(listings.listings) ? listings.listings : [];

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);

/** The price this row advertises: the observatory's cheapest call first, then the atlas minimum. */
const priceOf = (row) => (isNumber(row.cheapestUsd) ? row.cheapestUsd : isNumber(row.minPriceUsd) ? row.minPriceUsd : null);

const priced = rows.filter((row) => priceOf(row) !== null);
if (priced.length === 0) fail(1, "priced-hosts: the listings capture has no priced host — refusing to write an empty population");

const checked = priced.filter((row) => isDate(row.checkedAt));
const live = checked.filter((row) => row.live === true);
const notLive = checked.filter((row) => row.live === false);
const unchecked = priced.filter((row) => !isDate(row.checkedAt) || (row.live !== true && row.live !== false));

const dates = [...new Set(checked.map((row) => row.checkedAt.slice(0, 10)))].sort();
if (dates.length !== 1) fail(1, `priced-hosts: the check dates are ${dates.join(", ") || "none"} — the page states one date, so this must be resolved first`);
const checkedOn = dates[0];

const results = fixture?.results ?? {};
const resultTotal = Object.values(results).reduce((sum, value) => sum + (isNumber(value) ? value : 0), 0);
if (fixture?.id !== "r136") fail(1, `priced-hosts: the fixture is "${fixture?.id}", not r136`);
if (!isDate(fixture?.sampledOn)) fail(1, "priced-hosts: the R136 fixture has no sample date");
if (fixture?.probes !== 98) fail(1, `priced-hosts: the R136 fixture says ${fixture?.probes} probes, the report says 98`);
if (resultTotal !== fixture.probes) fail(1, `priced-hosts: the R136 results sum to ${resultTotal}, not ${fixture.probes}`);
if (results.pricedChallenge !== 68) fail(1, `priced-hosts: the R136 402 count is ${results.pricedChallenge}, the report says 68`);

const record = {
  schema: "paystage-priced-hosts/v1",
  source: {
    listings: {
      capturedOn: listings.generatedAt ? listings.generatedAt.slice(0, 10) : null,
      source: "apps/console/src/lib/listings.generated.json",
      note: "one row per host; a row is priced when it carries cheapestUsd or minPriceUsd, and no row is dropped for its live flag",
    },
    probe: {
      name: fixture.source?.name ?? "R136",
      report: fixture.source?.report ?? null,
      method: fixture.source?.method ?? null,
      population: fixture.source?.population ?? null,
      sampledOn: fixture.sampledOn,
    },
  },
  population: {
    priced: priced.length,
    live: live.length,
    notLive: notLive.length,
    unchecked: unchecked.length,
    checkedOn,
    /** The sum check, stored so a reader can see the population closes. */
    closes: live.length + notLive.length + unchecked.length === priced.length,
  },
  probe: {
    sampledOn: fixture.sampledOn,
    probes: fixture.probes,
    answeringPriced: results.pricedChallenge,
    answeringShare: results.pricedChallenge / fixture.probes,
    results,
    liveSet: fixture.liveSet ?? null,
    note: "transcribed from R136's result table; the raw per-host responses are not committed, so the counts are the artefact rather than a re-derivation from them",
  },
};

if (!record.population.closes) fail(1, "priced-hosts: live + not live + unchecked does not equal priced");

const text = `${JSON.stringify(record, null, 2)}\n`;
if (CHECK) {
  if (!existsSync(OUT)) fail(1, `priced-hosts: ${OUT} is missing — run node scripts/gen-not-live-probe.mjs`);
  if (readFileSync(OUT, "utf8") !== text) fail(1, `priced-hosts: ${OUT} is out of step with its inputs — run node scripts/gen-not-live-probe.mjs`);
  console.log(
    `priced-hosts: in step — ${record.population.priced} priced · ${record.population.live} live · ${record.population.notLive} not live · ${record.population.unchecked} unchecked; R136 ${record.probe.answeringPriced}/${record.probe.probes} answered a 402`,
  );
} else {
  writeFileSync(OUT, text);
  console.log(
    `priced-hosts: wrote ${OUT} — ${record.population.priced} priced · ${record.population.live} live · ${record.population.notLive} not live · ${record.population.unchecked} unchecked`,
  );
}
