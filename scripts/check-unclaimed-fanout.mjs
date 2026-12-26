#!/usr/bin/env node
/**
 * `/unclaimed` fan-out cost guard (#714, #1560).
 *
 * The row asks for the browser-minute fan-out priced against a named hosting price, a twelve-state first tranche chosen
 * by a stated rule, and the fan-out priced per query class (#1560) rather than one flat per-state number. The page can
 * render all of that correctly today and stop being true tomorrow: a provider price is typed as a per-minute rate, the
 * twelve states stop being the twelve most populous, a null variance is coerced to zero, the js-app total loses its
 * `extrapolated` label, or the 50-state class counts drift from the manifest.
 *
 *   node scripts/check-unclaimed-fanout.mjs            # static check, no network: exit 0 clean · 1 a problem · 2 unreadable
 *   node scripts/check-unclaimed-fanout.mjs --fetch    # also fetches the two citations and fails if either changes
 *
 * The static mode runs in `ci-local`. The `--fetch` mode is the rule-28 half that proves the quoted sentence and the
 * population column still say what the page says; a network failure is exit 2 ("unverified"), never a pass.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = {
  inputs: "apps/console/src/lib/unclaimed-fanout.json",
  lib: "apps/console/src/lib/unclaimed-fanout.ts",
  page: "apps/console/src/app/unclaimed/page.tsx",
  test: "apps/console/tests/unclaimed-fanout.test.ts",
  pricing: "apps/console/src/lib/unclaimed-pricing.json",
  queryClass: "apps/console/src/lib/unclaimed-query-class.generated.json",
  queryClassLib: "apps/console/src/lib/unclaimed-query-class.ts",
};

const problems = [];
const notes = [];

function read(relative) {
  const full = join(ROOT, relative);
  if (!existsSync(full)) {
    console.error(`check-unclaimed-fanout: cannot read ${relative}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

let inputs;
let pricing;
let queryClass;
try {
  inputs = JSON.parse(read(PATHS.inputs));
  pricing = JSON.parse(read(PATHS.pricing));
  queryClass = JSON.parse(read(PATHS.queryClass));
} catch (error) {
  console.error(`check-unclaimed-fanout: input JSON is unreadable — ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

const page = read(PATHS.page);
const lib = read(PATHS.lib);
const test = read(PATHS.test);
const queryClassLib = read(PATHS.queryClassLib);

/** 0. The 50-state query-class manifest (#1560) is the input the per-class fan-out prices. */
const CLASS_ORDER = ["get", "post", "session", "js-app", "blocked"];
if (queryClass?.read_date !== "2026-12-17") {
  problems.push(`query-class manifest read_date is ${JSON.stringify(queryClass?.read_date)}, expected 2026-12-17`);
}
if (!Array.isArray(queryClass?.states) || queryClass.states.length !== 50) {
  problems.push(`query-class manifest holds ${queryClass?.states?.length} states, expected 50`);
}
const classCounts = Object.fromEntries(CLASS_ORDER.map((id) => [id, 0]));
for (const state of queryClass?.states ?? []) {
  if (!CLASS_ORDER.includes(state.query_class)) problems.push(`${state.state}: query_class ${JSON.stringify(state.query_class)} is not one of ${CLASS_ORDER.join("/")}`);
  else classCounts[state.query_class] += 1;
  if (state.read_date !== queryClass?.read_date) problems.push(`${state.state}: read_date ${state.read_date} does not match the manifest read date`);
  if (!["measured", "inferred"].includes(state.basis)) problems.push(`${state.state}: basis ${JSON.stringify(state.basis)} is not measured/inferred`);
}
const expectedClassCounts = { get: 1, post: 0, session: 7, "js-app": 33, blocked: 9 };
for (const id of CLASS_ORDER) {
  if (classCounts[id] !== expectedClassCounts[id]) {
    problems.push(`query-class ${id} count is ${classCounts[id]}, expected ${expectedClassCounts[id]}`);
  }
  if (queryClass?.counts?.[id] !== classCounts[id]) {
    problems.push(`query-class counts.${id} is ${queryClass?.counts?.[id]}, states give ${classCounts[id]}`);
  }
}
if (queryClass?.measured_vs_inferred?.inferred_classes?.join(",") !== "session") {
  problems.push("query-class manifest must mark session as the inferred class");
}
if (queryClass?.measured_vs_inferred?.measured_states !== 43 || queryClass?.measured_vs_inferred?.inferred_states !== 7) {
  problems.push("query-class measured/inferred state counts must be 43/7");
}
const mo = queryClass?.states?.find((state) => state.state === "MO");
if (mo?.query_class !== "get") problems.push("Missouri must be the get class");
if (typeof mo?.get_url !== "string" || !/lastName=Smith/.test(mo.get_url)) {
  problems.push("Missouri must carry the GET URL with lastName=Smith that returns results");
}
if (mo?.seed_result?.status !== 200 || !(mo.seed_result.matches_case_insensitive >= 5)) {
  problems.push("Missouri seed_result must record HTTP 200 and at least 5 Smith matches");
}
if (!/unclaimed-query-class\.generated\.json/.test(queryClassLib)) {
  problems.push(`${PATHS.queryClassLib}: does not read the generated query-class manifest`);
}
if (!/per class/.test(queryClassLib)) {
  problems.push(`${PATHS.queryClassLib}: does not price per class`);
}

/** 1. The measured rate and the two unknowns: the row's own numbers must not drift silently. */
if (inputs.measurement?.portals?.length !== 3) {
  problems.push("measurement.portals must hold the three timed portals (Connecticut, Iowa, New Mexico)");
}
for (const portal of inputs.measurement?.portals ?? []) {
  if (!(portal.secondsToUsable > 0)) problems.push(`${portal.state}: secondsToUsable is not a positive number`);
}
if (inputs.measurement?.secondsPerStatePerName !== 10) {
  problems.push(`measurement.secondsPerStatePerName is ${inputs.measurement?.secondsPerStatePerName}, R68's unit is 10`);
}
if (inputs.variance?.status !== "unverified") {
  problems.push("variance.status must be \"unverified\": per-state variance beyond three portals is not measured");
}
if (inputs.variance?.extraSecondsPerState !== null || inputs.variance?.blockedStateRate !== null) {
  problems.push("variance values must be null, not 0 — an unmeasured quantity may not become a number");
}

/** 2. The hosting quote is a fetched price with its exact sentence and read date, not a remembered rate. */
const hosting = inputs.hosting ?? {};
if (!(hosting.usdPerHour > 0) || !(hosting.usdPerMonth > 0)) {
  problems.push("hosting.usdPerHour and hosting.usdPerMonth must be positive numbers");
}
if (hosting.concurrentBrowserSessions !== 1) {
  problems.push("the model prices one browser session at a time; hosting.concurrentBrowserSessions must be 1 until measured");
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(hosting.readOn ?? "")) problems.push("hosting.readOn is not a YYYY-MM-DD read date");
if (!/^https:\/\/www\.digitalocean\.com\/pricing\/droplets$/.test(hosting.url ?? "")) {
  problems.push("hosting.url is not the DigitalOcean Droplets pricing page");
}
if (!String(hosting.quote ?? "").includes("minimum charge of 60 seconds or $0.01")) {
  problems.push("hosting.quote does not carry the provider's exact minimum-charge sentence");
}
if (!/^https:/.test(hosting.url ?? "")) problems.push("hosting.url is not https");

/** 3. The arithmetic re-derives from the JSON, independently of the page module. */
const usdPerMinute = hosting.usdPerHour / 60 / hosting.concurrentBrowserSessions;
const seconds = inputs.measurement.secondsPerStatePerName;
const minutesFor = (states) => (states * seconds) / 60;
const costFor = (states) => minutesFor(states) * usdPerMinute;
const trancheJsApp = (inputs.states.chosen ?? []).filter((state) => {
  const entry = queryClass?.states?.find((row) => row.name === state.name);
  return entry?.query_class === "js-app";
}).length;
const totals = {
  oneState: costFor(1),
  tranche: costFor(trancheJsApp),
  total: costFor(classCounts["js-app"]),
};
if (!(totals.total > 0) || !(totals.total < 1)) {
  problems.push(`the 33-state js-app hosting cost recomputes to ${totals.total} per name — outside the range a cents-priced query can carry`);
}
const highCents = pricing.price.highCents;
const breakEvenSeconds = (highCents / 100) / (((classCounts["js-app"] || 1) * usdPerMinute) / 60);
notes.push(
  `${usdPerMinute.toFixed(8)}/browser-min · 1 state ${totals.oneState.toFixed(5)} · ` +
    `${trancheJsApp} js-app tranche states ${totals.tranche.toFixed(5)} · ${classCounts["js-app"]} js-app states ${totals.total.toFixed(5)} ` +
    `(extrapolated) · break-even ${Math.round(breakEvenSeconds)} s/browser-rendered state`,
);

/** 4. Twelve states, ordered by population, with the citation the page prints. */
if (inputs.states?.rule !== "population") problems.push("states.rule must be \"population\"");
if (inputs.states?.tranche !== 12) problems.push("states.tranche must be 12");
if (inputs.states?.total !== 50) problems.push("states.total must be 50 (the 50-state manifest)");
const chosen = inputs.states?.chosen ?? [];
if (chosen.length !== 12) problems.push(`states.chosen holds ${chosen.length} states, not 12`);
if (new Set(chosen.map((state) => state.name)).size !== chosen.length) problems.push("states.chosen repeats a state");
for (let i = 1; i < chosen.length; i += 1) {
  if (!(chosen[i - 1].population > chosen[i].population)) {
    problems.push(`states.chosen is not in descending population order at ${chosen[i].name}`);
  }
}
const source = inputs.states?.populationSource ?? {};
if (!/^\d{4}-\d{2}-\d{2}$/.test(source.readOn ?? "")) problems.push("populationSource.readOn is not a YYYY-MM-DD read date");
if (source.column !== "POPESTIMATE2024") problems.push("populationSource.column must be POPESTIMATE2024");
if (!String(source.quote ?? "").includes("POPESTIMATE2024")) problems.push("populationSource.quote is not the CSV header carrying POPESTIMATE2024");
if (!/^https:\/\/www2\.census\.gov\//.test(source.url ?? "")) problems.push("populationSource.url is not a Census Bureau URL");

/** 5. The page reads the module, renders the labels and types no derived figure. */
if (!/from "@\/lib\/unclaimed-fanout"/.test(page)) problems.push(`${PATHS.page}: does not read the fan-out model`);
if (!/FAN_OUT_ROWS\.map/.test(page)) problems.push(`${PATHS.page}: does not render the fan-out rows from the model`);
if (!/data-fanout-per-class/.test(page)) problems.push(`${PATHS.page}: does not render the per-class fan-out table`);
if (!/STATES\.map/.test(page)) problems.push(`${PATHS.page}: does not render every state's query class`);
if (!/MISSOURI_GET_URL/.test(page)) problems.push(`${PATHS.page}: does not render Missouri's GET URL`);
if (!/site-search-only/.test(page)) problems.push(`${PATHS.page}: does not name the site-search-only class`);
if (/47-state|forty-seven-state/.test(page)) problems.push(`${PATHS.page}: still prices a flat 47-state total`);
if (!/TOTAL\.costUsd|TOTAL_SHARE_OF_CEILING|TRANCHES_POPULATION_SHARE/.test(page)) {
  problems.push(`${PATHS.page}: renders none of the derived totals`);
}
if (!/extrapolation, not a measurement/i.test(page)) {
  problems.push(`${PATHS.page}: the js-app total is not labelled an extrapolation`);
}
if (!/priced per (?:query )?class/i.test(page)) problems.push(`${PATHS.page}: does not say the fan-out is priced per class`);
if (!/Measured:/.test(page) || !/Inferred:/.test(page)) problems.push(`${PATHS.page}: does not state measured vs inferred classes`);
if (!/VARIANCE\.status/.test(page)) problems.push(`${PATHS.page}: the page does not render the variance status`);
if (!/CHOSEN_STATES\.map/.test(page)) problems.push(`${PATHS.page}: the twelve states are not rendered from the model`);
if (!/POPULATION_SOURCE\.url/.test(page) || !/POPULATION_SOURCE\.readOn/.test(page)) {
  problems.push(`${PATHS.page}: the population citation is not rendered with its URL and read date`);
}
if (!/HOSTING\.quote/.test(page) || !/HOSTING\.readOn/.test(page)) {
  problems.push(`${PATHS.page}: the hosting quote is not rendered with its read date`);
}
for (const literal of page.matchAll(/\$\d[\d,]*(?:\.\d+)?/g)) {
  problems.push(`${PATHS.page}: contains the typed dollar figure ${literal[0]} — derive it from the JSON`);
}

/** 6. The test proves the arithmetic and the null path. A page without these assertions is the next drift. */
for (const [label, pattern] of [
  ["an independent re-derivation of the per-minute rate", /usdPerHour \/ 60 \/ inputs\.hosting\.concurrentBrowserSessions/],
  ["a null-duration estimate", /secondsPerState: inputs\.variance\.extraSecondsPerState/],
  ["an unverified status assertion", /status\)\.toBe\("unverified"\)/],
  ["a never-zero assertion", /costUsd\)\.not\.toBe\(0\)/],
  ["the extrapolation label assertion", /extrapolation, not a measurement/],
  ["a per-class (not 50-state) assertion", /JS_APP_STATES\)\.toBe\(33\)/],
  ["a Missouri GET URL assertion", /MISSOURI_GET_URL/],
  ["a measured/inferred assertion", /MEASURED_INFERRED\.inferred_classes/],
]) {
  if (!pattern.test(test)) problems.push(`${PATHS.test}: missing ${label}`);
}

/** 7. Optional live half: the quoted sentence and the population column must still say what the page says. */
if (process.argv.includes("--fetch")) {
  const normalize = (body) =>
    body
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;|&apos;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, " ")
      .replace(/\s+([,.;:])/g, "$1")
      .trim();

  let providerPage;
  let census;
  try {
    const provider = await fetch(hosting.url);
    if (!provider.ok) throw new Error(`HTTP ${provider.status}`);
    providerPage = normalize(await provider.text());
    const csv = await fetch(source.url);
    if (!csv.ok) throw new Error(`Census HTTP ${csv.status}`);
    census = await csv.text();
  } catch (error) {
    console.error(`check-unclaimed-fanout: source fetch failed — ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }

  if (!providerPage.includes(hosting.quote)) {
    problems.push(`the provider page no longer carries the quoted sentence: ${hosting.quote}`);
  }
  for (const figure of [`$${hosting.usdPerHour.toFixed(5)}`, `$${hosting.usdPerMonth.toFixed(2)}`]) {
    if (!providerPage.includes(figure)) problems.push(`the provider page no longer carries the price ${figure}`);
  }

  const expectedHash = createHash("sha256").update(census).digest("hex");
  if (source.sha256 && expectedHash !== source.sha256) {
    problems.push(`the Census CSV changed (sha256 ${expectedHash.slice(0, 12)}…, quoted ${String(source.sha256).slice(0, 12)}…) — re-read the column and its date`);
  }
  const lines = census.split(/\r?\n/);
  if (!lines[0].startsWith(source.quote)) problems.push("the Census CSV header no longer begins with the quoted header");
  const header = lines[0].split(",");
  const nameAt = header.indexOf("NAME");
  const populationAt = header.indexOf(source.column);
  const stateAt = header.indexOf("SUMLEV");
  if (nameAt < 0 || populationAt < 0 || stateAt < 0) {
    problems.push("the Census CSV no longer carries SUMLEV, NAME and POPESTIMATE2024");
  } else {
    const live = lines
      .slice(1)
      .map((line) => line.split(","))
      .filter((row) => row[stateAt] === "040")
      .map((row) => ({ name: row[nameAt], population: Number(row[populationAt]) }))
      .sort((a, b) => b.population - a.population)
      .slice(0, 12);
    const quoted = chosen.map((state) => `${state.name}:${state.population}`).join("|");
    const fetched = live.map((state) => `${state.name}:${state.population}`).join("|");
    if (quoted !== fetched) {
      problems.push(`the twelve most populous states changed — quoted ${quoted}, fetched ${fetched}`);
    }
  }
  notes.push("live citations verified (DigitalOcean pricing · Census CSV and its top twelve)");
}

if (problems.length > 0) {
  console.error(`check-unclaimed-fanout: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  process.exit(1);
}

console.log(
  `check-unclaimed-fanout: clean — ${notes.join(" · ")}${process.argv.includes("--fetch") ? "" : " · sources not fetched (run with --fetch)"}`,
);
