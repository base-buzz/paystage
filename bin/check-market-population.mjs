#!/usr/bin/env node
/**
 * Guard #1136 — publish the three market denominators and require every share to name its own.
 *
 * The row's done-when has five parts and this check owns them:
 *  1. `bin/market-population.mjs` reads the sweep index (`docs/state/host-sweep-2026-12-06.json`)
 *     and `docs/state/market-population.json` carries {probed 5,113 · answered402 4,250 ·
 *     withPayee 4,122 · realPayee 4,120 · never402 863 · null402 128 · zeroAddresses: 2 hosts};
 *     the committed artifact re-derives from the sweep and the two zero addresses
 *     (`api.cleave.fi`, `witan.markets`) are excluded from realPayee;
 *  2. the dashboard (operator Market tab + observatory share) and the 402board method page print
 *     the three denominators with their definitions, driven by the generated mirror;
 *  3. every published share names its denominator (probed / answered402 / realPayee), the
 *     denominator value from the JSON and the cell's window — a share without a denominator or
 *     with a denominator that does not match the JSON fails;
 *  4. the fixture proves a 5,113-denominator seller share fails while a 4,120-denominator share
 *     passes; the check also prints the 863 and the 2;
 *  5. the console mirror is JSON-equal to the ops artifact.
 *
 *   node bin/check-market-population.mjs                    # full guard
 *   node bin/check-market-population.mjs --json
 *   node bin/check-market-population.mjs --surface <path>   # guard one rendered/copy file
 *
 * Exit 0 green · 1 a violation · 2 cannot verify (unreadable input) · 10 --surface share refusal.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MARKET_POPULATION_ARTIFACT,
  MARKET_POPULATION_CONSOLE_MIRROR,
  MARKET_POPULATION_FIXTURE,
  MARKET_POPULATION_SWEEP,
  deriveMarketPopulation,
  evaluateShareFixture,
  findMarketShareProblems,
  populationProblems,
  sameJson,
} from "./lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const AS_JSON = argv.includes("--json");
const SURFACE = flag("surface", null);
const ARTIFACT = resolve(flag("artifact", join(ROOT, MARKET_POPULATION_ARTIFACT)));
const SWEEP = resolve(flag("sweep", join(ROOT, MARKET_POPULATION_SWEEP)));
const FIXTURE = resolve(flag("fixture", join(ROOT, MARKET_POPULATION_FIXTURE)));
const MIRROR = resolve(flag("mirror", join(ROOT, MARKET_POPULATION_CONSOLE_MIRROR)));

const fail = (code, message) => {
  if (AS_JSON) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(`check-market-population: ${message}`);
  process.exit(code);
};
const readText = (path, label) => {
  if (!existsSync(path)) fail(2, `${label} is missing: ${path}`);
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    fail(2, `cannot read ${label} ${path}: ${error?.message ?? error}`);
  }
};
const readJson = (path, label) => {
  const text = readText(path, label);
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(2, `${label} is not valid JSON (${path}): ${error?.message ?? error}`);
  }
};

const artifact = readJson(ARTIFACT, "market-population artifact");

if (SURFACE) {
  const file = resolve(process.cwd(), SURFACE);
  const text = readText(file, "surface");
  const shareProblems = findMarketShareProblems(text, artifact, { label: file });
  if (AS_JSON) console.log(JSON.stringify({ ok: shareProblems.length === 0, surface: file, problems: shareProblems }, null, 2));
  if (shareProblems.length > 0) {
    for (const p of shareProblems) {
      console.error(`  ✗ ${p.label}: "${p.sentence.slice(0, 180)}" — lacks ${p.missing.join(", ")}`);
    }
    console.error(
      `check-market-population: ${shareProblems.length} share(s) in ${file} lack a matching denominator (probed / answered402 / realPayee) or the cell's window`,
    );
    process.exit(10);
  }
  if (!AS_JSON) {
    console.log(
      `check-market-population: ${file} prints every share with its denominator and window ` +
        `(never402 863 · zero addresses 2)`,
    );
  }
  process.exit(0);
}

const problems = [];
const facts = [];
const push = (message) => problems.push(message);

/* ── 1. the committed artifact re-derives from the sweep index ──────────────────────────────── */

const sweep = readJson(SWEEP, "sweep index");
let expected;
try {
  expected = deriveMarketPopulation(sweep, { sweepPath: MARKET_POPULATION_SWEEP });
} catch (error) {
  fail(2, `cannot derive market population from ${SWEEP}: ${error?.message ?? error}`);
}
for (const problem of populationProblems(artifact, expected)) push(`artifact: ${problem}`);
if (!sameJson(artifact, expected)) {
  const differences = populationProblems(artifact, expected);
  if (differences.length === 0) push("artifact: committed JSON differs from the sweep re-derivation (definitions/provenance)");
}
if (!Array.isArray(artifact.zeroAddresses) || artifact.zeroAddresses.length !== 2) {
  push("artifact: zeroAddresses must name the two zero-address hosts");
}
facts.push(
  `probed ${artifact.probed.toLocaleString("en-US")} · answered402 ${artifact.answered402.toLocaleString("en-US")} · ` +
    `realPayee ${artifact.realPayee.toLocaleString("en-US")} · withPayee ${artifact.withPayee.toLocaleString("en-US")} · ` +
    `never402 ${artifact.never402.toLocaleString("en-US")} · null402 ${artifact.null402} · ` +
    `zero addresses ${artifact.zeroAddresses?.length ?? "?"} (${(artifact.zeroAddresses ?? []).join(", ")})`,
);

/* ── 2. the fixture proves 5,113 fails while 4,120 passes ──────────────────────────────────── */

const fixture = readJson(FIXTURE, "share fixture");
if (fixture.schema !== "market-share-fixture/v1") push(`fixture schema is ${JSON.stringify(fixture.schema)}, expected "market-share-fixture/v1"`);
const results = evaluateShareFixture(fixture, artifact);
for (const result of results) {
  if (result.actual !== result.expect) {
    push(
      `fixture "${result.name}": expected ${result.expect}, got ${result.actual}` +
        (result.problems.length ? ` (${result.problems.map((p) => p.missing.join("; ")).join(" | ")})` : ""),
    );
  }
}
const bad5113 = results.find((r) => /5113/i.test(String(r.name)) && r.expect === "fail");
const good4120 = results.find((r) => /4120/i.test(String(r.name)) && r.expect === "pass");
if (!bad5113) push("fixture: no 5,113-denominator share expected to fail is present");
else if (bad5113.actual !== "fail") push("fixture: the 5,113-denominator share did not fail");
if (!good4120) push("fixture: no 4,120-denominator share expected to pass is present");
else if (good4120.actual !== "pass") push("fixture: the 4,120-denominator share did not pass");

/* ── 3. method page + dashboard print the denominators; shares are named ──────────────────── */

const FILES = {
  lib: "apps/console/src/lib/market-population.ts",
  generated: "apps/console/src/lib/market-population.generated.json",
  panel: "apps/console/src/components/board-site/MarketPopulationPanel.tsx",
  method: "apps/console/src/app/board-site/method/page.tsx",
  observatory: "apps/console/src/components/MarketObservatoryPanel.tsx",
  adminMarket: "apps/console/src/lib/admin-market.ts",
  adminTab: "apps/console/src/components/admin/tabs/MarketTab.tsx",
  test: "apps/console/tests/market-population.test.ts",
};
const HAND_TYPED_COUNT = /\b(?:5,?113|4,?250|4,?122|4,120|863|128)\b/;

const bundle = {};
for (const [key, rel] of Object.entries(FILES)) {
  const path = join(ROOT, rel);
  if (!existsSync(path)) {
    push(`surface file is missing: ${rel}`);
    continue;
  }
  const text = readFileSync(path, "utf8");
  bundle[key] = key === "generated" ? JSON.parse(text) : text;
}
const need = (text, tokens, where) => {
  if (typeof text !== "string") return;
  for (const token of tokens) {
    if (!text.includes(token)) push(`${where} lacks "${token}"`);
  }
};
if (bundle.method) need(bundle.method, ["MarketPopulationPanel", "market-population:start", "<MarketPopulationPanel"], "method page");
if (bundle.lib) {
  need(
    bundle.lib,
    [
      "market-population.generated.json",
      "MARKET_POPULATION",
      "MARKET_SHARES",
      "MARKET_DENOMINATOR_LABELS",
      "marketShareProblems",
      "probed",
      "answered402",
      "realPayee",
    ],
    "market-population lib",
  );
}
if (bundle.panel) {
  need(
    bundle.panel,
    [
      "data-market-population",
      "data-market-denominator",
      "data-market-share",
      "data-denominator-kind",
      "data-denominator-value",
      "data-window",
      "data-market-share-table",
      "MARKET_POPULATION.definitions",
      "MARKET_POPULATION.window",
      "MARKET_DENOMINATOR_KINDS",
      "MARKET_SHARES",
      "never402",
      "null402",
      "zeroAddresses",
    ],
    "MarketPopulationPanel",
  );
}
if (bundle.observatory) {
  need(
    bundle.observatory,
    [
      "data-market-share",
      "data-denominator-kind",
      "data-denominator-value",
      "data-window",
      "MARKET_POPULATION",
      "snapshot.window",
      "snapshot.at",
    ],
    "MarketObservatoryPanel share",
  );
}
if (bundle.adminMarket) {
  need(bundle.adminMarket, ["MARKET_POPULATION", "MARKET_SHARES", "population:", "denominatorKind", "probed hosts", "window"], "admin-market");
}
if (bundle.adminTab) {
  need(
    bundle.adminTab,
    [
      "data-market-share",
      "data-denominator-kind",
      "data-denominator-value",
      "data-window",
      "data-market-denominator",
      "data.population",
      "MARKET_DENOMINATOR_KINDS",
      "definitions",
    ],
    "MarketTab",
  );
}
if (bundle.test) {
  need(
    bundle.test,
    [
      "MarketPopulationPanel",
      "renderToStaticMarkup",
      "data-market-share",
      "5113",
      "4120",
      "realPayee",
      "answered402",
      "probed",
      "863",
      "128",
      "marketShareProblems",
    ],
    "paystage test",
  );
}

// no hand-typed counts in the rendered surfaces: every count comes from the generated JSON.
for (const [where, text] of [
  ["MarketPopulationPanel", bundle.panel],
  ["MarketObservatoryPanel added lines", bundle.observatory],
  ["admin-market added lines", bundle.adminMarket],
  ["MarketTab added lines", bundle.adminTab],
]) {
  if (typeof text !== "string") continue;
  const code = text
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
    .filter((line) => !/\brgba?\(/.test(line))
    .join("\n");
  const hit = HAND_TYPED_COUNT.exec(code);
  if (hit) push(`${where} types the count "${hit[0]}" instead of reading the generated JSON`);
}

if (!bundle.generated || typeof bundle.generated !== "object") {
  push(`${MARKET_POPULATION_CONSOLE_MIRROR} is not a JSON object`);
} else if (!sameJson(bundle.generated, artifact)) {
  push(`${MARKET_POPULATION_CONSOLE_MIRROR} is not JSON-equal to ${MARKET_POPULATION_ARTIFACT}`);
}

// prose/rendered share guard over the rendered surfaces (concrete percentages only)
for (const [where, text] of [
  ["MarketPopulationPanel", bundle.panel],
  ["MarketObservatoryPanel added lines", bundle.observatory],
  ["admin-market added lines", bundle.adminMarket],
  ["MarketTab added lines", bundle.adminTab],
]) {
  if (typeof text !== "string") continue;
  for (const p of findMarketShareProblems(text, artifact, { label: where })) {
    if (/\d+(?:\.\d+)?\s?%/.test(p.sentence)) {
      push(`${p.label}: "${p.sentence.slice(0, 160)}" — lacks ${p.missing.join(", ")}`);
    }
  }
}

/* ── 4. output ─────────────────────────────────────────────────────────────────────────────── */

if (AS_JSON) {
  console.log(
    JSON.stringify(
      {
        ok: problems.length === 0,
        facts,
        never402: artifact.never402,
        zeroAddresses: artifact.zeroAddresses,
        fixture: results.map((r) => ({ name: r.name, expect: r.expect, actual: r.actual })),
        problems,
      },
      null,
      2,
    ),
  );
}

if (problems.length > 0) {
  if (!AS_JSON) {
    console.error(`check-market-population: FAIL — ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  ✗ ${problem}`);
    console.error(
      `check-market-population: never402 ${artifact.never402} · zero addresses ${artifact.zeroAddresses.length} (${artifact.zeroAddresses.join(", ")})`,
    );
  }
  process.exit(1);
}

if (!AS_JSON) {
  console.log(`check-market-population: OK — ${facts[0]}`);
  console.log(
    `  fixture: ${results.length} case(s) pass (5,113-denominator share fails, 4,120-denominator share passes) · ` +
      `never402 ${artifact.never402} · zero addresses ${artifact.zeroAddresses.length} (${artifact.zeroAddresses.join(", ")})`,
  );
}
process.exit(0);
