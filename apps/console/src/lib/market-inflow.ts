/**
 * **The income is USDC inflow, not x402 revenue (#1792).**
 *
 * `income7dUsd` is the observatory's 7-day USDC received by a payout address on Base, *whatever the
 * source* (the source's own sentence, quoted in `network-coverage.ts`). It is per payee and repeated
 * on every host that shares the payee (R148/R726), and it includes deposits, treasury moves and
 * airdrops as well as x402 settlements. The only test we can make per host is the ratio: income per
 * transfer, against the cheapest call that host advertises. A host averaging far more per transfer
 * than its advertised price cannot be settling x402 calls at that price.
 *
 * This module reads `market-inflow-band.generated.json` — one row per host with a transfer and a
 * positive income, copied from the dated 2026-12-20 observatory capture by
 * `scripts/gen-market-inflow-band.mjs` (no network at read time). Nothing here is typed: every figure
 * is derived from the committed rows, and a row without an advertised price stays *unpriced* rather
 * than being assumed in band.
 */
import CAPTURE_JSON from "@/lib/market-inflow-band.generated.json";
import OBSERVATORY_JSON from "@/lib/market-observatory.generated.json";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
import { compactUsd, incomeExcludingNonReceivable, namesNonReceivablePayee } from "@/lib/non-receivable";

export interface InflowRow {
  host: string;
  income7dUsd: number;
  transfers7d: number;
  payers7d: number;
  /** The cheapest call the host advertises, or null when the capture has no usable price. */
  cheapestUsd: number | null;
  /** #1788: the host's primary payTo (or null when the sweep read none), lower-cased. */
  payee?: string | null;
  /** #1788: every payee the host advertises, so a non-receivable sink in accepts[] excludes the row. */
  payees?: readonly string[];
}

export interface InflowCapture {
  schema: string;
  at: string;
  source: string;
  snapshot: string;
  sha256: string;
  rowsInSource: number;
  rows: number;
  /** #1788: the same-date host sweep each row's payee set was joined to. */
  sweep?: { path: string; at: string; rows: number; sha256: string };
  providers: InflowRow[];
}

export const INFLOW_CAPTURE = CAPTURE_JSON as unknown as InflowCapture;

/**
 * The hosts the committed observatory excludes (a 402 that declares itself an example/template/unpayable,
 * or a zero payTo). They are not sellers, and their inflow is not the market's, so the band never ranks
 * them. The rule is the observatory's own, read from the same committed artefact `market-rankings.ts` uses.
 */
const EXCLUDED_HOSTS = new Set(
  (
    (OBSERVATORY_JSON as { income7dUsd: { excluded: { host: string }[]; validity?: { excluded: { host: string }[] } | null } })
      .income7dUsd.validity?.excluded ?? (OBSERVATORY_JSON as { income7dUsd: { excluded: { host: string }[] } }).income7dUsd.excluded
  ).map((row) => row.host.trim().toLowerCase()),
);

/** One host's row, so a ranking can print the ratio beside the figure it already shows. */
export const INFLOW_BY_HOST: ReadonlyMap<string, InflowRow> = new Map(
  INFLOW_CAPTURE.providers.map((row) => [row.host.trim().toLowerCase(), row]),
);

/**
 * The capture's rows with a non-receivable payee, classified by the shared helper (#1788 / R725).
 * `api.cleave.fi` is here: its $562.7M is a burn address's inflow, not a seller's income.
 */
export const NON_RECEIVABLE_INFLOW_ROWS: InflowRow[] = INFLOW_CAPTURE.providers.filter((row) =>
  namesNonReceivablePayee([row.payee, ...(row.payees ?? [])]),
);

/** The capture with each row's income under the helper's own name, for the exclusion total. */
const INFLOW_EXCLUSION_INPUT = INFLOW_CAPTURE.providers.map((row) => ({ ...row, incomeUsd: row.income7dUsd }));

/** The full capture's exclusion: included total, excluded non-receivable amount, raw host sum. */
export const INFLOW_EXCLUSION = incomeExcludingNonReceivable(INFLOW_EXCLUSION_INPUT);

/** The capture's rows minus the excluded hosts and non-receivable payees: the payable population the band ranks. */
export const PAYABLE_INFLOW_ROWS: InflowRow[] = INFLOW_CAPTURE.providers.filter(
  (row) => !EXCLUDED_HOSTS.has(row.host.trim().toLowerCase()) && !namesNonReceivablePayee([row.payee, ...(row.payees ?? [])]),
);

/** The exclusion line for the band's own caption: what left the rows before the band sums anything. */
export function inflowExclusionSentence(): string {
  if (NON_RECEIVABLE_INFLOW_ROWS.length === 0) return "No host in this capture names a non-receivable payee, so none was excluded.";
  const names = NON_RECEIVABLE_INFLOW_ROWS.map((row) => row.host).join(", ");
  const zero = NON_RECEIVABLE_INFLOW_ROWS.some((row) =>
    [row.payee, ...(row.payees ?? [])].some((value) => typeof value === "string" && /^0x0{40}$/.test(value.toLowerCase())),
  );
  const share =
    INFLOW_EXCLUSION.excludedShareOfRawSum === null
      ? "share not measured"
      : `${(INFLOW_EXCLUSION.excludedShareOfRawSum * 100).toFixed(1)}% of the ${compactUsd(INFLOW_EXCLUSION.rawSumUsd)} raw host sum`;
  return `Non-receivable excluded before the band: ${compactUsd(INFLOW_EXCLUSION.excludedSumUsd)} (${zero ? "zero address" : "non-receivable"}; ${names}; ${share}); none of it is in the band or its totals`;
}

/** The excluded rows as a compact list: `api.cleave.fi $562.7M`. */
export function nonReceivableInflowList(): string {
  return NON_RECEIVABLE_INFLOW_ROWS.map((row) => `${row.host} ${compactUsd(row.income7dUsd)}`).join(", ");
}

export const INFLOW_CAPTURE_DATE = INFLOW_CAPTURE.at;
export const INFLOW_WINDOW_DAYS = 7;

/**
 * The definition of `income7dUsd`, in one sentence, including what it does **not** exclude.
 *
 * This is the field's meaning, not a caveat bolted on: the source sums every USDC receipt to the
 * payout address, so non-x402 inflows are inside the number by construction.
 */
export const INCOME7DUSD_DEFINITION =
  "income7dUsd is 7-day USDC inflow to the payee's payout address on Base, whatever the source " +
  "(the observatory's own definition), per payee and repeated on each host that shares the payee";

/** Whether the field includes non-x402 inflows. It does, and no committed capture can remove them. */
export const INCOME7DUSD_INCLUDES_NON_X402 = true;

/** The one-line label every income figure gets. */
export const INFLOW_LABEL = "USDC inflow";

/**
 * A host's or payee's USDC inflow divided by its reported transfers. `null` when there is no
 * transfer count, so a surface prints `not measured` rather than a zero or an invented average.
 */
export function perTransferIncome(incomeUsd: number, transfers: number | null | undefined): number | null {
  if (!Number.isFinite(incomeUsd) || typeof transfers !== "number" || !Number.isFinite(transfers) || transfers <= 0) return null;
  return incomeUsd / transfers;
}

/**
 * The caveat a surface must carry wherever it prints an income figure or an income ranking.
 * `scripts/check-inflow-caveat.mjs` fails a surface that prints one without it.
 */
export const INFLOW_CAVEAT =
  "USDC inflow, not x402 revenue: the figure is every USDC receipt to the payout address on Base, " +
  "whatever the source, so it includes deposits, treasury moves and airdrops beside any x402 payments";

/** The marker a surface can render instead of the constant; the check accepts either. */
export const INFLOW_CAVEAT_ATTRIBUTE = "data-inflow-caveat";

export type BandStatus = "in-band" | "above-band" | "unpriced";

export interface BandVerdict {
  status: BandStatus;
  /** Income divided by transfers; null when the row has no transfer. */
  perTransferUsd: number | null;
  /** The advertised price the ratio is compared with; null when unpriced. */
  cheapestUsd: number | null;
  /** perTransfer ÷ cheapest, so a reader sees how far out of band a row is; null when either side is missing. */
  multipleOfPrice: number | null;
}

/**
 * Classify one host by its own ratio against its own advertised price.
 *
 * A transfer's average at or below the cheapest advertised call is **in band** — consistent with x402
 * payments at that price (or a mix of x402 and smaller receipts). Above it, the average cannot be an
 * x402 call at the advertised price, so the row is **above band**: its income is a larger USDC inflow.
 * No price means the question cannot be asked, and the row says so.
 */
export function bandFor(row: InflowRow): BandVerdict {
  const perTransferUsd = row.transfers7d > 0 ? row.income7dUsd / row.transfers7d : null;
  const cheapestUsd = row.cheapestUsd !== null && row.cheapestUsd > 0 ? row.cheapestUsd : null;
  if (perTransferUsd === null || cheapestUsd === null) {
    return { status: "unpriced", perTransferUsd, cheapestUsd, multipleOfPrice: null };
  }
  const multipleOfPrice = perTransferUsd / cheapestUsd;
  return { status: multipleOfPrice <= 1 ? "in-band" : "above-band", perTransferUsd, cheapestUsd, multipleOfPrice };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export interface InflowTotals {
  /** Host rows in the capture with a transfer and a positive income. */
  hosts: number;
  /** The same income value can sit on many hosts; this is how many distinct values there are (a payee proxy, R726). */
  distinctIncomeValues: number;
  /** Sum over host rows. It double counts a shared payee, which is why the distinct-value total is beside it. */
  summedUsd: number;
  /** Sum of distinct income values: the per-payee value counted once, as R726 deduplicated it. */
  dedupedUsd: number;
  transfers: number;
  pricedHosts: number;
  inBandHosts: number;
  aboveBandHosts: number;
  unpricedHosts: number;
  /** Host rows whose ratio is within the 99th-percentile income-per-transfer ceiling the snapshot publishes. */
  withinCeilingHosts: number;
  inBandIncomeUsd: number;
  inBandTransfers: number;
  /** The share of the deduped income that sits in rows at or below their advertised price. */
  inBandShareOfDeduped: number | null;
  ceilingUsd: number | null;
}

/** Every aggregate the board prints, derived from the rows and the capture's published ceiling. */
export function inflowTotals(rows: InflowRow[] = PAYABLE_INFLOW_ROWS, ceilingUsd: number | null = null): InflowTotals {
  const values = new Set<number>();
  let summedUsd = 0;
  let transfers = 0;
  let pricedHosts = 0;
  let inBandHosts = 0;
  let aboveBandHosts = 0;
  let unpricedHosts = 0;
  let withinCeilingHosts = 0;
  let inBandIncomeUsd = 0;
  let inBandTransfers = 0;
  /** #1788: a non-receivable payee never enters a total, even if a caller passes the raw capture. */
  const excluded = incomeExcludingNonReceivable(rows.map((row) => ({ ...row, incomeUsd: row.income7dUsd })));
  for (const row of excluded.includedRows) {
    values.add(row.income7dUsd);
    summedUsd += row.income7dUsd;
    transfers += row.transfers7d;
    const band = bandFor(row);
    if (band.status === "unpriced") unpricedHosts += 1;
    else {
      pricedHosts += 1;
      if (band.status === "in-band") {
        inBandHosts += 1;
        inBandIncomeUsd += row.income7dUsd;
        inBandTransfers += row.transfers7d;
      } else aboveBandHosts += 1;
    }
    if (ceilingUsd !== null && band.perTransferUsd !== null && band.perTransferUsd <= ceilingUsd) withinCeilingHosts += 1;
  }
  const dedupedUsd = [...values].reduce((sum, value) => sum + value, 0);
  return {
    hosts: excluded.includedRows.length,
    distinctIncomeValues: values.size,
    summedUsd: round2(summedUsd),
    dedupedUsd: round2(dedupedUsd),
    transfers,
    pricedHosts,
    inBandHosts,
    aboveBandHosts,
    unpricedHosts,
    withinCeilingHosts,
    inBandIncomeUsd: round2(inBandIncomeUsd),
    inBandTransfers,
    inBandShareOfDeduped: dedupedUsd > 0 ? inBandIncomeUsd / dedupedUsd : null,
    ceilingUsd,
  };
}

/**
 * The top host rows by inflow, one per distinct income value.
 *
 * The dedupe matters: ax1's two hostnames each report the same $14,625.85, and listing both would
 * read as two sellers. Identical income values are R726's payee proxy, and the row says so.
 */
export function topInflowRows(limit = 10, rows: InflowRow[] = PAYABLE_INFLOW_ROWS): InflowRow[] {
  const seen = new Set<number>();
  const out: InflowRow[] = [];
  /** #1788: even a raw capture cannot put a non-receivable payee into the ranking. */
  const payable = rows.filter((row) => !namesNonReceivablePayee([row.payee, ...(row.payees ?? [])]));
  for (const row of [...payable].sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host))) {
    if (seen.has(row.income7dUsd)) continue;
    seen.add(row.income7dUsd);
    out.push(row);
    if (out.length === limit) break;
  }
  return out;
}

/** `$7,829` · `$85.51` · `$0.0184` · `$0.000034` — small values keep their significant digits. */
export function money(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "not measured";
  if (value >= 1) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (value >= 0.01) return `$${value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}`;
  if (value >= 0.0001) return `$${value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
  return `$${value.toPrecision(2)}`;
}

/** `1,487` */
export function count(value: number): string {
  return value.toLocaleString("en-US");
}

/** `$7,829/tx vs $0.001 advertised` for one host, or `$124.58/tx, no advertised price`. */
export function perTransferLabel(row: InflowRow): string {
  const band = bandFor(row);
  if (band.perTransferUsd === null) return "no transfer, no ratio";
  if (band.cheapestUsd === null) return `${money(band.perTransferUsd)}/tx, no advertised price`;
  return `${money(band.perTransferUsd)}/tx vs ${money(band.cheapestUsd)} advertised`;
}

/** The band sentence for one host, including how far out it is when above. */
export function bandSentence(row: InflowRow): string {
  const band = bandFor(row);
  if (band.status === "unpriced") return band.cheapestUsd === null ? "no advertised price, so the band cannot be tested" : "no transfer to average";
  if (band.status === "in-band") return "at or below its advertised price: consistent with x402-scale transfers";
  return `${band.multipleOfPrice?.toLocaleString("en-US", { maximumFractionDigits: 0 })}× its advertised price: not x402 payments at that price`;
}

/**
 * The page's own statement of what the top incomes are, generated from the rows.
 *
 * It names the top rows with their ratio and price, and ax1 as the one cluster in band. Every number
 * in it comes from the capture, so a regenerated snapshot changes the sentence rather than being
 * silently accepted.
 */
export function topInflowSentence(limit = 4): string {
  const rows = topInflowRows(limit);
  const named = rows.map((row) => `${row.host} ${perTransferLabel(row)}`).join("; ");
  // Scope "only" to the ten largest de-duplicated payee clusters: the host ranking also contains
  // hosts outside the receivable-payee set (e.g. dtelecom), and an unscoped "only" would be false.
  const clusterRows = PAYEE_CLUSTERS.topClusters
    .map((cluster) => ({ cluster, row: INFLOW_BY_HOST.get(cluster.label.trim().toLowerCase()) }))
    .filter(
      (entry): entry is { cluster: (typeof PAYEE_CLUSTERS.topClusters)[number]; row: InflowRow } =>
        entry.row !== undefined &&
        Math.abs(entry.row.income7dUsd - entry.cluster.incomeUsd) <= 0.01 &&
        bandFor(entry.row).status === "in-band",
    );
  const clusterPart =
    clusterRows.length === 1
      ? `; among the ten largest de-duplicated payee clusters, only ${clusterRows[0].row.host} matches its price (${perTransferLabel(clusterRows[0].row)})`
      : clusterRows.length > 1
        ? `; among the ten largest de-duplicated payee clusters, ${clusterRows.map((entry) => `${entry.row.host} (${perTransferLabel(entry.row)})`).join(", ")} match their prices`
        : "";
  return `The top incomes are inflows, not x402 revenue: ${named}${clusterPart}.`;
}

/** The caveat plus the definition, as one paragraph a surface can render. */
export function inflowCaveatSentence(): string {
  return `${INFLOW_CAVEAT}. ${INCOME7DUSD_DEFINITION}.`;
}
