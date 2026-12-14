/**
 * Repeat vs one-off paying wallets, per seller (#970).
 *
 * The question the row asks is whether a seller's paying wallets are **repeat** (the same wallet paid
 * that seller more than once inside the capture window) or **one-off**. That is a classification of
 * the committed payer rows in `market-payer-concentration.generated.json` (#720), which are the only
 * committed rows in the console that carry a **payer address, a seller address and a transfer count**
 * together. Everywhere else the committed captures carry a payer *count*:
 *
 *   - `market-payees.volume.json` has `payers7d` (a count) and `transfers7d` (a count), never addresses;
 *   - the supply capture has item keys `resource, network, asset, amount, price_note, payee, screened`
 *     and no `payer` at all;
 *   - `market-observatory.generated.json` has a per-provider transfer count, not identities.
 *
 * So the page prints two states and never a third:
 *
 *   1. **measured** — a seller in the six-hour sample whose payer map exists. The classification is a
 *      division of `payers`, so the figure re-derives from the committed bytes and carries its source
 *      and capture date. A wallet with `transfers >= 2` is repeat, `transfers === 1` is one-off.
 *   2. **not measurable from committed captures** — every other seller. The state names the exact
 *      missing field (`payer`, the sending wallet address per settlement) and the keys the committed
 *      supply capture actually carries, so the reader knows what would make it measurable.
 *
 * No figure is typed in this module; the numbers are counted from the artefact at render time, and
 * `assertRepeatTraceable` refuses to let the component render a number that has no source.
 *
 * #971 extends the same classification with three cohorts — one-off (exactly 1 transfer), repeat (2+)
 * and high-repeat (the stated `HIGH_REPEAT_MIN_TRANSFERS` subset of repeat) — and a totals row. It adds
 * no new payer derivation: `highRepeatWallets` is counted from the same `payers` map in `classifySeller`.
 */

import PAYER_JSON from "@/lib/market-payer-concentration.generated.json";
import PAYEE_MARKET_JSON from "@/lib/market-payees.generated.json";
import type { PayerApp } from "@/lib/market-payer-concentration";

/** The exact sentence the page must print when the committed data cannot classify a seller. */
export const NOT_MEASURABLE_FROM_COMMITTED_CAPTURES = "not measurable from committed captures";

/** The field that would make per-seller repeat/one-off measurable from the supply capture. */
export const MISSING_PAYER_FIELD = "payer";

/** The fields a per-settlement row would need, in the order the page names them. */
export const MISSING_SETTLEMENT_FIELDS = ["payer", "timestamp", "payee"] as const;

/** The keys the committed supply capture's `items[]` actually carries (audited 2026-12-10). */
export const SUPPLY_CAPTURE = {
  file: "docs/state/supply/2026-12-05.json",
  measuredAt: "2026-12-05T23:18:44.027Z",
  auditedAt: "2026-12-10",
  itemKeys: ["resource", "network", "asset", "amount", "price_note", "payee", "screened"],
} as const;

/** The committed artefact that does carry payer identity, and the window it covers. */
export const REPEAT_SOURCE = {
  artefact: "apps/console/src/lib/market-payer-concentration.generated.json",
  captureDate: "2026-12-05",
  captureSha256: "041c1ec16198a169",
  windowLabel: "6 hours",
  windowFromIso: "2026-12-05T04:03:30.363Z",
  windowToIso: "2026-12-05T10:03:30.363Z",
} as const;

/** What counts as repeat. The page prints this verbatim so a future measurement is unambiguous. */
export const REPEAT_DEFINITION =
  "A seller's paying wallet is repeat when the same wallet address made two or more transfers to that " +
  "seller's committed payout address inside the six-hour capture window (2026-12-05 04:03–10:03 UTC, " +
  "summed across the measured EVM chains). It is one-off when the wallet made exactly one transfer. " +
  "Wallets are counted, not buyers: a Transfer log shows who sent, never who was behind it.";

/**
 * #971 — the high-repeat threshold is a **stated number of transfers**, not an adjective.
 *
 * `repeat` is every wallet with two or more transfers; `high-repeat` is the subset of repeat at or above
 * this threshold. The two are deliberately overlapping, not disjoint buckets: a high-repeat wallet is
 * already counted in repeat. The column header names the number in words so no reader has to guess what
 * "high" means, and the table prints the one-off / repeat-below-threshold / high-repeat partition beside it.
 */
export const HIGH_REPEAT_MIN_TRANSFERS = 10;

/** The column header, with the threshold spelled out. `assertHighRepeatThresholdStated` refuses a bare label. */
export const HIGH_REPEAT_COLUMN_LABEL = `high-repeat (${HIGH_REPEAT_MIN_TRANSFERS}+ transfers)`;

/** The sentence printed beside the table, so the threshold is stated in prose as well as in the header. */
export const HIGH_REPEAT_DEFINITION =
  `A paying wallet is high-repeat when the same wallet address made ${HIGH_REPEAT_MIN_TRANSFERS} or more transfers ` +
  "to that seller's committed payout address inside the six-hour capture window. High-repeat is a sub-cohort of " +
  "repeat (2+): every high-repeat wallet already appears in the repeat column, so the columns are read as " +
  `one-off, repeat, and "of those repeat wallets, ${HIGH_REPEAT_MIN_TRANSFERS}+ transfers".`;

/** Why the payee market and the supply capture cannot answer the question yet. */
export const NOT_MEASURABLE_REASON =
  "the committed captures record how many distinct payers a seller had, never which wallets they were. " +
  "The supply capture's item keys are resource, network, asset, amount, price_note, payee, screened — " +
  "there is no payer on the row. The payee market's volume capture carries payers7d as a count and " +
  "transfers7d as a count, so it can show that repeat payments happened in aggregate but cannot say " +
  "which wallets repeated.";

export type RepeatSource = {
  artefact: string;
  captureDate: string;
  windowLabel: string;
  windowFromIso: string;
  windowToIso: string;
  sha256: string | null;
};

export type RepeatSellerRow = {
  seller: string;
  hosts: string[];
  payoutAddress: string | null;
  status: "measured" | "not measurable";
  distinctPayers: number | null;
  repeatWallets: number | null;
  oneOffWallets: number | null;
  /** The subset of `repeatWallets` with `transfers >= HIGH_REPEAT_MIN_TRANSFERS`; never a fourth bucket. */
  highRepeatWallets: number | null;
  /** `repeatWallets / distinctPayers`; 0 is a real, sourced 0%, null is not measurable. */
  repeatWalletShare: number | null;
  transfers: number | null;
  source: RepeatSource | null;
  missingFields: string[];
  reason: string | null;
};

export type PayerRowMap = Record<string, { transfers6h: number; valueAtomic: string }>;

/** The source block for a measured row. Kept as a function so a test can pass a source-less row. */
export function repeatSource(): RepeatSource {
  return {
    artefact: REPEAT_SOURCE.artefact,
    captureDate: REPEAT_SOURCE.captureDate,
    windowLabel: REPEAT_SOURCE.windowLabel,
    windowFromIso: REPEAT_SOURCE.windowFromIso,
    windowToIso: REPEAT_SOURCE.windowToIso,
    sha256: REPEAT_SOURCE.captureSha256,
  };
}

/**
 * Classify one seller from its payer map. Null payers or a missing source is a **not measurable**
 * row with a named missing field — never a zero, and never a figure without provenance.
 */
export function classifySeller(input: {
  seller: string;
  hosts: string[];
  payoutAddress: string | null;
  payers: PayerRowMap | null;
  reason: string | null;
  source: RepeatSource | null;
}): RepeatSellerRow {
  const { seller, hosts, payoutAddress, payers, reason, source } = input;
  const base = {
    seller,
    hosts,
    payoutAddress,
    distinctPayers: null,
    repeatWallets: null,
    oneOffWallets: null,
    highRepeatWallets: null,
    repeatWalletShare: null,
    transfers: null,
    reason,
  } as const;

  if (!payers || !source || !source.captureDate) {
    return {
      ...base,
      status: "not measurable",
      source: null,
      missingFields: [MISSING_PAYER_FIELD, "timestamp", "payee"],
      reason: reason ?? NOT_MEASURABLE_REASON,
    };
  }

  const counts = Object.values(payers)
    .map((row) => row.transfers6h)
    .filter((value) => Number.isFinite(value));
  if (counts.length === 0) {
    return {
      ...base,
      status: "not measurable",
      source: null,
      missingFields: [MISSING_PAYER_FIELD],
      reason: reason ?? "the payer map is empty, so no wallet can be classified",
    };
  }
  const distinctPayers = counts.length;
  const repeatWallets = counts.filter((count) => count >= 2).length;
  const oneOffWallets = counts.filter((count) => count === 1).length;
  const highRepeatWallets = counts.filter((count) => count >= HIGH_REPEAT_MIN_TRANSFERS).length;
  const transfers = counts.reduce((sum, count) => sum + count, 0);
  return {
    ...base,
    status: "measured",
    distinctPayers,
    repeatWallets,
    oneOffWallets,
    highRepeatWallets,
    repeatWalletShare: repeatWallets / distinctPayers,
    transfers,
    source,
    missingFields: [],
  };
}

/** One row per payout address; two hostnames sharing one address are one seller. */
export function repeatRowsFromSample(apps: readonly PayerApp[], source: RepeatSource | null = repeatSource()): RepeatSellerRow[] {
  const groups = new Map<string, PayerApp[]>();
  for (const app of apps) {
    const key = app.payoutAddress ? app.payoutAddress.toLowerCase() : `host:${app.host}`;
    const group = groups.get(key) ?? [];
    group.push(app);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const hosts = [...new Set(group.flatMap((app) => [app.host, ...(app.aliasHosts ?? [])]))];
    const measured = group.find((app) => app.status === "measured" && app.payers6h !== null) ?? null;
    const reason =
      group.find((app) => app.reason !== null)?.reason ??
      (group.every((app) => app.payoutAddress === null) ? "not measured — no payout address in committed source" : null);
    return classifySeller({
      seller: first.host,
      hosts,
      payoutAddress: first.payoutAddress,
      payers: measured?.payers6h ?? null,
      reason,
      source: measured ? source : null,
    });
  });
}

/** The measured sellers in this artefact that are also payees in the published payee market. */
export function payeeMarketRepeatRows(
  market: { payees: Array<{ address: string }> } = PAYEE_MARKET_JSON as unknown as { payees: Array<{ address: string }> },
  apps: readonly PayerApp[] = PAYER_JSON.apps as unknown as PayerApp[],
  source: RepeatSource | null = repeatSource(),
): RepeatSellerRow[] {
  const known = new Set(market.payees.map((payee) => payee.address.toLowerCase()));
  return repeatRowsFromSample(apps, source).filter(
    (row) => row.status === "measured" && row.payoutAddress !== null && known.has(row.payoutAddress.toLowerCase()),
  );
}

/** How many payees the committed payer rows can classify, and how many they cannot. */
export function payeeMarketCoverage(
  market: { payees: Array<{ address: string }> } = PAYEE_MARKET_JSON as unknown as { payees: Array<{ address: string }> },
): { measured: number; total: number; unmeasured: number } {
  const measured = payeeMarketRepeatRows(market).length;
  return { measured, total: market.payees.length, unmeasured: market.payees.length - measured };
}

/**
 * Fail-closed guard, called by the component before it renders.
 *
 * A measured row must carry a source with a capture date and window, all five figures must be finite,
 * and repeat + one-off must equal the distinct-payer count. A not-measurable row must name at least
 * one missing field and must not carry a repeat figure. Any violation throws, so a figure can never
 * render without a source and a "not measurable" state can never lose its named field.
 */
export function assertRepeatTraceable(rows: readonly RepeatSellerRow[]): void {
  for (const row of rows) {
    if (row.status === "measured") {
      if (row.source === null || !row.source.artefact || !row.source.captureDate || !row.source.windowLabel) {
        throw new Error(`repeat-payers: measured seller ${row.seller} rendered with no source or capture date`);
      }
      const figures = [
        row.distinctPayers,
        row.repeatWallets,
        row.oneOffWallets,
        row.highRepeatWallets,
        row.repeatWalletShare,
        row.transfers,
      ];
      if (figures.some((value) => value === null || !Number.isFinite(value))) {
        throw new Error(`repeat-payers: measured seller ${row.seller} has a non-finite figure`);
      }
      if ((row.repeatWallets as number) + (row.oneOffWallets as number) !== row.distinctPayers) {
        throw new Error(`repeat-payers: ${row.seller} repeat + one-off does not equal distinct payers`);
      }
      if ((row.repeatWallets as number) < 0 || (row.oneOffWallets as number) < 0) {
        throw new Error(`repeat-payers: ${row.seller} has a negative wallet count`);
      }
      if ((row.highRepeatWallets as number) < 0 || (row.highRepeatWallets as number) > (row.repeatWallets as number)) {
        throw new Error(`repeat-payers: ${row.seller} high-repeat is not a subset of its repeat wallets`);
      }
    } else {
      if (
        row.repeatWalletShare !== null ||
        row.repeatWallets !== null ||
        row.oneOffWallets !== null ||
        row.highRepeatWallets !== null
      ) {
        throw new Error(`repeat-payers: not-measurable seller ${row.seller} carries a repeat figure`);
      }
      if (row.missingFields.length === 0) {
        throw new Error(`repeat-payers: not-measurable seller ${row.seller} does not name the missing field`);
      }
    }
  }
}

/** Format a wallet share. Null is never "0.0%" — it is the missing-data sentence. */
export function formatRepeatShare(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return NOT_MEASURABLE_FROM_COMMITTED_CAPTURES;
  return `${(value * 100).toFixed(1)}%`;
}

/** The aggregate sentence for the measured rows, or the gap sentence when there are none. */
export function repeatSummary(rows: readonly RepeatSellerRow[]): string {
  const measured = rows.filter((row) => row.status === "measured" && row.distinctPayers !== null);
  if (measured.length === 0) {
    return `No seller in this view has payer wallets in the committed sample, so repeat vs one-off is ${NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}.`;
  }
  const wallets = measured.reduce((sum, row) => sum + (row.distinctPayers as number), 0);
  const repeat = measured.reduce((sum, row) => sum + (row.repeatWallets as number), 0);
  return `${repeat.toLocaleString("en-US")} of ${wallets.toLocaleString("en-US")} paying wallets are repeat across ${measured.length} measured seller${measured.length === 1 ? "" : "s"}.`;
}

/* ---------------------------------------------------------------------------------------------------
 * #971 — the wallet-cohort table (one-off / repeat / high-repeat) built on the #970 classification.
 *
 * The table is a view of the same rows, not a second derivation: one-off is `transfers === 1`, repeat is
 * `transfers >= 2`, high-repeat is the `transfers >= HIGH_REPEAT_MIN_TRANSFERS` subset of repeat. The
 * three rendered counts reconcile as one-off + repeat = measured paying wallets, and as the disjoint
 * partition one-off + (repeat below the threshold) + high-repeat = measured paying wallets. Every count
 * carries the population it is a count of and the capture date those bytes were read from.
 * ------------------------------------------------------------------------------------------------- */

/** Refuse a high-repeat column header that does not state the threshold as a number in words. */
export function assertHighRepeatThresholdStated(label: string): void {
  const stated = new RegExp(`high-repeat\\s*\\(\\s*${HIGH_REPEAT_MIN_TRANSFERS}\\+\\s+transfers?\\s*\\)`, "i");
  if (!stated.test(label)) {
    throw new Error(
      `wallet-cohorts: the high-repeat column header must state the threshold in words ` +
        `(expected "high-repeat (${HIGH_REPEAT_MIN_TRANSFERS}+ transfers)", got ${JSON.stringify(label)})`,
    );
  }
}

export type WalletCohortTotals = {
  sellers: number;
  /** Distinct paying wallets in the measured subset — the denominator every cohort count sits under. */
  population: number;
  oneOffWallets: number;
  repeatWallets: number;
  highRepeatWallets: number;
  source: RepeatSource;
};

/** Repeat wallets below the high-repeat threshold (`2 .. HIGH_REPEAT_MIN_TRANSFERS - 1`). */
export function repeatBelowHighWallets(row: Pick<RepeatSellerRow, "repeatWallets" | "highRepeatWallets">): number {
  return (row.repeatWallets as number) - (row.highRepeatWallets as number);
}

function sumFigure(rows: readonly RepeatSellerRow[], pick: (row: RepeatSellerRow) => number | null): number {
  return rows.reduce((sum, row) => sum + (pick(row) as number), 0);
}

/**
 * The totals row. Blending rows from two captures would print one date over two sets of bytes, so the
 * totals refuse a mixed source; the group guard below is the single place the arithmetic is checked.
 */
export function walletCohortTotals(rows: readonly RepeatSellerRow[]): WalletCohortTotals | null {
  const measured = rows.filter((row) => row.status === "measured" && row.distinctPayers !== null);
  if (measured.length === 0) return null;
  const source = measured[0].source;
  if (!source || !source.artefact || !source.captureDate) {
    throw new Error("wallet-cohorts: measured seller rendered with no source or capture date");
  }
  for (const row of measured) {
    if (!row.source || row.source.artefact !== source.artefact || row.source.captureDate !== source.captureDate) {
      throw new Error(`wallet-cohorts: ${row.seller} has a different source or capture date from the totals row`);
    }
    if (row.highRepeatWallets === null || !Number.isFinite(row.highRepeatWallets)) {
      throw new Error(`wallet-cohorts: ${row.seller} has no high-repeat count`);
    }
  }
  const totals: WalletCohortTotals = {
    sellers: measured.length,
    population: sumFigure(measured, (row) => row.distinctPayers),
    oneOffWallets: sumFigure(measured, (row) => row.oneOffWallets),
    repeatWallets: sumFigure(measured, (row) => row.repeatWallets),
    highRepeatWallets: sumFigure(measured, (row) => row.highRepeatWallets),
    source,
  };
  assertCohortsReconcile(totals);
  return totals;
}

/** Fail closed when the cohort counts do not reconcile to the measured paying-wallet total. */
export function assertCohortsReconcile(totals: WalletCohortTotals): void {
  if (totals.population <= 0) {
    throw new Error("wallet-cohorts: the measured paying-wallet population must be positive");
  }
  if (totals.oneOffWallets + totals.repeatWallets !== totals.population) {
    throw new Error(
      `wallet-cohorts: one-off (${totals.oneOffWallets}) + repeat (${totals.repeatWallets}) does not equal ` +
        `the measured paying-wallet population (${totals.population})`,
    );
  }
  const belowHigh = totals.repeatWallets - totals.highRepeatWallets;
  if (totals.oneOffWallets + belowHigh + totals.highRepeatWallets !== totals.population) {
    throw new Error(
      `wallet-cohorts: one-off (${totals.oneOffWallets}) + repeat below threshold (${belowHigh}) + ` +
        `high-repeat (${totals.highRepeatWallets}) does not equal the measured paying-wallet population ` +
        `(${totals.population})`,
    );
  }
  if (totals.highRepeatWallets < 0 || totals.highRepeatWallets > totals.repeatWallets) {
    throw new Error("wallet-cohorts: high-repeat is not a subset of repeat in the totals row");
  }
}

/**
 * The guard the cohort table calls before rendering.
 *
 * `assertRepeatTraceable` already proves each row's source, finite figures and one-off + repeat = distinct
 * payers. This adds the cohort invariants: high-repeat is a finite subset of repeat, no not-measurable row
 * carries a cohort number, the threshold is stated in the header, and the totals reconcile.
 */
export function assertWalletCohortTraceable(
  rows: readonly RepeatSellerRow[],
  columnLabel: string = HIGH_REPEAT_COLUMN_LABEL,
): void {
  assertHighRepeatThresholdStated(columnLabel);
  assertRepeatTraceable(rows);
  for (const row of rows) {
    if (row.status !== "measured") continue;
    if (row.source === null || !row.source.artefact || !row.source.captureDate) {
      throw new Error(`wallet-cohorts: measured seller ${row.seller} rendered with no source or capture date`);
    }
    if (row.highRepeatWallets === null || !Number.isFinite(row.highRepeatWallets)) {
      throw new Error(`wallet-cohorts: measured seller ${row.seller} has no high-repeat count`);
    }
    if (row.highRepeatWallets < 0 || row.highRepeatWallets > (row.repeatWallets as number)) {
      throw new Error(`wallet-cohorts: ${row.seller} high-repeat is not a subset of its repeat wallets`);
    }
  }
  walletCohortTotals(rows);
}
