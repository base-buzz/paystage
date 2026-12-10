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
  /** `repeatWallets / distinctPayers`; 0 is a real, sourced 0%, null is not measurable. */
  repeatWalletShare: number | null;
  transfers: number | null;
  source: RepeatSource | null;
  missingFields: string[];
  reason: string | null;
};

export type PayerRowMap = Record<string, { transfers: number; valueAtomic: string }>;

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
    .map((row) => row.transfers)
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
  const transfers = counts.reduce((sum, count) => sum + count, 0);
  return {
    ...base,
    status: "measured",
    distinctPayers,
    repeatWallets,
    oneOffWallets,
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
    const measured = group.find((app) => app.status === "measured" && app.payers !== null) ?? null;
    const reason =
      group.find((app) => app.reason !== null)?.reason ??
      (group.every((app) => app.payoutAddress === null) ? "not measured — no payout address in committed source" : null);
    return classifySeller({
      seller: first.host,
      hosts,
      payoutAddress: first.payoutAddress,
      payers: measured?.payers ?? null,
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
      const figures = [row.distinctPayers, row.repeatWallets, row.oneOffWallets, row.repeatWalletShare, row.transfers];
      if (figures.some((value) => value === null || !Number.isFinite(value))) {
        throw new Error(`repeat-payers: measured seller ${row.seller} has a non-finite figure`);
      }
      if ((row.repeatWallets as number) + (row.oneOffWallets as number) !== row.distinctPayers) {
        throw new Error(`repeat-payers: ${row.seller} repeat + one-off does not equal distinct payers`);
      }
      if ((row.repeatWallets as number) < 0 || (row.oneOffWallets as number) < 0) {
        throw new Error(`repeat-payers: ${row.seller} has a negative wallet count`);
      }
    } else {
      if (row.repeatWalletShare !== null || row.repeatWallets !== null || row.oneOffWallets !== null) {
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
