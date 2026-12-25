#!/usr/bin/env node
/**
 * Recompute every percentage the `/state-of-x402` issue prints from its stated numerator and denominator (#1063).
 *
 * The page has three generated sources of printed percentages:
 *
 *   registry  `registry-census.generated.json` — the four figures, the version counts, the checked
 *             `rows - duplicates = servers` arithmetic, and `remote / servers`.
 *   origins   `origin-categories.generated.json` — coverage, every category share, the unclassified share and the
 *             spend-control share.
 *   page copy `apps/console/src/app/state-of-x402/page.tsx` — a typed percentage with no generated numerator or
 *             denominator is the defect this check exists for.
 *
 * The check does not trust the stored copy: it re-derives the registry copy and every origin share from the counts,
 * compares each declared percentage to its numerator and denominator, and scans the page source for numeric
 * percentage literals. A page that says "70%" beside 241 of 348 fails here.
 *
 *   node scripts/check-issue-figures.mjs
 *   node scripts/check-issue-figures.mjs --generated <path> --origins <path> --page-dir <dir>
 *
 * Exit 0 every printed percentage agrees with its inputs · 1 one or more disagree · 2 a source is unreadable.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
const PAGE_DIR = arg("page-dir", join(ROOT, "apps/console/src/app/state-of-x402"));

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
  return text.length > 76 ? `${text.slice(0, 73)}…` : text;
};
const add = (statistic, printed, computed, agree) => rows.push({ statistic, printed: clip(printed), computed: clip(computed), agree });

const record = readJson(GENERATED, "registry-census.generated.json");
const origin = readJson(ORIGINS, "origin-categories.generated.json");

const census = record?.registry;
if (!census) fail(2, "check-issue-figures: registry-census.generated.json has no `registry` block");

/** The arithmetic field, then every version count, then the percentage. */
add("registry.rows - duplicates = servers", `${census.rows} - ${census.duplicates}`, census.servers, census.rows - census.duplicates === census.servers);
for (const [key, value] of Object.entries(census.checks ?? {})) {
  add(`registry.checks.${key}`, String(value), "true", value === true);
}
add("registry.remoteShare", census.remoteShare, census.remote / census.servers, close(census.remoteShare, census.remote / census.servers, 1e-12));
add(
  "registry.remoteSharePercent",
  census.remoteSharePercent,
  `${census.remote}/${census.servers} = ${percentText(census.remote, census.servers)}`,
  census.remoteSharePercent === percentText(census.remote, census.servers),
);

const versionSum = Object.values(census.versionCounts ?? {}).reduce((sum, count) => sum + count, 0);
const expectedVersions = Object.entries(census.versionCounts ?? {})
  .map(([version, count]) => ({ version, count }))
  .sort((a, b) => b.count - a.count || a.version.localeCompare(b.version, "en"));
add("registry.versions[] matches versionCounts", JSON.stringify(census.versions), JSON.stringify(expectedVersions), same(census.versions, expectedVersions));
add(
  "registry.versionCounts + unversioned = rows",
  `${versionSum} + ${census.unversioned}`,
  census.rows,
  Number.isInteger(census.unversioned) && versionSum + census.unversioned === census.rows,
);
add(
  "registry.uniqueNames + repeatedNames = rows",
  `${census.uniqueNames} + ${census.repeatedNames}`,
  census.rows,
  Number.isInteger(census.uniqueNames) && Number.isInteger(census.repeatedNames) && census.uniqueNames + census.repeatedNames === census.rows,
);

/** The rendered copy is rebuilt from the counts, not trusted. */
const expectedCopy = registryCopy(census);
add("copy.stats re-derived", JSON.stringify(record.copy?.stats), JSON.stringify(expectedCopy.stats), same(record.copy?.stats, expectedCopy.stats));
add("copy.versionNote re-derived", record.copy?.versionNote, expectedCopy.versionNote, record.copy?.versionNote === expectedCopy.versionNote);
add(
  "copy.percentages re-derived",
  JSON.stringify(record.copy?.percentages),
  JSON.stringify(expectedCopy.percentages),
  same(record.copy?.percentages, expectedCopy.percentages),
);

const printedPercentages = [];
for (const entry of record.copy?.percentages ?? []) {
  const computed = percentText(entry.numerator, entry.denominator, entry.digits ?? 1);
  add(`printed percentage ${entry.id}`, entry.text, `${entry.numerator}/${entry.denominator} = ${computed}`, entry.text === computed);
  if (entry.id === "remoteShare") {
    add("printed remoteShare numerator/denominator", `${entry.numerator}/${entry.denominator}`, `${census.remote}/${census.servers}`, entry.numerator === census.remote && entry.denominator === census.servers);
  }
  printedPercentages.push(entry.text);
}

/** No percentage may be printed in generated copy that is not one of the declared entries. */
const rendered = [record.copy?.versionNote ?? "", ...(record.copy?.stats ?? []).map((stat) => `${stat.label} ${stat.note}`)].join(" ");
for (const token of rendered.match(/\d+(?:\.\d+)?%/g) ?? []) {
  add(`printed % ${token} is backed by an entry`, token, printedPercentages.join(", ") || "(none)", printedPercentages.includes(token));
}

/** Origins — the same rule for the page's other generated block. */
if (typeof origin.denominator === "number" && origin.denominator > 0) {
  add("origin.denominator = classified + unclassified", origin.denominator, origin.classified + origin.unclassified, origin.denominator === origin.classified + origin.unclassified);
  add("origin.coverage", origin.coverage, origin.classified / origin.denominator, close(origin.coverage, origin.classified / origin.denominator, 1e-9));
  const categorySum = (origin.byCategory ?? []).reduce((sum, category) => sum + category.count, 0);
  add("origin.byCategory counts + unclassified = denominator", categorySum + origin.unclassified, origin.denominator, categorySum + origin.unclassified === origin.denominator);
  add("origin.threshold is a ratio", String(origin.threshold), "0..1", typeof origin.threshold === "number" && origin.threshold >= 0 && origin.threshold <= 1);

  for (const category of origin.byCategory ?? []) {
    add(
      `origin.${category.slug}.share`,
      category.share,
      category.count / origin.denominator,
      close(category.share, category.count / origin.denominator, 5e-6),
    );
    add(
      `origin.${category.slug} printed`,
      `${(category.share * 100).toFixed(1)}%`,
      `${category.count}/${origin.denominator} = ${percentText(category.count, origin.denominator)}`,
      percentText(category.count, origin.denominator) === `${(category.share * 100).toFixed(1)}%`,
    );
  }
  add(
    "origin.coverage printed",
    `${(origin.coverage * 100).toFixed(1)}%`,
    `${origin.classified}/${origin.denominator} = ${percentText(origin.classified, origin.denominator)}`,
    percentText(origin.classified, origin.denominator) === `${(origin.coverage * 100).toFixed(1)}%`,
  );
  add(
    "origin.unclassified printed",
    `${((origin.unclassified / origin.denominator) * 100).toFixed(1)}%`,
    `${origin.unclassified}/${origin.denominator} = ${percentText(origin.unclassified, origin.denominator)}`,
    percentText(origin.unclassified, origin.denominator) === `${((origin.unclassified / origin.denominator) * 100).toFixed(1)}%`,
  );
} else {
  fail(2, "check-issue-figures: origin-categories.generated.json has no usable denominator");
}

/**
 * The page source may compute a percentage from generated counts, but it may not carry a typed percentage of its own.
 * The scan covers every non-test `.ts`/`.tsx` file in the issue directory, so a new typed figure in the page family is
 * caught without adding it to a list by hand.
 */
const pageFiles = existsSync(PAGE_DIR)
  ? readdirSync(PAGE_DIR)
      .filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name))
      .sort()
  : [];
if (pageFiles.length === 0) fail(2, `check-issue-figures: no page source under ${PAGE_DIR}`);
for (const name of pageFiles) {
  const text = readFileSync(join(PAGE_DIR, name), "utf8");
  for (const match of text.matchAll(/\d+(?:\.\d+)?%/g)) {
    add(`typed percentage in ${name}`, match[0], "a generated numerator/denominator", false);
  }
}

const width = Math.max(40, ...rows.map((row) => row.statistic.length));
console.log(`${"figure".padEnd(width)}  ${"printed".padStart(30)}  ${"recomputed".padStart(34)}  agree`);
console.log(`${"-".repeat(width)}  ${"-".repeat(30)}  ${"-".repeat(34)}  ${"-".repeat(5)}`);
for (const row of rows) {
  console.log(`${row.statistic.padEnd(width)}  ${String(row.printed).padStart(30)}  ${String(row.computed).padStart(34)}  ${row.agree ? "yes" : "NO"}`);
}

const disagreements = rows.filter((row) => !row.agree);
if (disagreements.length > 0) {
  console.error(`\ncheck-issue-figures: ${disagreements.length} printed figure(s) disagree with their inputs:`);
  for (const row of disagreements) console.error(`  ${row.statistic}: printed ${row.printed}, inputs say ${row.computed}`);
  process.exit(1);
}
console.log(
  `\ncheck-issue-figures: ${rows.length} printed figure(s) agree — ${printedPercentages.length} registry percentage(s), ` +
    `${(origin.byCategory ?? []).length + 2} origin percentage(s), page ${pageFiles.join(", ")}`,
);
process.exit(0);
