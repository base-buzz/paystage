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
import { PROVIDER_PAYOUTS } from "@/lib/market-provider-payouts";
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
import { MARKET_POPULATION } from "@/lib/market-population";
import { DEAD_PATH_PROBE } from "@/lib/dead-path-probe";
import { MARKET_LIVENESS } from "@/lib/market-liveness";
import { PAYEE_MARKET } from "@/lib/market-payees";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
import { PAYEE_SPLIT } from "@/lib/market-payee-split";
import { readX402Share, knownAddressSet } from "@/lib/x402-share";
import { DIRECTORY } from "@/lib/directory";
import X402_SHARE_JSON from "@/lib/x402-share.generated.json";
import CENSUS from "@/lib/census.generated.json";
import WATCHLIST_JSON from "@/lib/payto-watchlist.generated.json";
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import MARKET_CONCENTRATION_JSON from "@/lib/market-concentration.generated.json";
import X402STATS_CONCENTRATION_JSON from "@/lib/x402stats-concentration.generated.json";
import { DISCOVERY_INDEX } from "@/lib/discovery-index";
import { HOST_CENSUS } from "@/lib/host-census";
import { CENSUS_FUNNEL } from "@/lib/census-funnel";
import { OUTAGE_THEMONEXUS, outageSummary } from "@/lib/outage-class";
import { MPP_OFFER } from "@/lib/mpp-offer";
import { LARGE_VALUE_INCOME } from "@/lib/income-large-value";
import { deriveMarketFigures, LATEST } from "@/lib/market-chain-split";
import { PRICE_TIERS, PROVIDER_PAYEE_GROUPS, PROVIDER_RESOURCES } from "@/lib/provider-resources";
import { PUBLISHED_ROUTES, censusEndpointCountFor } from "@/lib/published-routes";
import { PROVIDER_VISITS } from "@/lib/priced-hosts";
import { ROUTE_LEADERBOARD } from "@/lib/route-leaderboard";
import { UNVISITED_PROBE } from "@/lib/unvisited-probe";
import { PAYER_CONCENTRATION } from "@/lib/market-payer-concentration";
import { splitListingTotals } from "@/lib/network-classification";
import { PAYEE_MAP_COVERAGE } from "@/lib/payee-coverage";
import { latestShape, thresholdCount } from "@/lib/market-shape";
import { DEMAND_GAPS } from "@/lib/demand-gaps";
import MARKET_COUNTS_RECORD from "@/lib/market-counts.record.json";
import { FLEET_SELLERS } from "@/lib/fleet-sellers";
import { HOST_LIVENESS } from "@/lib/host-liveness";
import { BUYER_CLASS } from "@/lib/buyer-class";
import { NON_FLEET_BUYERS } from "@/lib/market-non-fleet-buyers";
import { PAYEE_COHORTS } from "@/lib/payee-cohorts";
import { FLEET_ENDPOINT_EXPANSION } from "@/lib/fleet-endpoint-expansion";
import { SHARED_PAYEE_ATTRIBUTION } from "@/lib/shared-payee-attribution";
import { OPERATOR_FLEETS, OPERATOR_LABELS } from "@/lib/operator-labels";
import { OPERATOR_PAYEE_VIEW, halowerkRow } from "@/lib/operator-payee-view";
import { X402_LIST } from "@/lib/x402-list";
import { FOUNDATION_COUNTS } from "@/lib/foundation-members";
import { PAYER_CADENCE } from "@/lib/payer-cadence";
import { FLEET_PAYER_IDENTITY } from "@/lib/fleet-payer-identity";
import { PAYEE_SPLIT as HOST_PAYEE_SPLIT } from "@/lib/payee-split";
import { BOARD_CATEGORIES, STOCK_EQUITY_RWA } from "@/lib/board-categories";
import { SOLANA_LEG } from "@/lib/market-solana-leg";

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
  withTransfer: number;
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
const marketConcentration = MARKET_CONCENTRATION_JSON as unknown as {
  at: string;
  providers: number;
  top10Share: number;
};
const x402statsConcentration = X402STATS_CONCENTRATION_JSON as unknown as {
  readOn: string;
  reported: { sellers: number };
  organic: { sellers: number };
  weekly: { organicSellers: number }[];
};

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
    if (app.status !== "measured" || app.payers6h === null) continue;
    for (const address of Object.keys(app.payers6h)) payers.add(address.toLowerCase());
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
  /* #1033 — the /lab supply figures now arrive as PopulationFigures; the fixtures are the census supply block they wrap. */
  {
    id: "lab.supply-resources",
    surface: "/lab — supply census, resources listed",
    module: "population-figure.ts",
    value: 20088,
    population: "resources listed in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "unreadable catalogue pages are not counted; a resource is a listed item, not a seller",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.resources",
    derive: () => CENSUS.supply.resources,
  },
  {
    id: "lab.supply-accepts",
    surface: "/lab — supply census, accepts listed",
    module: "population-figure.ts",
    value: 29085,
    population: "accepts items in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "a payee listing several accepts is counted once per accept, not once per payee",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.accepts",
    derive: () => CENSUS.supply.accepts,
  },
  {
    id: "lab.supply-hostnames",
    surface: "/lab — supply census, distinct hostnames",
    module: "population-figure.ts",
    value: 2101,
    population: "distinct resource hostnames with at least one accept in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "hosts with no readable accept are not counted; a host is not a seller",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.hosts",
    derive: () => CENSUS.supply.hosts,
  },
  {
    id: "lab.listing-all",
    surface: "/lab — listing totals, all networks",
    module: "population-figure.ts",
    value: 29085,
    population: "accepts across every network in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "nothing is excluded from the all-networks total; the 3 testnet and 66 unclassified accepts are also shown split out beside it",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.listingTotals.all",
    derive: () => CENSUS.supply.listingTotals.all,
  },
  {
    id: "lab.listing-mainnet",
    surface: "/lab — listing totals, mainnet accepts",
    module: "population-figure.ts",
    value: 29016,
    population: "accepts on networks classified mainnet in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "the 3 testnet and 66 unclassified accepts are excluded",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.listingTotals.mainnet",
    derive: () => CENSUS.supply.listingTotals.mainnet,
  },
  {
    id: "lab.listing-testnet",
    surface: "/lab — listing totals, testnet accepts",
    module: "population-figure.ts",
    value: 3,
    population: "accepts on networks classified testnet in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "not the published mainnet figure",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.listingTotals.testnet",
    derive: () => CENSUS.supply.listingTotals.testnet,
  },
  {
    id: "lab.listing-unclassified",
    surface: "/lab — listing totals, unclassified accepts",
    module: "population-figure.ts",
    value: 66,
    population: "accepts on networks with no classification in the 2026-12-05 catalogue snapshot",
    captureDate: "2026-12-05",
    exclusions: "an unclassified network is not counted as mainnet",
    artefact: "apps/console/src/lib/census.generated.json",
    derivation: "CENSUS.supply.listingTotals.unclassified",
    derive: () => CENSUS.supply.listingTotals.unclassified,
  },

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
    value: 3934,
    population: "hosts in the observatory's own capture whose 7-day transfer count is positive",
    captureDate: "2026-12-06",
    exclusions: "1,179 hosts in the same capture had no transfer in the window; host listings are not sellers",
    artefact: "apps/console/src/lib/market-observatory.generated.json",
    // #746: the tab label reads the observatory capture, never the listings copy's hand-carried counts.settled.
    derivation: "marketTabLabel() reads SNAPSHOT.withTransfer",
    derive: () => observatory.withTransfer,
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
    id: "population.operators",
    surface: "market population, counted three ways — operators",
    module: "population.ts",
    value: 4276,
    population:
      "distinct operators under the shipped rule: 2,289 platform hosts over 9 multi-tenant roots plus 1,987 non-platform operators, over 5,705 hostnames",
    captureDate: "2026-11-30",
    exclusions:
      "the count overcounts a team with several platform deployments (2,289 platform hosts each count as an operator), and six two-label public suffixes (com.br 17, co.uk 9, com.au 5, co.za 2, com.tr 1, com.mx 1) mis-group 35 hosts on 29 three-label domains — 0.14% of 4,276; the 1,996 two-label collapse is not this rule",
    artefact: "apps/console/src/lib/listings.generated.json",
    derivation: "population().operators",
    derive: () => population().operators,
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
  // #1136: the three market denominators and the two no-address counts, from the 2026-12-06 sweep.
  {
    id: "market-population.probed",
    surface: "402board method page and admin Market tab — probed hosts",
    module: "market-population.ts",
    value: 5113,
    population: "hosts the 2026-12-06 host sweep called, whether or not they answered",
    captureDate: "2026-12-06",
    exclusions: "none — every called host stays in the probed denominator; it is a probe population, not a seller count",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.probed",
    derive: () => MARKET_POPULATION.probed,
  },
  {
    id: "market-population.answered402",
    surface: "402board method page and admin Market tab — answered 402 hosts",
    module: "market-population.ts",
    value: 4250,
    population: "hosts in the 2026-12-06 sweep that answered HTTP 402 with an x402 challenge",
    captureDate: "2026-12-06",
    exclusions: "863 probed hosts that never returned a 402 are outside this denominator",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.answered402",
    derive: () => MARKET_POPULATION.answered402,
  },
  {
    id: "market-population.withPayee",
    surface: "402board method page and admin Market tab — 402 hosts with a decoded payTo",
    module: "market-population.ts",
    value: 4122,
    population: "402-answering hosts in the 2026-12-06 sweep whose challenge decoded any payTo",
    captureDate: "2026-12-06",
    exclusions: "none excluded from this count — it includes the two zero-address hosts; 128 answered 402 with a null payTo",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.withPayee",
    derive: () => MARKET_POPULATION.withPayee,
  },
  {
    id: "market-population.realPayee",
    surface: "402board method page and admin Market tab — real (non-zero) payee hosts",
    module: "market-population.ts",
    value: 4120,
    population: "402-answering hosts in the 2026-12-06 sweep whose challenge decoded a non-zero payTo",
    captureDate: "2026-12-06",
    exclusions: "the two zero-address hosts (api.cleave.fi, witan.markets) are excluded; 128 answered 402 with a null payTo",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.realPayee",
    derive: () => MARKET_POPULATION.realPayee,
  },
  {
    id: "market-population.never402",
    surface: "402board method page and admin Market tab — hosts that never returned a 402",
    module: "market-population.ts",
    value: 863,
    population: "hosts in the 2026-12-06 sweep that never answered HTTP 402",
    captureDate: "2026-12-06",
    exclusions: "none — all 863 have a null payTo; they are outside the answered-402 and real-payee denominators",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.never402",
    derive: () => MARKET_POPULATION.never402,
  },
  {
    id: "market-population.null402",
    surface: "402board method page and admin Market tab — 402 hosts with a null payTo",
    module: "market-population.ts",
    value: 128,
    population: "hosts in the 2026-12-06 sweep that answered 402 without a decoded payTo",
    captureDate: "2026-12-06",
    exclusions: "the two zero-address hosts are not here — they decoded a payTo; this count is null payTo only",
    artefact: "apps/console/src/lib/market-population.generated.json",
    derivation: "MARKET_POPULATION.null402",
    derive: () => MARKET_POPULATION.null402,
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
    id: "census-funnel.hosts",
    surface: "402board /sellers census funnel — census hosts",
    module: "census-funnel.ts",
    value: 6594,
    population: "hostnames in the 2026-12-15 observatory census host list (counted by the ops funnel derivation)",
    captureDate: "2026-12-15",
    exclusions: "a host with no lastCheck is unchecked, not dead; a census host is not a seller",
    artefact: "apps/console/src/lib/census-funnel.generated.json",
    derivation: "CENSUS_FUNNEL.counts.hosts",
    derive: () => CENSUS_FUNNEL.counts.hosts,
  },
  {
    id: "census-funnel.unchecked",
    surface: "402board /sellers census funnel — hosts with no lastCheck",
    module: "census-funnel.ts",
    value: 1529,
    population: "census hostnames with no lastCheck at all in the 2026-12-15 census",
    captureDate: "2026-12-15",
    exclusions: "never probed or dropped from the probe is unknown, not dead; they are not counted as sellers or as failures",
    artefact: "apps/console/src/lib/census-funnel.generated.json",
    derivation: "CENSUS_FUNNEL.unchecked.count",
    derive: () => CENSUS_FUNNEL.unchecked.count,
  },
  {
    id: "census-funnel.seller-count",
    surface: "402board /sellers census funnel — seller count (price + 402 + payee)",
    module: "census-funnel.ts",
    value: 4022,
    population: "census hostnames with a price, a 402 in the newest probe, and a payee in the 2026-12-14 sweep join",
    captureDate: "2026-12-18",
    exclusions: "the 6,594 census hosts are not sellers; the 4,790 hosts answering 402 are not sellers; 51 of the 4,073 with a payee lack a price or a 402",
    artefact: "apps/console/src/lib/census-funnel.generated.json",
    derivation: "CENSUS_FUNNEL.seller.count",
    derive: () => CENSUS_FUNNEL.seller.count,
  },
  {
    id: "mpp-offer.services",
    surface: "402board MPP offer class — services in the 2026-12-18 directory read",
    module: "mpp-offer.ts",
    value: 143,
    population: "services in https://mpp.dev/api/services fetched 2026-12-18",
    captureDate: "2026-12-18",
    exclusions: "a service is not a seller; the class is what the service answered to an unauthenticated call",
    artefact: "apps/console/src/lib/mpp-offer.generated.json",
    derivation: "MPP_OFFER.total",
    derive: () => MPP_OFFER.total,
  },
  {
    id: "mpp-offer.mpp-only",
    surface: "402board MPP offer class — MPP-only services",
    module: "mpp-offer.ts",
    value: 54,
    population: "services answering 402 with WWW-Authenticate: Payment and no x402 challenge in the 2026-12-18 probe",
    captureDate: "2026-12-18",
    exclusions: "MPP-only is a class, not a payee count; the 8 MPP-only hosts absent from the census are counted separately",
    artefact: "apps/console/src/lib/mpp-offer.generated.json",
    derivation: "MPP_OFFER.classes['mpp-only']",
    derive: () => MPP_OFFER.classes["mpp-only"],
  },
  {
    id: "mpp-offer.census-missed",
    surface: "402board MPP offer class — MPP-only hosts absent from the x402 census",
    module: "mpp-offer.ts",
    value: 8,
    population: "MPP-only hosts whose domain is absent from the x402 census (2026-12-18 read)",
    captureDate: "2026-12-18",
    exclusions: "absent from the census is not absent from the market; the class is from the probe",
    artefact: "apps/console/src/lib/mpp-offer.generated.json",
    derivation: "MPP_OFFER.census.missed",
    derive: () => MPP_OFFER.census.missed.length,
  },
  {
    id: "outage-class.hosts",
    surface: "402board liveness — themonexus.com outage hosts",
    module: "outage-class.ts",
    value: 6,
    population: "themonexus.com hostnames in the 2026-12-18 outage capture (R1627)",
    captureDate: "2026-12-18",
    exclusions: "an outage is not dead; the class is from the paid-route probe while root and discovery serve",
    artefact: "data/host-liveness/outage-themonexus-2026-12-18.json",
    derivation: "outageSummary(OUTAGE_THEMONEXUS).hosts",
    derive: () => outageSummary().hosts,
  },
  {
    id: "outage-class.outage",
    surface: "402board liveness — hosts classed outage",
    module: "outage-class.ts",
    value: 6,
    population: "hosts whose paid routes answer 5xx while root and discovery serve (2026-12-18 capture)",
    captureDate: "2026-12-18",
    exclusions: "hosts classed dead are not outage; the six share one origin 187.77.71.153 and one payee",
    artefact: "data/host-liveness/outage-themonexus-2026-12-18.json",
    derivation: "outageSummary(OUTAGE_THEMONEXUS).outage",
    derive: () => outageSummary().outage,
  },
  {
    id: "income-large-value.excluded",
    surface: "402board market — the largeValueAddress provider excluded from the counted total",
    module: "income-large-value.ts",
    value: 391433,
    population: "developers.ethos.network 7-day USDC inflows on the 2026-12-20 market-series line (largeValueAddress: true) — the whole +66% day",
    captureDate: "2026-12-20",
    exclusions: "excluded from income7dCounted by the largeValueAddress-exclusion rule; the observatory says it is a treasury, exchange or trading address, not API sales",
    artefact: "apps/console/src/lib/income-large-value.json",
    derivation: "LARGE_VALUE_INCOME.largeValueExcludedUsd",
    derive: () => LARGE_VALUE_INCOME.largeValueExcludedUsd,
  },
  {
    id: "income-large-value.counted",
    surface: "402board market — the counted total without the largeValueAddress provider",
    module: "income-large-value.ts",
    value: 606583,
    population: "providers' 7-day USDC inflows excluding the largeValueAddress provider, 2026-12-20 market-series line",
    captureDate: "2026-12-20",
    exclusions: "excludes the largeValueAddress provider developers.ethos.network ($391,433 on 2026-12-20, left out of the counted total); the 998,016 total with it includes that address",
    artefact: "apps/console/src/lib/income-large-value.json",
    derivation: "LARGE_VALUE_INCOME.income7dCounted",
    derive: () => LARGE_VALUE_INCOME.income7dCounted,
  },
  {
    id: "market-provider-payouts.shared-hosts",
    surface: "402board market — hosts with a shared payout address set",
    module: "market-provider-payouts.ts",
    value: 2,
    population: "hosts whose provider-report payoutAddresses set overlaps another host's, in the 2026-12-20 capture (bitrefill and moonbeam share 0x480cd4…, 5yASL… and 03c913…)",
    captureDate: "2026-12-20",
    exclusions: "derived from the payout set, not the single payTo; the upstream flag said one host only (upstreamTrueHosts 1, mismatchCount 1)",
    artefact: "apps/console/src/lib/provider-payouts.generated.json",
    derivation: "PROVIDER_PAYOUTS.payoutAddressShared.derivedHosts",
    derive: () => PROVIDER_PAYOUTS.payoutAddressShared.derivedHosts,
  },
  {
    id: "market-provider-payouts.deduped-income",
    surface: "402board market — shared-payee income counted once",
    module: "market-provider-payouts.ts",
    value: 146430.98,
    population: "7-day income of the one shared payout group (bitrefill + moonbeam) counted once, 2026-12-20 capture",
    captureDate: "2026-12-20",
    exclusions: "excludes the duplicate $146,430.61 from the $292,861.59 raw host sum (the same transfer set counted twice, left out once); shared payees are counted once by payout set",
    artefact: "apps/console/src/lib/provider-payouts.generated.json",
    derivation: "PROVIDER_PAYOUTS.incomeTotals.dedupedIncomeUsd",
    derive: () => PROVIDER_PAYOUTS.incomeTotals.dedupedIncomeUsd,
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
  {
    id: "host-census.hosts-without-payee-set",
    surface: "402board census host payees — hostnames with no payee address in either index",
    module: "host-census.ts",
    value: 1809,
    population: "census hostnames with no CDP or Circle payTo address",
    captureDate: "2026-12-15",
    exclusions: "this is unknown, not zero payees; the observatory payoutAddressShared boolean does not supply an address",
    artefact: "apps/console/src/lib/host-census.generated.json",
    derivation: "HOST_CENSUS.summary.hosts_without_payee_set",
    derive: () => HOST_CENSUS.summary.hosts_without_payee_set,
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
    id: "published-routes.x402helper-routes",
    surface: "market host row — x402helper.xyz routes published",
    module: "published-routes.ts",
    value: 11500,
    population: "path entries counted in the first 62.5 MB of x402helper.xyz's own OpenAPI document",
    captureDate: "2026-12-15",
    exclusions:
      "floor — the read stops at the 62.5 MB byte budget of a 172 MB spec, so only complete entries in that slice are counted; the full Content-Length is shown beside it",
    artefact: "apps/console/src/lib/published-routes.generated.json",
    derivation: "routesPublished for x402helper.xyz in the committed published-routes snapshot",
    derive: () => PUBLISHED_ROUTES.hosts.find((record) => record.host === "x402helper.xyz")?.routesPublished ?? Number.NaN,
  },
  {
    id: "published-routes.x402helper-endpoints",
    surface: "market host row — x402helper.xyz endpoints probed (census)",
    module: "published-routes.ts",
    value: 4,
    population: "endpoint count the x402 Observatory records for x402helper.xyz in its provider detail",
    captureDate: "2026-12-04",
    exclusions: "none — this is the observatory's recorded probe count for the host, not the host's full published list",
    artefact: "apps/console/src/lib/provider-resources.generated.json",
    derivation: "censusEndpointCountFor('x402helper.xyz') from the committed provider record",
    derive: () => censusEndpointCountFor("x402helper.xyz") ?? Number.NaN,
  },
  {
    id: "payee-sweep.distinct-payees",
    surface: "price-index seller count (distinct payees, not hosts)",
    module: "payee-sweep.ts",
    value: 2936,
    population: "distinct non-zero payTo addresses across the 4,723 priced hosts swept",
    captureDate: "2026-12-06",
    exclusions: "576 swept hosts with no readable payTo are in the no-address line, never in this count; hosts are not sellers",
    artefact: "apps/console/src/lib/payee-sweep.generated.json",
    derivation: "one pass over rows[], lower-cased non-zero payees",
    derive: () => derivePayeeSweep(PAYEE_SWEEP.rows).distinctPayees,
  },
  {
    id: "payee-sweep.no-address",
    surface: "price-index — no-address line",
    module: "payee-sweep.ts",
    value: 576,
    population: "swept hosts that carried no readable payTo",
    captureDate: "2026-12-06",
    exclusions: "none — every host without a readable address is counted here, and none is counted as a seller",
    artefact: "apps/console/src/lib/payee-sweep.generated.json",
    derivation: "rows[] minus rows with a non-zero payee",
    derive: () => derivePayeeSweep(PAYEE_SWEEP.rows).noAddress,
  },
  {
    id: "dead-path-probe.dead",
    surface: "method — the 404 class dead count",
    module: "dead-path-probe.ts",
    value: DEAD_PATH_PROBE.summary.dead,
    population: "the 370 hosts recorded as HTTP 404 in the 2026-12-06 host sweep, re-probed with GET, POST with an empty JSON body and redirects followed",
    captureDate: "2026-12-15",
    exclusions: "payable 402s, 405 alive-method-mismatch rows and other classes are not dead; the dead count is a floor because a bodiless POST still reads 404 on a body-requiring endpoint",
    artefact: "apps/console/src/lib/dead-path-probe.generated.json",
    derivation: "rows where statusClass === 'dead'",
    derive: () => DEAD_PATH_PROBE.rows.filter((row) => row.statusClass === "dead").length,
  },
  {
    id: "dead-path-probe.payable",
    surface: "method — the 404 class recovered payable count",
    module: "dead-path-probe.ts",
    value: DEAD_PATH_PROBE.summary.payable,
    population: "the 370 hosts recorded as HTTP 404 in the 2026-12-06 host sweep that answered 402 to GET or to POST with an empty JSON body",
    captureDate: "2026-12-15",
    exclusions: "405 alive-method-mismatch rows, dead 404s and other failures are not payable; a payable challenge without a payee in the body is still not addressable from the body",
    artefact: "apps/console/src/lib/dead-path-probe.generated.json",
    derivation: "rows where statusClass === 'payable'",
    derive: () => DEAD_PATH_PROBE.rows.filter((row) => row.statusClass === "payable").length,
  },
  {
    id: "dead-path-probe.alive-method-mismatch",
    surface: "method — the 404 class 405 alive-method-mismatch count",
    module: "dead-path-probe.ts",
    value: DEAD_PATH_PROBE.summary.aliveMethodMismatch,
    population: "the 370 hosts recorded as HTTP 404 in the 2026-12-06 host sweep that answered 405 to GET or POST",
    captureDate: "2026-12-15",
    exclusions: "a 405 is alive, wrong method, never dead; it is excluded from the dead count",
    artefact: "apps/console/src/lib/dead-path-probe.generated.json",
    derivation: "rows where statusClass === 'alive-method-mismatch'",
    derive: () => DEAD_PATH_PROBE.rows.filter((row) => row.statusClass === "alive-method-mismatch").length,
  },
  {
    id: "dead-path-probe.other",
    surface: "method — the 404 class other count",
    module: "dead-path-probe.ts",
    value: DEAD_PATH_PROBE.summary.other,
    population: "the 370 hosts recorded as HTTP 404 in the 2026-12-06 host sweep that ended in an auth wall, server error or no connection",
    captureDate: "2026-12-15",
    exclusions: "not dead, payable or alive-method-mismatch; kept as their own class rather than folded into dead",
    artefact: "apps/console/src/lib/dead-path-probe.generated.json",
    derivation: "rows where statusClass === 'other'",
    derive: () => DEAD_PATH_PROBE.rows.filter((row) => row.statusClass === "other").length,
  },
  {
    id: "market-liveness.path-live",
    surface: "market liveness — hosts answering at a listed path",
    module: "market-liveness.ts",
    value: 4569,
    population: "hosts in the 2026-12-13 capture whose listed-path probe answered (live === true)",
    captureDate: "2026-12-13",
    exclusions: "none — the 1,066 not-live hosts are counted separately and queued for a dated path re-check",
    artefact: "apps/console/src/lib/market-liveness.generated.json",
    derivation: "MARKET_LIVENESS.pathProbe.live",
    derive: () => MARKET_LIVENESS.pathProbe.live,
  },
  {
    id: "market-liveness.path-not-live",
    surface: "market liveness — hosts not live at their listed path",
    module: "market-liveness.ts",
    value: 1066,
    population: "hosts in the 2026-12-13 capture whose listed-path probe did not answer (live !== true)",
    captureDate: "2026-12-13",
    exclusions: "480 have no check date yet and are still queued for a dated path re-check; not replaced by a root probe",
    artefact: "apps/console/src/lib/market-liveness.generated.json",
    derivation: "MARKET_LIVENESS.pathProbe.notLive",
    derive: () => MARKET_LIVENESS.pathProbe.notLive,
  },
  {
    id: "market-liveness.root-dead",
    surface: "market liveness — root-sweep dead count",
    module: "market-liveness.ts",
    value: 945,
    population: "hosts in the 2026-12-13 capture whose host root failed in the 2026-12-16 root sweep",
    captureDate: "2026-12-16",
    exclusions: "a root probe, not the path-probe liveness; never replaces the listed-path state",
    artefact: "apps/console/src/lib/market-liveness.generated.json",
    derivation: "MARKET_LIVENESS.rootSweep.rootDead",
    derive: () => MARKET_LIVENESS.rootSweep.rootDead,
  },
  {
    id: "market-liveness.live-but-root-dead",
    surface: "market liveness — live at listed path, dead at root",
    module: "market-liveness.ts",
    value: 578,
    population: "hosts live at their listed path in the 2026-12-13 capture whose root failed on 2026-12-16",
    captureDate: "2026-12-16",
    exclusions: "these hosts stay live because liveness is the listed-path probe, not the root probe",
    artefact: "apps/console/src/lib/market-liveness.generated.json",
    derivation: "MARKET_LIVENESS.crossTab.liveButRootDead",
    derive: () => MARKET_LIVENESS.crossTab.liveButRootDead,
  },
  {
    id: "market-liveness.not-live-but-root-alive",
    surface: "market liveness — not live at listed path, root answers 200",
    module: "market-liveness.ts",
    value: 699,
    population: "hosts not live at their listed path in the 2026-12-13 capture whose root answered 200 on 2026-12-16",
    captureDate: "2026-12-16",
    exclusions: "a root 200 does not make them live; they remain queued for a dated path re-check",
    artefact: "apps/console/src/lib/market-liveness.generated.json",
    derivation: "MARKET_LIVENESS.crossTab.notLiveButRootAlive",
    derive: () => MARKET_LIVENESS.crossTab.notLiveButRootAlive,
  },
  {
    id: "market-payees.totals.payees",
    surface: "market payees — payee totals",
    module: "market-payees.ts",
    value: 2397,
    population: "distinct payees with measured volume and a primary payTo",
    captureDate: "2026-12-05",
    exclusions: "554 hosts with volume and no primary address are in the no-address block and not in this total",
    artefact: "apps/console/src/lib/market-payees.generated.json",
    derivation: "number of rows in the committed payees[] table",
    derive: () => PAYEE_MARKET.payees.length,
  },
  {
    id: "payee-clusters.sellers",
    surface: "market payees — income by payee cluster",
    module: "payee-clusters.ts",
    value: 2813,
    population: "seller clusters (connected components of co-occurring payees) over the 4,752 hosts with a receivable payee in the 2026-12-20 host sweep joined to the 2026-12-20 observatory capture",
    captureDate: "2026-12-20",
    exclusions: "3 hosts naming a non-receivable address (the zero address or the burn sentinel) are excluded whole, and 1,326 hosts with no payable address are not clusters",
    artefact: "apps/console/src/lib/payee-clusters.generated.json",
    derivation: "population.clusters recorded by the derivation and re-derived by its own guard",
    derive: () => PAYEE_CLUSTERS.population.clusters,
  },
  {
    id: "market-payee-split.outside-paid",
    surface: "market payees — outside-cohort Base-EVM payees with a Base-USDC receipt",
    module: "market-payee-split.ts",
    value: 1251,
    population:
      "the 1,932 Base-EVM payees outside the 275-payee shipping cohort (sweep 2026-12-14 joined to the 2026-12-16 volume capture)",
    captureDate: "2026-12-16",
    exclusions:
      "the 275 shipping-cohort payees are outside this split; the 7-day field is Base-USDC scoped, so an other-chain receipt is not counted as paid here",
    artefact: "apps/console/src/lib/market-payee-split.generated.json",
    derivation: "population.outsidePaid",
    derive: () => PAYEE_SPLIT.population.outsidePaid,
  },
  {
    id: "market-payee-split.outside-unpaid",
    surface: "market payees — outside-cohort Base-EVM payees with no Base-USDC receipt in the 7-day field",
    module: "market-payee-split.ts",
    value: 681,
    population:
      "the 1,932 Base-EVM payees outside the 275-payee shipping cohort (sweep 2026-12-14 joined to the 2026-12-16 volume capture)",
    captureDate: "2026-12-16",
    exclusions:
      "Ethereum, eip155:5042, eip155:4663 and Solana were not read; the zero field is a Base-USDC receipt statement, not an all-chain zero",
    artefact: "apps/console/src/lib/market-payee-split.generated.json",
    derivation: "population.outsideUnpaid",
    derive: () => PAYEE_SPLIT.population.outsideUnpaid,
  },
  {
    id: "market-payee-split.non-base-evm-exposure",
    surface: "market payees — unpaid-tail payees advertising any non-Base EVM chain",
    module: "market-payee-split.ts",
    value: 37,
    population: "the 681 outside-cohort Base-EVM payees with no Base-USDC receipt in the observatory's 7-day field",
    captureDate: "2026-12-16",
    exclusions: "advertised networks are what each host lists, not a filter for the other-chain read (three of four receipts advertise Base only)",
    artefact: "apps/console/src/lib/market-payee-split.generated.json",
    derivation: "exposure.advertiseAnyNonBaseEvm",
    derive: () => PAYEE_SPLIT.exposure.advertiseAnyNonBaseEvm,
  },
  {
    id: "market-payee-split.other-chain-receipts",
    surface: "market payees — unpaid-tail payees with a USDC receipt on Arbitrum, Polygon or Optimism",
    module: "market-payee-split.ts",
    value: 4,
    population: "the 681 outside-cohort Base-EVM payees with no Base-USDC receipt in the observatory's 7-day field",
    captureDate: "2026-12-16",
    exclusions:
      "Ethereum, eip155:5042, eip155:4663 and Solana were not read; only api.blackforge.so's two EIP-3009 transfers match a listed price, the other three are address inflows",
    artefact: "apps/console/src/lib/market-payee-split.generated.json",
    derivation: "otherChainRead.payeesWithReceipt",
    derive: () => PAYEE_SPLIT.otherChainRead.payeesWithReceipt,
  },
  {
    id: "x402-share.known-payees",
    surface: "x402 share — known-address coverage",
    module: "x402-share.ts",
    value: 826,
    population: "known x402 payTo addresses on the committed watchlist plus the verified 402board directory",
    captureDate: "2026-12-15",
    exclusions: "none in the count; the map is a floor on the true x402 population, and that caveat is stated on the share",
    artefact: "apps/console/src/lib/x402-share.generated.json",
    derivation: "union of knownAddressSet(watchlist) and the directory's payTo addresses",
    derive: () =>
      new Set([
        ...knownAddressSet(watchlist),
        ...DIRECTORY.rows.map((row) => row.payTo.trim().toLowerCase()).filter(Boolean),
      ]).size,
  },
  {
    id: "x402-share.share-by-count",
    surface: "x402 share — count share for window A",
    module: "x402-share.ts",
    value: 0.10387830615321365,
    population: "all USDC transfers in window A (2026-12-15 07:00–08:00Z): 153,237 transfers to 22,392 distinct recipients",
    captureDate: "2026-12-15",
    exclusions:
      "the 826-address map is a floor — transfers to unlisted x402 sellers are counted as other, and a known payTo can also receive non-x402 USDC",
    artefact: "apps/console/src/lib/x402-share.generated.json",
    derivation: "window.known.count ÷ window.total.count",
    derive: () => shareWindow.known.count / shareWindow.total.count,
    tolerance: 1e-15,
  },
  {
    id: "x402-share.top-seller-share",
    surface: "x402 share — top-seller concentration for window A",
    module: "x402-share.ts",
    value: 0.8354064580977509,
    population: "15,918 known x402 transfers in window A (2026-12-15 07:00–08:00Z); the largest single known payTo is 13,298 of them",
    captureDate: "2026-12-15",
    exclusions: "none among known transfers; this is the largest single payTo's share of the x402 side, not of all Base transfers",
    artefact: "apps/console/src/lib/x402-share.generated.json",
    derivation: "concentration.topSeller.count ÷ known.count",
    derive: () => (shareWindow.concentration.topSeller?.count ?? Number.NaN) / shareWindow.known.count,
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
    id: "market-shape.sellers",
    surface: "market shape curve — seller population",
    module: "market-shape.ts",
    value: 5800,
    population: "host listings in the observatory's 2026-12-16 capture with the named outlier api.cleave.fi excluded",
    captureDate: "2026-12-16",
    exclusions:
      "api.cleave.fi is excluded from the count and the population as the named outlier; one row per provider host listing, not distinct payout addresses",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "latestShape().population.sellers",
    derive: () => latestShape()!.population.sellers,
  },
  {
    id: "market-shape.above-0.14",
    surface: "market shape curve — sellers clearing $0.14 per week",
    module: "market-shape.ts",
    value: 2462,
    population: "host listings earning at or above $0.14 per 7-day window in the 2026-12-16 capture, outlier excluded",
    captureDate: "2026-12-16",
    exclusions:
      "the named outlier api.cleave.fi is excluded from both the count and the population; host listings are not distinct payees",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "thresholdCount(latestShape(), 0.14)",
    derive: () => thresholdCount(latestShape()!, 0.14),
  },
  {
    id: "market-shape.above-1",
    surface: "market shape curve — sellers clearing $1 per week",
    module: "market-shape.ts",
    value: 1487,
    population: "host listings earning at or above $1 per 7-day window in the 2026-12-16 capture, outlier excluded",
    captureDate: "2026-12-16",
    exclusions:
      "the named outlier api.cleave.fi is excluded from both the count and the population; host listings are not distinct payees",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "thresholdCount(latestShape(), 1)",
    derive: () => thresholdCount(latestShape()!, 1),
  },
  {
    id: "market-shape.above-10",
    surface: "market shape curve — sellers clearing $10 per week",
    module: "market-shape.ts",
    value: 704,
    population: "host listings earning at or above $10 per 7-day window in the 2026-12-16 capture, outlier excluded",
    captureDate: "2026-12-16",
    exclusions:
      "the named outlier api.cleave.fi is excluded from both the count and the population; host listings are not distinct payees",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "thresholdCount(latestShape(), 10)",
    derive: () => thresholdCount(latestShape()!, 10),
  },
  {
    id: "market-shape.above-100",
    surface: "market shape curve — sellers clearing $100 per week",
    module: "market-shape.ts",
    value: 55,
    population: "host listings earning at or above $100 per 7-day window in the 2026-12-16 capture, outlier excluded",
    captureDate: "2026-12-16",
    exclusions:
      "the named outlier api.cleave.fi is excluded from both the count and the population; host listings are not distinct payees",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "thresholdCount(latestShape(), 100)",
    derive: () => thresholdCount(latestShape()!, 100),
  },
  {
    id: "market-shape.above-1000",
    surface: "market shape curve — sellers clearing $1,000 per week",
    module: "market-shape.ts",
    value: 19,
    population: "host listings earning at or above $1,000 per 7-day window in the 2026-12-16 capture, outlier excluded",
    captureDate: "2026-12-16",
    exclusions:
      "the named outlier api.cleave.fi is excluded from both the count and the population; host listings are not distinct payees",
    artefact: "apps/console/src/lib/market-shape.generated.jsonl",
    derivation: "thresholdCount(latestShape(), 1000)",
    derive: () => thresholdCount(latestShape()!, 1000),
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
    id: "route-leaderboard.route-entries",
    surface: "402board route leaderboard — atlas route entries",
    module: "route-leaderboard.ts",
    value: 399638,
    population: "tool entries across every origin record in the tools atlas captured 2026-11-29",
    captureDate: "2026-11-29",
    exclusions: "none — every atlas tool entry is counted; duplicate host/method/path keys collapse to 276,551 distinct routes separately",
    artefact: "apps/console/src/lib/route-leaderboard.generated.json",
    derivation: "ROUTE_LEADERBOARD.population.routeEntries",
    derive: () => ROUTE_LEADERBOARD.population.routeEntries,
  },
  {
    id: "route-leaderboard.priced-entries",
    surface: "402board route leaderboard — priced route entries",
    module: "route-leaderboard.ts",
    value: 149860,
    population: "atlas route entries whose advertised value is a positive decimal",
    captureDate: "2026-11-29",
    exclusions: "entries with no advertised value or a malformed value are excluded from this count and kept visible in the malformed table",
    artefact: "apps/console/src/lib/route-leaderboard.generated.json",
    derivation: "ROUTE_LEADERBOARD.population.pricedEntries",
    derive: () => ROUTE_LEADERBOARD.population.pricedEntries,
  },
  {
    id: "route-leaderboard.clean-routes",
    surface: "402board route leaderboard — clean distinct routes",
    module: "route-leaderboard.ts",
    value: 93614,
    population: "distinct advertised routes that pass the sanity rule at the 2026-11-29 atlas snapshot",
    captureDate: "2026-11-29",
    exclusions: "2,073 routes above 100× their host median and 2,330 malformed routes are flagged and excluded from this count, not dropped from the view",
    artefact: "apps/console/src/lib/route-leaderboard.generated.json",
    derivation: "ROUTE_LEADERBOARD.population.cleanRoutes",
    derive: () => ROUTE_LEADERBOARD.population.cleanRoutes,
  },
  {
    id: "route-leaderboard.flagged-routes",
    surface: "402board route leaderboard — flagged outlier routes",
    module: "route-leaderboard.ts",
    value: 2073,
    population: "distinct positive-decimal advertised routes above 100× their own host median advertised price",
    captureDate: "2026-11-29",
    exclusions: "malformed advertised values are excluded and counted separately; all 2,073 flagged routes stay visible with their flag",
    artefact: "apps/console/src/lib/route-leaderboard.generated.json",
    derivation: "ROUTE_LEADERBOARD.population.flaggedRoutes",
    derive: () => ROUTE_LEADERBOARD.population.flaggedRoutes,
  },
  {
    id: "route-leaderboard.malformed-routes",
    surface: "402board route leaderboard — malformed advertised values",
    module: "route-leaderboard.ts",
    value: 2330,
    population: "distinct atlas routes whose advertised value is not a positive decimal",
    captureDate: "2026-11-29",
    exclusions: "valid positive-decimal routes are excluded from this count and counted in clean or flagged instead; every malformed value is grouped and kept visible",
    artefact: "apps/console/src/lib/route-leaderboard.generated.json",
    derivation: "ROUTE_LEADERBOARD.population.malformedRoutes",
    derive: () => ROUTE_LEADERBOARD.population.malformedRoutes,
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
    id: "provider-resources.host-listings",
    surface: "price index — priced host listings",
    module: "provider-resources.ts",
    value: 4723,
    population: "priced providers (host listings) with at least one priced endpoint",
    captureDate: "2026-12-04",
    exclusions: "350 providers with no priced path are counted in unresolved, never in the host-listing distribution; host listings are not payees",
    artefact: "apps/console/src/lib/provider-resources.generated.json",
    derivation: "PROVIDER_RESOURCES.distribution.pricedSellers",
    derive: () => PROVIDER_RESOURCES.distribution.pricedSellers,
  },
  {
    id: "provider-resources.payee-groups",
    surface: "price index — payee-de-duplicated distribution (identical-figures proxy)",
    module: "provider-resources.ts",
    value: 1310,
    population:
      "identical-figures payee groups collapsing 4,529 matched hosts to 1,116 groups and keeping the 194 unmatched hosts as singletons",
    captureDate: "2026-12-13",
    exclusions:
      "the identical-figures grouping is a proxy, not an address census: the capture carries payoutAddressShared as a boolean and no payout address",
    artefact: "apps/console/src/lib/provider-payee-groups.generated.json",
    derivation: "PROVIDER_PAYEE_GROUPS.payeeGroups.population",
    derive: () => PROVIDER_PAYEE_GROUPS.payeeGroups.population,
  },
  {
    id: "price-tiers.host-listings",
    surface: "price index — price-tier histogram host-listing population",
    module: "provider-resources.ts",
    value: 4723,
    population: "priced host listings in the committed provider-resource record, each in exactly one price tier",
    captureDate: "2026-12-01",
    exclusions: "none — every priced host listing is counted once, in the tier its cheapest quoted price falls in",
    artefact: "apps/console/src/lib/price-tiers.generated.json",
    derivation: "sum of PRICE_TIERS.tiers[].hostListings",
    derive: () => PRICE_TIERS.tiers.reduce((sum, tier) => sum + tier.hostListings, 0),
  },
  {
    id: "price-tiers.payee-groups",
    surface: "price index — price-tier histogram payee-group population",
    module: "provider-resources.ts",
    value: 1310,
    population: "identical-figure payee groups behind the priced host listings on the 2026-12-13 observatory capture",
    captureDate: "2026-12-13",
    exclusions: "194 host listings unmatched in the capture stay as inactive singleton groups instead of being dropped; the identical-figure grouping is a price de-duplication, not a seller count",
    artefact: "apps/console/src/lib/price-tiers.generated.json",
    derivation: "sum of PRICE_TIERS.tiers[].payeeGroups",
    derive: () => PRICE_TIERS.tiers.reduce((sum, tier) => sum + tier.payeeGroups, 0),
  },
  {
    id: "payer-concentration.distinct-payers",
    surface: "market payer concentration — distinct payers",
    module: "market-payer-concentration.ts",
    value: PAYER_CONCENTRATION.sample.distinctPayers,
    population: `distinct payer addresses across the ${PAYER_CONCENTRATION.sample.measuredApps} measured apps in the ${PAYER_CONCENTRATION.window.label} window ending ${PAYER_CONCENTRATION.window.toIso.slice(0, 10)}`,
    captureDate: PAYER_CONCENTRATION.window.toIso.slice(0, 10),
    exclusions: `${PAYER_CONCENTRATION.sample.notMeasuredApps} of ${PAYER_CONCENTRATION.sample.requestedApps} requested apps were not measured and are excluded with their reason; this is a ${PAYER_CONCENTRATION.window.label} sample, not a week`,
    artefact: "apps/console/src/lib/market-payer-concentration.generated.json",
    derivation: "union of payer keys across measured apps",
    derive: deriveDistinctPayers,
  },
  /**
   * #967's demand-gap section prints `matched of total` for three catalogue populations. The totals are the
   * population sizes; `demand-gaps.test.ts` re-derives every `matched` from the same artefacts and the page
   * states the name-scan limitation beside them. These three entries register the published population
   * totals with the hostile reader; the zeros are checked by that unit test, not retyped here.
   */
  {
    id: "demand-gaps.listings-population",
    surface: "402board market tab — demand-gap supply scan, host listings",
    module: "demand-gaps.ts",
    value: 5705,
    population: "host listings in the committed catalogue capture, scanned by advertised host and name",
    captureDate: "2026-11-30",
    exclusions:
      "none — every listing row is scanned; a capability implemented under a name that does not say what it does is not matched, and the page states that limitation",
    artefact: "apps/console/src/lib/demand-gaps.generated.json",
    derivation: "DEMAND_GAPS.entries[0].supply.find(s => s.id === 'listings').total",
    derive: () => DEMAND_GAPS.entries[0]!.supply.find((scan) => scan.id === "listings")!.total,
  },
  {
    id: "demand-gaps.providers-population",
    surface: "402board market tab — demand-gap supply scan, observatory providers",
    module: "demand-gaps.ts",
    value: 4723,
    population: "observatory provider resources, one endpoint per provider, scanned by host, advertised name and path",
    captureDate: "2026-12-04",
    exclusions:
      "none — every provider resource is scanned; a capability implemented under a name that does not say what it does is not matched, and the page states that limitation",
    artefact: "apps/console/src/lib/demand-gaps.generated.json",
    derivation: "DEMAND_GAPS.entries[0].supply.find(s => s.id === 'providers').total",
    derive: () => DEMAND_GAPS.entries[0]!.supply.find((scan) => scan.id === "providers")!.total,
  },
  {
    id: "demand-gaps.directory-population",
    surface: "402board market tab — demand-gap supply scan, directory census",
    module: "demand-gaps.ts",
    value: 96,
    population: "resources in the published directory census, scanned by host and resource name",
    captureDate: "2026-11-27",
    exclusions:
      "none — every directory resource is scanned; a capability implemented under a name that does not say what it does is not matched, and the page states that limitation",
    artefact: "apps/console/src/lib/demand-gaps.generated.json",
    derivation: "DEMAND_GAPS.entries[0].supply.find(s => s.id === 'directory').total",
    derive: () => DEMAND_GAPS.entries[0]!.supply.find((scan) => scan.id === "directory")!.total,
  },
  {
    id: "market-concentration.providers",
    surface: "lab concentration block — our top-10 share denominator",
    module: "market-concentration.ts",
    value: 5801,
    population: "providers in the 2026-12-16 7-day observatory market-series capture",
    captureDate: "2026-12-16",
    exclusions: "none — every provider in the capture is in the denominator; the top 10's share is transfers7d over all 5,801 providers",
    artefact: "apps/console/src/lib/market-concentration.generated.json",
    derivation: "providers in the committed market-concentration snapshot",
    derive: () => marketConcentration.providers,
  },
  {
    id: "x402stats.reported-sellers",
    surface: "lab concentration block — x402stats seller population",
    module: "market-concentration.ts",
    value: 12594,
    population: "sellers with any revenue in x402stats' 30-day reported-volume snapshot",
    captureDate: "2026-12-16",
    exclusions: "none — every seller with any revenue is counted; organic sellers (81) are a stricter subset that does meet the organic filter",
    artefact: "apps/console/src/lib/x402stats-concentration.generated.json",
    derivation: "reported.sellers in the committed x402stats snapshot",
    derive: () => x402statsConcentration.reported.sellers,
  },
  {
    id: "x402stats.organic-sellers",
    surface: "lab concentration block — falling organic-seller line",
    module: "market-concentration.ts",
    value: 81,
    population: "sellers meeting x402stats' organic filter (>= $100, >= 3 buyers, non-dust, non-settlement) in the 30-day snapshot",
    captureDate: "2026-12-16",
    exclusions: "12,513 of 12,594 sellers with any revenue are excluded because they fail the organic filter; the line starts at 173 on 2026-07-01",
    artefact: "apps/console/src/lib/x402stats-concentration.generated.json",
    derivation: "last weekly[].organicSellers in the committed x402stats history",
    derive: () => x402statsConcentration.weekly.at(-1)?.organicSellers ?? Number.NaN,
  },
  {
    id: "payee-page.addressable-challenges",
    surface: "payee page — addressable challenge denominator",
    module: "payee-page.ts",
    value: 4172,
    population: "402-answering host listings whose challenge names a payee after the 2026-12-13 redirect re-probe",
    captureDate: "2026-12-06",
    exclusions: "the 27 still 402 without a payee and 51 no longer serving a 402 are excluded; the 50 recovered are added from the re-probe record",
    artefact: "docs/state/host-sweep-2026-12-06.json",
    derivation: "PAYEE_MAP_COVERAGE.withPayee + PAYEE_MAP_COVERAGE.recoverable",
    derive: () => PAYEE_MAP_COVERAGE.withPayee + PAYEE_MAP_COVERAGE.recoverable,
  },
  {
    id: "payee-page.raw-payee-records",
    surface: "payee page — raw payee records in the host sweep",
    module: "payee-page.ts",
    value: 2361,
    population: "distinct raw payTo strings on the host listings with a payee in the 2026-12-06 sweep",
    captureDate: "2026-12-06",
    exclusions: "8 case-only duplicates and the zero address are excluded from the 2,350 case-normalised non-zero payees; the raw count keeps them because the row cites it",
    artefact: "docs/state/host-sweep-2026-12-06.json",
    derivation: "PAYEE_MAP_COVERAGE.payeeRecordsRaw",
    derive: () => PAYEE_MAP_COVERAGE.payeeRecordsRaw,
  },
  {
    id: "market-counts.host-listings",
    surface: "the four market counts — host listings",
    module: "payee-figures.ts",
    value: 4723,
    population: "priced host listings whose per-provider detail carried a priced endpoint",
    captureDate: "2026-12-04",
    exclusions: "350 providers in the source are unresolved and not in this count; a host listing is not a seller",
    artefact: "apps/console/src/lib/provider-resources.generated.json",
    derivation: "PROVIDER_RESOURCES.population.withPricedPath",
    derive: () => PROVIDER_RESOURCES.population.withPricedPath,
  },
  {
    id: "market-counts.identical-figure-groups",
    surface: "the four market counts — identical-figure groups (proxy)",
    module: "payee-figures.ts",
    value: 1310,
    population: "identical-figure groups proxy over 4,723 priced host listings (4,529 matched to the 2026-12-13 7-day snapshot)",
    captureDate: "2026-12-13",
    exclusions:
      "proxy, lower bound on sharing: 28% of multi-host groups are over-grouped (R326); 194 unmatched host listings are counted as singletons; not an address count",
    artefact: "apps/console/src/lib/market-counts.record.json",
    derivation: "matched − sharedHosts + multiHostGroups + unmatched",
    derive: () => {
      const row = (MARKET_COUNTS_RECORD as { counts: { id: string; arithmetic?: Record<string, number> }[] }).counts.find(
        (count) => count.id === "identical-figure-groups",
      );
      const a = row?.arithmetic ?? {};
      return Number(a.matched) - Number(a.sharedHosts) + Number(a.multiHostGroups) + Number(a.unmatched);
    },
  },
  {
    id: "market-counts.payee-addresses",
    surface: "the four market counts — payee addresses",
    module: "payee-figures.ts",
    value: 2361,
    population: "payee addresses (distinct payTo records) in the 2026-12-06 host sweep of 5,113 hosts",
    captureDate: "2026-12-06",
    exclusions: "hosts with no readable payTo are in the no-address line, not this count; hosts are not sellers",
    artefact: "apps/console/src/lib/market-counts.record.json",
    derivation: "record payee-addresses value",
    derive: () =>
      Number(
        (MARKET_COUNTS_RECORD as { counts: { id: string; value: number }[] }).counts.find((count) => count.id === "payee-addresses")
          ?.value,
      ),
  },
  {
    id: "fleet-sellers.products",
    surface: "402board seller fleet card — the fleet's own product count",
    module: "fleet-sellers.ts",
    value: 476,
    population: "products in the fleet's own list Kopachelli/x402-fleet-docs pushed 2026-12-15",
    captureDate: "2026-12-15",
    exclusions:
      "a product at a gateway path is a path on the gateway host, not a host; this is the fleet's self-reported list, not our measurement",
    artefact: "apps/console/data/fleet-sellers.generated.json",
    derivation: "FLEET_SELLERS.fleets[0].products.length",
    derive: () => FLEET_SELLERS.fleets[0].products.length,
  },
  {
    id: "fleet-sellers.hosts",
    surface: "402board seller fleet card — the census host count",
    module: "fleet-sellers.ts",
    value: 364,
    population: "hosts in the 2026-12-15 host census under *.kopachelli.workers.dev",
    captureDate: "2026-12-15",
    exclusions:
      "products with no dedicated host are not counted as hosts; the gateway path is one host, not 427 products; hosts outside this census are not added",
    artefact: "apps/console/data/fleet-sellers.generated.json",
    derivation: "FLEET_SELLERS.fleets[0].census.hostRows.length",
    derive: () => FLEET_SELLERS.fleets[0].census.hostRows.length,
  },
  {
    id: "market-counts.shipping-payees",
    surface: "the four market counts — shipping payees",
    module: "payee-figures.ts",
    value: 308,
    population: "shipping payees running at least two paying mainnet hosts in the 2026-12-06 sweep joined to 7-day volume",
    captureDate: "2026-12-06",
    exclusions: "payees with one paying host are not shipping payees; a shipping payee is a payee, not a host listing",
    artefact: "apps/console/src/lib/market-counts.record.json",
    derivation: "record shipping-payees value",
    derive: () =>
      Number(
        (MARKET_COUNTS_RECORD as { counts: { id: string; value: number }[] }).counts.find((count) => count.id === "shipping-payees")
          ?.value,
      ),
  },
  {
    id: "host-liveness.root-404",
    surface: "402board /liveness — root-404 host count",
    module: "host-liveness.ts",
    value: 698,
    population: "hosts whose root https://<host>/ answered 404 in the 2026-12-16 host-liveness probe sample of the market capture",
    captureDate: "2026-12-16",
    exclusions:
      "not the full market capture — hosts that did not answer 404 at the root are outside this view; the probe is one dated sample, not a market verdict",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where rootStatus === 404",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.rootStatus === 404).length,
  },
  {
    id: "host-liveness.live",
    surface: "402board /liveness — live root-404 hosts with a 402 resource",
    module: "host-liveness.ts",
    value: 74,
    population:
      "root-404 hosts whose .well-known/x402 discovery file lists a resource that answered 402 to GET in the 2026-12-16 probe sample",
    captureDate: "2026-12-16",
    exclusions:
      "a discovery file alone is not live: discovery-only, discovery-unprobed, dead and unknown hosts are not in this count; resources outside the 400-URL sample are not probed",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where state === 'live'",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.state === "live").length,
  },
  {
    id: "host-liveness.discovery-only",
    surface: "402board /liveness — discovery-only hosts",
    module: "host-liveness.ts",
    value: 120,
    population:
      "root-404 hosts whose discovery file answered 200 but whose probed resources all answered non-402, or whose file lists no resources",
    captureDate: "2026-12-16",
    exclusions:
      "never counted live; hosts with no probed resource are either discovery-only (no resources listed) or discovery-unprobed (resources listed), not mixed into live",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where state === 'discovery-only'",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.state === "discovery-only").length,
  },
  {
    id: "host-liveness.discovery-unprobed",
    surface: "402board /liveness — discovery-unprobed hosts",
    module: "host-liveness.ts",
    value: 148,
    population: "root-404 hosts whose discovery file lists resources, none of which fell in the 2026-12-16 resource sample",
    captureDate: "2026-12-16",
    exclusions: "not counted live and not counted dead; the resources are listed but were not probed in this sample",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where state === 'discovery-unprobed'",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.state === "discovery-unprobed").length,
  },
  {
    id: "host-liveness.dead",
    surface: "402board /liveness — dead hosts with no discovery file",
    module: "host-liveness.ts",
    value: 350,
    population: "root-404 hosts whose https://<host>/.well-known/x402 discovery file also answered 404 in the 2026-12-16 probe",
    captureDate: "2026-12-16",
    exclusions:
      "root-404 hosts with a discovery file that answered something other than 404 are not dead; a root 404 alone is never counted dead",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where state === 'dead'",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.state === "dead").length,
  },
  {
    id: "host-liveness.unknown",
    surface: "402board /liveness — unknown hosts",
    module: "host-liveness.ts",
    value: 6,
    population:
      "root-404 hosts whose discovery file answered something other than 200 or 404, or did not answer, in the 2026-12-16 probe",
    captureDate: "2026-12-16",
    exclusions: "not counted live and not counted dead; unknown hosts are reported apart from both",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where state === 'unknown'",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.state === "unknown").length,
  },
  {
    id: "host-liveness.resources-402",
    surface: "402board /liveness — sampled resources that answered 402",
    module: "host-liveness.ts",
    value: 355,
    population:
      "resource URLs sampled from root-404 discovery files that answered 402 to GET in the 2026-12-16 probe sample",
    captureDate: "2026-12-16",
    exclusions:
      "a 402 is a challenge, not a payment; listed resources outside the 400-URL sample are not probed and are excluded from this count",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "sum of resourceCount across rows",
    derive: () => HOST_LIVENESS.rows.reduce((sum, row) => sum + row.resourceCount, 0),
  },
  {
    id: "host-liveness.resources-probed",
    surface: "402board /liveness — sampled resources probed",
    module: "host-liveness.ts",
    value: 400,
    population: "resource URLs from root-404 discovery files in the deterministic 400-resource GET sample on 2026-12-16",
    captureDate: "2026-12-16",
    exclusions: "the remaining listed resources are not in this sample; a resource is one URL, not a paid call",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "sum of resourcesProbed across rows",
    derive: () => HOST_LIVENESS.rows.reduce((sum, row) => sum + row.resourcesProbed, 0),
  },
  {
    id: "host-liveness.sample-hosts",
    surface: "402board /liveness — hosts in the resource sample",
    module: "host-liveness.ts",
    value: 98,
    population: "root-404 hosts with at least one listed discovery-file resource in the 2026-12-16 probe sample",
    captureDate: "2026-12-16",
    exclusions:
      "hosts whose resources are all outside the sample, or whose discovery file lists no resources, are not in this count",
    artefact: "apps/console/src/lib/host-liveness.generated.json",
    derivation: "rows where resourcesProbed > 0",
    derive: () => HOST_LIVENESS.rows.filter((row) => row.resourcesProbed > 0).length,
  },
  {
    id: "payee-cohorts.payees",
    surface: "402board /market/payees — payee cohort panel, payees in the 7-day Base window",
    module: "payee-cohorts.ts",
    value: 59,
    population: "distinct payees in the 7-day Base USDC transfer window, blocks 68091960-71115960",
    captureDate: "2026-12-16",
    exclusions:
      "payees with no Base USDC transfer in the window are not counted; other chains are outside this window",
    artefact: "apps/console/src/lib/payee-cohorts.generated.json",
    derivation: "PAYEE_COHORTS.summary.payees",
    derive: () => PAYEE_COHORTS.summary.payees,
  },
  {
    id: "buyer-class.wallets",
    surface: "402board seller page — buyer-class panel, monitored wallets classified",
    module: "buyer-class.ts",
    value: 9,
    population: "monitored wallet rows in the 2026-12-18 buyer-class capture",
    captureDate: "2026-12-18",
    exclusions: "wallets without a buyer class are unlabelled and not counted; this is a monitor list, not all payers",
    artefact: "apps/console/src/lib/buyer-class.generated.json",
    derivation: "BUYER_CLASS.wallets.length",
    derive: () => BUYER_CLASS.wallets.length,
  },
  // #1851 / R810: the 68 neither-payee senders are multi-seller buyers, not a fleet and not one-off.
  {
    id: "non-fleet-buyers.senders",
    surface: "/market/payees, /market/chain-split and 402board — the neither-payee senders as a market class",
    module: "market-non-fleet-buyers.ts",
    value: 68,
    population: "senders in the R756 capture that pay neither fleet payee (ax1.vc and clashofcoins.com)",
    captureDate: "2026-12-21",
    exclusions: "the 3 clashofcoins-only senders and the 195 both-payee senders are other classes, not this count",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.senders",
    derive: () => NON_FLEET_BUYERS.figures.senders,
  },
  {
    id: "non-fleet-buyers.distinct-payees",
    surface: "/market/payees and 402board — distinct payees of the multi-seller buyers",
    module: "market-non-fleet-buyers.ts",
    value: 328,
    population: "distinct payees paid by the 68 neither-payee senders",
    captureDate: "2026-12-21",
    exclusions: "none — every payee in the 68 senders' payee set is counted, mapped or unmapped",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.distinct_payees",
    derive: () => NON_FLEET_BUYERS.figures.distinct_payees,
  },
  {
    id: "non-fleet-buyers.sender-payee-links",
    surface: "/market/payees and 402board — sender→payee links of the multi-seller buyers",
    module: "market-non-fleet-buyers.ts",
    value: 615,
    population: "distinct sender→payee links made by the 68 neither-payee senders",
    captureDate: "2026-12-21",
    exclusions:
      "R810's transfers field counts distinct links, not transfer log rows: the same 68 senders have 895 rows in the R756 logs, which are not counted here",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.transfers",
    derive: () => NON_FLEET_BUYERS.figures.transfers,
  },
  {
    id: "non-fleet-buyers.median-payees",
    surface: "/market/payees and 402board — median payees per multi-seller buyer",
    module: "market-non-fleet-buyers.ts",
    value: 7,
    population: "median distinct payees per sender across the 68 neither-payee senders",
    captureDate: "2026-12-21",
    exclusions: "none — the median is over the same 68 senders",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.median_payees_per_sender",
    derive: () => NON_FLEET_BUYERS.figures.median_payees_per_sender,
  },
  {
    id: "non-fleet-buyers.one-payee-senders",
    surface: "/market/payees and 402board — the not-one-off claim",
    module: "market-non-fleet-buyers.ts",
    value: 0,
    population: "senders among the 68 neither-payee senders that pay exactly one payee",
    captureDate: "2026-12-21",
    exclusions: "none — zero is the measured count, which is why the class is not one-off",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.senders_with_one_payee",
    derive: () => NON_FLEET_BUYERS.figures.senders_with_one_payee,
  },
  {
    id: "non-fleet-buyers.mapped-payees",
    surface: "/market/payees and 402board — payees mapped to hosts",
    module: "market-non-fleet-buyers.ts",
    value: 278,
    population: "payees of the 68 senders present in the 2026-12-20 host sweep's payee → host map",
    captureDate: "2026-12-21",
    exclusions: "the 50 payees outside the sweep's map are not counted here; they are counted separately as unmapped and contribute no hosts",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.payees_in_sweep_map",
    derive: () => NON_FLEET_BUYERS.figures.payees_in_sweep_map,
  },
  {
    id: "non-fleet-buyers.hosts",
    surface: "/market/payees and 402board — hosts behind the mapped payees",
    module: "market-non-fleet-buyers.ts",
    value: 1129,
    population: "distinct hosts behind the 278 mapped payees in the 2026-12-20 host sweep",
    captureDate: "2026-12-21",
    exclusions: "hosts behind the 50 unmapped payees are not counted because the sweep has no payee → host row for them",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.figures.hosts",
    derive: () => NON_FLEET_BUYERS.figures.hosts,
  },
  {
    id: "non-fleet-buyers.unmapped-payees",
    surface: "/market/payees and 402board — the unmapped payees surfaced beside the class",
    module: "market-non-fleet-buyers.ts",
    value: 50,
    population: "payees of the 68 senders absent from the 2026-12-20 host sweep's payee → host map",
    captureDate: "2026-12-21",
    exclusions: "these are a gap in the host join, not a market; the mapped 278 payees are counted separately",
    artefact: "apps/console/src/lib/market-non-fleet-buyers.generated.json",
    derivation: "NON_FLEET_BUYERS.unmapped.count",
    derive: () => NON_FLEET_BUYERS.unmapped.count,
  },
  {
    id: "fleet-endpoint-expansion.endpoint-lines",
    surface: "402board /method — the fleet's 1,513 documented endpoint lines",
    module: "fleet-endpoint-expansion.ts",
    value: 1513,
    population: "documented endpoint lines in the fleet's own product list, 2026-12-18 capture",
    captureDate: "2026-12-18",
    exclusions:
      "parameterised template lines are counted once, not expanded; the 2,144 concrete paths are a separate count",
    artefact: "apps/console/src/lib/fleet-endpoint-expansion.generated.json",
    derivation: "FLEET_ENDPOINT_EXPANSION.catalog.endpointLines",
    derive: () => FLEET_ENDPOINT_EXPANSION.catalog.endpointLines,
  },
  {
    id: "shared-payee-attribution.payees",
    surface: "/market/payees and 402board payee card — shared EVM payees behind the 126 Solana-first hosts",
    module: "shared-payee-attribution.ts",
    value: 10,
    population: "shared EVM payees with candidate host listings in the R604 7-day Base USDC capture",
    captureDate: "2026-12-19",
    exclusions:
      "dedicated payees and payees with no Base USDC transfer in the window are not counted; 2 of the 10 received nothing in the window",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.shared_payees",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.shared_payees,
  },
  {
    id: "shared-payee-attribution.transfers",
    surface: "/market/payees — shared-payee attribution, total transfers",
    module: "shared-payee-attribution.ts",
    value: 2006,
    population: "Base USDC transfers to the 10 shared EVM payees, 7-day R604 window ending 2026-12-18 14:22 UTC",
    captureDate: "2026-12-19",
    exclusions: "dedicated payee transfers are not in the 10-shared-payee total; transfers are inbound only",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.transfers7d,
  },
  {
    id: "shared-payee-attribution.unique",
    surface: "/market/payees — shared-payee attribution, unique-price matches",
    module: "shared-payee-attribution.ts",
    value: 390,
    population: "transfers to the 10 shared EVM payees matching exactly one candidate host's recorded-path Base USDC price",
    captureDate: "2026-12-19",
    exclusions:
      "transfers matched by two or more candidate hosts are ambiguous and not counted; transfers matching no recorded-path price are unmatched",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unique.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unique.transfers7d,
  },
  {
    id: "shared-payee-attribution.ambiguous",
    surface: "/market/payees — shared-payee attribution, ambiguous shared-price matches",
    module: "shared-payee-attribution.ts",
    value: 287,
    population: "transfers to the 10 shared EVM payees matching a recorded-path Base USDC price two or more candidate hosts share",
    captureDate: "2026-12-19",
    exclusions:
      "a shared price is a necessary condition, not attribution to one host; unique-price and unmatched transfers are separate classes",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.ambiguous.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.ambiguous.transfers7d,
  },
  {
    id: "shared-payee-attribution.unmatched",
    surface: "/market/payees — shared-payee attribution, unmatched transfers",
    module: "shared-payee-attribution.ts",
    value: 1329,
    population: "transfers to the 10 shared EVM payees matching no candidate host's recorded-path Base USDC price",
    captureDate: "2026-12-19",
    exclusions:
      "for the 9 payees other than agentfuel/fizzl, other routes were not enumerated; the all-routes correction is recorded only for 0x6B0F",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unmatched.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unmatched.transfers7d,
  },
  {
    id: "shared-payee-attribution.agentfuel-all-routes-matched",
    surface: "/market/payees and 402board payee card — 0x6B0F agentfuel/fizzl, all probed routes matched",
    module: "shared-payee-attribution.ts",
    value: 42,
    population: "transfers to 0x6B0F matching some advertised price on the three live hosts' probed routes (2026-12-19)",
    captureDate: "2026-12-19",
    exclusions: "the 16 unmatched transfers including the five large transfers and dust are not counted as matched; not x402 at advertised prices",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.agentfuel_fizzl_correction.all_routes.matched.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.agentfuel_fizzl_correction.all_routes.matched.transfers7d,
  },
  {
    id: "shared-payee-attribution.agentfuel-all-routes-unmatched",
    surface: "/market/payees and 402board payee card — 0x6B0F agentfuel/fizzl, all probed routes unmatched",
    module: "shared-payee-attribution.ts",
    value: 16,
    population: "transfers to 0x6B0F matching no advertised price on the three live hosts' probed routes (2026-12-19)",
    captureDate: "2026-12-19",
    exclusions: "the 42 matched transfers are not in this count; the 49 USDC self-transfer is one of the 16",
    artefact: "apps/console/src/lib/shared-payee-attribution.generated.json",
    derivation: "SHARED_PAYEE_ATTRIBUTION.summary.agentfuel_fizzl_correction.all_routes.unmatched.transfers7d",
    derive: () => SHARED_PAYEE_ATTRIBUTION.summary.agentfuel_fizzl_correction.all_routes.unmatched.transfers7d,
  },
  {
    id: "market-solana-leg.transfers",
    surface: "/market/chain-split and /market/payees shared-payee notes — Solana shared wallet 7-day transfers",
    module: "market-solana-leg.ts",
    value: 3274,
    population: "USDC transfer legs to the shared Solana wallet 5yASLjtN… in the complete 7-day window 2026-12-15T10:25Z to 2026-12-22T10:25Z (R808)",
    captureDate: "2026-12-24",
    exclusions:
      "moonbeam's own Solana payee GQcEn5p… is separate (1 transfer / $0.0001); EVM chains are a separate comparison, never merged into this count",
    artefact: "apps/console/src/lib/market-solana-leg.generated.json",
    derivation: "SOLANA_LEG.sevenDay.transfers",
    derive: () => SOLANA_LEG.sevenDay.transfers,
  },
  {
    id: "market-solana-leg.senders",
    surface: "/market/chain-split and /market/payees shared-payee notes — distinct senders to the Solana shared wallet",
    module: "market-solana-leg.ts",
    value: 1059,
    population: "distinct senders in the 3,274 USDC transfer legs to the shared Solana wallet 5yASLjtN… over 7 days (R808)",
    captureDate: "2026-12-24",
    exclusions:
      "transfers are one wallet's inflow legs, not buyers; the bounded 2,000-signature read is a lower bound and not counted as the population",
    artefact: "apps/console/src/lib/market-solana-leg.generated.json",
    derivation: "SOLANA_LEG.sevenDay.senders",
    derive: () => SOLANA_LEG.sevenDay.senders,
  },
  {
    id: "operator-labels.host-listings",
    surface: "402board seller card and payee view — Grokzilla operator label, host listings",
    module: "operator-labels.ts",
    value: 84,
    population: "host listings on payee 0xc22f9C… (the x402-v2-mint fleet plus the two operator sites), 2026-12-18 label capture",
    captureDate: "2026-12-18",
    exclusions: "one seller by distinct payee; host listings are not sellers; 84 host listings are 1 seller, never 80 sellers",
    artefact: "apps/console/src/lib/operator-labels.generated.json",
    derivation: "OPERATOR_LABELS.clusters[payee].hostListings",
    derive: () => OPERATOR_LABELS.clusters.find((cluster) => cluster.payee === "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69")!.hostListings,
  },
  {
    id: "operator-labels.seller-count",
    surface: "402board seller card and payee view — Grokzilla operator label, sellers",
    module: "operator-labels.ts",
    value: 1,
    population: "seller by distinct payee behind the 84 Grokzilla host listings, 2026-12-18 label capture",
    captureDate: "2026-12-18",
    exclusions: "hosts are not sellers; the fleet has one payee",
    artefact: "apps/console/src/lib/operator-labels.generated.json",
    derivation: "OPERATOR_LABELS.clusters[payee].sellerCount",
    derive: () => OPERATOR_LABELS.clusters.find((cluster) => cluster.payee === "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69")!.sellerCount,
  },
  {
    id: "operator-labels.sweep-1214",
    surface: "402board seller card — the Grokzilla 12-14 sweep set size",
    module: "operator-labels.ts",
    value: 84,
    population: "hosts in the 2026-12-14 sweep attributed to the Grokzilla payee (83 x402-v2-mint + 1 grokzilla.shop)",
    captureDate: "2026-12-14",
    exclusions: "none — every host attributed to the payee in the 2026-12-14 sweep; the 12-15 census and 12-18 manifests are separate dated sets",
    artefact: "apps/console/src/lib/operator-labels.generated.json",
    derivation: "OPERATOR_LABELS.clusters[payee].sets.sweep1214.total",
    derive: () => OPERATOR_LABELS.clusters.find((cluster) => cluster.payee === "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69")!.sets.sweep1214.total,
  },
  {
    id: "operator-labels.census-1215",
    surface: "402board seller card — the Grokzilla 12-15 census set size",
    module: "operator-labels.ts",
    value: 81,
    population: "hosts in the 2026-12-15 census attributed to the Grokzilla payee",
    captureDate: "2026-12-15",
    exclusions: "none — every host attributed to the payee in the 2026-12-15 census; the 12-14 sweep and 12-18 manifests are separate dated sets",
    artefact: "apps/console/src/lib/operator-labels.generated.json",
    derivation: "OPERATOR_LABELS.clusters[payee].sets.census1215.total",
    derive: () => OPERATOR_LABELS.clusters.find((cluster) => cluster.payee === "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69")!.sets.census1215.total,
  },
  {
    id: "operator-labels.manifests-1218",
    surface: "402board seller card — the Grokzilla 12-18 manifests set size",
    module: "operator-labels.ts",
    value: 80,
    population: "hosts in the 2026-12-18 manifests capture attributed to the Grokzilla payee",
    captureDate: "2026-12-18",
    exclusions: "none — every host attributed to the payee in the 2026-12-18 manifests capture; the 12-14 sweep and 12-15 census are separate dated sets",
    artefact: "apps/console/src/lib/operator-labels.generated.json",
    derivation: "OPERATOR_LABELS.clusters[payee].sets.manifests1218.total",
    derive: () => OPERATOR_LABELS.clusters.find((cluster) => cluster.payee === "0xc22f9CAEBAc37fE72D5142f35f21f6696Ea9Ef69")!.sets.manifests1218.total,
  },
  // #1691: the pricing page's x402-list.com agreement/grade/traction audit. The whole block is one
  // generated snapshot (x402-list.generated.json); these are its headline counts and shares.
  {
    id: "x402-list.services",
    surface: "pricing / x402-list audit — 1,888 listed services",
    module: "x402-list.ts",
    value: 1888,
    population: "services in the 2026-12-22 x402-list.com directory capture",
    captureDate: "2026-12-22",
    exclusions: "none — the captured directory is the whole published set; it is x402-list.com's listing, not a PayStage liveness claim",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.counts.services",
    derive: () => X402_LIST.counts.services,
  },
  {
    id: "x402-list.payment-ready",
    surface: "pricing / x402-list audit — 1,795 marked payment_ready",
    module: "x402-list.ts",
    value: 1795,
    population: "the 1,888 listed services, as x402-list.com's own payment_ready field",
    captureDate: "2026-12-22",
    exclusions: "x402-list.com's field is third-party and includes body-only v1 services; it is not a PayStage verdict",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.counts.paymentReady",
    derive: () => X402_LIST.counts.paymentReady,
  },
  {
    id: "x402-list.verified",
    surface: "pricing / x402-list audit — 18 paid-call verified",
    module: "x402-list.ts",
    value: 18,
    population: "the 1,888 listed services with x402-list.com's paid-call verified badge",
    captureDate: "2026-12-22",
    exclusions: "none in the count; the badge is x402-list.com's own field and is named as such on the page",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.counts.verified",
    derive: () => X402_LIST.counts.verified,
  },
  {
    id: "x402-list.import-share",
    surface: "pricing / x402-list audit — 19.9% imports",
    module: "x402-list.ts",
    value: 19.9,
    population: "the 1,888 listed services whose listedSources starts with imported:",
    captureDate: "2026-12-22",
    exclusions: "submitted listings are not imports; the split is x402-list.com's listedSources field",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.counts.importSharePct",
    derive: () => X402_LIST.counts.importSharePct ?? 0,
  },
  {
    id: "x402-list.agreement-overlap",
    surface: "pricing / x402-list audit — 1,169-service 402 overlap",
    module: "x402-list.ts",
    value: 1169,
    population: "x402-list.com services that are in our census and 402-ready, the shared 402 denominator",
    captureDate: "2026-12-19",
    exclusions: "services outside the census or not 402-ready at the census date are in other buckets, stated on the page",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.overlap",
    derive: () => X402_LIST.agreement?.overlap ?? 0,
  },
  {
    id: "x402-list.agreement-share",
    surface: "pricing / x402-list audit — 99.0% payment_ready on the 402 overlap",
    module: "x402-list.ts",
    value: 99,
    population: "the 1,169-service 402 overlap between x402-list.com and our census",
    captureDate: "2026-12-19",
    exclusions: "none in the share; the 12 disagreeing and 487 never-checked services are counted beside it",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.agreeSharePct",
    derive: () => X402_LIST.agreement?.agreeSharePct ?? 0,
  },
  {
    id: "x402-list.agreement-never-checked",
    surface: "pricing / x402-list audit — 487 on never-checked hosts",
    module: "x402-list.ts",
    value: 487,
    population: "x402-list.com payment_ready services whose census host was never 402-checked",
    captureDate: "2026-12-19",
    exclusions: "these are unknown, not disagreed: a null census check is kept out of the agree and disagree buckets",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.buckets.nullCheckedReady",
    derive: () => X402_LIST.agreement?.buckets?.nullCheckedReady ?? 0,
  },
  {
    id: "x402-list.agreement-disagree",
    surface: "pricing / x402-list audit — 52 disagree",
    module: "x402-list.ts",
    value: 52,
    population: "x402-list.com payment_ready services our census reads as not 402-ready",
    captureDate: "2026-12-19",
    exclusions: "none in the count; the census check is the second observation, not independent verification",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.buckets.not402Ready",
    derive: () => X402_LIST.agreement?.buckets?.not402Ready ?? 0,
  },
  {
    id: "x402-list.price-exact",
    surface: "pricing / x402-list audit — prices 18/20 exact",
    module: "x402-list.ts",
    value: 18,
    population: "20 payment_ready grade-A x402-list.com services price-probed on 2026-12-19",
    captureDate: "2026-12-19",
    exclusions: "none excluded from the 20-service sample; one was higher at probe and one is unparsed — both are named on the page and not called exact",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.priceAgreement.exact",
    derive: () => X402_LIST.agreement?.priceAgreement?.exact ?? 0,
  },
  {
    id: "x402-list.grade-a-share",
    surface: "pricing / x402-list audit — 97.8% grade A, 48 with a failed check",
    module: "x402-list.ts",
    value: 1809,
    population: "1,849 graded services in the 2026-12-19 x402-list.com compliance capture",
    captureDate: "2026-12-19",
    exclusions: "5 services are ungraded and 48 grade-A services carry a failed check; the page labels A as an envelope-shape check, not a quality grade",
    artefact: "apps/console/src/lib/x402-list.generated.json",
    derivation: "X402_LIST.agreement.assessments.gradeA",
    derive: () => X402_LIST.agreement?.assessments?.gradeA ?? 0,
  },
  {
    id: "foundation-members.reachable",
    surface: "402board /members — reachable hostnames",
    module: "foundation-members.ts",
    value: 56,
    population: "hostnames linked from x402.org/members (60 member cards and 4 Foundation page links) that answered the scan on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "8 hostnames did not answer (3 HTTP 403, 1 HTTP 429, 4 no response) and are listed separately; the four page links are included in the 56 as R389 counted them",
    artefact: "apps/console/src/lib/foundation-members.json",
    derivation: "FOUNDATION_COUNTS.reachable",
    derive: () => FOUNDATION_COUNTS.reachable,
  },
  {
    id: "foundation-members.probes",
    surface: "402board /members — path probes",
    module: "foundation-members.ts",
    value: 448,
    population: "path requests made across the 56 reachable hostnames × 8 standard paths on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "none — every reachable hostname received all eight probes",
    artefact: "apps/console/src/lib/foundation-members.json",
    derivation: "FOUNDATION_COUNTS.probes",
    derive: () => FOUNDATION_COUNTS.probes,
  },
  {
    id: "foundation-members.paths-200",
    surface: "402board /members — paths answering HTTP 200",
    module: "foundation-members.ts",
    value: 84,
    population: "paths that answered HTTP 200 on the 56 reachable hostnames on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "non-200 answers are excluded; a 200 returning catch-all HTML is counted in this 84 and excluded from discovery files",
    artefact: "apps/console/src/lib/foundation-members.json",
    derivation: "FOUNDATION_COUNTS.paths200",
    derive: () => FOUNDATION_COUNTS.paths200,
  },
  {
    id: "foundation-members.discovery-members",
    surface: "402board /members — members publishing a machine-readable file",
    module: "foundation-members.ts",
    value: 6,
    population: "reachable hostnames publishing at least one real OpenAPI or MCP file among the 84 HTTP-200 bodies",
    captureDate: "2026-12-15",
    exclusions: "catch-all HTML 200s and the 4 Foundation page links publish no discovery file and are excluded from the 6",
    artefact: "apps/console/src/lib/foundation-members.json",
    derivation: "FOUNDATION_COUNTS.discoveryMembers",
    derive: () => FOUNDATION_COUNTS.discoveryMembers,
  },
  {
    id: "foundation-members.discovery-files",
    surface: "402board /members — OpenAPI and MCP discovery files",
    module: "foundation-members.ts",
    value: 7,
    population: "real OpenAPI and MCP files published by the 6 discovery members on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "HTML responses are not counted; cloudflare publishes two files (one OpenAPI, one MCP) and both are counted",
    artefact: "apps/console/src/lib/foundation-members.json",
    derivation: "FOUNDATION_COUNTS.discoveryFiles",
    derive: () => FOUNDATION_COUNTS.discoveryFiles,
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
    value: 3995,
    population: "distinct hostnames from Coinbase CDP discovery on 2026-12-15",
    captureDate: "2026-12-15",
    exclusions: "this is one source list, not a liveness probe and not merged into the census count; its 96 outside-census hosts are counted in the union",
    artefact: "apps/console/src/lib/host-coverage.generated.json",
    derivation: "hostCoverageSource(\"cdp\").hosts",
    derive: () => hostCoverageSource("cdp").hosts,
  },
  {
    id: "host-coverage.cdp.outside-census",
    surface: "402board coverage line — Coinbase CDP discovery hosts outside the census",
    module: "host-coverage.ts",
    value: 96,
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
    value: 51129,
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
    value: 220,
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
    value: 3857,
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
    id: "board-categories.capture-providers",
    surface: "402board /categories — provider population behind the category share",
    module: "board-categories.ts",
    value: 5635,
    population: "providers in the 2026-12-13 x402 Observatory provider capture",
    captureDate: "2026-12-13",
    exclusions: "none — every provider row in the stored capture is counted; the stock/equity/RWA slice is selected from them",
    artefact: "apps/console/src/lib/board-categories.generated.json",
    derivation: "BOARD_CATEGORIES.capture.providers",
    derive: () => BOARD_CATEGORIES.capture.providers,
  },
  {
    id: "board-categories.stock-equity-rwa-hosts",
    surface: "402board /categories — stock/equity/RWA host count",
    module: "board-categories.ts",
    value: 16,
    population: "host listings whose host or name matches the stock/equity/RWA word-boundary search in the observatory capture",
    captureDate: "2026-12-13",
    exclusions: "none — every selected host is listed, including the zero-transfer rows; a stock-data seller without a matching word in host or name is outside this search",
    artefact: "apps/console/src/lib/board-categories.generated.json",
    derivation: "STOCK_EQUITY_RWA.hosts.length",
    derive: () => STOCK_EQUITY_RWA.hosts.length,
  },
  {
    id: "board-categories.stock-equity-rwa-transfers7d",
    surface: "402board /categories — stock/equity/RWA transfers in 7 days",
    module: "board-categories.ts",
    value: 798,
    population: "the selected stock/equity/RWA host listings' observatory-reported 7-day USDC transfers",
    captureDate: "2026-12-13",
    exclusions: "none — every selected host's reported transfers7d is summed; it is the observatory's reported relative index, not our Base-mainnet index",
    artefact: "apps/console/src/lib/board-categories.generated.json",
    derivation: "sum of STOCK_EQUITY_RWA.hosts[].transfers7d",
    derive: () => STOCK_EQUITY_RWA.hosts.reduce((sum, row) => sum + row.transfers7d, 0),
  },
  {
    id: "board-categories.stock-equity-rwa-payers7d",
    surface: "402board /categories — stock/equity/RWA wallets in 7 days",
    module: "board-categories.ts",
    value: 106,
    population: "the selected stock/equity/RWA host listings' distinct payer addresses as reported by the observatory over 7 days",
    captureDate: "2026-12-13",
    exclusions: "none excluded, but a shared payout address reports the same payers on each host that advertises it, so the category sum repeats those addresses",
    artefact: "apps/console/src/lib/board-categories.generated.json",
    derivation: "sum of STOCK_EQUITY_RWA.hosts[].payers7d",
    derive: () => STOCK_EQUITY_RWA.hosts.reduce((sum, row) => sum + row.payers7d, 0),
  },
  {
    id: "operator-payee-view.shared-payees",
    surface: "402board operator view — payees shared across census host rows",
    module: "operator-payee-view.ts",
    value: 428,
    population: "payees carried by more than one of the 5,711 host rows in the 2026-12-15 census payee sets (CDP and Circle)",
    captureDate: "2026-12-15",
    exclusions: "single-host payees and the 1,809 census host rows with no payee set are not in this view",
    artefact: "apps/console/src/lib/operator-payee-view.generated.json",
    derivation: "rows.length",
    derive: () => OPERATOR_PAYEE_VIEW.rows.length,
  },
  {
    id: "operator-payee-view.shared-host-rows",
    surface: "402board operator view — host rows under shared payees",
    module: "operator-payee-view.ts",
    value: 2975,
    population: "host-row references across the 428 shared payees in the 2026-12-15 census payee sets",
    captureDate: "2026-12-15",
    exclusions: "a host naming several shared payees appears once per payee; hosts with no payee set are excluded",
    artefact: "apps/console/src/lib/operator-payee-view.generated.json",
    derivation: "summary.shared_host_rows",
    derive: () => OPERATOR_PAYEE_VIEW.summary.shared_host_rows,
  },
  {
    id: "operator-payee-view.halowerk-hosts",
    surface: "402board operator view — HALOWERK shared-payee host rows",
    module: "operator-payee-view.ts",
    value: 126,
    population: "census host rows carrying the HALOWERK payee 0x2880…4e5e in the 2026-12-15 census payee set (124 halowerk.com + 2 netzhandwerker.de)",
    captureDate: "2026-12-15",
    exclusions: "a shared settlement wallet is not proof of one company; the row is one payee, 126 hosts, not 126 sellers",
    artefact: "apps/console/src/lib/operator-payee-view.generated.json",
    derivation: "halowerkRow(OPERATOR_PAYEE_VIEW).host_count",
    derive: () => halowerkRow().host_count,
  },
  {
    id: "operator-payee-view.halowerk-resources",
    surface: "402board operator view — HALOWERK CDP resources",
    module: "operator-payee-view.ts",
    value: 17732,
    population: "advertised CDP discovery resources carrying the HALOWERK payee in the 2026-12-15 R400/R411 CDP read (51,159 resources)",
    captureDate: "2026-12-15",
    exclusions: "the committed 09:37 discovery snapshot (51,140 deduped) lists 17,729 instead; resources are advertised URLs, not sellers",
    artefact: "apps/console/src/lib/operator-payee-view.generated.json",
    derivation: "halowerkRow(OPERATOR_PAYEE_VIEW).resources_cdp",
    derive: () => halowerkRow().resources_cdp,
  },
  {
    id: "operator-labels.fleet-sellers",
    surface: "402board /sellers — the 19 non-mint Vercel payee fleets, sellers by distinct payee",
    module: "operator-labels.ts",
    value: 19,
    population: "distinct payees behind the 63 Vercel host listings in the 2026-12-14 sweep (>=2 hosts, minus the mint), 2026-12-19 R627 capture",
    captureDate: "2026-12-19",
    exclusions: "host listings are not sellers; the 63 hosts are 63 host listings, not 63 sellers",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.sellers",
    derive: () => OPERATOR_FLEETS.totals.sellers,
  },
  {
    id: "operator-labels.fleet-host-listings",
    surface: "402board /sellers — the 19 non-mint Vercel payee fleets, host listings",
    module: "operator-labels.ts",
    value: 63,
    population: "Vercel hosts in the 2026-12-14 sweep grouped onto the 19 non-mint payees (>=2 hosts each), 2026-12-19 R627 capture",
    captureDate: "2026-12-19",
    exclusions: "the mint fleet is excluded; host listings are not sellers",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.hostListings",
    derive: () => OPERATOR_FLEETS.totals.hostListings,
  },
  {
    id: "operator-labels.fleet-resources-hosts",
    surface: "402board /sellers — Vercel fleet hosts publishing resources[]",
    module: "operator-labels.ts",
    value: 47,
    population: "hosts among the 63 non-mint Vercel fleet hosts that publish a resources[] x402 manifest in the 2026-12-19 probe",
    captureDate: "2026-12-19",
    exclusions: "the 12 no-manifest, 2 services[] and 2 402-walled hosts are excluded from this count as separate shapes",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.shapes.resources",
    derive: () => OPERATOR_FLEETS.totals.shapes.resources ?? 0,
  },
  {
    id: "operator-labels.fleet-no-manifest-hosts",
    surface: "402board /sellers — Vercel fleet hosts publishing no x402 manifest",
    module: "operator-labels.ts",
    value: 12,
    population: "hosts among the 63 non-mint Vercel fleet hosts that publish no x402 manifest in the 2026-12-19 probe",
    captureDate: "2026-12-19",
    exclusions: "8 of the 12 still serve llms.txt or openapi.json 200; a host with no x402 manifest is not counted as resources[]",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.shapes['no-manifest']",
    derive: () => OPERATOR_FLEETS.totals.shapes["no-manifest"] ?? 0,
  },
  {
    id: "operator-labels.fleet-services-hosts",
    surface: "402board /sellers — Vercel fleet hosts publishing services[]",
    module: "operator-labels.ts",
    value: 2,
    population: "hosts among the 63 non-mint Vercel fleet hosts that publish services[] (3 entries each, payment_status: not_enabled) in the 2026-12-19 probe",
    captureDate: "2026-12-19",
    exclusions: "the mint's one-service shape is a separate cluster and is not counted here; these two hosts are on payee 0xc93f8449…",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.shapes.services",
    derive: () => OPERATOR_FLEETS.totals.shapes.services ?? 0,
  },
  {
    id: "operator-labels.fleet-402-hosts",
    surface: "402board /sellers — Vercel fleet hosts behind a host-level 402 wall",
    module: "operator-labels.ts",
    value: 2,
    population: "hosts among the 63 non-mint Vercel fleet hosts answering 402 on all four discovery files and the root in the 2026-12-19 probe",
    captureDate: "2026-12-19",
    exclusions: "their manifest is not readable without paying; they are counted as a 402 wall, not as no-manifest",
    artefact: "apps/console/src/lib/operator-labels-fleets.generated.json",
    derivation: "OPERATOR_FLEETS.totals.shapes['402']",
    derive: () => OPERATOR_FLEETS.totals.shapes["402"] ?? 0,
    id: "payer-cadence.scheduled-wallets",
    surface: "402board market table — payer cadence panel, wallets on a machine cadence",
    module: "payer-cadence.ts",
    value: 199,
    population: "distinct sending wallets in the R756 7-day Base USDC window that pay a (sender, payee) pair on the hourly grid",
    captureDate: "2026-12-21",
    exclusions: "pairs with fewer than 3 distinct transfer blocks are unmeasured and never counted as scheduled or as 0; a wallet is an address, not an independent customer",
    artefact: "apps/console/src/lib/payer-cadence.generated.json",
    derivation: "PAYER_CADENCE.classes.scheduled.wallets",
    derive: () => PAYER_CADENCE.classes.scheduled.wallets,
  },
  {
    id: "payer-cadence.fleet-calls-to-each",
    surface: "402board market table — payer cadence panel, calls to each fleet payee",
    module: "payer-cadence.ts",
    value: 26352,
    population: "calls from the 192 wallets paying both fleet payees equally, one price per payee",
    captureDate: "2026-12-21",
    exclusions: "calls, not independent customers: the fleet's count is a call count on a timer; wallets outside the equal-pay pair set are not in it",
    artefact: "apps/console/src/lib/payer-cadence.generated.json",
    derivation: "PAYER_CADENCE.fleet.calls_to_each",
    derive: () => PAYER_CADENCE.fleet.calls_to_each,
  },
  {
    id: "fleet-payer-identity.authorising-wallets",
    surface: "402board market table — fleet payer identity, authorising wallets",
    module: "fleet-payer-identity.ts",
    value: 192,
    population: "hourly-grid wallets paying both fleet payees equally in the R790 measure",
    captureDate: "2026-12-21",
    exclusions: "relay submitters and funding clusters are printed as separate figures and never merged into this one; the relay group is infrastructure, not buyers",
    artefact: "apps/console/src/lib/fleet-payer-identity.generated.json",
    derivation: "FLEET_PAYER_IDENTITY.figures.authorising_wallets.value",
    derive: () => FLEET_PAYER_IDENTITY.figures.authorising_wallets.value ?? NaN,
  },
  {
    id: "fleet-payer-identity.funding-clusters",
    surface: "402board market table — fleet payer identity, funding clusters",
    module: "fleet-payer-identity.ts",
    value: 109,
    population: "distinct first-hop funders of the 192 authorising wallets",
    captureDate: "2026-12-21",
    exclusions: "a cluster is one funder and the wallets it funded, not a company; wallets with no observed funder are their own cluster, never dropped",
    artefact: "apps/console/src/lib/fleet-payer-identity.generated.json",
    derivation: "FLEET_PAYER_IDENTITY.figures.funding_clusters.clusters",
    derive: () => FLEET_PAYER_IDENTITY.figures.funding_clusters.clusters ?? NaN,
  },
  {
    id: "fleet-payer-identity.relay-submitters",
    surface: "402board market table — fleet payer identity, relay submitters",
    module: "fleet-payer-identity.ts",
    value: 21,
    population: "distinct wallets that broadcast the authorising wallets' first transfers and pay the gas",
    captureDate: "2026-12-21",
    exclusions: "not buyers: they pay gas while the 192 wallets authorise the payments; 20 of the 21 are funded from one address, which is one funded group, not 21 owners",
    artefact: "apps/console/src/lib/fleet-payer-identity.generated.json",
    derivation: "FLEET_PAYER_IDENTITY.figures.relay_submitters.count",
    derive: () => FLEET_PAYER_IDENTITY.figures.relay_submitters.count ?? NaN,
  },
  {
    id: "payee-split.shared-senders",
    surface: "402board seller page — own vs shared payee panel, senders on the shared payee",
    module: "payee-split.ts",
    value: 1031,
    population: "distinct senders to the shared payee 0x480cd4 in one verified 7-day Base USDC window (2026-12-14T04:35:21Z-2026-12-21T04:35:21Z)",
    captureDate: "2026-12-22",
    exclusions: "a sender is a wallet, not a buyer or a person; the shared address's income is stated once, never multiplied by the hosts that quote it",
    artefact: "apps/console/src/lib/payee-split.generated.json",
    derivation: "PAYEE_SPLIT.measured.shared.senders",
    derive: () => HOST_PAYEE_SPLIT.measured.shared!.senders,
  },
  {
    id: "payee-split.own-senders",
    surface: "402board seller page — own vs shared payee panel, senders on the host's own payee",
    module: "payee-split.ts",
    value: 27,
    population: "distinct senders to moonbeam's own payee 0x3574 in the same verified 7-day Base window",
    captureDate: "2026-12-22",
    exclusions: "six senders pay both payees and are not separated out of either side's figure; the own payee's income is sub-cent per transfer, and a sender is a wallet, not a buyer",
    artefact: "apps/console/src/lib/payee-split.generated.json",
    derivation: "PAYEE_SPLIT.measured.own.senders",
    derive: () => HOST_PAYEE_SPLIT.measured.own!.senders,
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
  "market-income-scope.ts":
    "formats the provider report's own 7-day income count and the per-chain split beside it (Base 138 / $16,988 of 1,644 / $146,430, R730); the population is one host's payee set, not a market-wide count, and the Base-chain transfers are already registered under market-chain-split.ts",
  "network-coverage.ts": "formats USD value per chain, not a count of a population",
  "observatory-freshness.ts": "formats day counts in freshness labels, not a market population count",
  "sift-costs.ts": "formats storage/byte limits and percentages for the sift dashboard, not a published market count",
  "soak-mesh.ts": "mesh payment/ETH formatting in the soak visualisation, outside the market-count fixture",
  "supply-totals.ts": "re-exports the network-classification totals; the mainnet count is registered under network-classification.ts",
  "unclaimed-fanout.ts": "input constants for a cost estimate (states/portals), not a measured market count",
  "transfers-index.ts": "labels the observatory's transfers7d as a relative index with its unit and range; it formats a label, not a count — the observed transfers are the observatory capture, and the index is what makes them non-comparable to a chain count",
  "board-model.ts": "labels the probed-host population the directory capture already registers under population.ts; the count re-derives from DIRECTORY.verifiedOn bytes rather than introducing a second source",
  "market-operators.ts": "formats the computed N hosts · M operators pair in the market table header from the live market listing population; the population-level hostname and operator counts are registered under population.ts, and this module only formats the same live population the board table renders rather than introducing a second published source (#1083)",
  "market-repeat-payers.ts": "a cohort split of the payer rows already covered by payee-transfers.wallets and market-payer-concentration (#720); it re-derives repeat vs one-off from the same committed bytes rather than introducing a new published count",
  "unclaimed-hit-rate.ts": "sample counts for a municipal-portal experiment, outside the market-count fixture",
  "scan.ts":
    "per-result facts read from payee-sweep.generated.json and market-payees.generated.json, whose aggregates are registered under payee-sweep.ts and market-payees.ts; the scan module adds no new market-wide count, and every result prints its own source and capture date",
  "coverage-line.ts":
    "every figure it formats is either re-printed from a module already registered here (CDP/Circle hosts and resources under discovery-index.ts, the census under population-figure.ts, x402-list hosts and services under x402-list.ts) or quoted from the dated R406 finding (2026-12-15: the 7,449-host union, 1,738 outside the census, and the 1,237-origin tool atlas on 2026-11-29) whose source host lists are not all committed in this repo; the module states each number with its source and capture date rather than deriving a union it cannot re-derive from committed bytes",
  "market-inflow.ts":
    "formats the row counts of its own committed capture (market-inflow-band.generated.json) and the per-transfer ratio derived from those rows; the inflow aggregate is the capture's, printed with its capture date beside it, and no new market-wide count is published",
  "non-receivable.ts":
    "formats USD amounts (whole and compact) for the income exclusion line (#1788 / R725); it publishes no population count, and the household counts it sits beside are registered under payee-clusters.ts and market-inflow.ts",
  "arena-live.ts":
    "formats the committed arena capture's own totals for the degraded live strip (hosts and the sum of the observatory's reported transfers7d); the bytes are arena-capture.generated.json and the capture date is printed beside them, so no new market count is published",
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

describe("#1347 the operator fixture states the shipped rule, not the two-label collapse", () => {
  it("asserts 4,276 under the shipped rule and rejects the 1,996 collapse", () => {
    const entry = FIXTURE.find((candidate) => candidate.id === "population.operators");
    expect(entry).toBeDefined();
    expect(entry?.value).toBe(4276);
    expect(entry?.derive()).toBe(4276);
    expect(entry?.population).toMatch(/2,289 platform hosts over 9 multi-tenant roots/);
    expect(entry?.population).toMatch(/1,987 non-platform operators/);
    expect(entry?.exclusions).toMatch(/six two-label public suffixes/);
    expect(entry?.exclusions).toMatch(/35 hosts on 29 three-label domains/);
    expect(entry?.exclusions).toMatch(/0\.14% of 4,276/);
    expect(entry?.exclusions).not.toMatch(/2,237 platform hosts collapse into 7/);
    expect(entry?.exclusions).not.toMatch(/value 1,996/);
  });
});
