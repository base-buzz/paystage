/**
 * The definition source for the figures register (#1101).
 *
 * This file is **not** the register. It names, for each published figure, the committed data file
 * and the field inside it that the figure is rendered from. `scripts/gen-figure-register.mjs` reads
 * those data files, resolves the field, derives the window and source from the capture's own
 * metadata, and writes `apps/console/src/lib/figure-register.generated.json`. So the register cannot
 * drift by hand: editing this file without a matching data field fails generation, and editing the
 * data without regenerating fails `gen-figure-register.mjs --check`.
 *
 * The tuple is the contract (R306): `label` is the reader-facing shorthand, and `population` /
 * `unit` / `window` / `source` are what the label actually means. A second meaning for one label
 * must be a distinct label — `check-figure-labels.mjs` fails otherwise.
 *
 * R311's table locator: for a table, the figure is declared once on the column `<th>`
 * (`data-figure`) and the row carries `data-row-key`; a cell carries its own `data-figure` only when
 * it differs from its column, and a column whose cells resolve to more than one figure is a
 * definition defect that the check fails rather than qualifies.
 */

const OBS = "apps/console/src/lib/market-observatory.generated.json";
const CENSUS = "apps/console/src/lib/census.generated.json";
const PAYEES = "apps/console/src/lib/market-payees.generated.json";
const PAYEE_VIEW = "apps/console/src/lib/payee-view.generated.json";
const CHAIN_SPLIT = "apps/console/src/lib/market-chain-split.generated.json";
const PAYER_CONCENTRATION = "apps/console/src/lib/market-payer-concentration.generated.json";
const LISTINGS = "apps/console/src/lib/listings.generated.json";
const X402_SHARE = "apps/console/src/lib/x402-share.generated.json";
const DISCOVERY = "apps/console/src/lib/discovery-shares.generated.json";
const HEADER = "apps/console/src/lib/header-clients.generated.json";

const LAB_PAGE = "apps/console/src/app/lab/page.tsx";
const PAYEES_PAGE = "apps/console/src/app/market/payees/page.tsx";
const CHAIN_SPLIT_PAGE = "apps/console/src/app/market/chain-split/page.tsx";
const MARKET_SECTIONS = "apps/console/src/components/board-site/MarketSections.tsx";

/** `source (read <date>)` — the sentence the register prints, derived from the capture's own keys. */
const readOn = (source, at) => `${source} (read ${at})`;

/**
 * Each surface: the page it is published on, the files the placement scan reads (pages **and** the
 * components that format internally, per R309), the data files it draws on, and its figures.
 */
export const SURFACES = [
  {
    surface: "lab",
    page: "/lab",
    scanFiles: [
      LAB_PAGE,
      "apps/console/src/components/MarketObservatoryPanel.tsx",
      "apps/console/src/components/MarketSupplyPanel.tsx",
      "apps/console/src/components/X402ShareFigure.tsx",
      "apps/console/src/components/DiscoverySharesPanel.tsx",
      "apps/console/src/components/HeaderClientsPanel.tsx",
      "apps/console/src/components/ChannelAttributionPanel.tsx",
      "apps/console/src/components/DemandSourcesPanel.tsx",
      "apps/console/src/components/RepeatPayerPanel.tsx",
      "apps/console/src/components/MarketMovementPanel.tsx",
    ],
    dataFile: OBS,
    context: (obs) => ({
      window: typeof obs.window === "string" ? obs.window : null,
      source: typeof obs.source === "string" ? readOn(obs.source, obs.at) : null,
    }),
    figures: [
      {
        id: "observatory.providers",
        field: "providers",
        label: "Providers listed",
        population: "providers in the observatory capture",
        unit: "count",
      },
      {
        id: "observatory.withTransfer",
        field: "withTransfer",
        label: "With a transfer · 7 days",
        population: "providers with at least one USDC transfer to their payout address",
        unit: "count",
      },
      {
        id: "observatory.top10Share",
        field: "top10Share",
        label: "Top-10 share of transfers",
        population: "the ten largest payees' share of the capture's USDC transfers",
        unit: "share",
      },
      {
        id: "observatory.income",
        field: "income7dUsd.countedUsd",
        label: "Income counted · 7 days",
        population: "USDC transfers to payout addresses, all networks, after the exclusion rules",
        unit: "USD",
      },
      {
        id: "observatory.reported",
        field: "income7dUsd.countedUsd",
        label: "Reported settlements · 7 days",
        population: "settlements to seller payees in the capture, before the organic subtraction",
        unit: "USD",
      },
      {
        id: "observatory.organic",
        field: "income7dUsd.countedUsd",
        label: "Organic settlements · 7 days",
        population: "reported settlements minus settlements to excluded facilitator addresses",
        unit: "USD",
      },
      {
        id: "x402share.count",
        dataFile: X402_SHARE,
        field: "windows.0.known.count",
        label: "x402 share of Base USDC, by count",
        population: "USDC transfers to known x402 payTo addresses, of all USDC transfers in the hour",
        unit: "count",
        window: "1 hour",
        source: "eth_getLogs over USDC on Base (eip155:8453)",
      },
      {
        id: "x402share.value",
        dataFile: X402_SHARE,
        field: "windows.0.known.usd",
        label: "x402 share of Base USDC, by value",
        population: "USDC value to known x402 payTo addresses, of all USDC value in the hour",
        unit: "USD",
        window: "1 hour",
        source: "eth_getLogs over USDC on Base (eip155:8453)",
      },
      {
        id: "lab.supply.accepts",
        dataFile: CENSUS,
        field: "supply.accepts",
        label: "Advertised accepts · catalogue",
        population: "accepts in the advertised payee catalogue",
        unit: "count",
        window: "catalogue capture 2026-12-05",
        source: "https://facilitator.payai.network/discovery/resources",
      },
      {
        id: "lab.discovery.origins",
        dataFile: DISCOVERY,
        field: "denominator",
        label: "Origins crawled for discovery surfaces",
        population: "origins in the tools atlas crawl",
        unit: "count",
        window: "crawl 2026-11-29",
        source: "the committed tools atlas",
      },
      {
        id: "lab.header.bytes",
        dataFile: HEADER,
        field: "headerBytes",
        label: "Payment-Required header size",
        population: "the generated Payment-Required header measured through five HTTP clients",
        unit: "bytes",
        window: "measured 2026-11-30",
        source: "the large-header client matrix",
      },
      {
        id: "lab.channel.attribution",
        label: "Channel-attributed events · 7 days",
        population: "events attributed to a listing channel, excluding our own probe and unknown-agent traffic",
        unit: "count",
        window: "7 days",
        source: "our events index",
      },
      {
        id: "lab.demand.sources",
        label: "Demand sources · latest row",
        population: "sources in the latest market_demand row",
        unit: "count",
        window: "the latest market_demand row",
        source: "the market_demand table",
      },
      {
        id: "lab.repeat.payers",
        label: "Repeat vs one-off paying wallets (6 h on-chain)",
        population: "payer wallets per seller in the 6-hour eth_getLogs sample",
        unit: "count",
        window: "6 hours",
        source: "market-payer-concentration.generated.json",
      },
      {
        id: "lab.movement.concentration",
        label: "Accepts concentration, movement series",
        population: "top-10 payees' share of accepts, one point per series day",
        unit: "share",
        window: "each series day",
        source: "the market_supply series",
      },
      {
        id: "lab.supply.concentration",
        dataFile: CENSUS,
        field: "supply.topTenShare",
        label: "Top-10 share of advertised accepts",
        population: "the ten largest payees' share of the catalogue's advertised accepts",
        unit: "share",
        window: "catalogue capture 2026-12-05",
        source: "https://facilitator.payai.network/discovery/resources",
      },
    ],
  },

  {
    surface: "market-payees",
    page: "/market/payees",
    scanFiles: [PAYEES_PAGE, "apps/console/src/components/RepeatPayerPanel.tsx"],
    dataFile: PAYEES,
    context: (market) => {
      const captured = market.sources?.volume?.captureAt;
      const sweep = market.sources?.payeeSweep?.sweepDate;
      return {
        window: captured ? `market join (volume captured ${captured})` : null,
        source: sweep ? `the ${sweep} payee sweep joined to the ${captured} observatory volume capture` : null,
      };
    },
    figures: [
      {
        id: "market.payees.count",
        field: "totals.payees",
        label: "Distinct payees with volume",
        population: "payees with a joined 7-day volume, excluding the zero address",
        unit: "count",
      },
      {
        id: "market.payees.transfers7d",
        field: "totals.transfers7d",
        label: "Transfers, de-duplicated per payee · 7 days",
        population: "the observatory's 7-day transfers, counted once per payee",
        unit: "count",
      },
      {
        id: "market.payees.income",
        field: "totals.incomeUsd",
        label: "Reported income, relative index · 7 days",
        population: "payee income after the no-address block leaves the total; a relative index, not settled value",
        unit: "USD",
      },
      {
        id: "market.payees.concentration.topTwo",
        field: "concentration.topTwo.share",
        label: "Top-two concentration (share of transfers)",
        population: "the two largest payees' share of the market join's de-duplicated transfers",
        unit: "share",
      },
      {
        id: "market.payees.catalogue.concentration",
        dataFile: PAYEE_VIEW,
        field: "concentration.cuts.0.share",
        label: "Top-10 share of advertised accepts (catalogue)",
        population: "the ten largest payees' share of the advertised catalogue's accepts",
        unit: "share",
        window: "advertised catalogue capture 2026-12-05",
        source: "https://facilitator.payai.network/discovery/resources",
      },
    ],
  },

  {
    surface: "market-chain-split",
    page: "/market/chain-split",
    scanFiles: [CHAIN_SPLIT_PAGE, "apps/console/src/components/RepeatPayerPanel.tsx"],
    dataFile: CHAIN_SPLIT,
    context: (split) => ({
      window: split.latest?.window?.label ?? null,
      source: split.latest?.capture?.used?.file ?? null,
    }),
    figures: [
      {
        id: "market.chainSplit.countedIncome",
        field: "latest.split.countedIncomeUsd",
        label: "Counted income in the weekly per-chain split",
        population: "the top-50 sellers whose only advertised chain lets the split count their income",
        unit: "USD",
      },
      {
        id: "market.chainSplit.countedShare",
        field: "latest.split.shareOfIncomeCounted",
        label: "Share of income the split counts",
        population: "the counted sellers' income as a share of the top-50 sellers' income",
        unit: "share",
      },
      {
        id: "market.chainSplit.payerConcentration",
        dataFile: PAYER_CONCENTRATION,
        field: "apps.0.topPayerShare",
        label: "Payer concentration, top payer share (6 h on-chain)",
        population: "distinct payer wallets per app over an eth_getLogs sample",
        unit: "share",
        window: "6 hours",
        source: "public RPC eth_getLogs over the apps' committed payout addresses",
      },
      {
        id: "market.chainSplit.distinctPayers",
        dataFile: PAYER_CONCENTRATION,
        field: "sample.distinctPayers",
        label: "Distinct payer wallets · 6-hour on-chain sample",
        population: "payer wallet addresses in the 6-hour eth_getLogs sample",
        unit: "count",
        window: "6 hours",
        source: "public RPC eth_getLogs over the apps' committed payout addresses",
      },
    ],
  },

  {
    surface: "board",
    page: "/board",
    scanFiles: [MARKET_SECTIONS],
    dataFile: OBS,
    context: (obs) => ({
      window: typeof obs.window === "string" ? obs.window : null,
      source: typeof obs.source === "string" ? readOn(obs.source, obs.at) : null,
    }),
    figures: [
      /* R311: each column declares its figure once; the rows carry only `data-row-key`. */
      {
        id: "board.settlements7d",
        label: "Settlements 7d",
        population: "host listings in the observatory's all-networks 7-day window",
        unit: "count",
      },
      {
        id: "board.addresses7d",
        label: "Addresses 7d",
        population: "distinct addresses that paid the seller in the same 7-day window; an address is not a buyer",
        unit: "count",
      },
      {
        id: "board.acceptsConcentration",
        dataFile: CENSUS,
        field: "supply.topTenShare",
        label: "Accepts concentration",
        population:
          "the ten largest payees' share of the catalogue's advertised accepts; catalogue accept rows, not addresses",
        unit: "share",
        window: "catalogue capture 2026-12-05",
        source: "https://facilitator.payai.network/discovery/resources",
      },
      {
        id: "board.addressConcentration",
        dataFile: PAYER_CONCENTRATION,
        label: "Address concentration · 6 hours",
        population:
          "top-1 and top-10 addresses' share of a seller's transfers in the committed 6-hour eth_getLogs sample; measured for the 10 sampled apps, every other host reads not measured; an address is not a buyer",
        unit: "share",
        window: "6 hours",
        source: "public RPC eth_getLogs over the apps' committed payout addresses",
      },
      {
        id: "board.income7d",
        label: "Payee's income 7d",
        population: "the payee's own all-networks 7-day USDC inflow, repeated on each host that shares the payee",
        unit: "USD",
      },
      {
        id: "board.index7d",
        label: "Our index 7d · Base only",
        population: "settlements in our own Base-mainnet events index, joined by lower-cased payee",
        unit: "count",
        source: "our events index (Base mainnet, eip155:8453)",
      },
      {
        id: "board.settledListings",
        dataFile: LISTINGS,
        field: "counts.settled",
        label: "Settled host listings",
        population: "merged host listings with a settlement in the observatory's 7-day window",
        unit: "count",
        window: "listings snapshot 2026-11-30",
        source: "the committed listings artefact",
      },
    ],
  },
];

/**
 * The register's scope (#1917), stated where the definitions live.
 *
 * `SURFACES` scans 3 app pages and 10 components. Every other app page is out of scope until the
 * scope decision in R883, and a page that renders a literal `data-figure` id outside the register
 * must be declared here with that id and a reason. `check-figure-labels.mjs` fails an undeclared
 * file, an undeclared id, and a declared id that is no longer rendered (a stale declaration is a
 * scope claim nobody is checking).
 *
 * The counts are derived by the generator, not typed: the page and component numbers come from the
 * `scanFiles` above, and the total page count from the app tree. `numericDisplayPagesOutOfScope` is
 * quoted from R862 (2026-12-23) because "does this page display a number" is not a property a
 * source scan can settle; R883 decides which of those pages become registered figures.
 */
export const OUT_OF_SCOPE = [
  {
    file: "apps/console/src/components/deck/CalloutsColumn.tsx",
    ids: ["loop-events-24h", "loop-change-24h"],
    reason:
      "the deck's per-row callout figures are the loop API's moving 24h counts, re-rendered per row; they are not a committed capture the register can re-derive, and the scope decision is R883",
  },
  {
    file: "apps/console/src/app/before-payload/page.tsx",
    ids: ["x402stats", "observatory"],
    reason:
      "the ids name two whole cards (each card holds several figures with their own windows), not one number per id; the scope decision is R883",
  },
  {
    file: "apps/console/src/components/arena/ArenaPanels.tsx",
    ids: [
      "chain-host-listings",
      "chain-sellers",
      "external-usd",
      "gross-usd",
      "points",
      "self-funded-usd",
      "seller-delta",
      "seller-reported-transfers-7d",
      "settlement-usd",
      "standing-delta",
      "unknown-usd",
      "window-settlements",
    ],
    reason:
      "the arena's live settlement surfaces (tape, ledger, standings) carry per-render numbers and dynamic ids; the scope decision is R883",
  },
];

/** Every non-empty string field the register entry must carry. */
export const REGISTER_FIELDS = ["id", "label", "population", "unit", "window", "source", "page"];
