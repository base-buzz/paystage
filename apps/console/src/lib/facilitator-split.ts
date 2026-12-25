/**
 * **The facilitator split is a 20-address pool, not one address (#1961 / R870).**
 *
 * R870 fetched the transaction sender (`tx.from`) for all 53,762 distinct transfer hashes in the
 * R756 logs (53,767 USDC transfers, $1,208.52, 407 payees) and found 94 settlement addresses:
 *
 *  - the **20-address pool** settles 53,514 transfers (99.5% by count) carrying $811.51 (67.2% by value);
 *  - the **residual 74 addresses** settle 253 transfers (0.5% by count) carrying $397.01 (32.8% by value),
 *    including 67 self-settled transfers (0.12% by count) carrying $381.90 (31.6% by value);
 *  - 101 of 407 payees have more than one settler, and the two largest payees are each settled by all 20
 *    pool addresses;
 *  - no single pool address dominates: each settles about 2,700 transfers (4.9–5.1% by count).
 *
 * The numbers live in `facilitator-split.record.json`, transcribed from R870's committed research JSON
 * with the R756 logs hash and window. This module types the record and derives every label and
 * sentence; it types no figure. Two rules are enforced in code so a surface cannot undo them:
 *
 *  1. a facilitator metric states whether it is **by count** or **by value** (`facilitatorFigureProblems`);
 *  2. a facilitator figure is the pool's share, never one address's share, and per-payee attribution
 *     sums across every settler (`attributePayeesAcrossSettlers`).
 */
import RECORD from "@/lib/facilitator-split.record.json";

export type FacilitatorMetricDimension = "count" | "value";
export type FacilitatorMetricGroup = "pool" | "residual" | "selfSettled";

export interface FacilitatorSplitMetric {
  id: string;
  group: FacilitatorMetricGroup;
  dimension: FacilitatorMetricDimension;
  label: string;
  addresses?: number;
  value: number;
  sharePct: number;
  /** A one-address figure (rejected by the guard). Present only in a malformed fixture. */
  address?: string;
  scope?: string;
}

export interface FacilitatorSplitRecord {
  schema: string;
  recordedOn: string;
  measuredAt: string;
  sources: {
    research: string;
    researchJson: string;
    logs: { path: string; sha256: string; fromBlock: number; toBlock: number; rows: number };
    txSenders: { requestedHashes: number; errors: number; method: string };
  };
  window: { fromBlock: number; toBlock: number; hours: number; label: string };
  totals: { settlementAddresses: number; transfers: number; usdc: number; payees: number; payers: number };
  pool: {
    label: string;
    addresses: number;
    transfers: number;
    shareOfTransfersPct: number;
    usdc: number;
    shareOfUsdcPct: number;
    maxSingleAddressSharePct: number;
    perAddressNote: string;
  };
  residual: {
    label: string;
    addresses: number;
    transfers: number;
    shareOfTransfersPct: number;
    usdc: number;
    shareOfUsdcPct: number;
  };
  selfSettled: {
    label: string;
    subsetOf: string;
    transfers: number;
    shareOfTransfersPct: number;
    usdc: number;
    shareOfUsdcPct: number;
  };
  payees: {
    total: number;
    withMoreThanOneSettler: number;
    rule: string;
    largest: Array<{ payee: string; label: string; transfers: number; settlers: number }>;
  };
  largestPayment: { usdc: number; selfSettled: boolean; txFrom: string; payeePrefix: string };
  poolSettlerEqualsPayer: number;
  metrics: FacilitatorSplitMetric[];
  attributionRule: string;
}

export const FACILITATOR_SPLIT = RECORD as unknown as FacilitatorSplitRecord;

const COUNT = new Intl.NumberFormat("en-US");
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatSplitCount(value: number): string {
  return COUNT.format(value);
}

export function formatSplitUsd(value: number): string {
  return USD.format(value);
}

/** Keep two decimals for sub-1% shares such as 0.12%, one otherwise (99.5%, 0.5%, 32.8%). */
export function formatSplitPct(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  return `${value.toFixed(value < 1 && Math.abs(value * 10 - Math.round(value * 10)) > 1e-9 ? 2 : 1)}%`;
}

/** The metric for one group and basis, with no default dimension: the caller must name count or value. */
export function facilitatorMetric(
  record: FacilitatorSplitRecord,
  group: FacilitatorMetricGroup,
  dimension: FacilitatorMetricDimension,
): FacilitatorSplitMetric {
  const found = record.metrics.find((metric) => metric.group === group && metric.dimension === dimension);
  if (!found) throw new Error(`facilitator-split: no ${group}/${dimension} metric in the record`);
  return found;
}

/**
 * One facilitator figure with its basis spelled out: e.g.
 * `53,514 transfers — 99.5% by count` or `$811.51 USDC — 67.2% by value`.
 */
export function formatFacilitatorMetric(
  metric: FacilitatorSplitMetric,
  record: FacilitatorSplitRecord = FACILITATOR_SPLIT,
): string {
  const problems = facilitatorFigureProblems(metric, record);
  if (problems.length > 0) throw new Error(`facilitator-split: ${problems.join("; ")}`);
  const value =
    metric.dimension === "count"
      ? `${formatSplitCount(metric.value)} transfers`
      : `${formatSplitUsd(metric.value)} USDC`;
  return `${value} — ${formatSplitPct(metric.sharePct)} by ${metric.dimension}`;
}

/** The sentence published beside the split, with every figure derived from the record. */
export function facilitatorSplitHeadline(record: FacilitatorSplitRecord = FACILITATOR_SPLIT): string {
  const { totals, pool, residual, selfSettled, payees } = record;
  const countMetric = (group: FacilitatorMetricGroup) => facilitatorMetric(record, group, "count");
  const valueMetric = (group: FacilitatorMetricGroup) => facilitatorMetric(record, group, "value");
  return (
    `The settlement address (\`tx.from\`) is a ${pool.label}, not one address: ` +
    `${formatSplitCount(pool.transfers)} of ${formatSplitCount(totals.transfers)} transfers ` +
    `(${formatSplitPct(countMetric("pool").sharePct)} by count) carry ${formatSplitUsd(pool.usdc)} ` +
    `(${formatSplitPct(valueMetric("pool").sharePct)} by value). ` +
    `The residual ${residual.addresses} addresses carry ${formatSplitCount(residual.transfers)} transfers ` +
    `(${formatSplitPct(countMetric("residual").sharePct)} by count) / ${formatSplitUsd(residual.usdc)} ` +
    `(${formatSplitPct(valueMetric("residual").sharePct)} by value), including ${formatSplitCount(selfSettled.transfers)} ` +
    `self-settled transfers (${formatSplitPct(countMetric("selfSettled").sharePct)} by count) carrying ` +
    `${formatSplitUsd(selfSettled.usdc)} (${formatSplitPct(valueMetric("selfSettled").sharePct)} by value). ` +
    `${formatSplitCount(payees.withMoreThanOneSettler)} of ${formatSplitCount(payees.total)} payees have more than one settler; ` +
    `the two largest payees are each settled by all ${pool.addresses} pool addresses, evenly.`
  );
}

/** The per-payee rule, stated beside the per-payee counts. */
export function facilitatorPayeeRule(record: FacilitatorSplitRecord = FACILITATOR_SPLIT): string {
  return record.payees.rule;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isUsd(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * The guard the row asks for: a facilitator figure must name count or value, and it must be the
 * pool's share, never one address's share.
 *
 * Refused:
 *  - a metric with no dimension, or whose label does not say `by count` / `by value`;
 *  - a metric scoped to one address (`address` field, `scope: "address"`, or `addresses: 1`);
 *  - a pool metric whose share is at or below the largest single pool address's share (5.1%).
 */
export function facilitatorFigureProblems(
  metric: FacilitatorSplitMetric,
  record: FacilitatorSplitRecord = FACILITATOR_SPLIT,
): string[] {
  const problems: string[] = [];
  const id = metric?.id ?? "(unnamed)";
  if (!metric || typeof metric !== "object") return [`metric ${id} is not an object`];
  if (metric.dimension !== "count" && metric.dimension !== "value") {
    problems.push(`metric ${id} does not name count or value`);
  } else if (typeof metric.label !== "string" || !metric.label.toLowerCase().includes(`by ${metric.dimension}`)) {
    problems.push(`metric ${id} label must name its basis as "by ${metric.dimension}"`);
  }
  const addressScoped =
    typeof metric.address === "string" && metric.address.trim() !== "" ||
    metric.scope === "address" ||
    metric.addresses === 1;
  if (addressScoped) {
    problems.push(`metric ${id} is one address's share, not the facilitator pool`);
  }
  if (metric.group === "pool") {
    if (typeof metric.addresses === "number" && metric.addresses !== record.pool.addresses) {
      problems.push(
        `metric ${id} carries ${metric.addresses} address(es), not the ${record.pool.addresses}-address pool`,
      );
    }
    if (typeof metric.sharePct === "number" && metric.sharePct <= record.pool.maxSingleAddressSharePct) {
      problems.push(
        `metric ${id} is ${formatSplitPct(metric.sharePct)}, at or below one pool address's maximum ` +
          `${formatSplitPct(record.pool.maxSingleAddressSharePct)} — one address's share, not the pool's`,
      );
    }
  }
  return problems;
}

const approx = (a: number, b: number, tolerance = 0.011) => Math.abs(a - b) <= tolerance;

/** Schema and arithmetic guard for the committed record. Empty list = publishable. */
export function facilitatorSplitProblems(file: unknown): string[] {
  const problems: string[] = [];
  if (file === null || typeof file !== "object") return ["the facilitator split record is not an object"];
  const record = file as Partial<FacilitatorSplitRecord>;
  if (record.schema !== "paystage-facilitator-split/v1") {
    problems.push("`schema` is not paystage-facilitator-split/v1");
  }
  if (typeof record.recordedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.recordedOn)) {
    problems.push("`recordedOn` is not a YYYY-MM-DD date");
  }
  if (typeof record.measuredAt !== "string" || Number.isNaN(Date.parse(record.measuredAt))) {
    problems.push("`measuredAt` is not an ISO timestamp");
  }
  const logs = record.sources?.logs;
  if (!logs || typeof logs.path !== "string" || logs.path.length === 0) {
    problems.push("`sources.logs.path` is missing");
  } else if (typeof logs.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(logs.sha256)) {
    problems.push("`sources.logs.sha256` is not a sha256");
  }

  const totals = record.totals;
  const pool = record.pool;
  const residual = record.residual;
  const self = record.selfSettled;
  const payees = record.payees;
  if (!totals || !pool || !residual || !self || !payees) {
    return [...problems, "one of totals / pool / residual / selfSettled / payees is missing"];
  }

  if (!isCount(totals.transfers) || !isUsd(totals.usdc) || !isCount(totals.settlementAddresses)) {
    problems.push("`totals` is missing a count or value");
  }
  if (pool.addresses !== 20) problems.push(`the split is a ${pool.addresses}-address pool, not the 20-address pool`);
  if (typeof pool.label !== "string" || !/pool/i.test(pool.label)) {
    problems.push("`pool.label` does not call the settler a pool");
  }
  if (!isCount(pool.addresses) || pool.addresses < 2) {
    problems.push("`pool.addresses` must be at least two — one address is not a pool");
  }
  if (!isCount(residual.addresses) || residual.addresses < 1) problems.push("`residual.addresses` is not a positive count");
  if (isCount(totals.settlementAddresses) && isCount(pool.addresses) && isCount(residual.addresses)) {
    if (pool.addresses + residual.addresses !== totals.settlementAddresses) {
      problems.push(
        `pool ${pool.addresses} + residual ${residual.addresses} addresses ≠ ${totals.settlementAddresses} settlement addresses`,
      );
    }
  }
  if (isCount(totals.transfers) && isCount(pool.transfers) && isCount(residual.transfers)) {
    if (pool.transfers + residual.transfers !== totals.transfers) {
      problems.push(`pool ${pool.transfers} + residual ${residual.transfers} transfers ≠ ${totals.transfers}`);
    }
  }
  if (isUsd(totals.usdc) && isUsd(pool.usdc) && isUsd(residual.usdc)) {
    if (!approx(pool.usdc + residual.usdc, totals.usdc)) {
      problems.push(`pool ${pool.usdc} + residual ${residual.usdc} USDC ≠ ${totals.usdc}`);
    }
  }
  if (!isCount(self.transfers) || !isUsd(self.usdc)) problems.push("`selfSettled` is missing a count or value");
  else if (isCount(residual.transfers) && isUsd(residual.usdc)) {
    if (self.transfers > residual.transfers) problems.push("self-settled transfers exceed the residual transfers");
    if (self.usdc > residual.usdc + 0.011) problems.push("self-settled value exceeds the residual value");
  }
  if (record.poolSettlerEqualsPayer !== 0) {
    problems.push("`poolSettlerEqualsPayer` must be 0 — no pool address is a payer");
  }

  /** Stored shares must re-derive from the counts/values within rounding of one decimal place. */
  const shareChecks: Array<[string, number | undefined, number, number]> = [
    ["pool count", pool.shareOfTransfersPct, pool.transfers, totals.transfers],
    ["pool value", pool.shareOfUsdcPct, pool.usdc, totals.usdc],
    ["residual count", residual.shareOfTransfersPct, residual.transfers, totals.transfers],
    ["residual value", residual.shareOfUsdcPct, residual.usdc, totals.usdc],
    ["self-settled count", self.shareOfTransfersPct, self.transfers, totals.transfers],
    ["self-settled value", self.shareOfUsdcPct, self.usdc, totals.usdc],
  ];
  for (const [name, stored, part, whole] of shareChecks) {
    if (typeof stored !== "number" || !Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) {
      problems.push(`${name} share is not a number with a positive denominator`);
      continue;
    }
    const expected = (part / whole) * 100;
    if (Math.abs(stored - expected) > 0.07) {
      problems.push(`${name} share ${stored}% does not re-derive from ${part}/${whole} (${expected.toFixed(2)}%)`);
    }
  }

  if (!isCount(payees.total) || !isCount(payees.withMoreThanOneSettler)) {
    problems.push("`payees` is missing its total or multi-settler count");
  } else if (payees.withMoreThanOneSettler > payees.total) {
    problems.push("`payees.withMoreThanOneSettler` exceeds `payees.total`");
  }
  if (typeof payees.rule !== "string" || !/sums?.*settlers?/i.test(payees.rule) || !/never one/i.test(payees.rule)) {
    problems.push("`payees.rule` does not state that per-payee attribution sums across settlers and is never one settler's share");
  }
  if (typeof record.attributionRule !== "string" || !/never one address/i.test(record.attributionRule)) {
    problems.push("`attributionRule` does not say a facilitator share is never one address's share");
  }
  if (Array.isArray(payees.largest)) {
    for (const row of payees.largest) {
      if (!row || typeof row.payee !== "string" || !/^0x[0-9a-f]{40}$/i.test(row.payee)) {
        problems.push("a largest payee has no full address");
      }
      if (!isCount(row?.transfers) || !isCount(row?.settlers) || row.settlers < 1) {
        problems.push(`largest payee ${row?.label ?? "?"} has no transfer/settler count`);
      } else if (row.settlers > pool.addresses) {
        problems.push(`largest payee ${row.label} names ${row.settlers} settlers, more than the ${pool.addresses}-address pool`);
      }
    }
  } else {
    problems.push("`payees.largest` is missing");
  }

  if (!Array.isArray(record.metrics) || record.metrics.length === 0) {
    problems.push("`metrics` is missing — every facilitator metric must name count or value");
  } else {
    const seen = new Set<string>();
    for (const metric of record.metrics) {
      problems.push(...facilitatorFigureProblems(metric, record as FacilitatorSplitRecord));
      if (metric?.group && metric?.dimension) seen.add(`${metric.group}.${metric.dimension}`);
    }
    for (const key of [
      "pool.count",
      "pool.value",
      "residual.count",
      "residual.value",
      "selfSettled.count",
      "selfSettled.value",
    ]) {
      if (!seen.has(key)) problems.push(`the record has no ${key} metric`);
    }
  }
  return problems;
}

/** A transfer row carrying the payee and the transaction sender (`tx.from`) that settled it. */
export interface SettlerAttributionTransfer {
  payee: string;
  settler: string;
  amountUsdc: number;
}

export interface PayeeSettlerAttribution {
  payee: string;
  transfers: number;
  usdc: number;
  settlers: string[];
  settlerCount: number;
  bySettler: Array<{ settler: string; transfers: number; usdc: number }>;
}

/**
 * **Per-payee attribution sums across every settler (#1961).**
 *
 * R870 found 101 of 407 payees have more than one settler and the two largest payees are each settled
 * by all 20 pool addresses roughly evenly. A per-payee row is therefore the sum of every settler's
 * transfers and value for that payee — never one settler address's share. Micro-USDC integer sums
 * avoid float drift.
 */
export function attributePayeesAcrossSettlers(
  transfers: readonly SettlerAttributionTransfer[],
): PayeeSettlerAttribution[] {
  const byPayee = new Map<
    string,
    { transfers: number; micros: bigint; bySettler: Map<string, { transfers: number; micros: bigint }> }
  >();
  for (const transfer of transfers) {
    const payee = String(transfer.payee ?? "").trim().toLowerCase();
    const settler = String(transfer.settler ?? "").trim().toLowerCase();
    if (!payee || !settler) continue;
    const micros = BigInt(Math.round(Number(transfer.amountUsdc) * 1e6));
    const row = byPayee.get(payee) ?? { transfers: 0, micros: 0n, bySettler: new Map() };
    row.transfers += 1;
    row.micros += micros;
    const settlerRow = row.bySettler.get(settler) ?? { transfers: 0, micros: 0n };
    settlerRow.transfers += 1;
    settlerRow.micros += micros;
    row.bySettler.set(settler, settlerRow);
    byPayee.set(payee, row);
  }
  return [...byPayee.entries()]
    .map(([payee, row]) => {
      const bySettler = [...row.bySettler.entries()]
        .map(([settler, entry]) => ({
          settler,
          transfers: entry.transfers,
          usdc: Number(entry.micros) / 1e6,
        }))
        .sort((a, b) => b.transfers - a.transfers || b.usdc - a.usdc || a.settler.localeCompare(b.settler));
      return {
        payee,
        transfers: row.transfers,
        usdc: Number(row.micros) / 1e6,
        settlers: bySettler.map((entry) => entry.settler).sort(),
        settlerCount: bySettler.length,
        bySettler,
      };
    })
    .sort((a, b) => b.transfers - a.transfers || b.usdc - a.usdc || a.payee.localeCompare(b.payee));
}
