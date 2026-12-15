/**
 * #977 — one hostile reader, every published count, all violations at once.
 *
 * The unit guards in this directory each own one count (`seller-count.test.ts`, `payee-sweep.test.ts`,
 * `x402-share.test.ts`, `tail-populations.test.ts`, `market-figures.test.ts`, …). They stay: they are the
 * unit-level guard for their surface and this file does not replace or weaken any of them.
 *
 * This is the umbrella. It walks one explicit fixture of every count the console publishes, re-derives each
 * value from the committed artefact it claims to come from, and asserts the other three things a hostile
 * reader asks before believing a number:
 *
 *   - the population is stated (what the count is over);
 *   - the capture date is stated, and it is a date the artefact actually carries;
 *   - the exclusions are stated, or `none` is stated explicitly.
 *
 * Every failure is collected before the test fails, so one run lists everything a hostile reader would find
 * rather than only the first broken count.
 *
 * Discovery: `COUNT_SURFACE_REGISTRY` below maps every `src/lib` module that formats an `en-US` count and is
 * imported by the UI to either the fixture entries that cover it or an explicit exclusion reason. The test
 * fails when a new such module appears unregistered, so a new published count cannot slip past the fixture.
 * Modules found by scanning `src/lib` for `Intl.NumberFormat("en-US")` / `toLocaleString("en-US")` and then
 * intersecting with `src/app` + `src/components` imports; the discovery assertion re-runs that scan.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { marketCounts } from "@/lib/listings";
import { HOST_COVERAGE_SNAPSHOT, hostCoverageSource } from "@/lib/host-coverage";
import { population } from "@/lib/population";
import { PAYEE_SWEEP, type PayeeSweepRow } from "@/lib/payee-sweep";
import { PAYEE_MARKET } from "@/lib/market-payees";
import { readX402Share, knownAddressSet } from "@/lib/x402-share";
import X402_SHARE_JSON from "@/lib/x402-share.generated.json";
import WATCHLIST_JSON from "@/lib/payto-watchlist.generated.json";
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import { DISCOVERY_INDEX } from "@/lib/discovery-index";
import { HOST_CENSUS } from "@/lib/host-census";
import { deriveMarketFigures, LATEST } from "@/lib/market-chain-split";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";
import { PROVIDER_VISITS } from "@/lib/priced-hosts";
import { UNVISITED_PROBE } from "@/lib/unvisited-probe";
import { PAYER_CONCENTRATION } from "@/lib/market-payer-concentration";
import { splitListingTotals } from "@/lib/network-classification";

/**
 * The census arithmetic is plain JS because `scripts/derive-census.mjs` shares it with the CI derivation.
 * `createRequire` keeps it out of TypeScript's module graph (there is no `.d.mts` for a script fixture).
 */
const requireFromTest = createRequire(import.meta.url);
const { deriveSupplyCensus, deriveCheckedSellersCensus } = requireFromTest("../../../scripts/lib/census.mjs") as {
  deriveSupplyCensus: (snapshot: unknown) => SupplyCensus;
  deriveCheckedSellersCensus: (probe: unknown) => CheckedCensus;
};

interface SupplyCensus {
  accepts: number;
  payees: number;
  hosts: number;
  listingTotals: { all: number; mainnet: number; testnet: number; unclassified: number };
  networkBreakdown: { network: string; accepts: number }[];
  payeeMap: {
    distinctPayees: number;
    distinctPayeeStrings: number;
    caseOnlyDuplicates: number;
    sampleItems: number;
    distinctHosts: number;
  };
}

interface CheckedCensus {
  measuredAt: string;
  headerBytes: { measured: number; median: number; oversize: { host: string; bytes: number }[] };
  denominators: { resources: number; hosts: number };
}

interface ObservatoryArtefact {
  at: string;
  providers: number;
  history: { at: string; providers: number }[];
}

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const LIB_DIR = join(REPO_ROOT, "apps/console/src/lib");

function readArtefact(relativePath: string): string {
  const bytes = readFileSync(join(REPO_ROOT, relativePath));
  return relativePath.endsWith(".gz") ? gunzipSync(bytes).toString("utf8") : bytes.toString("utf8");
}

const SUPPLY_FIXTURE = "scripts/fixtures/supply/2026-12-05.json.gz";
const CHECKED_FIXTURE = "scripts/fixtures/checked-sellers-probe-2026-11-27.json.gz";
const supplyCensus = deriveSupplyCensus(JSON.parse(readArtefact(SUPPLY_FIXTURE)));
const checkedCensus = deriveCheckedSellersCensus(JSON.parse(readArtefact(CHECKED_FIXTURE)));
const observatory = OBSERVATORY_JSON as unknown as ObservatoryArtefact;

/** The x402 share's first window; the second reproduces it and is not a separate published count. */
const share = readX402Share(X402_SHARE_JSON);
const shareWindow = share.windows[0];
const watchlist = WATCHLIST_JSON as unknown as Parameters<typeof knownAddressSet>[0];

const ZERO_ADDRESS = /^0x0{40}$/;
function normaliseAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address === "" || ZERO_ADDRESS.test(address) ? null : address;
}

/** Same rule as the #803 unit guard in `payee-sweep.test.ts`; that test stays the unit-level guard. */
function derivePayeeSweep(rows: readonly PayeeSweepRow[]): { distinctPayees: number; noAddress: number } {
  const payees = new Set<string>();
  let hostsWithPayTo = 0;
  for (const row of rows) {
    const addresses = new Set(
      (row.payees ?? []).map(normaliseAddress).filter((value): value is string => value !== null),
    );
    if (addresses.size === 0) continue;
    hostsWithPayTo += 1;
    for (const address of addresses) payees.add(address);
  }
  return { distinctPayees: payees.size, noAddress: rows.length - hostsWithPayTo };
}

/** Distinct payer addresses across the measured apps; the artefact stores one payer map per app. */
function deriveDistinctPayers(): number {
  const payers = new Set<string>();
  for (const app of PAYER_CONCENTRATION.apps) {
    if (app.status !== "measured" || app.payers === null) continue;
    for (const address of Object.keys(app.payers)) payers.add(address.toLowerCase());
  }
  return payers.size;
}

interface CountFixture {
  /** Stable id used by the discovery registry. */
  id: string;
  /** The human surface the number is published on. */
  surface: string;
  /** The `src/lib` module that publishes it. */
  module: string;
  /** The published value. */
  value: number;
  /** What the count is over. Never empty. */
  population: string;
  /** The capture date stated beside the count; must appear in the committed artefact bytes. */
  captureDate: string;
  /** What the count leaves out, or `none — …` when nothing is excluded. */
  exclusions: string;
  /** Repo-relative committed artefact the value re-derives from. */
  artefact: string;
  /** How the value is re-derived, named in the failure report. */
  derivation: string;
  /** The re-derivation itself. */
  derive: () => number;
  /** Absolute tolerance; only non-integer shares use a non-zero value. */
  tolerance?: number;
}

const FIXTURE: readonly CountFixture[] = [
  {
    id: "seller-count.distinct-payees",
    surface: "market seller count (payee-map copy and catalogue)",
    module: "payee-map.ts",
    value: 1573,
    population: "distinct payees (case-normalised EVM/Solana addresses) with at least one item in the catalogue capture",
    captureDate: "2026-12-05",
    exclusions:
      "6 checksum-cased payee strings collapse onto the same 6 EVM addresses; hosts are not sellers and are not in this count",
    artefact: SUPPLY_FIXTURE,
    derivation: "deriveSupplyCensus(raw).payeeMap.distinctPayees",
    derive: () => supplyCensus.payeeMap.distinctPayees,
  },
  {
    id: "seller-count.sample-items",
    surface: "market seller count — sample size",
    module: "payee-map.ts",
    value: 29085,
    population: "accepts items in the catalogue capture",
    captureDate: "2026-12-05",
    exclusions: "none — every accept row in the capture is counted",
    artefact: SUPPLY_FIXTURE,
    derivation: "deriveSupplyCensus(raw).payeeMap.sampleItems",
    derive: () => supplyCensus.payeeMap.sampleItems,
  },
  {
    id: "seller-count.distinct-hosts",
    surface: "market seller count — host denominator",
    module: "payee-map.ts",
    value: 2101,
    population: "distinct resource hostnames with at least one item in the catalogue capture",
    captureDate: "2026-12-05",
    exclusions: "none — every hostname named by at least one accept row is counted",
    artefact: SUPPLY_FIXTURE,
    derivation: "deriveSupplyCensus(raw).payeeMap.distinctHosts",
    derive: () => supplyCensus.payeeMap.distinctHosts,
  },
  {
    id: "seller-count.distinct-payee-strings",
    surface: "the stated 1,579-vs-1,573 discrepancy sentence",
    module: "payee-map.ts",
    value: 1579,
    population: "raw payee strings before EVM case normalisation",
    captureDate: "2026-12-05",
    exclusions:
      "the 6 checksum-only duplicates are counted here as strings but not in the published 1,573 distinct addresses",
    artefact: SUPPLY_FIXTURE,
    derivation: "deriveSupplyCensus(raw).payeeMap.distinctPayeeStrings",
    derive: () => supplyCensus.payeeMap.distinctPayeeStrings,
  },
  {
    id: "network.mainnet-accepts",
    surface: "the mainnet-only catalogue total",
    module: "network-classification.ts",
    value: 29016,
    population: "accepts on networks classified as mainnet",
    captureDate: "2026-12-05",
    exclusions: "3 testnet accepts and 66 unclassified accepts are excluded and named beside the total",
    artefact: SUPPLY_FIXTURE,
    derivation: "splitListingTotals(deriveSupplyCensus(raw).networkBreakdown).mainnet",
    derive: () => splitListingTotals(supplyCensus.networkBreakdown).mainnet,
  },
  {
    id: "listings.host-listings",
    surface: "market tab — host listings",
    module: "listings.ts",
    value: 5705,
    population: "host listings in the committed market capture",
    captureDate: "2026-11-30",
    exclusions: "host listings are not sellers: one payee can hold many hosts, and this count is not a seller count",
    artefact: "apps/console/src/lib/listings.generated.json",
    derivation: "marketCounts().total",
    derive: () => marketCounts().total,
  },
  {
    id: "listings.settled-host-listings",
    surface: "market tab label — host listings with a 7d transfer",
    module: "listings.ts",
    value: 3787,
    population: "host listings whose settled flag is true in the 7-day observatory window",
    captureDate: "2026-11-30",
    exclusions: "1,918 host listings without a settlement are not in this count; host listings are not sellers",
    artefact: "apps/console/src/lib/listings.generated.json",
    derivation: "marketCounts().settledFlag",
    derive: () => marketCounts().settledFlag,
  },
  {
    id: "population.hostnames",
    surface: "market population, counted three ways — hostnames",
    module: "population.ts",
    value: 5705,
    population: "distinct hostnames in the committed listings capture",
    captureDate: "2026-11-30",
    exclusions: "one operator can hold several hostnames; the ranking counts hostnames, not wallets",
    artefact: "apps/console/src/lib/listings.generated.json",
    derivation: "population().hostnames",
    derive: () => population().hostnames,
  },
  {
    id: "population.payout-addresses",
    surface: "market population, counted three ways — payout addresses",
    module: "population.ts",
    value: 805,
    population: "distinct non-empty payTo addresses in the committed payTo watchlist",
    captureDate: "2026-12-02",
    exclusions: "none — every address in the watchlist is counted; the watchlist is a partial map, stated where the share uses it",
    artefact: "apps/console/src/lib/payto-watchlist.generated.json",
    derivation: "population().addresses",
    derive: () => population().addresses,
  },
  {
    id: "observatory.providers",
    surface: "market observatory — provider population",
    module: "tail-populations.ts",
    value: 5113,
    population: "providers in the observatory's 2026-12-06 probe",
    captureDate: "2026-12-06",
    exclusions: "none — the 1,179 providers with no 7-day transfer stay in the population rather than being dropped",
    artefact: "apps/console/src/lib/market-observatory.generated.json",
    derivation: "last history[].providers in the committed observatory capture",
    derive: () => observatory.history.at(-1)?.providers ?? Number.NaN,
  },
  {
    id: "discovery.cdp.resources",
    surface: "402board discovery indexes — Coinbase CDP resources",
    module: "discovery-index.ts",
    value: 51140,
    population: "distinct resource URLs in the 2026-12-15 Coinbase CDP discovery capture after URL dedupe",
    captureDate: "2026-12-15",
    exclusions: "5 duplicate URL rows merged; resources are not hosts or payees and are not summed with Circle",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.cdp.resources",
    derive: () => DISCOVERY_INDEX.indexes.cdp.resources,
  },
  {
    id: "discovery.cdp.hosts",
    surface: "402board discovery indexes — Coinbase CDP distinct hosts",
    module: "discovery-index.ts",
    value: 3990,
    population: "distinct URL hostnames in the 2026-12-15 Coinbase CDP discovery capture",
    captureDate: "2026-12-15",
    exclusions: "none — every non-empty hostname in a resource URL is counted once; hosts are not payees",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.cdp.hosts",
    derive: () => DISCOVERY_INDEX.indexes.cdp.hosts,
  },
  {
    id: "discovery.cdp.payees",
    surface: "402board discovery indexes — Coinbase CDP distinct payees",
    module: "discovery-index.ts",
    value: 2924,
    population: "distinct lower-cased payTo addresses across every accepts entry in the 2026-12-15 CDP capture",
    captureDate: "2026-12-15",
    exclusions: "none — every non-empty payTo is lower-cased and counted once; a payee can appear on many resources",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.cdp.payees",
    derive: () => DISCOVERY_INDEX.indexes.cdp.payees,
  },
  {
    id: "discovery.circle.resources",
    surface: "402board discovery indexes — Circle resources",
    module: "discovery-index.ts",
    value: 3812,
    population: "distinct resource URLs in the 2026-12-15 Circle discovery capture after URL dedupe",
    captureDate: "2026-12-15",
    exclusions: "45 duplicate URL rows merged; resources are not hosts or payees and are not summed with CDP",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.circle.resources",
    derive: () => DISCOVERY_INDEX.indexes.circle.resources,
  },
  {
    id: "discovery.circle.hosts",
    surface: "402board discovery indexes — Circle distinct hosts",
    module: "discovery-index.ts",
    value: 144,
    population: "distinct URL hostnames in the 2026-12-15 Circle discovery capture",
    captureDate: "2026-12-15",
    exclusions: "none — every non-empty hostname in a resource URL is counted once; hosts are not payees",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.circle.hosts",
    derive: () => DISCOVERY_INDEX.indexes.circle.hosts,
  },
  {
    id: "discovery.circle.payees",
    surface: "402board discovery indexes — Circle distinct payees",
    module: "discovery-index.ts",
    value: 145,
    population: "distinct lower-cased payTo addresses across every accepts entry in the 2026-12-15 Circle capture",
    captureDate: "2026-12-15",
    exclusions: "86 resources with no accepts are in the no-payee line, never in this count; payees are not hosts",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.indexes.circle.payees",
    derive: () => DISCOVERY_INDEX.indexes.circle.payees,
  },
  {
    id: "discovery.census.hosts",
    surface: "402board discovery indexes — census host count beside the indexes",
    module: "discovery-index.ts",
    value: 5711,
    population: "distinct hostnames in the 2026-12-15 observatory provider capture",
    captureDate: "2026-12-15",
    exclusions: "this is one observatory's host-level cut, not the market size; it is a denominator for overlap only",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.census.hosts",
    derive: () => DISCOVERY_INDEX.census.hosts,
  },
  {
    id: "discovery.census.payees",
    surface: "402board discovery indexes — census payee count beside the indexes",
    module: "discovery-index.ts",
    value: 1736,
    population: "distinct lower-cased payees in the 2026-12-13 supply capture",
    captureDate: "2026-12-13",
    exclusions: "payees without a lower-cased non-empty payTo are not counted; this is a supply-capture payee set, not a host count",
    artefact: "apps/console/src/lib/discovery-index.generated.json",
    derivation: "DISCOVERY_INDEX.census.payees",
    derive: () => DISCOVERY_INDEX.census.payees,
  },
  {
    id: "tail.never-checked",
    surface: "tail population — never checked",
    module: "tail-populations.ts",
    value: 350,
    population: "providers whose per-provider detail answered 404 or published no priced endpoint, out of 5,073",
    captureDate: "2026-12-04",
    exclusions: "none — the unresolved remainder is the count itself, not an exclusion from it",
    artefact: "apps/console/src/lib/provider-resources.generated.json",
    derivation: "providersInSource − withPricedPath",
    derive: () => PROVIDER_RESOURCES.population.providersInSource - PROVIDER_RESOURCES.population.withPricedPath,
  },
  {
    id: "payee-sweep.distinct-payees",
    surface: "price-index seller count (distinct payees, not hosts)",
    module: "payee-sweep.ts",
    value: 2909,
    population: "distinct non-zero payTo addresses across the 4,723 priced hosts swept",
    captureDate: "2026-12-06",
    exclusions: "611 swept hosts with no readable payTo are in the no-address line, never in this count; hosts are not sellers",
    artefact: "apps/console/src/lib/payee-sweep.generated.json",
    derivation: "one pass over rows[], lower-cased non-zero payees",
    derive: () => derivePayeeSweep(PAYEE_SWEEP.rows).distinctPayees,
  },
  {
    id: "payee-sweep.no-address",
    surface: "price-index — no-address line",
    module: "payee-sweep.ts",
    value: 611,
    population: "swept hosts that carried no readable payTo",
    captureDate: "2026-12-06",
    exclusions: "none — every host without a readable address is counted here, and none is counted as a seller",
    artefact: "apps/console/src/lib/payee-sweep.generated.json",
    derivation: "rows[] minus rows with a non-zero payee",
    derive: () => derivePayeeSweep(PAYEE_SWEEP.rows).noAddress,
  },
  {
    id: "market-payees.totals.payees",
    surface: "market payees — payee totals",
    module: "market-payees.ts",
    value: 2375,
    population: "distinct payees with measured volume and a primary payTo",
    captureDate: "2026-12-05",
    exclusions: "589 hosts with volume and no primary address are in the no-address block and not in this total",
    artefact: "apps/console/src/lib/market-payees.generated.json",
    derivation: "number of rows in the committed payees[] table",
    derive: () => PAYEE_MARKET.payees.length,
  },
  {
    id: "x402-share.known-payees",
    surface: "x402 share — known-address coverage",
    module: "x402-share.ts",
    value: 805,
    population: "known x402 payTo addresses on the committed watchlist",
    captureDate: "2026-12-02",
    exclusions: "none in the count; the map is a floor on the true x402 population, and that caveat is stated on the share",
    artefact: "apps/console/src/lib/x402-share.generated.json",
    derivation: "knownAddressSet(watchlist).size",
    derive: () => knownAddressSet(watchlist).size,
  },
  {
    id: "x402-share.share-by-count",
    surface: "x402 share — count share for window A",
    module: "x402-share.ts",
    value: 0.0017507002801120449,
    population: "all USDC transfers in window A (2026-12-03 14:00–15:00Z): 294,168 transfers to 22,241 distinct recipients",
    captureDate: "2026-12-03",
    exclusions:
      "the 805-address map is a floor — transfers to unlisted x402 sellers are counted as other, and a known payTo can also receive non-x402 USDC",
    artefact: "apps/console/src/lib/x402-share.generated.json",
    derivation: "window.known.count ÷ window.total.count",
    derive: () => shareWindow.known.count / shareWindow.total.count,
    tolerance: 1e-15,
  },
  {
    id: "chain-split.transactions",
    surface: "market chain split — transactions",
    module: "market-chain-split.ts",
    value: 4321,
    population: "de-duplicated USDC transfers to measured seller payout addresses in the 24-hour window ending 2026-12-05",
    captureDate: "2026-12-05",
    exclusions: "7 candidate sellers and 16 chain ids not measured are named and never counted as zero; 47 transfers on a shared payout address are de-duplicated once",
    artefact: "apps/console/src/lib/market-chain-split-measured.generated.json",
    derivation: "deriveMarketFigures(latest).transactions",
    derive: () => {
      const figures = deriveMarketFigures(LATEST);
      if (figures === null) throw new Error("deriveMarketFigures returned null");
      return figures.transactions;
    },
  },
  {
    id: "checked-sellers.header-median",
    surface: "checked sellers — median PAYMENT-REQUIRED header size",
    module: "checked-sellers.ts",
    value: 3142,
    population: "96 measurable PAYMENT-REQUIRED headers from the 100 sampled endpoints across 34 hosts",
    captureDate: "2026-11-27",
    exclusions: "4 endpoints without a measurable header are excluded; 7 oversized headers are counted and flagged, not dropped",
    artefact: CHECKED_FIXTURE,
    derivation: "deriveCheckedSellersCensus(probe).headerBytes.median",
    derive: () => checkedCensus.headerBytes.median,
  },
  {
    id: "priced-hosts.priced",
    surface: "price index — priced host population",
    module: "priced-hosts.ts",
    value: 5218,
    population: "priced hosts in the committed provider-visits capture",
    captureDate: "2026-12-05",
    exclusions: "none — every priced host row is in this population; the three visit states partition it without dropping a row",
    artefact: "apps/console/src/lib/provider-visits.generated.json",
    derivation: "PROVIDER_VISITS.providers.length",
    derive: () => PROVIDER_VISITS.providers.length,
  },
  {
    id: "unvisited-probe.host-count",
    surface: "unvisited probe — priced hosts with a listed path",
    module: "unvisited-probe.ts",
    value: 4701,
    population: "priced hosts with a listed path probed on 2026-12-06",
    captureDate: "2026-12-06",
    exclusions: "517 priced hosts without a listed path are excluded and named; 954 never-checked hosts are inside the population",
    artefact: "apps/console/src/lib/unvisited-probe.generated.json",
    derivation: "UNVISITED_PROBE.rows.length",
    derive: () => UNVISITED_PROBE.rows.length,
  },
  {
    id: "payer-concentration.distinct-payers",
    surface: "market payer concentration — distinct payers",
    module: "market-payer-concentration.ts",
    value: 681,
    population: "distinct payer addresses across the 6 measured apps in the 6-hour window ending 2026-12-05",
    captureDate: "2026-12-05",
    exclusions: "4 of 10 requested apps were not measured and are excluded with their reason; this is a 6-hour sample, not a week",
    artefact: "apps/console/src/lib/market-payer-concentration.generated.json",
    derivation: "union of payer keys across measured apps",
    derive: deriveDistinctPayers,
  },
  {
    id: "host-coverage.union-hosts",
    surface: "402board coverage line — union host count",
    module: "host-coverage.ts",
    value: 7449,
    population: "distinct hostnames in the union of the 2026-12-15 census and the five sources the board fetches",
    captureDate: "2026-12-15",
    exclusions: "hosts outside the census are counted once across sources; a host in a source list is not evidence it is live or a seller",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "HOST_COVERAGE_SNAPSHOT.union.hosts",
    derive: () => HOST_COVERAGE_SNAPSHOT.union.hosts,
  },
  {
    id: "host-coverage.outside-census",
    surface: "402board coverage line — hosts outside the census",
    module: "host-coverage.ts",
    value: 1738,
    population: "distinct hostnames the five sources carry that the census does not",
    captureDate: "2026-12-15",
    exclusions: "a host listed by several sources is counted once; the union never claims to cover unlisted or un-fetched hosts",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "HOST_COVERAGE_SNAPSHOT.union.hostsOutsideCensus",
    derive: () => HOST_COVERAGE_SNAPSHOT.union.hostsOutsideCensus,
  },
  {
    id: "host-coverage.census-hosts",
    surface: "402board coverage line — census host count",
    module: "host-coverage.ts",
    value: 5711,
    population: "hostnames in the 2026-12-15 observatory provider census snapshot",
    captureDate: "2026-12-15",
    exclusions: "one observatory cut only; hosts the discovery sources carry outside it are excluded from this count and named in the outside count",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "HOST_COVERAGE_SNAPSHOT.census.hosts",
    derive: () => HOST_COVERAGE_SNAPSHOT.census.hosts,
  },
  {
    id: "host-coverage.cdp.hosts",
    surface: "402board coverage line — Coinbase CDP discovery host count",
    module: "host-coverage.ts",
    value: 3990,
    population: "distinct hostnames from Coinbase CDP discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 99 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").hosts",
    derive: () => hostCoverageSource("cdp").hosts,
  },
  {
    id: "host-coverage.cdp.outside-census",
    surface: "402board coverage line — Coinbase CDP discovery hosts outside the census",
    module: "host-coverage.ts",
    value: 99,
    population: "distinct Coinbase CDP discovery hostnames not present in the 5,711-host census",
    captureDate: "2026-12-15",
    exclusions: "outside-census is a set difference, not a claim that the host is live or selling",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").hostsOutsideCensus",
    derive: () => hostCoverageSource("cdp").hostsOutsideCensus,
  },
  {
    id: "host-coverage.cdp.resources",
    surface: "402board coverage line — Coinbase CDP discovery resources",
    module: "host-coverage.ts",
    value: 51140,
    population: "resources reported by Coinbase CDP discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's resources unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").counts?.find((entry) => entry.unit === \"resources\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("cdp").counts?.find((entry) => entry.unit === "resources")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.cdp.mcp-resources",
    surface: "402board coverage line — Coinbase CDP discovery mcp resources",
    module: "host-coverage.ts",
    value: 216,
    population: "mcp resources reported by Coinbase CDP discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's mcp resources unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").counts?.find((entry) => entry.unit === \"mcp resources\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("cdp").counts?.find((entry) => entry.unit === "mcp resources")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.payai.hosts",
    surface: "402board coverage line — PayAI discovery host count",
    module: "host-coverage.ts",
    value: 2378,
    population: "distinct hostnames from PayAI discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 128 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"payai\").hosts",
    derive: () => hostCoverageSource("payai").hosts,
  },
  {
    id: "host-coverage.payai.outside-census",
    surface: "402board coverage line — PayAI discovery hosts outside the census",
    module: "host-coverage.ts",
    value: 128,
    population: "distinct PayAI discovery hostnames not present in the 5,711-host census",
    captureDate: "2026-12-15",
    exclusions: "outside-census is a set difference, not a claim that the host is live or selling",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"payai\").hostsOutsideCensus",
    derive: () => hostCoverageSource("payai").hostsOutsideCensus,
  },
  {
    id: "host-coverage.payai.resources",
    surface: "402board coverage line — PayAI discovery resources",
    module: "host-coverage.ts",
    value: 21672,
    population: "resources reported by PayAI discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's resources unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"payai\").counts?.find((entry) => entry.unit === \"resources\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("payai").counts?.find((entry) => entry.unit === "resources")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.payai.mcp-resources",
    surface: "402board coverage line — PayAI discovery mcp resources",
    module: "host-coverage.ts",
    value: 224,
    population: "mcp resources reported by PayAI discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's mcp resources unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"payai\").counts?.find((entry) => entry.unit === \"mcp resources\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("payai").counts?.find((entry) => entry.unit === "mcp resources")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.circle.hosts",
    surface: "402board coverage line — Circle discovery host count",
    module: "host-coverage.ts",
    value: 144,
    population: "distinct hostnames from Circle discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 34 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"circle\").hosts",
    derive: () => hostCoverageSource("circle").hosts,
  },
  {
    id: "host-coverage.circle.outside-census",
    surface: "402board coverage line — Circle discovery hosts outside the census",
    module: "host-coverage.ts",
    value: 34,
    population: "distinct Circle discovery hostnames not present in the 5,711-host census",
    captureDate: "2026-12-15",
    exclusions: "outside-census is a set difference, not a claim that the host is live or selling",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"circle\").hostsOutsideCensus",
    derive: () => hostCoverageSource("circle").hostsOutsideCensus,
  },
  {
    id: "host-coverage.circle.resources",
    surface: "402board coverage line — Circle discovery resources",
    module: "host-coverage.ts",
    value: 3812,
    population: "resources reported by Circle discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's resources unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"circle\").counts?.find((entry) => entry.unit === \"resources\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("circle").counts?.find((entry) => entry.unit === "resources")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.x402list.hosts",
    surface: "402board coverage line — x402-list.com host count",
    module: "host-coverage.ts",
    value: 2141,
    population: "distinct hostnames from x402-list.com on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 884 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"x402-list\").hosts",
    derive: () => hostCoverageSource("x402-list").hosts,
  },
  {
    id: "host-coverage.x402list.outside-census",
    surface: "402board coverage line — x402-list.com hosts outside the census",
    module: "host-coverage.ts",
    value: 884,
    population: "distinct x402-list.com hostnames not present in the 5,711-host census",
    captureDate: "2026-12-15",
    exclusions: "outside-census is a set difference, not a claim that the host is live or selling",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"x402-list\").hostsOutsideCensus",
    derive: () => hostCoverageSource("x402-list").hostsOutsideCensus,
  },
  {
    id: "host-coverage.x402list.services",
    surface: "402board coverage line — x402-list.com services",
    module: "host-coverage.ts",
    value: 1770,
    population: "services reported by x402-list.com on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's services unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"x402-list\").counts?.find((entry) => entry.unit === \"services\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("x402-list").counts?.find((entry) => entry.unit === "services")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.x402list.endpoints",
    surface: "402board coverage line — x402-list.com endpoints",
    module: "host-coverage.ts",
    value: 14951,
    population: "endpoints reported by x402-list.com on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is the source's endpoints unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"x402-list\").counts?.find((entry) => entry.unit === \"endpoints\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("x402-list").counts?.find((entry) => entry.unit === "endpoints")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.toolsatlas.hosts",
    surface: "402board coverage line — tools atlas host count",
    module: "host-coverage.ts",
    value: 1237,
    population: "distinct hostnames from tools atlas on 2026-11-29",
    captureDate: "2026-11-29",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 630 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"tools-atlas\").hosts",
    derive: () => hostCoverageSource("tools-atlas").hosts,
  },
  {
    id: "host-coverage.toolsatlas.outside-census",
    surface: "402board coverage line — tools atlas hosts outside the census",
    module: "host-coverage.ts",
    value: 630,
    population: "distinct tools atlas hostnames not present in the 5,711-host census",
    captureDate: "2026-11-29",
    exclusions: "outside-census is a set difference, not a claim that the host is live or selling",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"tools-atlas\").hostsOutsideCensus",
    derive: () => hostCoverageSource("tools-atlas").hostsOutsideCensus,
  },
  {
    id: "host-coverage.toolsatlas.origins",
    surface: "402board coverage line — tools atlas origins",
    module: "host-coverage.ts",
    value: 1237,
    population: "origins reported by tools atlas on 2026-11-29",
    captureDate: "2026-11-29",
    exclusions: "this is the source's origins unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"tools-atlas\").counts?.find((entry) => entry.unit === \"origins\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("tools-atlas").counts?.find((entry) => entry.unit === "origins")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.toolsatlas.routes",
    surface: "402board coverage line — tools atlas routes",
    module: "host-coverage.ts",
    value: 399638,
    population: "routes reported by tools atlas on 2026-11-29",
    captureDate: "2026-11-29",
    exclusions: "this is the source's routes unit, not a host count and not a seller count; duplicates within the source are not re-counted here",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"tools-atlas\").counts?.find((entry) => entry.unit === \"routes\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("tools-atlas").counts?.find((entry) => entry.unit === "routes")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.cdp.payees",
    surface: "402board coverage line — Coinbase CDP discovery distinct payees",
    module: "host-coverage.ts",
    value: 2924,
    population: "distinct lower-cased payTo addresses in the 2026-12-15 Coinbase CDP discovery capture",
    captureDate: "2026-12-15",
    exclusions: "this is the payees unit, not a host count and not a seller count; a payee can appear on many resources",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").counts?.find((entry) => entry.unit === \"payees\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("cdp").counts?.find((entry) => entry.unit === "payees")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.circle.payees",
    surface: "402board coverage line — Circle discovery distinct payees",
    module: "host-coverage.ts",
    value: 145,
    population: "distinct lower-cased payTo addresses in the 2026-12-15 Circle discovery capture",
    captureDate: "2026-12-15",
    exclusions: "this is the payees unit, not a host count; 86 resources with no accepts are in the no-payee line",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"circle\").counts?.find((entry) => entry.unit === \"payees\")?.value ?? Number.NaN",
    derive: () => hostCoverageSource("circle").counts?.find((entry) => entry.unit === "payees")?.value ?? Number.NaN,
  },
  {
    id: "host-coverage.census-payees",
    surface: "402board coverage line — census supply payee count",
    module: "host-coverage.ts",
    value: 1736,
    population: "distinct lower-cased payees in the 2026-12-13 supply capture beside the 5,711-host census",
    captureDate: "2026-12-13",
    exclusions: "this is a supply-capture payee list, not a host count and not a per-host mapping; 420 of CDP's payees appear in it",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "HOST_COVERAGE_SNAPSHOT.census.payees",
    derive: () => HOST_COVERAGE_SNAPSHOT.census.payees ?? Number.NaN,
  },
  {
    id: "host-census.hosts",
    surface: "402board census host payees — census hostnames",
    module: "host-census.ts",
    value: 5711,
    population: "hostnames in the 2026-12-15 observatory census host list",
    captureDate: "2026-12-15",
    exclusions: "one observatory host cut, not the market size; a host with no CDP or Circle address is still a host row with unknown payees",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.hosts",
    derive: () => HOST_CENSUS.summary.hosts,
  },
  {
    id: "host-census.hosts-with-payee-set",
    surface: "402board census host payees — hostnames carrying a payee set",
    module: "host-census.ts",
    value: 3902,
    population: "census hostnames with at least one lower-cased payTo in the 2026-12-15 CDP/Circle snapshot",
    captureDate: "2026-12-15",
    exclusions: "1,809 census hostnames with no CDP or Circle address are in the unknown line, never counted as zero payees; the observatory payoutAddressShared boolean is not used as a payee set",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.hosts_with_payee_set",
    derive: () => HOST_CENSUS.summary.hosts_with_payee_set,
  },
  {
    id: "host-census.hosts-with-multiple-payees",
    surface: "402board census host payees — hostnames listing more than one payee",
    module: "host-census.ts",
    value: 1019,
    population: "census hostnames whose payee_set has more than one distinct lower-cased payTo",
    captureDate: "2026-12-15",
    exclusions: "hostnames with one or no payee are not in this count; a multi-payee host is not a multi-seller claim",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.hosts_with_multiple_payees",
    derive: () => HOST_CENSUS.summary.hosts_with_multiple_payees,
  },
  {
    id: "host-census.distinct-payees",
    surface: "402board census host payees — distinct payees on census hosts",
    module: "host-census.ts",
    value: 2910,
    population: "distinct lower-cased payTo addresses CDP and Circle publish for the 5,711 census hostnames",
    captureDate: "2026-12-15",
    exclusions: "payees on hosts outside the census are not in this count; a payee is a shared settlement address, not proof of one company",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.distinct_payees",
    derive: () => HOST_CENSUS.summary.distinct_payees,
  },
  {
    id: "host-census.shared-payees",
    surface: "402board census host payees — payees shared across hostnames",
    module: "host-census.ts",
    value: 428,
    population: "distinct lower-cased payees that appear on more than one of the 5,711 census hostnames",
    captureDate: "2026-12-15",
    exclusions: "payees on one hostname are not in this count; a shared payee is a shared settlement address, not proof of one company",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.shared_payees",
    derive: () => HOST_CENSUS.summary.shared_payees,
  },
];

/**
 * Why a count-formatting module is not in the fixture. A reason must say which count is elsewhere in the
 * fixture, or that the module formats something other than a published population count. An empty reason
 * fails the discovery check.
 */
const EXCLUDED: Record<string, string> = {
  "advertised-prices.ts":
    "formats probe-row counts for one diagnostic price capture; the seller count on that page is registered under payee-sweep.ts",
  "category-ranking.ts": "per-row source counts in a ranking table; no market-wide population count is published from it",
  "census-method.ts": "formats medians and asks (measurements), not integer population counts",
  "channel-counts.ts": "arena event-channel attribution, outside the market-count fixture; channel-counts.test.ts is its unit guard",
  "directory.ts": "formats per-listing prices/bytes/payments; it publishes no aggregate population count",
  "market-demand.ts": "per-day demand rows and coverage percentages; no aggregate population count",
  "market-organic.ts": "formats income values in an organic-traffic note, not a count",
  "market-series.ts": "per-day series metrics and concentration shares; the transaction count it feeds is registered under market-chain-split.ts",
  "network-coverage.ts": "formats USD value per chain, not a count of a population",
  "observatory-freshness.ts": "formats day counts in freshness labels, not a market population count",
  "sift-costs.ts": "formats storage/byte limits and percentages for the sift dashboard, not a published market count",
  "soak-mesh.ts": "mesh payment/ETH formatting in the soak visualisation, outside the market-count fixture",
  "supply-totals.ts": "re-exports the network-classification totals; the mainnet count is registered under network-classification.ts",
  "unclaimed-fanout.ts": "input constants for a cost estimate (states/portals), not a measured market count",
  "payee-figures.ts": "publishes no count of its own: each figure is read from the capture named in its own source map (census.generated.json supply.payees — the same value registered as seller-count.distinct-payees — and market-payees.generated.json totals.payees) and carries that capture's population and date; this module is the label plus its provenance, and the captures are the counts",
  "transfers-index.ts": "labels the observatory's transfers7d as a relative index with its unit and range; it formats a label, not a count — the observed transfers are the observatory capture, and the index is what makes them non-comparable to a chain count",
  "board-model.ts": "labels the probed-host population the directory capture already registers under population.ts; the count re-derives from DIRECTORY.verifiedOn bytes rather than introducing a second source",
  "market-repeat-payers.ts": "a cohort split of the payer rows already covered by payee-transfers.wallets and market-payer-concentration (#720); it re-derives repeat vs one-off from the same committed bytes rather than introducing a new published count",
  "unclaimed-hit-rate.ts": "sample counts for a municipal-portal experiment, outside the market-count fixture",
};

/** Every module in this registry is either covered by fixture entries or carries a stated exclusion reason. */
const COUNT_SURFACE_REGISTRY: Record<string, string[] | "excluded"> = {};

function addCovered(module: string): void {
  if (COUNT_SURFACE_REGISTRY[module] !== "excluded") COUNT_SURFACE_REGISTRY[module] = [];
  for (const entry of FIXTURE) {
    if (entry.module !== module) continue;
    const ids = COUNT_SURFACE_REGISTRY[module];
    if (!Array.isArray(ids)) throw new Error(`${module} is registered as excluded but ${entry.id} cites it`);
    ids.push(entry.id);
  }
}
for (const entry of FIXTURE) addCovered(entry.module);
for (const module of Object.keys(EXCLUDED)) {
  if (COUNT_SURFACE_REGISTRY[module] !== undefined) throw new Error(`${module} is both covered and excluded`);
  COUNT_SURFACE_REGISTRY[module] = "excluded";
}

interface Violation {
  id: string;
  surface: string;
  messages: string[];
}

function checkCount(entry: CountFixture): Violation | null {
  const messages: string[] = [];

  let derived: number | undefined;
  try {
    derived = entry.derive();
  } catch (error) {
    messages.push(`derivation threw: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (derived !== undefined) {
    const tolerance = entry.tolerance ?? 0;
    const matches = Number.isFinite(derived) && Math.abs(derived - entry.value) <= tolerance;
    if (!matches) {
      messages.push(`value ${entry.value} does not re-derive: ${entry.derivation} gives ${derived}`);
    }
  }

  if (!entry.population.trim()) {
    messages.push("population is not stated");
  } else if (entry.population.trim().split(/\s+/).length < 2) {
    messages.push(`population "${entry.population}" does not name what the count is over`);
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.captureDate)) {
    messages.push(`capture date "${entry.captureDate}" is not a YYYY-MM-DD date`);
  } else {
    try {
      const artefact = readArtefact(entry.artefact);
      if (!artefact.includes(entry.captureDate)) {
        messages.push(`capture date ${entry.captureDate} does not appear in ${entry.artefact}`);
      }
    } catch (error) {
      messages.push(`artefact unreadable (${entry.artefact}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!entry.exclusions.trim()) {
    messages.push("exclusions are not stated (write `none — …` when there are none)");
  } else if (
    !/^none\b/i.test(entry.exclusions) &&
    !/\bexclud|\bwithheld|\bnot\b|\bnever\b|\bwithout\b|\bcollapse|\bdropped|\bfloor\b|\bother\b/i.test(entry.exclusions)
  ) {
    messages.push(`exclusions "${entry.exclusions}" do not say what is left out or that nothing is`);
  }

  if (messages.length === 0) return null;
  return { id: entry.id, surface: entry.surface, messages };
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const COUNT_FORMATTER = /Intl\.NumberFormat\s*\(\s*["']en-US["']\s*\)|toLocaleString\s*\(\s*["']en-US["']\s*\)/;

/** Directory scan: a lib module that formats en-US counts and is imported by the UI is a count surface. */
function discoverCountSurfaceModules(): string[] {
  const uiText = [...walkFiles(join(REPO_ROOT, "apps/console/src/app")), ...walkFiles(join(REPO_ROOT, "apps/console/src/components"))]
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  return readdirSync(LIB_DIR)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts"))
    .filter((name) => COUNT_FORMATTER.test(readFileSync(join(LIB_DIR, name), "utf8")))
    .filter((name) => uiText.includes(`@/lib/${name.replace(/\.ts$/, "")}`))
    .sort();
}

function discoveryViolations(): Violation[] {
  const violations: Violation[] = [];
  const discovered = discoverCountSurfaceModules();
  const discoveredSet = new Set(discovered);
  const registered = new Set(Object.keys(COUNT_SURFACE_REGISTRY));
  const fixtureIds = new Set(FIXTURE.map((entry) => entry.id));

  for (const module of discovered) {
    if (!registered.has(module)) {
      violations.push({
        id: `discovery.${module}`,
        surface: module,
        messages: ["count-formatting module is imported by the UI but is not registered in COUNT_SURFACE_REGISTRY"],
      });
    }
  }
  for (const module of registered) {
    if (!discoveredSet.has(module) && !FIXTURE.some((entry) => entry.module === module)) {
      violations.push({
        id: `discovery.stale.${module}`,
        surface: module,
        messages: ["registered count surface is no longer a count-formatting UI module; remove the stale registry entry"],
      });
    }
  }
  for (const [module, registration] of Object.entries(COUNT_SURFACE_REGISTRY)) {
    if (registration === "excluded") {
      const reason = EXCLUDED[module] ?? "";
      if (reason.trim().length < 20) {
        violations.push({
          id: `discovery.exclusion.${module}`,
          surface: module,
          messages: ["excluded count surface has no substantive reason"],
        });
      }
      continue;
    }
    if (registration.length === 0) {
      violations.push({
        id: `discovery.empty.${module}`,
        surface: module,
        messages: ["registered as covered but no fixture entry cites this module"],
      });
    }
    for (const id of registration) {
      if (!fixtureIds.has(id)) {
        violations.push({
          id: `discovery.missing.${module}`,
          surface: module,
          messages: [`registry cites ${id}, which is not in the fixture`],
        });
      }
    }
  }

  for (const entry of FIXTURE) {
    const registration = COUNT_SURFACE_REGISTRY[entry.module];
    if (registration === undefined) {
      violations.push({
        id: `discovery.fixture.${entry.module}`,
        surface: entry.module,
        messages: [`fixture entry ${entry.id} cites an unregistered module`],
      });
    } else if (registration === "excluded") {
      violations.push({
        id: `discovery.fixture.${entry.module}`,
        surface: entry.module,
        messages: [`fixture entry ${entry.id} cites a module registered as excluded`],
      });
    }
  }

  const duplicateIds = FIXTURE.map((entry) => entry.id).filter((id, index, all) => all.indexOf(id) !== index);
  for (const id of new Set(duplicateIds)) {
    violations.push({ id: `discovery.duplicate.${id}`, surface: id, messages: ["duplicate fixture id"] });
  }

  return violations;
}

describe("#977 one hostile reader covers every published count", () => {
  it("re-derives every fixture value and states population, capture date and exclusions — reporting every violation at once", () => {
    const violations: Violation[] = [];
    for (const entry of FIXTURE) {
      const violation = checkCount(entry);
      if (violation) violations.push(violation);
    }
    violations.push(...discoveryViolations());

    if (violations.length > 0) {
      const lines = violations.flatMap((violation) => [
        `  ✗ ${violation.id} — ${violation.surface}`,
        ...violation.messages.map((message) => `      ${message}`),
      ]);
      throw new Error(
        `hostile reader found ${violations.length} violation(s) across ${FIXTURE.length} published count(s):\n` +
          lines.join("\n"),
      );
    }

    // A sanity check that the fixture actually walked the counts; a silently empty fixture would pass above.
    expect(FIXTURE.length).toBeGreaterThanOrEqual(20);
  });
});
