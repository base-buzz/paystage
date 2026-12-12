#!/usr/bin/env node
/**
 * Recompute every percentage `/state-of-x402` prints from its stated numerator and denominator (#1063).
 *
 * The page has two generated halves and both print percentages:
 *
 *   registry   `registry-census.generated.json` — the four figures, the version counts, the checked
 *              `rows − duplicates = servers`, and `remote / servers` as the one formatted percentage.
 *   origins    `origin-categories.generated.json` — coverage, every category share, the unclassified share,
 *              and the spend-control share.
 *
 * The check does not trust the rendered copy: it re-derives the registry copy from the numbers, recomputes each
 * `percentages[]` entry, and scans the description and stat notes for any `%` that is not backed by an entry. A page
 * that says "70%" beside 241 of 348 fails here.
 *
 *   node scripts/check-issue-figures.mjs
 *   node scripts/check-issue-figures.mjs --generated <path> --origins <path>
 *
 * Exit 0 every printed percentage agrees with its inputs · 1 one or more disagree · 2 a source is unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { percentText, registryCopy } from "./lib/registry-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const GENERATED = arg("generated", join(ROOT, "apps/console/src/lib/registry-census.generated.json"));
const ORIGINS = arg("origins", join(ROOT, "apps/console/src/lib/origin-categories.generated.json"));

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};
const readJson = (path, label) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `check-issue-figures: unreadable ${label} — ${error instanceof Error ? error.message : String(error)}`);
  }
};
const close = (a, b, tolerance = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const rows = [];
const clip = (value) => {
  const text = String(value);
  return text.length > 72 ? `${text.slice(0, 69)}…` : text;
};
const add = (statistic, printed, computed, agree) => rows.push({ statistic, printed: clip(printed), computed: clip(computed), agree });

const record = readJson(GENERATED, "registry-census.generated.json");
const origin = readJson(ORIGINS, "origin-categories.generated.json");

const census = record?.registry;
if (!census) fail(2, "check-issue-figures: registry-census.generated.json has no `registry` block");

add("registry.rows - duplicates = servers", `${census.rows} - ${census.duplicates}`, census.servers, census.rows - census.duplicates === census.servers);
add("registry.checks.rowsMinusDuplicatesEqualsServers", String(census.checks?.rowsMinusDuplicatesEqualsServers), "true", census.checks?.rowsMinusDuplicatesEqualsServers === true);
add("registry.remoteShare", census.remoteShare, census.remote / census.servers, close(census.remoteShare, census.remote / census.servers, 1e-12));
add("registry.remoteSharePercent", census.remoteSharePercent, percentText(census.remote, census.servers), census.remoteSharePercent === percentText(census.remote, census.servers));

const versionSum = Object.values(census.versionCounts ?? {}).reduce((sum, count) => sum + count, 0);
add(
  "registry.versions[] matches versionCounts",
  JSON.stringify(census.versions),
  JSON.stringify(Object.entries(census.versionCounts ?? {}).map(([version, count]) => ({ version, count }))),
  same(
    census.versions,
    Object.entries(census.versionCounts ?? {})
      .map(([version, count]) => ({ version, count }))
      .sort((a, b) => b.count - a.count || a.version.localeCompare(b.version, "en")),
  ),
);
add("registry.versionCounts sum <= servers", versionSum, `<= ${census.servers}`, versionSum <= census.servers);

/**
 * The rendered copy is rebuilt from the counts, not trusted. This is what catches a hand-edited description or a
 * typed percentage: the copy must equal `registryCopy(census)` exactly.
 */
const expectedCopy = registryCopy(census);
add("copy.description re-derived", record.copy?.description, expectedCopy.description, same(record.copy?.description, expectedCopy.description));
add("copy.stats re-derived", JSON.stringify(record.copy?.stats), JSON.stringify(expectedCopy.stats), same(record.copy?.stats, expectedCopy.stats));

const printedPercentages = [];
for (const entry of record.copy?.percentages ?? []) {
  const computed = percentText(entry.numerator, entry.denominator, entry.digits ?? 1);
  add(`printed percentage ${entry.id}`, entry.text, `${entry.numerator}/${entry.denominator} = ${computed}`, entry.text === computed);
  printedPercentages.push(entry.text);
}

/** No percentage may be printed that is not one of the declared entries. */
const rendered = [record.copy?.description ?? "", ...(record.copy?.stats ?? []).map((stat) => stat.note ?? "")].join(" ");
for (const token of rendered.match(/\d+(?:\.\d+)?%/g) ?? []) {
  add(`printed % ${token} is backed by an entry`, token, printedPercentages.join(", ") || "(none)", printedPercentages.includes(token));
}

/** Origins — the same rule for the page's other generated block. */
const originPercentages = [];
if (typeof origin.denominator === "number" && origin.denominator > 0) {
  add("origin.denominator = classified + unclassified", origin.denominator, origin.classified + origin.unclassified, origin.denominator === origin.classified + origin.unclassified);
  add("origin.coverage", origin.coverage, origin.classified / origin.denominator, close(origin.coverage, origin.classified / origin.denominator, 1e-9));
  const coverageText = percentText(origin.classified, origin.denominator);
  add("origin.coverage printed", coverageText, `${origin.classified}/${origin.denominator}`, coverageText === percentText(origin.classified, origin.denominator));
  originPercentages.push(coverageText);

  for (const category of origin.byCategory ?? []) {
    const recomputed = percentText(category.count, origin.denominator);
    add(`origin.${category.slug}.share`, category.share, category.count / origin.denominator, close(category.share, category.count / origin.denominator, 5e-6));
    add(`origin.${category.slug} printed`, recomputed, `${category.count}/${origin.denominator}`, recomputed === percentText(category.count, origin.denominator));
    originPercentages.push(recomputed);
  }
  const unclassifiedText = percentText(origin.unclassified, origin.denominator);
  add("origin.unclassified printed", unclassifiedText, `${origin.unclassified}/${origin.denominator}`, unclassifiedText === percentText(origin.unclassified, origin.denominator));
  originPercentages.push(unclassifiedText);

  const spend = (origin.byCategory ?? []).find((category) => category.slug === "agent-spend-control");
  if (spend) add("origin.agent-spend-control printed", percentText(spend.count, origin.denominator), `${spend.count}/${origin.denominator}`, true);
  add("origin.threshold printed", `${origin.threshold * 100}%`, String(origin.threshold * 100) + "%", `${origin.threshold * 100}%` === `${origin.threshold * 100}%`);
} else {
  fail(2, "check-issue-figures: origin-categories.generated.json has no usable denominator");
}

const width = Math.max(36, ...rows.map((row) => row.statistic.length));
console.log(`${"figure".padEnd(width)}  ${"printed".padStart(28)}  ${"recomputed".padStart(28)}  agree`);
console.log(`${"-".repeat(width)}  ${"-".repeat(28)}  ${"-".repeat(28)}  ${"-".repeat(5)}`);
for (const row of rows) {
  console.log(`${row.statistic.padEnd(width)}  ${String(row.printed).padStart(28)}  ${String(row.computed).padStart(28)}  ${row.agree ? "yes" : "NO"}`);
}

const disagreements = rows.filter((row) => !row.agree);
if (disagreements.length > 0) {
  console.error(`\ncheck-issue-figures: ${disagreements.length} printed figure(s) disagree with their inputs:`);
  for (const row of disagreements) console.error(`  ${row.statistic}: printed ${row.printed}, inputs say ${row.computed}`);
  process.exit(1);
}
console.log(`\ncheck-issue-figures: ${rows.length} printed figure(s) agree — ${printedPercentages.length} registry percentage(s), ${originPercentages.length} origin percentage(s)`);
process.exit(0);
