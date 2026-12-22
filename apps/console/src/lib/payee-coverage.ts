/**
 * The coverage line the payee pages must carry (#1164 / #1142).
 *
 * R336 measured that the payee map can only join 4,013 of the 2026-12-13 capture's 5,635 host
 * listings onto the 2026-12-06 sweep's host -> payTo map. After removing the single largest
 * host (`api.cleave.fi`, excluded by the countable-income rule), the countable income is
 * $571,721 and the mapped / addressable part is $363,896 = 63.6%. The missing third is not
 * zero and is not spread across the payees: it sits on hosts with no address we can map.
 *
 * The numbers are read from committed artefacts, never typed into a component. The addressable
 * challenge count is re-derived from the 2026-12-06 sweep and the summary-only 2026-12-13
 * re-probe record; the income coverage is stored in `payee-income-coverage.generated.json`
 * because the 2026-12-13 observatory snapshot itself is not committed to this repository.
 */
import INCOME_COVERAGE from "@/lib/payee-income-coverage.generated.json";
import HOST_SWEEP_JSON from "../../../../docs/state/host-sweep-2026-12-06.json";
import NULL_REPROBE_JSON from "../../../../docs/state/null-reprobe-2026-12-13.json";

export interface PayeeIncomeCoverage {
  schema: string;
  source: string;
  sweep: string;
  capture: string;
  captureWindow: string;
  sweepWindow: string;
  hostsCapture: number;
  hostsMatched: number;
  hostsUnmapped: number;
  largestExcludedHost: string;
  countableIncomeUsd: number;
  addressableIncomeUsd: number;
  unaddressableIncomeUsd: number;
  note: string;
}

interface SweepRow {
  host?: string | null;
  payTo?: string | null;
}

interface SweepFile {
  at?: string | null;
  sourceTotal?: number | null;
  fetched?: number | null;
  complete?: boolean | null;
  rows?: SweepRow[] | null;
}

interface ReprobeFile {
  measuredAt?: string | null;
  reprobed: number;
  recoverable: number;
  stillWithoutPayee: number;
  noLonger402: number;
}

const ZERO_ADDRESS = /^0x0+$/i;

export const PAYEE_INCOME_COVERAGE = INCOME_COVERAGE as PayeeIncomeCoverage;

const sweep = HOST_SWEEP_JSON as unknown as SweepFile;
const reprobe = NULL_REPROBE_JSON as unknown as ReprobeFile;

const rawPayeeRecords = new Set<string>();
const normalisedPayees = new Set<string>();
let hostsWithPayTo = 0;

for (const row of sweep.rows ?? []) {
  if (typeof row?.payTo !== "string" || row.payTo.trim() === "") continue;
  hostsWithPayTo += 1;
  const raw = row.payTo.trim();
  rawPayeeRecords.add(raw);
  const key = raw.toLowerCase();
  if (!ZERO_ADDRESS.test(key)) normalisedPayees.add(key);
}

/**
 * The two sweeps' population counts, re-derived from the committed sweep rows and the summary-only
 * re-probe record. The 50 recoverable null-payee hosts are the R339 re-probe's own count; this
 * repository does not hold their per-host rows, so the challenge total is derived rather than mapped
 * onto individual addresses.
 */
export const PAYEE_MAP_COVERAGE = {
  probed: sweep.rows?.length ?? 0,
  withPayee: hostsWithPayTo,
  payeeRecordsRaw: rawPayeeRecords.size,
  distinctNonZeroPayees: normalisedPayees.size,
  reprobed: reprobe.reprobed,
  recoverable: reprobe.recoverable,
  stillWithoutPayee: reprobe.stillWithoutPayee,
  noLonger402: reprobe.noLonger402,
  addressable: hostsWithPayTo + reprobe.recoverable,
  sweepWindow: PAYEE_INCOME_COVERAGE.sweepWindow,
  reprobeWindow: reprobe.measuredAt ?? PAYEE_INCOME_COVERAGE.captureWindow,
  reDerived: true,
} as const;

/** `of $571,721 countable, 63.6% is addressable` — the line every payee page carries (#1142). */
export function payeeCoverageLine(): string {
  const countable = Math.round(PAYEE_INCOME_COVERAGE.countableIncomeUsd);
  const share = PAYEE_INCOME_COVERAGE.addressableIncomeUsd / PAYEE_INCOME_COVERAGE.countableIncomeUsd;
  return `of $${countable.toLocaleString("en-US")} countable, ${(share * 100).toFixed(1)}% is addressable`;
}

/** The dated sentence that travels with the line, so the coverage cannot be quoted without its window. */
export function payeeCoverageSentence(): string {
  return (
    `${payeeCoverageLine()} — the ${PAYEE_INCOME_COVERAGE.captureWindow} observatory capture ` +
    `(${PAYEE_INCOME_COVERAGE.hostsCapture.toLocaleString("en-US")} host listings) joined to the ` +
    `${PAYEE_INCOME_COVERAGE.sweepWindow} host sweep; the unaddressable share is ` +
    `$${PAYEE_INCOME_COVERAGE.unaddressableIncomeUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} ` +
    `and is not zero.`
  );
}
