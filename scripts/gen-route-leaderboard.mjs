#!/usr/bin/env node
/**
 * The 402board route leaderboard — the atlas's advertised prices, with a sanity rule (#1294).
 *
 * Reads the tools atlas (`docs/state/tools-atlas.jsonl`, the dated route inventory) and writes the committed
 * snapshot the `/routes` view renders. The atlas is not a repo input (it lives in the ops tree and is 57 MB),
 * so the page reads this snapshot and never touches `/work/ops` at request time.
 *
 * What the snapshot keeps, and what it refuses to blur:
 *
 *  - **An advertised price is a quote from a seller's listing, never revenue and never a settlement.**
 *  - The atlas holds 2,350 origin records and 399,638 tool entries; repeated origin records and duplicate
 *    (host, method, path) keys are collapsed to one route row, newest `at` wins. The original entry count is
 *    kept so the page can say both numbers.
 *  - A route with a positive decimal price is ranked. A route above 100× its host's median positive-decimal
 *    price (standard median: the mean of the two middle values when the count is even) is FLAGGED, not ranked;
 *    a route whose price is not a positive decimal (`$25`, `0.02/chunk`, `0`, …) is MALFORMED and kept visible,
 *    never coerced to a number.
 *
 *   node scripts/gen-route-leaderboard.mjs            # write the snapshot
 *   node scripts/gen-route-leaderboard.mjs --check    # fail when the committed snapshot and the atlas disagree
 *   node scripts/gen-route-leaderboard.mjs --atlas <path> [--out <path>]
 *
 * In an environment without the ops atlas (CI, a fresh clone) `--check` exits 0 and says the slice was not
 * re-derived; it does not pretend the snapshot matched a file it could not read.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSizeHint } from "./lib/size-hint.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ATLAS = "/work/ops/docs/state/tools-atlas.jsonl";
const DEFAULT_OUT = join(ROOT, "apps/console/src/lib/route-leaderboard.generated.json");
const CHECK = process.argv.includes("--check");
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? resolve(process.argv[index + 1]) : fallback;
};
const ATLAS = arg("--atlas", DEFAULT_ATLAS);
const OUT = arg("--out", DEFAULT_OUT);

/** A usable advertised price: a positive decimal string, the same predicate the routes view uses. */
const POSITIVE_DECIMAL = /^[0-9]+(\.[0-9]+)?$/;
const validPrice = (raw) => typeof raw === "string" && POSITIVE_DECIMAL.test(raw) && Number(raw) > 0;
const RATIO = 100;
const TOP_CLEAN = 500;

function median(sortedAsc) {
  if (sortedAsc.length === 0) return null;
  const mid = Math.floor(sortedAsc.length / 2);
  return sortedAsc.length % 2 === 1 ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

/** Nearest-rank percentile, matching the atlas' published median/p90 (never interpolated). */
function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  return sortedAsc[Math.min(sortedAsc.length - 1, Math.ceil(p * sortedAsc.length) - 1)];
}

const hostOf = (origin) => {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return String(origin).replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  }
};

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function buildLeaderboard(atlasText, atlasPath = "docs/state/tools-atlas.jsonl") {
  const lines = atlasText.split("\n").filter(Boolean);
  const records = [];
  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
    } catch (error) {
      throw new Error(`cannot parse atlas line: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let routeEntries = 0;
  let pricedEntries = 0;
  let sizeHintEntries = 0;
  const hostSurfaces = new Map();
  const byKey = new Map();

  for (const record of records) {
    const host = hostOf(record.origin);
    const at = typeof record.at === "string" ? record.at : "";
    const surfaces = Object.keys(record.sources ?? {});
    if (!hostSurfaces.has(host)) hostSurfaces.set(host, new Set());
    for (const surface of surfaces) hostSurfaces.get(host).add(surface);
    for (const tool of record.tools ?? []) {
      routeEntries += 1;
      const rawPrice = tool.price === null || tool.price === undefined ? null : String(tool.price);
      if (validPrice(rawPrice)) pricedEntries += 1;
      const method = typeof tool.method === "string" ? tool.method.trim() : "";
      const path = typeof tool.path === "string" ? tool.path : "";
      const description = typeof tool.desc === "string" ? tool.desc : "";
      const sizeHint = parseSizeHint(description);
      if (sizeHint) sizeHintEntries += 1;
      const key = `${host}\u0000${method}\u0000${path}`;
      const entry = {
        host,
        method,
        path,
        advertised: rawPrice,
        description,
        sizeHint,
        at,
        capturedOn: at.slice(0, 10) || "undated",
      };
      const previous = byKey.get(key);
      // Newest record wins; equal timestamps keep the first occurrence so the output is deterministic.
      if (!previous || entry.at > previous.at) byKey.set(key, entry);
    }
  }

  const allRoutes = [...byKey.values()];
  const hostStats = new Map();
  for (const host of new Set(allRoutes.map((row) => row.host))) {
    hostStats.set(host, { host, routeCount: 0, advertisedCount: 0, validCount: 0, malformedCount: 0, validPrices: [], routes: [] });
  }
  for (const route of allRoutes) {
    const stats = hostStats.get(route.host);
    stats.routeCount += 1;
    stats.routes.push(route);
    if (route.advertised === null || route.advertised.trim() === "") continue;
    stats.advertisedCount += 1;
    if (validPrice(route.advertised)) {
      stats.validCount += 1;
      stats.validPrices.push(Number(route.advertised));
    } else {
      stats.malformedCount += 1;
    }
  }

  const hostMedians = new Map();
  for (const [host, stats] of hostStats) {
    stats.validPrices.sort((a, b) => a - b);
    const med = median(stats.validPrices);
    if (med !== null) hostMedians.set(host, med);
  }

  const toRow = (route, flag) => {
    const hostMedianUsd = hostMedians.get(route.host) ?? null;
    const priceUsd = route.advertised !== null && validPrice(route.advertised) ? Number(route.advertised) : null;
    const ratioToMedian = priceUsd !== null && hostMedianUsd !== null && hostMedianUsd > 0 ? priceUsd / hostMedianUsd : null;
    return {
      host: route.host,
      method: route.method,
      path: route.path,
      advertised: route.advertised,
      priceUsd,
      hostMedianUsd,
      ratioToMedian,
      flag,
      description: route.description,
      sizeHint: route.sizeHint,
      surfaces: [...(hostSurfaces.get(route.host) ?? new Set())].sort(compareText),
      capturedOn: route.capturedOn,
    };
  };

  const clean = [];
  const flagged = [];
  const malformed = [];
  const sizeHints = [];
  for (const route of allRoutes) {
    if (route.advertised === null || route.advertised.trim() === "") continue;
    let row;
    if (!validPrice(route.advertised)) {
      row = toRow(route, "malformed");
      malformed.push(row);
    } else {
      const price = Number(route.advertised);
      const hostMedian = hostMedians.get(route.host);
      if (hostMedian !== null && hostMedian > 0 && price > RATIO * hostMedian) {
        row = toRow(route, "above-host-median");
        flagged.push(row);
      } else {
        row = toRow(route, "clean");
        clean.push(row);
      }
    }
    if (route.sizeHint) sizeHints.push(row);
  }

  const byPriceDesc = (a, b) =>
    (b.priceUsd ?? Number.NEGATIVE_INFINITY) - (a.priceUsd ?? Number.NEGATIVE_INFINITY) ||
    compareText(a.host, b.host) ||
    compareText(a.path, b.path) ||
    compareText(a.method, b.method);
  clean.sort(byPriceDesc);
  flagged.sort(byPriceDesc);
  malformed.sort((a, b) => compareText(a.host, b.host) || compareText(a.path, b.path) || compareText(a.method, b.method));
  sizeHints.sort(
    (a, b) =>
      compareText(a.host, b.host) ||
      compareText(a.path, b.path) ||
      compareText(a.method, b.method) ||
      compareText(a.advertised ?? "", b.advertised ?? ""),
  );

  const allValidPrices = [...clean, ...flagged].map((row) => row.priceUsd).filter((n) => typeof n === "number").sort((a, b) => a - b);

  const hosts = [];
  for (const [host, stats] of [...hostStats].sort((a, b) => compareText(a[0], b[0]))) {
    const sortedPrices = [...stats.validPrices].sort((a, b) => a - b);
    const med = median(sortedPrices);
    const hostRows = stats.routes
      .filter((route) => route.advertised !== null && validPrice(route.advertised))
      .map((route) => ({ route, price: Number(route.advertised) }))
      .sort((a, b) => b.price - a.price || compareText(a.route.path, b.route.path) || compareText(a.route.method, b.route.method));
    const flaggedCount = med !== null && med > 0 ? hostRows.filter((entry) => entry.price > RATIO * med).length : 0;
    let dearest = null;
    if (hostRows.length > 0) {
      const top = hostRows[0];
      const isFlagged = med !== null && med > 0 && top.price > RATIO * med;
      dearest = toRow(top.route, isFlagged ? "above-host-median" : "clean");
    }
    hosts.push({
      host,
      routeCount: stats.routeCount,
      advertisedCount: stats.advertisedCount,
      validCount: stats.validCount,
      malformedCount: stats.malformedCount,
      flaggedCount,
      cleanCount: stats.validCount - flaggedCount,
      medianUsd: med,
      minUsd: sortedPrices[0] ?? null,
      maxUsd: sortedPrices[sortedPrices.length - 1] ?? null,
      dearest,
    });
  }

  const dates = [...new Set(records.map((record) => (typeof record.at === "string" ? record.at.slice(0, 10) : "")).filter(Boolean))].sort();
  return {
    schema: "paystage-route-leaderboard/v1",
    note:
      "One row per advertised per-call route in the tools atlas. An advertised price is the seller's quote in its own listing; " +
      "it is not revenue, not a settled payment and not a claim that the route is live. Clean rows pass the sanity rule; " +
      "flagged rows are above 100× their host's median positive-decimal advertised price or carry a malformed value and are " +
      "kept visible rather than silently dropped. A size hint is prose parsed from the seller's description — an advertised " +
      "limit, never a measured payload size.",
    source: {
      name: "tools atlas",
      file: atlasPath,
      capturedOn: dates.length === 1 ? dates[0] : dates.join(" … ") || "undated",
      dates,
      recordCount: records.length,
      atlasBytes: Buffer.byteLength(atlasText, "utf8"),
      atlasSha256: createHash("sha256").update(atlasText, "utf8").digest("hex"),
      originField: "origin (hostname)",
      newestWins: true,
    },
    sanity: {
      ratio: RATIO,
      rule: `flagged when advertised price > ${RATIO}× the host's median positive-decimal advertised price, or when the advertised value is not a positive decimal`,
      median: "standard median (mean of the two middle values for an even count); a host with one priced route has median equal to that route",
      flaggedKeptVisible: true,
    },
    population: {
      originRecords: records.length,
      distinctOrigins: new Set(records.map((record) => record.origin)).size,
      originHosts: new Set(records.map((record) => hostOf(record.origin))).size,
      hostsWithRoutes: hostStats.size,
      routeEntries,
      distinctRoutes: allRoutes.length,
      pricedEntries,
      sizeHintEntries,
      routesWithSizeHint: allRoutes.filter((route) => route.sizeHint !== null).length,
      hostsWithSizeHint: new Set(allRoutes.filter((route) => route.sizeHint !== null).map((route) => route.host)).size,
      advertisedRoutes: clean.length + flagged.length + malformed.length,
      validRoutes: clean.length + flagged.length,
      cleanRoutes: clean.length,
      flaggedRoutes: flagged.length,
      malformedRoutes: malformed.length,
      hostsWithValidPrices: hostMedians.size,
      medianUsd: percentile(allValidPrices, 0.5),
      p90Usd: percentile(allValidPrices, 0.9),
      maxValidUsd: allValidPrices[allValidPrices.length - 1] ?? null,
    },
    rows: {
      clean: clean.slice(0, TOP_CLEAN),
      flagged,
      malformed,
      sizeHints,
    },
    hosts,
  };
}

if (!existsSync(ATLAS)) {
  if (CHECK) {
    console.log("route-leaderboard: the atlas is not present in this environment — the snapshot is not re-derived here");
    process.exit(0);
  }
  console.error(`route-leaderboard: no atlas at ${ATLAS} — refusing to write a snapshot with no input`);
  process.exit(2);
}

const atlasText = readFileSync(ATLAS, "utf8");
let snapshot;
try {
  snapshot = buildLeaderboard(atlasText, "docs/state/tools-atlas.jsonl");
} catch (error) {
  console.error(`route-leaderboard: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const serialized = JSON.stringify(snapshot, null, 2) + "\n";

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("route-leaderboard: no committed snapshot — run the generator");
    process.exit(10);
  }
  const committed = readFileSync(OUT, "utf8");
  if (committed !== serialized) {
    const current = JSON.parse(committed);
    const drift = [];
    if (current.population?.pricedEntries !== snapshot.population.pricedEntries) {
      drift.push(`priced entries ${current.population?.pricedEntries} → ${snapshot.population.pricedEntries}`);
    }
    if (current.population?.medianUsd !== snapshot.population.medianUsd) {
      drift.push(`median ${current.population?.medianUsd} → ${snapshot.population.medianUsd}`);
    }
    if (current.population?.flaggedRoutes !== snapshot.population.flaggedRoutes) {
      drift.push(`flagged ${current.population?.flaggedRoutes} → ${snapshot.population.flaggedRoutes}`);
    }
    if (current.source?.atlasSha256 !== snapshot.source.atlasSha256) {
      drift.push("atlas sha256 moved");
    }
    if (drift.length === 0) drift.push("row order or derived fields changed");
    console.error(`route-leaderboard: the committed snapshot disagrees with the atlas (${drift.join("; ")})`);
    process.exit(10);
  }
  console.log(
    `route-leaderboard: ok — ${snapshot.population.validRoutes.toLocaleString("en-US")} valid routes, ` +
      `${snapshot.population.flaggedRoutes.toLocaleString("en-US")} flagged, ${snapshot.population.malformedRoutes.toLocaleString("en-US")} malformed ` +
      `over ${snapshot.population.routeEntries.toLocaleString("en-US")} atlas entries`,
  );
  process.exit(0);
}

writeFileSync(OUT, serialized);
console.log(
  `route-leaderboard: wrote ${OUT.replace(`${ROOT}/`, "")} — ` +
    `${snapshot.population.validRoutes.toLocaleString("en-US")} valid routes (${snapshot.population.cleanRoutes.toLocaleString("en-US")} clean, ` +
    `${snapshot.population.flaggedRoutes.toLocaleString("en-US")} flagged), ${snapshot.population.malformedRoutes.toLocaleString("en-US")} malformed; ` +
    `median $${snapshot.population.medianUsd}, p90 $${snapshot.population.p90Usd}`,
);
