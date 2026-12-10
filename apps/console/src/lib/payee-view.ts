/**
 * #942 — the payee view over the committed supply capture.
 *
 * This module is the only path from `payee-view.generated.json` to `/market/payees`. The page types no
 * figure; every number comes from the artefact, which `scripts/gen-payee-view.mjs` derives from the
 * committed 2026-12-05 catalogue capture. The test re-derives the concentration from that capture
 * independently, so a hand-edited figure is red rather than published.
 *
 * **The unit is the point.** The capture's `amount` is the row's asset in atomic units, not a dollar
 * figure. It carries 49 assets and no decimals field, and the assets do not share a scale — USDC is
 * six decimals (`USDC_DECIMALS` in `scripts/lib/mint.mjs`), while other assets in the same file use
 * 18 and 30. The existing census path divides every row by 1e6 (`scripts/lib/census.mjs`), which is
 * how a naive sum becomes 4.88e29. So this view publishes **share of accepts (rows)** and says the
 * volume-weighted share is not measurable from this capture.
 */
import generated from "@/lib/payee-view.generated.json";
import { formatCount, formatShare, shortAddress } from "@/lib/market-payees";

export interface PayeeViewCut {
  payees: number;
  requested: number;
  accepts: number;
  share: number;
}

export interface PayeeViewTopRow {
  rank: number;
  address: string;
  accepts: number;
  hosts: number;
  share: number;
}

export interface PayeeViewRecord {
  schema: string;
  capture: {
    file: string | null;
    sha256: string | null;
    measuredAt: string;
    date: string;
    source: string | null;
    rows: number;
    payees: number;
    rawPayeeStrings: number;
    caseOnlyDuplicates: number;
    rowsWithoutPayee: number;
    rowsWithoutHost: number;
  };
  unit: {
    field: string;
    unit: string;
    decimalsInCapture: boolean;
    distinctAssets: number;
    amountRows: number;
    nullAmounts: number;
    examples: {
      baseUsdcAsset: string;
      baseUsdcMedianAtomic: number | null;
      baseUsdcDecimals: number;
      largestAtomic: { asset: string; network: string; amount: string } | null;
    };
    measure: string;
    volumeMeasured: boolean;
    reason: string;
  };
  concentration: {
    population: number;
    totalAccepts: number;
    cuts: PayeeViewCut[];
    top: PayeeViewTopRow[];
  };
  multiHost: {
    minHosts: number;
    payees: number;
    accepts: number;
    share: number;
  };
  headline: {
    claimed: { operators: number; share: number; unit: string; text: string };
    derived: {
      distinctPayees: number;
      multiHostPayees: number;
      multiHostShare: number;
      top308Payees: number;
      top308Share: number;
    };
    verdict: "confirmed" | "corrected";
    note: string;
  };
}

export const PAYEE_VIEW = generated as unknown as PayeeViewRecord;

/** The distinct payees and the sample they were counted on, with the capture date in the sentence. */
export function payeeViewPopulationSentence(record: PayeeViewRecord = PAYEE_VIEW): string {
  const { capture, concentration } = record;
  return (
    `${formatCount(concentration.population)} distinct payees hold ${formatCount(concentration.totalAccepts)} ` +
    `advertised accepts in the capture read ${capture.measuredAt} (${capture.date}) from ` +
    `${capture.source ?? "an unstated source"}. The header's ${formatCount(capture.payees)} lower-cased payees ` +
    `is ${formatCount(capture.caseOnlyDuplicates)} fewer than its ${formatCount(capture.rawPayeeStrings)} raw ` +
    `payee strings: the difference is EVM checksum casing, one payee written two ways, not two sellers.`
  );
}

/** The unit, stated before any share is printed. */
export function payeeViewUnitSentence(record: PayeeViewRecord = PAYEE_VIEW): string {
  const { unit } = record;
  return (
    `The amount field is not a dollar figure: it is the row's asset in atomic units, written as a ` +
    `decimal string. The capture records ${formatCount(unit.distinctAssets)} assets and no decimals field, and ` +
    `they do not share one scale — Base USDC is six decimals (USDC_DECIMALS in scripts/lib/mint.mjs) with a ` +
    `median of ${formatCount(unit.examples.baseUsdcMedianAtomic ?? 0)} atomic units, while the file's largest ` +
    `amount is ${unit.examples.largestAtomic?.amount ?? "an unstated value"} on ` +
    `${unit.examples.largestAtomic?.asset ?? "an unstated asset"} (${unit.examples.largestAtomic?.network ?? "an unstated network"}). ` +
    `The existing census path divides every row by 1e6 (scripts/lib/census.mjs), which is how a naive sum ` +
    `becomes 4.88e29. This view therefore publishes share of accepts (rows); a volume-weighted share is not ` +
    `measurable from this capture, and no dollar total is printed.`
  );
}

/** The cut line: how many payees hold what share of accepts. */
export function payeeViewCutSentence(cut: PayeeViewCut, record: PayeeViewRecord = PAYEE_VIEW): string {
  const payeeShare = record.concentration.population === 0 ? 0 : cut.payees / record.concentration.population;
  return (
    `The top ${formatCount(cut.payees)} payees (${formatShare(payeeShare)} of the ` +
    `${formatCount(record.concentration.population)}) hold ${formatShare(cut.share)} of the ` +
    `${formatCount(record.concentration.totalAccepts)} accepts.`
  );
}

/** The multi-host cohort, named separately because it is the population the row's "operators" tried to mean. */
export function payeeViewMultiHostSentence(record: PayeeViewRecord = PAYEE_VIEW): string {
  const single = record.concentration.population - record.multiHost.payees;
  return (
    `${formatCount(record.multiHost.payees)} payees advertise ${record.multiHost.minHosts} or more hosts; they hold ` +
    `${formatShare(record.multiHost.share)} of accepts. The other ${formatCount(single)} payees advertise on one host. ` +
    `A host is a listing, not a seller — this is why the view is counted per payee.`
  );
}

/** The row's headline, tested rather than printed. */
export function payeeViewHeadlineSentence(record: PayeeViewRecord = PAYEE_VIEW): string {
  const { claimed, derived, verdict } = record.headline;
  const cut308 = derived.top308Share;
  const finding =
    verdict === "confirmed"
      ? `This capture confirms ${formatCount(claimed.operators)} payees taking ${formatShare(claimed.share)} of volume.`
      : `This capture does not reproduce it: it has no operator field, but if an operator is a payee with ` +
        `two or more advertised hosts, that cohort is ${formatCount(derived.multiHostPayees)}; the population is ` +
        `${formatCount(derived.distinctPayees)} distinct payees, and the largest ` +
        `${formatCount(derived.top308Payees)} payees hold ${formatShare(cut308)} of accepts — a share of rows, ` +
        `not of paid volume. The claim's unit and population come from a different measurement ` +
        `(R167's paying-host sweep joined to settled volume), so the row's ` +
        `"${formatCount(claimed.operators)} operators, ${formatShare(claimed.share)} of volume" is ` +
        `corrected here, not confirmed.`;
  return `The row's headline claims ${claimed.text}. ${finding}`;
}
