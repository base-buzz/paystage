#!/usr/bin/env node
/**
 * Refresh the committed discovery-index totals (#1284) from the two public indexes.
 *
 *   node bin/discovery-index.mjs            # fetch both public URLs, write the committed JSON
 *   node bin/discovery-index.mjs --check    # validate the committed JSON offline, no network
 *
 * Each total is the response's `pagination.total` from one unauthenticated GET. No pagination walk,
 * no key, and no merged total across the indexes or our host count. When a total moves between
 * fetches, the previous same-day reading is kept in `earlierReads` rather than silently overwritten.
 *
 * Exit 0 written/valid · 1 committed JSON invalid · 2 network or response failure · 64 usage.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/discovery-index.generated.json");
const INDEXES = [
  { id: "cdp", name: "Coinbase CDP discovery index", url: "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources" },
  { id: "circle", name: "Circle discovery index", url: "https://api.circle.com/v2/x402/discovery/resources" },
];
const SCHEMA = 1;
const METHOD =
  "One unauthenticated GET per public discovery index; the published figure is the response's pagination.total. No pagination walk, no key, no derived or merged total.";

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: discovery-index.mjs [--check]");
  process.exit(0);
}
if (argv.some((arg) => arg !== "--check")) {
  console.error(`discovery-index: unknown option ${argv.join(" ")}`);
  process.exit(64);
}

function validate(record) {
  const problems = [];
  if (!record || record.schema !== SCHEMA) problems.push("schema is missing or not 1");
  if (!record?.fetchedAt || Number.isNaN(Date.parse(record.fetchedAt))) problems.push("fetchedAt is missing or unreadable");
  if (!record?.method) problems.push("method is missing");
  if (!Array.isArray(record?.indexes) || record.indexes.length !== 2) problems.push("indexes must hold both public indexes");
  for (const entry of record?.indexes ?? []) {
    if (!entry.id || !entry.name) problems.push("an index is missing its id or name");
    if (!/^https:\/\//.test(entry.url ?? "")) problems.push(`${entry.id}: URL is not https`);
    if (!Number.isInteger(entry.total) || entry.total <= 0) problems.push(`${entry.id}: total is not a positive integer`);
    if (!entry.unit) problems.push(`${entry.id}: unit is missing`);
    if (!entry.fetchedAt || Number.isNaN(Date.parse(entry.fetchedAt))) problems.push(`${entry.id}: fetchedAt is unreadable`);
  }
  return problems;
}

if (argv.includes("--check")) {
  if (!existsSync(OUT)) {
    console.error(`discovery-index: committed file not found at ${OUT}`);
    process.exit(1);
  }
  let record;
  try {
    record = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    console.error(`discovery-index: committed JSON is unreadable — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const problems = validate(record);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`discovery-index: ${problem}`);
    process.exit(1);
  }
  console.log(
    `discovery-index: ok — ${record.indexes.length} indexes, ${record.indexes
      .map((entry) => `${entry.id} ${entry.total} ${entry.unit} fetched ${entry.fetchedAt.slice(0, 10)}`)
      .join(" · ")}`,
  );
  process.exit(0);
}

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
const fetchedAt = new Date().toISOString();
const indexes = [];
for (const definition of INDEXES) {
  let response;
  try {
    response = await fetch(definition.url, { headers: { accept: "application/json" } });
  } catch (error) {
    console.error(`discovery-index: ${definition.id} fetch failed — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!response.ok) {
    console.error(`discovery-index: ${definition.id} returned HTTP ${response.status}`);
    process.exit(2);
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    console.error(`discovery-index: ${definition.id} response is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const total = body?.pagination?.total;
  if (!Number.isInteger(total) || total <= 0) {
    console.error(`discovery-index: ${definition.id} response has no pagination.total`);
    process.exit(2);
  }
  const prior = previous?.indexes?.find((entry) => entry.id === definition.id);
  const earlierReads = Array.isArray(prior?.earlierReads) ? [...prior.earlierReads] : [];
  if (prior && prior.total !== total) {
    earlierReads.unshift({
      fetchedAt: prior.fetchedAt.slice(0, 10),
      total: prior.total,
      note: "previous committed read",
    });
  }
  const entry = {
    id: definition.id,
    name: definition.name,
    url: definition.url,
    unit: "resources",
    quote: "pagination.total",
    total,
    fetchedAt,
  };
  if (earlierReads.length > 0) entry.earlierReads = earlierReads.slice(0, 3);
  indexes.push(entry);
  console.log(`discovery-index: ${definition.id} ${total} resources fetched ${fetchedAt}`);
}

const record = { schema: SCHEMA, fetchedAt, method: METHOD, indexes };
const problems = validate(record);
if (problems.length > 0) {
  for (const problem of problems) console.error(`discovery-index: ${problem}`);
  process.exit(1);
}
writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
console.log(`discovery-index: wrote ${OUT}`);
