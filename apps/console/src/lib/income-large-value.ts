/**
 * #1674 — the largeValueAddress-exclusion caveat published beside the counted market figure.
 *
 * `developers.ethos.network` is `largeValueAddress: true` in the observatory's 2026-12-20 capture: $391,432.94
 * is one Safe-to-Safe treasury transfer (plus $0.042195 of x402-scale transfers), not API sales. The series line
 * excludes it from `income7dCounted` under the named `largeValueAddress-exclusion` rule, and the de-duplicated
 * payee-cluster figure on 402board includes it. Both surfaces state the figure with and without it so the
 * published number matches the series `income7dCounted` rather than a silent treasury-inflated total.
 *
 * No figure is typed into copy: every value comes from the committed artefact `income-large-value.json`, which
 * mirrors the 2026-12-20 series line and the 2026-12-20 payee-cluster capture.
 */
import generated from "@/lib/income-large-value.json";

export interface LargeValueIncomeRecord {
  schema: string;
  source: string;
  at: string;
  window: string;
  rule: string;
  provider: string;
  largeValueAddress: boolean;
  income7dUsd: number;
  income7dCounted: number;
  income7dCountedWithLargeValue: number;
  largeValueExcludedUsd: number;
  shareOfCountedWithLargeValue: number;
  payeeClustersIncomeUsd: number;
  shareOfPayeeClusters: number;
  sourceUrl: string;
  readAt: string;
  definition: string;
}

export const LARGE_VALUE_INCOME = generated as unknown as LargeValueIncomeRecord;

const count = new Intl.NumberFormat("en-US");
const usdWhole = (value: number) => `$${count.format(Math.round(value))}`;
const usdExact = (value: number) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The de-duplicated payee-cluster total without the large-value provider's receipts. */
export function largeValueWithoutPayeeClustersUsd(record: LargeValueIncomeRecord = LARGE_VALUE_INCOME): number {
  return record.payeeClustersIncomeUsd - record.income7dUsd;
}

/** Short caveat for the de-duplicated income ranking caption. */
export function largeValueRankingCaveat(record: LargeValueIncomeRecord = LARGE_VALUE_INCOME): string {
  return (
    `The ${record.at} de-duplicated total includes ${record.provider} at ${usdExact(record.income7dUsd)} ` +
    `(${(record.shareOfPayeeClusters * 100).toFixed(1)}%, largeValueAddress: true — a treasury, exchange or trading ` +
    `address, not API sales, under ${record.rule}); without it the total is ${usdWhole(largeValueWithoutPayeeClustersUsd(record))}.`
  );
}

/** Full caveat for /lab and the 402board headline: counted with and without the large-value provider. */
export function largeValueCaveatSentence(record: LargeValueIncomeRecord = LARGE_VALUE_INCOME): string {
  return (
    `${record.provider} is ${usdExact(record.income7dUsd)} in the ${record.at} capture ` +
    `(${(record.shareOfCountedWithLargeValue * 100).toFixed(1)}% of the counted-with-large-value total; ` +
    `${(record.shareOfPayeeClusters * 100).toFixed(1)}% of the de-duplicated payee-cluster total) and is flagged ` +
    `largeValueAddress: true — a treasury, exchange or trading address, not API sales ` +
    `(${record.sourceUrl}, read ${record.readAt}; rule ${record.rule}). The series income7dCounted excludes it: ` +
    `${usdWhole(record.income7dCounted)} without it, ${usdWhole(record.income7dCountedWithLargeValue)} with it ` +
    `(${usdWhole(record.largeValueExcludedUsd)} excluded; the series is stored in whole dollars, so the parts ` +
    `differ from ${usdExact(record.income7dUsd)} by rounding). Separately, the de-duplicated payee-cluster total of ` +
    `${usdWhole(record.payeeClustersIncomeUsd)} (a different measure: payees counted once, not the observatory ` +
    `series) includes it; without it that figure is ${usdWhole(largeValueWithoutPayeeClustersUsd(record))}.`
  );
}
