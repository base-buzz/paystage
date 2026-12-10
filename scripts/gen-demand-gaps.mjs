#!/usr/bin/env node
/**
 * Generate the committed demand-gap supply scan (#967).
 *
 * The market page names three capabilities agents ask for and nothing in the catalogue sells. The **demand** side is
 * quoted public requests, stored in `demand-gaps.evidence.json` with their URLs and dates. The **supply** side is a
 * count, and a count in public copy must come from an artefact rather than be typed into JSX — so this script reads the
 * three catalogue artefacts the page already publishes and counts how many listings name each capability.
 *
 * The scan is deliberately narrow and the page says so: it reads host, advertised name and path. It cannot see a
 * capability implemented under a name that does not say what it does. A zero here therefore means "no listed endpoint
 * advertises this", not "no listed endpoint implements it".
 *
 *   node scripts/gen-demand-gaps.mjs            # write the generated file
 *   node scripts/gen-demand-gaps.mjs --check    # exit 1 if the committed file is stale
 *
 * Exit codes: 0 written / in sync · 1 stale or bad input · 2 an artefact cannot be read.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONSOLE = join(ROOT, "apps/console/src/lib");
const EVIDENCE = join(CONSOLE, "demand-gaps.evidence.json");
const OUTPUT = join(CONSOLE, "demand-gaps.generated.json");

function readJson(file, label) {
  if (!existsSync(file)) {
    console.error(`gen-demand-gaps: ${label} not found at ${file}`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`gen-demand-gaps: ${label} is not valid JSON (${error.message})`);
    process.exit(2);
  }
}

/**
 * One population: what it is, where it came from, when it was captured, and the rows the scan reads. `fields` are the
 * only columns the scan may see — adding a description field later would change what "0 matched" means, so it is named
 * here rather than inferred from the row shape.
 */
function population(id, label, date, source, rows, fields) {
  return { id, label, date, source, rows, fields };
}

const listings = readJson(join(CONSOLE, "listings.generated.json"), "listings snapshot");
const providers = readJson(join(CONSOLE, "provider-resources.generated.json"), "provider-resources snapshot");
const directory = readJson(join(CONSOLE, "directory.generated.json"), "directory census");

const populations = [
  population(
    "listings",
    "host listings",
    String(listings.generatedAt ?? "").slice(0, 10),
    "apps/console/src/lib/listings.generated.json",
    listings.listings,
    ["host", "name"],
  ),
  population(
    "providers",
    "observatory provider resources, one endpoint per provider",
    String(providers.at ?? providers.source?.detailReadOn ?? "").slice(0, 10),
    "apps/console/src/lib/provider-resources.generated.json",
    providers.providers,
    ["host", "name", "path"],
  ),
  population(
    "directory",
    "resources in the published directory census",
    String(directory.verifiedOn ?? directory.at ?? "").slice(0, 10),
    "apps/console/src/lib/directory.generated.json",
    directory.rows,
    ["host", "resource"],
  ),
];

function haystack(row, fields) {
  return fields.map((field) => String(row[field] ?? "")).join(" ").toLowerCase();
}

const evidence = readJson(EVIDENCE, "demand-gap evidence");

const entries = evidence.entries.map((entry) => {
  if (!Array.isArray(entry.supplyTerms) || entry.supplyTerms.length === 0) {
    console.error(`gen-demand-gaps: ${entry.id} has no supplyTerms`);
    process.exit(1);
  }
  const supply = populations.map((p) => {
    const matched = p.rows.filter((row) => {
      const text = haystack(row, p.fields);
      return entry.supplyTerms.some((term) => text.includes(String(term).toLowerCase()));
    }).length;
    return { id: p.id, label: p.label, date: p.date, source: p.source, total: p.rows.length, matched };
  });
  return {
    id: entry.id,
    capability: entry.capability,
    whoAsks: entry.whoAsks,
    evidenceClass: entry.evidenceClass,
    evidence: entry.evidence,
    source: entry.source,
    sourceDate: entry.sourceDate,
    readDate: entry.readDate,
    supplyClaim: entry.supplyClaim,
    supplyTerms: entry.supplyTerms,
    supply,
  };
});

const generated = {
  schema: "paystage.demand-gaps.generated/1",
  generatedAt: new Date().toISOString(),
  method: {
    scan: "case-insensitive substring over host, advertised name and path only; a name scan, not a read of what each endpoint does",
    limitation:
      "A zero means no listed endpoint advertises the capability by name. It is not proof that none implements it under another name.",
  },
  capture: evidence.capture,
  entries,
};

const serialised = `${JSON.stringify(generated, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (!existsSync(OUTPUT)) {
    console.error("gen-demand-gaps: the generated file is missing; run node scripts/gen-demand-gaps.mjs");
    process.exit(1);
  }
  const committed = JSON.parse(readFileSync(OUTPUT, "utf8"));
  // generatedAt is allowed to differ: it records when the file was written, not what it says.
  const strip = (value) => ({ ...value, generatedAt: null });
  if (JSON.stringify(strip(committed)) !== JSON.stringify(strip(generated))) {
    console.error("gen-demand-gaps: demand-gaps.generated.json is stale; run node scripts/gen-demand-gaps.mjs");
    process.exit(1);
  }
  console.log(`gen-demand-gaps: ${entries.length} entries in sync`);
  process.exit(0);
}

writeFileSync(OUTPUT, serialised);
const totals = entries.map((entry) => `${entry.id} ${entry.supply.map((s) => `${s.matched}/${s.total}`).join(" · ")}`);
console.log(`gen-demand-gaps: wrote ${entries.length} entries`);
for (const line of totals) console.log(`  ${line}`);
