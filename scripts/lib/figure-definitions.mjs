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
        label: "Providers listed · directory capture",
        population: "providers the observatory lists in its capture (the directory), not the number with a priced path",
        unit: "count",
      },
      {
        id: "observatory.withTransfer",
        field: "withTransfer",
        label: "Providers with a transfer · 7 days observatory",
        population: "providers with at least one USDC transfer to their payout address",
        unit: "count",
      },
      {
        id: "observatory.top10Share",
        field: "top10Share",
        label: "Top-10 share · observatory USDC transfers",
        population: "the ten largest payees' share of the observatory capture's reported USDC transfers",
        unit: "share",
      },
      {
        id: "observatory.income",
        field: "income7dUsd.countedUsd",
        label: "Counted income 7d · observatory payout-address transfers",
        population: "USDC transfers to payout addresses in the capture, networks as the source reports them, after the exclusion rules",
        unit: "USD",
      },
      {
        id: "observatory.reported",
        field: "income7dUsd.countedUsd",
        label: "Facilitator-reported settlements · 7 days",
        population: "settlements to seller payees in the capture, before the organic subtraction",
        unit: "USD",
      },
      {
        id: "observatory.organic",
        field: "income7dUsd.countedUsd",
        label: "Organic settlements · 7 days, excluded facilitators removed",
        population: "reported settlements minus settlements to excluded facilitator addresses",
        unit: "USD",
      },
      {
        id: "x402share.count",
        dataFile: X402_SHARE,
        field: "windows.0.known.count",
        label: "x402 share · Base USDC by count, 1 hour",
        population: "USDC transfers to known x402 payTo addresses, of all USDC transfers in the hour",
        unit: "count",
        window: "1 hour",
        source: "eth_getLogs over USDC on Base (eip155:8453)",
      },
      {
        id: "x402share.value",
        dataFile: X402_SHARE,
        field: "windows.0.known.usd",
        label: "x402 share · Base USDC by value, 1 hour",
        population: "USDC value to known x402 payTo addresses, of all USDC value in the hour",
        unit: "USD",
        window: "1 hour",
        source: "eth_getLogs over USDC on Base (eip155:8453)",
      },
      {
        id: "lab.supply.accepts",
        dataFile: CENSUS,
        field: "supply.accepts",
        label: "Advertised accepts · facilitator catalogue",
        population: "accepts in the advertised payee catalogue",
        unit: "count",
        window: "catalogue capture 2026-12-05",
        source: "https://facilitator.payai.network/discovery/resources",
      },
      {
        id: "lab.discovery.origins",
        dataFile: DISCOVERY,
        field: "denominator",
        label: "Origins crawled · discovery surfaces",
        population: "origins in the tools atlas crawl",
        unit: "count",
        window: "crawl 2026-11-29",
        source: "the committed tools atlas",
      },
      {
        id: "lab.header.bytes",
        dataFile: HEADER,
        field: "headerBytes",
        label: "Payment-Required header size · five clients",
        population: "the generated Payment-Required header measured through five HTTP clients",
        unit: "bytes",
        window: "measured 2026-11-30",
        source: "the large-header client matrix",
      },
      {
        id: "lab.channel.attribution",
        label: "Channel-attributed events · 7 days, our probes excluded",
        population: "events attributed to a listing channel, excluding our own probe and unknown-agent traffic",
        unit: "count",
        window: "7 days",
        source: "our events index",
      },
      {
        id: "lab.demand.sources",
        label: "Demand sources · latest market_demand row",
        population: "sources in the latest market_demand row",
        unit: "count",
        window: "the latest market_demand row",
        source: "the market_demand table",
      },
      {
        id: "lab.repeat.payers",
        label: "Repeat vs one-off wallets · 6 h eth_getLogs sample",
        population: "payer wallets per seller in the 6-hour eth_getLogs sample",
        unit: "count",
        window: "6 hours",
        source: "market-payer-concentration.generated.json",
      },
      {
        id: "lab.movement.concentration",
        label: "Top-10 concentration · movement series, accepts",
        population: "top-10 payees' share of accepts, one point per series day",
        unit: "share",
        window: "each series day",
        source: "the market_supply series",
      },
      {
        id: "lab.supply.concentration",
        dataFile: CENSUS,
        field: "supply.topTenShare",
        label: "Top-10 share · census advertised accepts",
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
    scanFiles: [PAYEES_PAGE],
    dataFile: PAYEES,
    context: (market) => {
      const captured = market.sources?.volume?.captureAt;
      const sweep = market.sources?.payeeSweep?.sweepDate;
      return {
        window: captured ? `7-day market join (volume captured ${captured})` : null,
        source: sweep ? `the ${sweep} payee sweep joined to the ${captured} observatory volume capture` : null,
      };
    },
    figures: [
      {
        id: "market.payees.count",
        field: "totals.payees",
        label: "Distinct payees with volume · 7-day market join",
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
        label: "Payee income · relative index, 7-day market join",
        population: "payee income after the no-address block leaves the total; a relative index, not settled value",
        unit: "USD",
      },
      {
        id: "market.payees.concentration.topTwo",
        field: "concentration.topTwo.share",
        label: "Top-two share · de-duplicated market-join transfers",
        population: "the two largest payees' share of the 7-day market join's de-duplicated transfers",
        unit: "share",
      },
      {
        id: "market.payees.catalogue.concentration",
        dataFile: PAYEE_VIEW,
        field: "concentration.cuts.0.share",
        label: "Top-10 share · advertised accepts, payee sweep catalogue",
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
        label: "Income counted · top-50 sellers, per-chain",
        population: "the top-50 sellers whose only advertised chain lets the split count their income",
        unit: "USD",
      },
      {
        id: "market.chainSplit.countedShare",
        field: "latest.split.shareOfIncomeCounted",
        label: "Share of income · counted share of the split",
        population: "the counted sellers' income as a share of the top-50 sellers' income",
        unit: "share",
      },
      {
        id: "market.chainSplit.payerConcentration",
        dataFile: PAYER_CONCENTRATION,
        field: "apps.0.topPayerShare",
        label: "Top payer share · 6 h eth_getLogs, all apps",
        population: "distinct payer wallets per app over an eth_getLogs sample",
        unit: "share",
        window: "6 hours",
        source: "public RPC eth_getLogs over the apps' committed payout addresses",
      },
      {
        id: "market.chainSplit.distinctPayers",
        dataFile: PAYER_CONCENTRATION,
        field: "sample.distinctPayers",
        label: "Distinct payer wallets · 6 h eth_getLogs sample",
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
        label: "Host-listing settlements · 7 days",
        population: "host listings in the observatory's source-reported 7-day window",
        unit: "count",
      },
      {
        id: "board.wallets7d",
        label: "Payer wallets · 7 days observatory",
        population: "distinct payer wallet addresses in the same 7-day window; a wallet is not a buyer",
        unit: "count",
      },
      {
        id: "board.income7d",
        label: "Payee's income 7d · deduplicated per payee",
        population: "the payee's own all-networks 7-day USDC inflow, repeated on each host that shares the payee",
        unit: "USD",
      },
      {
        id: "board.index7d",
        label: "Our index · Base only, 7 days",
        population: "settlements in our own Base-mainnet events index, joined by lower-cased payee",
        unit: "count",
        source: "our events index (Base mainnet, eip155:8453)",
      },
      {
        id: "board.settledListings",
        dataFile: LISTINGS,
        field: "counts.settled",
        label: "Settled host listings · listings snapshot",
        population: "merged host listings with a settlement in the observatory's 7-day window",
        unit: "count",
        window: "listings snapshot 2026-11-30",
        source: "the committed listings artefact",
      },
    ],
  },
];

/** Every non-empty string field the register entry must carry. */
export const REGISTER_FIELDS = ["id", "label", "population", "unit", "window", "source", "page"];
