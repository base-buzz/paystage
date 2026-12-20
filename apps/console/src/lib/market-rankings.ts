/**
 * The two host-listing rankings that sit beside the payee catalogue (#907), with the #1696
 * payee-receipts-vs-API-sales split and the `largeValueAddress: true` treasury exclusion.
 *
 * The market tab used to publish one table, ranked by transfers, under a copy that called its rows "sellers". A reader could
 * therefore rank by one dimension and read the result as "biggest seller". This module supplies the other two dimensions —
 * transfers and payable income — from the committed observatory provider capture, and states the population, the window and
 * the capture date that every row is drawn from.
 *
 * The rules it keeps:
 *
 *  - **A host listing is not a seller.** Every ranking here is one row per host, and the captions say so. The payee
 *    ranking beside them (the #906 catalogue) is one row per payee, ranked by its host listings.
 *  - **Payable only.** The observatory excludes entries whose 402 challenge declares itself an example/template/demo/unpayable
 *    or whose `payTo` is the zero address. Those hosts are omitted from both rankings; the count is named, never hidden.
 *  - **Payee receipts are not API sales.** The observatory's `income7dUsd` is all USDC received by the payout address on
 *    Base over seven days, whatever the source. An address the observatory flags `largeValueAddress: true` averages over
 *    $20,000 per payer — a treasury, exchange or trading address, not API sales (R638: `developers.ethos.network`
 *    $391,432.94 = 39.6% of the 2026-12-16 $988,248 counted income, one Safe-to-Safe treasury transfer of $391,432.90
 *    plus $0.042195 of x402-scale transfers). The income ranking is therefore **ranked by API sales**: a large-value
 *    payee is excluded from it and named as payee receipts instead.
 *  - **No figure is retyped.** Counts come from `market-observatory.providers.json`; the published income total, the
 *    per-transfer ceiling and the flagged count come from `market-observatory.generated.json`; the named large-value
 *    case comes from the dated `before-payload.source.json` record.
 */
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import PROVIDERS_JSON from "@/lib/market-observatory.providers.json";
import { BEFORE_PAYLOAD } from "@/lib/before-payload";
import {
  API_SALES_DEFINITION,
  INCOME_CLASSIFICATION_RULE,
  LARGE_VALUE_ADDRESS_READ_AT,
  LARGE_VALUE_ADDRESS_SENTENCE,
  LARGE_VALUE_ADDRESS_SOURCE,
  PAYEE_RECEIPTS_DEFINITION,
  classifyIncomeRows,
  type IncomeRow,
} from "@/lib/income-classification";
import { formatCount } from "@/lib/payee-map";

interface ProviderRow extends IncomeRow {
  host: string;
  income7dUsd: number;
  transfers7d: number;
  payers7d: number;
  largeValueAddress?: boolean;
  apiSales7dUsd?: number;
  treasuryTransfer7dUsd?: number;
}

interface ProvidersFile {
  at: string;
  source: string;
  sourceTotal: number;
  fetched: number;
  complete: boolean;
  rows: ProviderRow[];
}

interface ObservatoryFile {
  at: string;
  providers: number;
  withTransfer: number;
  income7dUsd: {
    countedUsd: number;
    excluded: { host: string }[];
    validity?: {
      excluded: { host: string; transfers7d: number }[];
      countedTransfers: number;
      ceiling: { valueUsd: number };
      flaggedCount: number;
    } | null;
  };
}

const PROVIDERS = PROVIDERS_JSON as unknown as ProvidersFile;
const OBSERVATORY = OBSERVATORY_JSON as unknown as ObservatoryFile;

/** The capture every row in these rankings comes from. Never "today". */
export const RANKING_CAPTURE_DATE = PROVIDERS.at;
export const RANKING_SOURCE = PROVIDERS.source;

/** The hosts the observatory's payable-only rule removes. One list, so the two rankings cannot disagree. */
const EXCLUDED_HOSTS = new Set(
  (OBSERVATORY.income7dUsd.validity?.excluded ?? OBSERVATORY.income7dUsd.excluded).map((row) => row.host.trim().toLowerCase()),
);

/** The payable population — every provider in the capture except the example/unpayable/zero-payTo entries. */
export const PAYABLE_PROVIDERS = PROVIDERS.rows.filter((row) => !EXCLUDED_HOSTS.has(row.host.trim().toLowerCase()));

/** The capture's population, stated once. */
export const RANKING_POPULATION = {
  providers: PROVIDERS.rows.length,
  withTransfer: PROVIDERS.rows.filter((row) => row.transfers7d > 0).length,
  payableProviders: PAYABLE_PROVIDERS.length,
  payableWithTransfer: PAYABLE_PROVIDERS.filter((row) => row.transfers7d > 0).length,
  excludedProviders: PROVIDERS.rows.length - PAYABLE_PROVIDERS.length,
  excludedWithTransfer: PROVIDERS.rows.filter(
    (row) => EXCLUDED_HOSTS.has(row.host.trim().toLowerCase()) && row.transfers7d > 0,
  ).length,
} as const;

/** The published payable-only income and the ceiling it was screened with, read from the committed capture. */
export const PAYABLE_INCOME = {
  countedUsd: OBSERVATORY.income7dUsd.countedUsd,
  countedTransfers: OBSERVATORY.income7dUsd.validity?.countedTransfers ?? null,
  ceilingUsd: OBSERVATORY.income7dUsd.validity?.ceiling.valueUsd ?? null,
  flaggedCount: OBSERVATORY.income7dUsd.validity?.flaggedCount ?? null,
} as const;

/** The named large-value case that moved the counted number (R638). Derived from the dated record, never typed. */
export const LARGE_VALUE_CASE = (() => {
  const observed = BEFORE_PAYLOAD.observatory.incomeClassification.largeValuePayees[0];
  return {
    host: observed.host,
    largeValueAddress: observed.largeValueAddress,
    income7dUsd: observed.income7dUsd,
    shareOfCountedPct: observed.shareOfCountedPct,
    countedIncomeUsd: observed.countedIncomeUsd,
    countedIncomeAt: BEFORE_PAYLOAD.observatory.row.at,
    withoutPayeeUsd: observed.withoutPayeeUsd,
    treasuryTransferUsd: observed.onChain.treasuryTransferUsd,
    x402Transfers: observed.onChain.x402Transfers,
    x402TransfersUsd: observed.onChain.x402TransfersUsd,
    x402List: observed.x402List,
    rule: INCOME_CLASSIFICATION_RULE,
    sourceUrl: LARGE_VALUE_ADDRESS_SOURCE,
  };
})();

const usdFixed = (value: number, digits = 2) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/**
 * The definition rendered with the market rankings: payee receipts vs API sales, the observatory's own
 * `largeValueAddress` sentence, and the named case that moved the counted total.
 */
export function payeeReceiptsVsApiSalesDefinition(): string {
  const c = LARGE_VALUE_CASE;
  return (
    `${PAYEE_RECEIPTS_DEFINITION} ${API_SALES_DEFINITION} ` +
    `The observatory's rule: largeValueAddress ${LARGE_VALUE_ADDRESS_SENTENCE} (${LARGE_VALUE_ADDRESS_SOURCE}, read ` +
    `${LARGE_VALUE_ADDRESS_READ_AT}). The case that moved the number: ${c.host} — ${usdFixed(c.income7dUsd)} ` +
    `(${c.shareOfCountedPct}% of the ${usdFixed(c.countedIncomeUsd, 0)} payee receipts counted on ${c.countedIncomeAt}) = ` +
    `one Safe-to-Safe treasury transfer of ${usdFixed(c.treasuryTransferUsd)} plus ${usdFixed(c.x402TransfersUsd, 6)} ` +
    `of x402 transfers (${formatCount(c.x402Transfers)} x402-scale transfers). x402-list's 30-day figure is ` +
    `${usdFixed(c.x402List.usd, 3)} over ${formatCount(c.x402List.transactions)} transactions (max settlement ` +
    `${usdFixed(c.x402List.maxSettlementUsd, 3)}). Without it the counted receipts are ${usdFixed(c.withoutPayeeUsd, 0)}. ` +
    `A largeValueAddress: true payee is therefore not ranked as an API seller: its receipts are labelled separately.`
  );
}

export interface HostRankingRow {
  rank: number;
  host: string;
  value: number;
}

/** The top host listings by USDC transfers in the observatory's 7-day window, payable population only. */
export function transferRanking(limit = 10, rows: readonly ProviderRow[] = PAYABLE_PROVIDERS): HostRankingRow[] {
  return [...rows]
    .filter((row) => row.transfers7d > 0)
    .sort((a, b) => b.transfers7d - a.transfers7d || a.host.localeCompare(b.host))
    .slice(0, limit)
    .map((row, index) => ({ rank: index + 1, host: row.host, value: row.transfers7d }));
}

/**
 * The top host listings by **API sales**, payable population only.
 *
 * The observatory reports payee receipts (`income7dUsd`). A seller host's receipts are its API sales; a payee the
 * observatory flags `largeValueAddress: true` is a treasury/exchange/trading address (R638), so it is excluded from
 * this ranking rather than published as the market's biggest API seller. The receipts stay visible in the definition
 * and in `largeValueReceipts()`.
 */
export function incomeRanking(limit = 10, rows: readonly ProviderRow[] = PAYABLE_PROVIDERS): HostRankingRow[] {
  const classification = classifyIncomeRows(rows);
  return classification.sellerRows
    .map((row) => ({ row, value: row.apiSalesUsd }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value || a.row.host.localeCompare(b.row.host))
    .slice(0, limit)
    .map((entry, index) => ({ rank: index + 1, host: entry.row.host, value: entry.value }));
}

/** `largeValueAddress: true` payees in a capture, with their receipts kept apart from API sales. */
export function largeValueReceipts(rows: readonly ProviderRow[] = PAYABLE_PROVIDERS) {
  return classifyIncomeRows(rows).largeValueRows.map((row) => ({
    host: row.host,
    payeeReceiptsUsd: row.payeeReceiptsUsd,
    apiSalesUsd: row.apiSalesUsd,
    treasuryTransferUsd: row.treasuryTransferUsd,
    transfers7d: row.transfers7d,
    payers7d: row.payers7d,
    largeValueAddress: true,
  }));
}

/** The caption under the transfers ranking: dimension, population, window and capture date. */
export function transfersRankingCaption(): string {
  return (
    `Population: the ${formatCount(RANKING_POPULATION.providers)} providers in the ${RANKING_CAPTURE_DATE} observatory ` +
    `capture; ${formatCount(RANKING_POPULATION.withTransfer)} had a USDC transfer in the 7-day window, and ` +
    `${formatCount(RANKING_POPULATION.excludedWithTransfer)} of the ${formatCount(RANKING_POPULATION.excludedProviders)} ` +
    `excluded example/unpayable/zero-payTo entries had one, leaving ` +
    `${formatCount(RANKING_POPULATION.payableWithTransfer)} payable providers with a transfer. ` +
    `The row is a host listing, not a seller.`
  );
}

/** The caption under the API-sales ranking: payable-only population, ceiling, capture date and the receipts/sales rule. */
export function incomeRankingCaption(): string {
  const ceiling = PAYABLE_INCOME.ceilingUsd === null ? "an unstated ceiling" : `$${PAYABLE_INCOME.ceilingUsd.toFixed(2)}`;
  const flagged = PAYABLE_INCOME.flaggedCount === null ? "an unstated number of" : formatCount(PAYABLE_INCOME.flaggedCount);
  const excludedLargeValue = largeValueReceipts();
  const excludedNote =
    excludedLargeValue.length > 0
      ? ` Excluded from this ranking as largeValueAddress: true treasury receipts: ${excludedLargeValue
          .map((row) => `${row.host} ${usdFixed(row.payeeReceiptsUsd)}`)
          .join("; ")}.`
      : "";
  return (
    `Ranked by API sales, not payee receipts. Population: ${formatCount(RANKING_POPULATION.payableProviders)} payable ` +
    `providers in the ${RANKING_CAPTURE_DATE} observatory capture, after ${formatCount(RANKING_POPULATION.excludedProviders)} ` +
    `example/unpayable/zero-payTo entries left the payable-only total of $${formatCount(PAYABLE_INCOME.countedUsd)} payee ` +
    `receipts. ${flagged} hosts above the ${ceiling}-per-transfer 99th-percentile ceiling are flagged and kept visible.` +
    excludedNote +
    ` Payee receipts are all USDC received by the payout address on Base, whatever the source; a largeValueAddress: true ` +
    `treasury payee is excluded from API sales. The named case is ${LARGE_VALUE_CASE.host}: ` +
    `${usdFixed(LARGE_VALUE_CASE.income7dUsd)} (${LARGE_VALUE_CASE.shareOfCountedPct}% of the ` +
    `${usdFixed(LARGE_VALUE_CASE.countedIncomeUsd, 0)} payee receipts counted on ${LARGE_VALUE_CASE.countedIncomeAt}) = ` +
    `one Safe-to-Safe treasury transfer of ${usdFixed(LARGE_VALUE_CASE.treasuryTransferUsd)} plus ` +
    `${usdFixed(LARGE_VALUE_CASE.x402TransfersUsd, 6)} of x402 transfers — not API sales. ` +
    `The row is a host listing, not a seller.`
  );
}
