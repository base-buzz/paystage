#!/usr/bin/env node
/**
 * Build the 402board document-vs-challenge route price snapshot from the committed R428 capture (#1326).
 *
 * The capture (`scripts/fixtures/atlas-route-prices.json`) holds the raw evidence for 100 `/openapi.json` docs and 40
 * probed marked paths: each route keeps the operation's `x-payment-info` exactly as read and the 402's raw `accepts[]`
 * (amount, asset, network). This generator derives `docPrice`, `challengePrice` and `priceAgrees` from those bytes —
 * never from hand-typed numbers — and writes the snapshot the `/routes/prices` view renders.
 *
 *   node scripts/gen-atlas-route-prices.mjs            # write the snapshot
 *   node scripts/gen-atlas-route-prices.mjs --check    # fail when the committed snapshot disagrees with the capture
 *   node scripts/gen-atlas-route-prices.mjs --out <p>  # write/compare a different path
 *
 * Exit 0 ok · 1 unreadable/invalid input · 10 the committed snapshot is out of step in --check.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DOC_PRICE_AUTHORITY_NOTE,
  challengeWithoutDocumentPriceRows,
  deriveRoutePriceRow,
  disagreementRows,
} from "./lib/atlas-route-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "scripts/fixtures/atlas-route-prices.json");
const DEFAULT_OUT = join(ROOT, "apps/console/src/lib/atlas-route-prices.generated.json");
const argv = process.argv.slice(2);
const CHECK = argv.includes("--check");
const outFlag = argv.indexOf("--out");
const OUT = outFlag >= 0 && argv[outFlag + 1] ? resolve(argv[outFlag + 1]) : DEFAULT_OUT;

export const SCHEMA = "paystage-atlas-route-prices/v1";

function requireString(value, label) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is missing`);
  return value;
}

export function buildAtlasRoutePrices(fixture) {
  if (!fixture || typeof fixture !== "object") throw new Error("the capture is not a JSON object");
  if (fixture.schema !== "paystage-atlas-route-prices-capture/v1") {
    throw new Error(`unexpected capture schema ${JSON.stringify(fixture.schema)}`);
  }
  const capturedOn = requireString(fixture.capturedOn, "capturedOn");
  const source = fixture.source;
  if (!source || typeof source !== "object") throw new Error("the capture has no source block");
  const documents = Array.isArray(fixture.documents) ? fixture.documents : [];
  const routes = Array.isArray(fixture.routes) ? fixture.routes : [];
  if (documents.length === 0) throw new Error("the capture has no document rows");
  if (routes.length === 0) throw new Error("the capture has no probed route rows");

  const documentsRead = documents.length;
  const documentsWithXPaymentInfo = documents.filter((doc) => Number(doc.xPaymentInfoMentions) > 0).length;
  const documentsWithAnyX402Mark = documents.filter((doc) => Number(doc.markedPaths) > 0).length;
  const markedPaths = documents.reduce((total, doc) => total + Number(doc.markedPaths ?? 0), 0);

  for (const [field, actual] of [
    ["documentsRead", documentsRead],
    ["documentsWithXPaymentInfo", documentsWithXPaymentInfo],
    ["documentsWithAnyX402Mark", documentsWithAnyX402Mark],
    ["markedPaths", markedPaths],
  ]) {
    if (Number(source[field]) !== actual) {
      throw new Error(`capture source.${field} is ${source[field]} but its documents derive ${actual}`);
    }
  }

  const rows = routes.map((route) => deriveRoutePriceRow(route));
  if (new Set(rows.map((row) => `${row.host}\u0000${row.method}\u0000${row.path}`)).size !== rows.length) {
    throw new Error("the capture holds a duplicate (host, method, path) route row");
  }

  const statusCounts = {};
  for (const row of rows) {
    const key = row.challengeStatus === null ? "no-response" : String(row.challengeStatus);
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
  }
  const withDocPrice = rows.filter((row) => row.docPrice !== null).length;
  const withChallengePrice = rows.filter((row) => row.challengePrice !== null).length;
  const withBothPrices = rows.filter((row) => row.docPrice !== null && row.challengePrice !== null).length;
  const agrees = rows.filter((row) => row.priceAgrees === true).length;
  const disagrees = disagreementRows(rows).length;
  const challengeWithoutDocPrice = challengeWithoutDocumentPriceRows(rows).length;
  const noChallenge = rows.filter((row) => row.challengeStatus !== 402).length;
  const docWithoutChallenge = rows.filter((row) => row.docPrice !== null && row.challengeStatus !== 402).length;
  const solanaConverted = rows.filter(
    (row) => typeof row.challengeNetwork === "string" && row.challengeNetwork.startsWith("solana:") && row.challengePrice !== null,
  ).length;
  const unconverted = rows.filter((row) => row.agreement === "unconverted-challenge").length;

  return {
    schema: SCHEMA,
    capturedOn,
    research: typeof fixture.research === "string" ? fixture.research : null,
    source: {
      name: source.name,
      note: source.note,
      documentsRead,
      documentsParsed: Number(source.documentsParsed ?? documentsRead),
      documentsWithXPaymentInfo,
      documentsWithAnyX402Mark,
      markedPaths,
      probedPaths: rows.length,
    },
    authority: DOC_PRICE_AUTHORITY_NOTE,
    population: {
      routeRows: rows.length,
      probeStatus: statusCounts,
      withDocPrice,
      withChallengePrice,
      withBothPrices,
      agrees,
      disagrees,
      challengeWithoutDocPrice,
      noChallenge,
      docWithoutChallenge,
      solanaConverted,
      unconverted,
    },
    rows,
  };
}

function fail(message, code = 1) {
  console.error(`atlas-route-prices: ${message}`);
  process.exit(code);
}

function main() {
  if (!existsSync(FIXTURE)) fail(`no capture at ${FIXTURE}`);
  let fixture;
  try {
    fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  } catch (error) {
    fail(`cannot parse the capture — ${error instanceof Error ? error.message : String(error)}`);
  }
  let snapshot;
  try {
    snapshot = buildAtlasRoutePrices(fixture);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;

  if (CHECK) {
    if (!existsSync(OUT)) fail(`no committed snapshot at ${OUT} — run the generator`);
    const committed = readFileSync(OUT, "utf8");
    if (committed !== serialized) {
      let current = null;
      try {
        current = JSON.parse(committed);
      } catch {
        /* the drift message below still names the file */
      }
      const drift = [];
      for (const field of [
        "routeRows",
        "withBothPrices",
        "agrees",
        "disagrees",
        "challengeWithoutDocPrice",
        "solanaConverted",
      ]) {
        if (current?.population?.[field] !== snapshot.population[field]) {
          drift.push(`${field} ${current?.population?.[field]} → ${snapshot.population[field]}`);
        }
      }
      if (current?.source?.documentsRead !== snapshot.source.documentsRead) {
        drift.push(`documentsRead ${current?.source?.documentsRead} → ${snapshot.source.documentsRead}`);
      }
      if (drift.length === 0) drift.push("row order or derived fields changed");
      fail(`the committed snapshot disagrees with the capture (${drift.join("; ")})`, 10);
    }
    console.log(
      `atlas-route-prices: ok — ${snapshot.population.routeRows} probed routes: ` +
        `${snapshot.population.agrees} agree, ${snapshot.population.disagrees} disagree, ` +
        `${snapshot.population.challengeWithoutDocPrice} have a challenge price with no document price`,
    );
    process.exit(0);
  }

  writeFileSync(OUT, serialized);
  console.log(
    `atlas-route-prices: wrote ${OUT.replace(`${ROOT}/`, "")} — ` +
      `${snapshot.population.routeRows} probed routes from ${snapshot.source.documentsRead} docs ` +
      `(${snapshot.source.markedPaths.toLocaleString("en-US")} marked paths): ` +
      `${snapshot.population.agrees} agree, ${snapshot.population.disagrees} disagree, ` +
      `${snapshot.population.challengeWithoutDocPrice} challenge-only`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
