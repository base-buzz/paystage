#!/usr/bin/env node
/**
 * Move the supply figures through all three files at once.
 *
 * A supply snapshot feeds three things that must agree: the catalogue/census (`gen-catalogue-snapshot.mjs`), the deny-list coverage in
 * `apps/console/src/lib/lists.generated.ts` (`gen-lists-manifest.mjs`), and the measurement registry `docs/state/measurements.json` that
 * `check-claims.mjs` compares against the page's own data. Regenerating one and not the others produced three CI reds on 2026-11-29 and one
 * manual edit that drifted twice, because a ratio entry needs its denominator as `n` and the registry does not compute it for you.
 *
 *   node scripts/regen-census.mjs            # regenerate all three, then verify
 *   node scripts/regen-census.mjs --check    # fail if any of the three disagrees
 *
 * Exit 0 consistent · 1 something had to change (with --check) · 2 could not run.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;
const CHECK = process.argv.includes("--check");
const run = (script) => execFileSync("node", [`${ROOT}scripts/${script}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const snapshotOf = (catalogue) => String(catalogue.snapshot ?? "").replace(/\.json(\.gz)?$/, "");
const readJson = (p) => JSON.parse(readFileSync(`${ROOT}${p}`, "utf8"));

/** The registry entries that rest on the catalogue and the payee collection, and how each is derived. */
function registryUpdates(census, lists) {
  const payees = census.payees;
  const listSize = lists?.coverage?.listSize;
  const denominator = lists?.coverage?.denominator;
  const matchedPayees = lists?.coverage?.matchedPayees;
  const derived = [];
  const at = new Date().toISOString();
  const snap = snapshotOf(census);

  derived.push(["supply.catalogueRows", census.rows, `accepts recorded in the supply catalogue snapshot ${snap}.json`, census.rows, at]);
  derived.push(["supply.catalogueTotalAdvertised", census.totalAdvertised, `advertised resources in the supply catalogue (snapshot ${snap}.json)`, census.totalAdvertised, at]);
  if (typeof listSize === "number" && typeof denominator === "number" && denominator > 0 && payees > 0) {
    const matched = typeof matchedPayees === "number" ? matchedPayees : 0;
    derived.push(["supply.listSize", listSize, "unique addresses across the shipped deny lists (list size)", listSize, at]);
    derived.push(["supply.enforcedListSize", listSize, "unique deny-list addresses enforced by the preflight evaluator (list size)", listSize, at]);
    derived.push(["supply.denominator", denominator, "tracked EVM payees in the payee collection (zero address excluded)", denominator, at]);
    derived.push(["supply.matchedPayees", matched, "listed addresses that match a tracked EVM payee in the payee collection", denominator, at]);
    derived.push(["supply.ratio", matched / denominator, "listed addresses that match a tracked EVM payee, as a ratio of tracked EVM payees (coverage)", denominator, at]);
    derived.push(["supply.percent", (matched / denominator) * 100, "listed addresses that match a tracked EVM payee, as a percentage of tracked EVM payees (coverage)", denominator, at]);
    derived.push(["supply.sizeRatio", listSize / denominator, "listed addresses as a ratio of tracked EVM payees (list-size comparison, not coverage)", denominator, at]);
    derived.push(["supply.sizePercent", (listSize / denominator) * 100, "listed addresses as a percentage of tracked EVM payees (list-size comparison, not coverage)", denominator, at]);
  }
  return derived;
}

if (!CHECK) {
  run("gen-catalogue-snapshot.mjs");
  run("gen-lists-manifest.mjs");
}

const catalogue = readJson("apps/console/src/lib/catalogue.json");
const census = { rows: catalogue.rows, payees: catalogue.payees, totalAdvertised: catalogue.totalAdvertised, snapshot: catalogue.snapshot };
const listsTs = readFileSync(`${ROOT}apps/console/src/lib/lists.generated.ts`, "utf8");
const listField = (key) => {
  const raw = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(listsTs)?.[1];
  return raw === undefined ? undefined : Number(raw);
};
const lists = { coverage: { listSize: listField("listSize"), denominator: listField("denominator"), matchedPayees: listField("matchedPayees") } };

const registryPath = "docs/state/measurements.json";
const registry = readJson(registryPath);
const changes = [];
for (const [name, value, population, n, at] of registryUpdates(census, lists)) {
  const entry = registry.entries.find((e) => e.name === name);
  if (!entry) continue;
  const same = entry.value === value && entry.n === n;
  if (!same) {
    changes.push(`${name}: ${entry.value} → ${value}`);
    if (!CHECK) { entry.value = value; entry.n = n; entry.population = population; entry.measured_at = at; }
  }
}

if (CHECK) {
  if (changes.length) { console.error(`regen-census: ${changes.length} figure(s) out of step\n  ${changes.slice(0, 6).join("\n  ")}`); process.exit(1); }
  console.log(`regen-census: catalogue, lists and registry agree (${census.rows} accepts, ${census.payees} payees)`);
  process.exit(0);
}

writeFileSync(`${ROOT}${registryPath}`, `${JSON.stringify(registry, null, 2)}\n`);
console.log(`regen-census: catalogue + lists regenerated; registry ${changes.length ? `updated (${changes.length} figures)` : "already in step"}`);
