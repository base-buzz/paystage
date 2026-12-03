#!/usr/bin/env node
/**
 * Build the committed watched-payTo set for the last-hour RPC feed (#638).
 *
 *   node bin/payto-watchlist.mjs
 *   node bin/payto-watchlist.mjs --ops-dir /work/ops --out apps/console/src/lib/payto-watchlist.generated.json
 *
 * Dev-time only. It reads the ops tree while a human/agent regenerates the fixture; the
 * app imports the JSON and never opens a file or the ops tree at request time.
 *
 * The row says "the 5,073 watched payTos". That number is **providers**, not addresses:
 * `listings.json` and `census/latest.json` carry hosts, prices and transfer counts but no
 * payTo, so neither file alone can produce an address set. The addresses exist only in the
 * 402 probe output (`payto-sweep-method-*.jsonl`, one row per probed URL with the recovered
 * `payTo`). This generator joins probe URL -> host -> listing and aggregates the listing's
 * `transfers7d` per payTo. It writes every address that has at least one listing; that is
 * smaller than 5,073 because most providers do not expose a payTo we could recover on the
 * sweep date, and the JSON header states exactly what the set covers and what it does not.
 *
 * Read-only and offline except for the local files. Exit 0 written · 2 unreadable input ·
 * 10 no joinable addresses · 64 usage.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--ops-dir", "--out", "--max", "--json", "--help", "-h"]);
const HELP =
  "usage: payto-watchlist.mjs [--ops-dir DIR] [--out FILE] [--max N] [--json]\n" +
  "  --ops-dir DIR  ops tree to read (default $PAYSTAGE_OPS_DIR or /work/ops)\n" +
  "  --out FILE     JSON fixture (default apps/console/src/lib/payto-watchlist.generated.json)\n" +
  "  --max N        keep the top N addresses by transfers7d (default: all joinable)\n" +
  "  --json         print the fixture as well as the summary\n" +
  "exit: 0 written · 2 unreadable input · 10 no joinable addresses · 64 usage";

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`payto-watchlist: unknown option ${argv[i]}`);
    process.exit(64);
  }
}
const OPS_DIR = resolve(process.cwd(), value("--ops-dir") ?? process.env.PAYSTAGE_OPS_DIR ?? "/work/ops");
const OUT = resolve(process.cwd(), value("--out") ?? join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"));
const MAX = value("--max") ? Number(value("--max")) : null;
if (MAX !== null && (!Number.isInteger(MAX) || MAX <= 0)) {
  console.error("payto-watchlist: --max must be a positive integer");
  process.exit(64);
}
const PRINT_JSON = argv.includes("--json");

const LISTINGS = join(OPS_DIR, "docs/state/listings.json");
const CENSUS = join(OPS_DIR, "docs/state/census/latest.json");
const SWEEP = join(OPS_DIR, "docs/state/payto-sweep-method-2026-12-02.jsonl");

const readJson = (path, label) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`payto-watchlist: cannot read ${label} at ${path}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
};

const listingsDoc = readJson(LISTINGS, "listings");
const censusDoc = readJson(CENSUS, "census");
let sweepText;
try {
  sweepText = readFileSync(SWEEP, "utf8");
} catch (error) {
  console.error(`payto-watchlist: cannot read the payTo sweep at ${SWEEP}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const listings = Array.isArray(listingsDoc.listings) ? listingsDoc.listings : [];
if (listings.length === 0) {
  console.error("payto-watchlist: listings.json holds no listings");
  process.exit(2);
}

const hostOf = (url) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};
const BASE_NETWORKS = new Set(["eip155:8453", "base"]);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** host -> listing. The listing is the only place a price and a weekly transfer count exist. */
const listingByHost = new Map();
for (const listing of listings) {
  if (typeof listing?.host === "string") listingByHost.set(listing.host.toLowerCase(), listing);
}

const sweepRows = sweepText.split("\n").filter(Boolean);
const byAddress = new Map();
const seenPairs = new Set();
let rowsWithPayTo = 0;
let rowsOnBase = 0;
let matchedHosts = 0;
const matched = new Set();

for (const line of sweepRows) {
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    continue;
  }
  if (typeof row?.payTo !== "string" || !ADDRESS_RE.test(row.payTo)) continue;
  rowsWithPayTo += 1;
  if (!BASE_NETWORKS.has(String(row.network ?? ""))) continue;
  rowsOnBase += 1;
  const host = hostOf(row.url);
  if (!host) continue;
  const listing = listingByHost.get(host);
  if (!listing) continue;
  matched.add(host);
  matchedHosts = matched.size;

  const payTo = row.payTo;
  const key = payTo.toLowerCase();
  /** One probe row per endpoint; a host with 500 routes must still count once, or its
   *  transfers7d is multiplied by its route count. */
  const pair = `${key}:${host}`;
  if (seenPairs.has(pair)) continue;
  seenPairs.add(pair);
  let entry = byAddress.get(key);
  if (!entry) {
    entry = { payTo, hosts: [], transfers7d: 0, cheapestUsd: null };
    byAddress.set(key, entry);
  }
  entry.hosts.push({
    host,
    name: typeof listing.name === "string" ? listing.name : null,
    transfers7d: Number(listing.transfers7d) || 0,
    cheapestUsd: typeof listing.cheapestUsd === "number" ? listing.cheapestUsd : null,
  });
  entry.transfers7d += Number(listing.transfers7d) || 0;
  if (typeof listing.cheapestUsd === "number" && (entry.cheapestUsd === null || listing.cheapestUsd < entry.cheapestUsd)) {
    entry.cheapestUsd = listing.cheapestUsd;
  }
}

const addresses = [...byAddress.values()]
  .map((entry) => {
    entry.hosts.sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host));
    const primary = entry.hosts[0];
    return {
      payTo: entry.payTo,
      host: primary.host,
      name: primary.name,
      hostCount: entry.hosts.length,
      hosts: entry.hosts.slice(0, 5).map((h) => h.host),
      transfers7d: entry.transfers7d,
      cheapestUsd: entry.cheapestUsd,
    };
  })
  .sort((a, b) => b.transfers7d - a.transfers7d || a.payTo.localeCompare(b.payTo));

if (addresses.length === 0) {
  console.error("payto-watchlist: no sweep row joined a listing on a Base network");
  process.exit(10);
}

const kept = MAX === null ? addresses : addresses.slice(0, MAX);
const totalTransfers = addresses.reduce((sum, entry) => sum + entry.transfers7d, 0);
const keptTransfers = kept.reduce((sum, entry) => sum + entry.transfers7d, 0);
const listedTransfers = listings.reduce((sum, listing) => sum + (Number(listing.transfers7d) || 0), 0);
const censusServers = Array.isArray(censusDoc.servers) ? censusDoc.servers : [];
const censusHosts = new Set(censusServers.map((server) => hostOf(server?.name)).filter(Boolean));

const header =
  "Committed watched-payTo set for the last-hour feed (#638). " +
  `Built ${new Date().toISOString()} from ${SWEEP} (${sweepRows.length} probe rows, ${rowsWithPayTo} with a payTo, ` +
  `${rowsOnBase} on Base), ${LISTINGS} (${listings.length} listings, ${listedTransfers} weekly transfers) and ` +
  `${CENSUS} (${censusServers.length} servers / ${censusHosts.size} hosts; it carries no payTo, and none of its hosts ` +
  "matched the probe URL set, so it contributes coverage metadata only). " +
  `The row's 5,073 is a provider count; the probe recovered ${byAddress.size} distinct Base payTos that join a listing, ` +
  `covering ${matchedHosts} hosts and ${totalTransfers} of ${listedTransfers} listed weekly transfers. ` +
  `This file keeps ${kept.length} of them, sorted by transfers7d` +
  (MAX === null ? "" : ` (--max ${MAX})`) +
  ". An address with no recovered payTo is not watched; that is a coverage limit, not a claim that it has no transfers.";

const fixture = {
  schema: "paystage-payto-watchlist/v1",
  generatedAt: new Date().toISOString(),
  header,
  sources: {
    listings: { path: "docs/state/listings.json", generatedAt: listingsDoc.generatedAt ?? null, listings: listings.length },
    census: {
      path: "docs/state/census/latest.json",
      measuredAt: censusDoc.measured_at ?? null,
      servers: censusServers.length,
      hosts: censusHosts.size,
    },
    paytoSweep: { path: "docs/state/payto-sweep-method-2026-12-02.jsonl", rows: sweepRows.length, rowsWithPayTo, rowsOnBase },
  },
  coverage: {
    providersInObservatory: 5073,
    listingHosts: listings.length,
    matchedHosts,
    addresses: byAddress.size,
    kept: kept.length,
    transfers7dListed: listedTransfers,
    transfers7dCovered: totalTransfers,
    transfers7dKept: keptTransfers,
  },
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  addresses: kept,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(fixture)}\n`);

const bytes = Buffer.byteLength(JSON.stringify(fixture));
console.log(
  `payto-watchlist: ${kept.length} addresses (${matchedHosts} hosts) · ${keptTransfers}/${listedTransfers} weekly transfers ` +
    `· ${(bytes / 1024).toFixed(0)} KB -> ${OUT}`,
);
if (PRINT_JSON) console.log(JSON.stringify(fixture, null, 2));
console.log(header);
