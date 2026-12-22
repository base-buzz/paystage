#!/usr/bin/env node
/**
 * The directory's honesty gate (#497).
 *
 * This is the check the page's claims are load-bearing on, so it tests the claims rather than the file:
 *
 *   1. every row is dated and sourced — no row may borrow the run's date or an empty `verifiedSource`;
 *   2. `/directory.json` and `/directory` are the same data — both must import `@/lib/directory`, and that module must
 *      read the committed snapshot, so a second copy cannot appear in either place;
 *   3. a demand figure is only allowed with `source: "x402scan"` and a `capturedOn` date; a row without one must carry
 *      `null`, which the page renders as `not known`;
 *   4. the counts, categories and stated order agree with the rows;
 *   5. `/directory.json` accepts free HTTP search parameters (#1268) — the route reads searchParams through the
 *      module's directorySearchPayload(), the schema documents the filtered `search` envelope, and the route does
 *      not mention a 402 or use force-static (which would silently ignore the query string);
 *   6. every row carries `upstream` (a vendor/dataset or the literal `unstated`), the schema requires and describes
 *      the field, every row key is declared by the schema, the published `unstated` count agrees with the rows, and
 *      the evidence plan behind the backfill names a catalogue quote for every row that names an upstream.
 *
 * It runs in `scripts/ci-local.mjs` before the build, so a hand-edited snapshot or a page that stopped agreeing with
 * the JSON is red here rather than on the runner.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { UnprovenSnapshotError, readProvenSnapshot } from "./lib/snapshot-proof.mjs";
import { DYNAMIC_LABEL, validateDirectoryPrices } from "./lib/directory-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/directory.generated.json");
const EVIDENCE = join(ROOT, "apps/console/src/lib/directory.upstream.json");
const SCHEMA = join(ROOT, "apps/console/src/lib/directory.schema.json");
const LIB = join(ROOT, "apps/console/src/lib/directory.ts");
const PAGE = join(ROOT, "apps/console/src/app/directory/page.tsx");
const TABLE = join(ROOT, "apps/console/src/components/DirectoryTable.tsx");
const ROUTE = join(ROOT, "apps/console/src/app/directory.json/route.ts");
const SCHEMA_ROUTE = join(ROOT, "apps/console/src/app/directory.schema.json/route.ts");

const UNSTATED = "unstated";
const failures = [];
const fail = (message) => failures.push(message);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const isHttp = (value) => typeof value === "string" && /^https:\/\/\S+$/.test(value);

function read(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
}

/** #742: the snapshot must prove its capture closed before any published count is read from it. */
let data = null;
let dynamicRows = [];
try {
  data = readProvenSnapshot(SNAPSHOT);
} catch (error) {
  if (error instanceof UnprovenSnapshotError) fail(`directory snapshot refused: ${error.message}`);
  else fail(`directory snapshot is not readable: ${error.message}`);
}

if (data) {
  if (data.schema !== "x402-merchant-directory/v1") fail(`schema is "${data.schema}", expected x402-merchant-directory/v1`);
  if (!Array.isArray(data.rows) || data.rows.length === 0) fail("directory has no rows");
  if (!Array.isArray(data.taxonomy) || data.taxonomy.length === 0) fail("directory has no taxonomy");
  if (!isDate(data.firstVerifiedOn) || !isDate(data.verifiedOn)) fail("the snapshot has no readable first/last verified date");
  if (data.firstVerifiedOn > data.verifiedOn) fail("firstVerifiedOn is after verifiedOn");
  /** The envelope says how many rows the capture accounts for; the payload has to match it. */
  if (Array.isArray(data.rows) && data.fetched !== data.rows.length) {
    fail(`the proof says fetched ${data.fetched} but the snapshot holds ${data.rows.length} rows`);
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  const seen = new Set();
  let previousPrice = -1;
  for (const [index, row] of rows.entries()) {
    const where = `row ${index + 1} (${row.host ?? "no host"})`;
    if (typeof row.host !== "string" || row.host.trim() === "") fail(`${where}: no host`);
    if (!isHttp(row.resource)) fail(`${where}: resource is not an https URL`);
    if (typeof row.upstream !== "string" || row.upstream.trim() === "") {
      fail(`${where}: no upstream — every row must name a vendor/dataset or the literal "unstated"`);
    } else if (row.upstream !== UNSTATED && row.upstream !== row.upstream.trim()) {
      fail(`${where}: upstream has surrounding whitespace`);
    }
    if (typeof row.verifiedSource !== "string" || row.verifiedSource.trim() === "") fail(`${where}: no source`);
    if (!isDate(row.firstVerifiedOn)) fail(`${where}: no usable firstVerifiedOn`);
    if (!isDate(row.lastVerifiedOn)) fail(`${where}: no usable lastVerifiedOn`);
    if (isDate(row.firstVerifiedOn) && isDate(row.lastVerifiedOn) && row.firstVerifiedOn > row.lastVerifiedOn) {
      fail(`${where}: firstVerifiedOn is after lastVerifiedOn`);
    }
    if (Number.isFinite(previousPrice) && row.priceUsd < previousPrice) fail(`${where}: rows are not in ascending price order`);
    previousPrice = row.priceUsd;
    if (!Number.isFinite(row.priceUsd) || row.priceUsd < 0) fail(`${where}: priceUsd is not a finite non-negative number`);
    if (row.priceUnit !== "request") fail(`${where}: price unit is "${row.priceUnit}", expected "request"`);
    if (typeof row.method !== "string" || !["GET", "POST"].includes(row.method)) fail(`${where}: method is not GET or POST`);
    if (typeof row.chain !== "string" || row.chain.trim() === "") fail(`${where}: no chain`);
    if (!Number.isFinite(row.challengeBytes) || row.challengeBytes <= 0) fail(`${where}: no measured challenge size`);
    if (typeof row.category !== "string") fail(`${where}: no category`);

    if (seen.has(row.resource)) fail(`${where}: duplicate resource ${row.resource}`);
    seen.add(row.resource);

    if (row.x402scan !== null) {
      const demand = row.x402scan;
      if (!demand || typeof demand !== "object") {
        fail(`${where}: demand is neither null nor an object`);
        continue;
      }
      if (demand.source !== "x402scan") fail(`${where}: demand has no x402scan source`);
      if (!isDate(demand.capturedOn)) fail(`${where}: demand has no capturedOn date`);
      if (typeof demand.url !== "string" || !demand.url.startsWith("https://www.x402scan.com/recipient/")) {
        fail(`${where}: demand does not link to the x402scan recipient`);
      }
      if (!Number.isFinite(demand.payments) || demand.payments <= 0) fail(`${where}: demand payments is not a positive count`);
      if (!Number.isFinite(demand.valueUsd) || demand.valueUsd < 0) fail(`${where}: demand value is not a non-negative number`);
    }
  }

  /** The schema must carry `upstream` on rows and declare every key a row actually has (#1253). */
  const schemaText = read(SCHEMA, "directory JSON schema");
  let schema = null;
  if (schemaText) {
    try {
      schema = JSON.parse(schemaText);
    } catch (error) {
      fail(`directory JSON schema is not readable: ${error.message}`);
    }
  }
  if (schema) {
    const rowSchema = schema.properties?.rows?.items;
    if (!rowSchema) fail("directory JSON schema has no rows.items object");
    else {
      if (!rowSchema.properties || !Object.prototype.hasOwnProperty.call(rowSchema.properties, "upstream")) {
        fail('directory JSON schema does not define rows[].upstream');
      } else if (rowSchema.properties.upstream.type !== "string" || !(rowSchema.properties.upstream.minLength >= 1)) {
        fail("directory JSON schema rows[].upstream must be a non-empty string");
      }
      if (!Array.isArray(rowSchema.required) || !rowSchema.required.includes("upstream")) {
        fail("directory JSON schema does not require rows[].upstream");
      }
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          if (!rowSchema.properties || !Object.prototype.hasOwnProperty.call(rowSchema.properties, key)) {
            fail(`row ${row.host}: field "${key}" is absent from the directory schema`);
          }
        }
      }
    }
    const countsSchema = schema.properties?.counts;
    if (countsSchema) {
      for (const key of ["withUpstream", "unstated"]) {
        if (!countsSchema.properties || !Object.prototype.hasOwnProperty.call(countsSchema.properties, key)) {
          fail(`directory JSON schema does not define counts.${key}`);
        } else if (!countsSchema.required?.includes(key)) {
          fail(`directory JSON schema does not require counts.${key}`);
        }
      }
    }
  }

  /** The backfill evidence plan: every row's upstream must come from it, and a named upstream needs a quote. */
  const evidenceText = read(EVIDENCE, "directory upstream evidence");
  if (evidenceText) {
    try {
      const evidence = JSON.parse(evidenceText);
      if (!Array.isArray(evidence.rows)) fail("directory upstream evidence has no rows array");
      else {
        const byResource = new Map(evidence.rows.map((entry) => [entry.resource, entry]));
        if (evidence.rows.length !== rows.length) fail(`upstream evidence has ${evidence.rows.length} rows, snapshot has ${rows.length}`);
        for (const row of rows) {
          const entry = byResource.get(row.resource);
          if (!entry) {
            fail(`upstream evidence is missing ${row.resource}`);
            continue;
          }
          if (entry.host !== row.host) fail(`upstream evidence host disagrees for ${row.resource}`);
          if (entry.upstream !== row.upstream) {
            fail(`upstream evidence says "${entry.upstream}" for ${row.resource}, snapshot says "${row.upstream}"`);
          }
          if (entry.upstream !== UNSTATED && (typeof entry.catalogUrl !== "string" || !isHttp(entry.catalogUrl) || typeof entry.quote !== "string" || entry.quote.trim() === "")) {
            fail(`upstream evidence for ${row.resource} names an upstream without a catalogue quote`);
          }
        }
      }
    } catch (error) {
      fail(`directory upstream evidence is not readable: ${error.message}`);
    }
  }
  if (!data.source?.upstream || !isDate(data.source.upstream.capturedOn) || typeof data.source.upstream.method !== "string" || typeof data.source.upstream.evidence !== "string") {
    fail("the snapshot does not record the upstream backfill provenance under source.upstream");
  }

  const categories = new Set((data.taxonomy ?? []).map((entry) => entry.id));
  for (const row of rows) if (!categories.has(row.category)) fail(`row ${row.host}: category "${row.category}" is not in the taxonomy`);

  const byCategory = Object.fromEntries((data.taxonomy ?? []).map((entry) => [entry.id, 0]));
  for (const row of rows) byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
  for (const entry of data.taxonomy ?? []) {
    if (entry.count !== byCategory[entry.id]) fail(`category ${entry.id} says ${entry.count}, rows say ${byCategory[entry.id]}`);
  }
  const withDemand = rows.filter((row) => row.x402scan !== null).length;
  if (data.counts?.resources !== rows.length) fail(`counts.resources is ${data.counts?.resources}, rows are ${rows.length}`);
  if (data.counts?.withDemand !== withDemand) fail(`counts.withDemand is ${data.counts?.withDemand}, rows are ${withDemand}`);
  if (data.counts?.withoutDemand !== rows.length - withDemand) {
    fail(`counts.withoutDemand is ${data.counts?.withoutDemand}, rows are ${rows.length - withDemand}`);
  }
  const unstated = rows.filter((row) => row.upstream === UNSTATED).length;
  const withUpstream = rows.length - unstated;
  if (data.counts?.unstated !== unstated) fail(`counts.unstated is ${data.counts?.unstated}, rows say ${unstated}`);
  if (data.counts?.withUpstream !== withUpstream) fail(`counts.withUpstream is ${data.counts?.withUpstream}, rows say ${withUpstream}`);
  for (const [id, count] of Object.entries(byCategory)) {
    if (data.counts?.byCategory?.[id] !== count) fail(`counts.byCategory.${id} is ${data.counts?.byCategory?.[id]}, rows are ${count}`);
  }
  if (!Number.isFinite(data.counts?.hosts) || data.counts.hosts !== new Set(rows.map((row) => row.host)).size) {
    fail("counts.hosts does not match the distinct hosts in the rows");
  }
  if (data.ordering?.by !== "priceUsd" || data.ordering?.direction !== "ascending") {
    fail("the snapshot does not state a price-ascending order");
  }

  /**
   * #1910 / R833: the stored price is a dated quote and the live 402 is the authority. Every row carries
   * `quotedAt`, `dynamic` and a two-probe `live` read; a dynamic row never agrees with one number; a
   * fixed row with a readable 402 must equal it (a stale fixed price is the failure this row exists for).
   */
  for (const problem of validateDirectoryPrices(data)) fail(problem);
  if (!data.source?.prices || !isDate(data.source.prices.capturedOn) || typeof data.source.prices.method !== "string") {
    fail("the snapshot does not record the price-read provenance under source.prices");
  }
  dynamicRows = rows.filter((row) => row.dynamic === true);
  if (dynamicRows.length === 0) fail("no row is marked dynamic — a directory that quotes a moving price must show one, or the flag is untested");
  for (const row of dynamicRows) {
    if (row.live?.verdict !== "varies") fail(`row ${row.host}: dynamic row's verdict is ${row.live?.verdict}, not varies`);
  }
}

/**
 * The page and the endpoint must read the same module, and that module must read the committed snapshot. This is
 * what makes "the page agrees with the JSON" structural rather than a promise in a comment.
 */
const lib = read(LIB, "directory module");
const page = read(PAGE, "directory page");
const route = read(ROUTE, "directory.json route");
const schemaRoute = read(SCHEMA_ROUTE, "directory schema route");
if (lib && !/directory\.generated\.json/.test(lib)) fail("src/lib/directory.ts does not import the generated snapshot");
if (page && !/from "@\/lib\/directory"/.test(page)) fail("the page does not import @/lib/directory");
if (page && !/directoryView/.test(page)) fail("the page does not render directoryView()");
if (page && !/LISTING_MEANING/.test(page)) fail("the page does not carry the 'answered a challenge, not a payment' line");
if (page && !/not known/.test(page)) fail("the page does not say 'not known' for a missing demand figure");
if (page && !/ORDER_EXPLANATION/.test(page)) fail("the page does not state the order");
if (!page || !/upstreamSentence|DirectoryTable/.test(page)) fail("the page does not render the upstream column and its count");
const table = read(TABLE, "directory table component");
if (!table || !/row\.upstream|upstreamLabel/.test(table)) fail("the directory table does not render row.upstream");
if (!table || !/Price<\/th>[\s\S]{0,160}Upstream<\/th>/.test(table)) fail("the upstream column is not rendered beside the price");
if (!table || !/priceCell/.test(table)) fail("the directory table does not render priceCell()");
if (!table || !/row\.dynamic/.test(table)) fail("the directory table does not branch on row.dynamic");
if (lib && !lib.includes(DYNAMIC_LABEL)) fail(`the directory module does not carry the dynamic label "${DYNAMIC_LABEL}"`);
if (page && !/priceSentence/.test(page)) fail("the page does not state the price provenance and the dynamic count");
if (route && !/from "@\/lib\/directory"/.test(route)) fail("the JSON endpoint does not import @/lib/directory");
if (route && !/directoryPayload/.test(route) && !/directorySearchPayload/.test(route)) {
  fail("the JSON endpoint does not serve directoryPayload()/directorySearchPayload()");
}
if (route && !/searchParams/.test(route)) fail("the JSON endpoint ignores query parameters — /directory.json is not searchable over HTTP");
if (route && !/directorySearchPayload/.test(route)) fail("the JSON endpoint does not filter through directorySearchPayload()");
if (route && /export const dynamic = "force-static"/.test(route)) {
  fail("the JSON endpoint is force-static, which would ignore the search query string");
}
if (route && /\b402\b/.test(route)) fail("the JSON endpoint mentions 402 — the directory and its search must stay free");
if (lib && !/export function directorySearchPayload/.test(lib)) fail("directory.ts has no directorySearchPayload()");
if (lib && !/parseDirectoryQuery/.test(lib)) fail("directory.ts has no parseDirectoryQuery()");
if (!schemaRoute || !/directory\.schema\.json/.test(schemaRoute)) fail("the directory schema route does not serve @/lib/directory.schema.json");
const schemaDoc = read(SCHEMA, "directory JSON schema");
if (!schemaDoc || !/"search"/.test(schemaDoc)) fail("the directory schema does not describe the filtered search envelope");

if (failures.length > 0) {
  console.error("check-directory: FAIL");
  for (const message of failures.slice(0, 20)) console.error(`  - ${message}`);
  if (failures.length > 20) console.error(`  … and ${failures.length - 20} more`);
  process.exit(1);
}

console.log(
  `check-directory: ok — ${data.rows.length} rows, ${data.counts.withDemand} with x402scan demand (${data.source?.demand?.capturedOn}), ${data.counts.withoutDemand} not known; ${data.counts.withUpstream} with a named upstream, ${data.counts.unstated} unstated; upstream required by schema and evidenced; every price is a dated quote with quotedAt+dynamic and its live 402 read (${dynamicRows.length} dynamic); page and JSON read the same snapshot; /directory.json search is free and query-driven`,
);
