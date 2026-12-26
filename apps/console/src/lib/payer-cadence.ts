/**
 * #1823 / R756 — a payer count's cadence class, read from the committed measurement.
 *
 * `Wallets 7d` is a count of addresses, and addresses are not independent customers: R756 found
 * 197 of 266 uniform multi-seller wallets on an exact 18,000-block (one hour) grid, 192 of them
 * paying ax1.vc $0.01 and clashofcoins.com $0.02 once each per hour for a median 167.2 of the
 * window's 168 hours. A wallet on a timer contributes one *call* per interval, not one decision,
 * so this module prints the class beside the count instead of letting the count stand alone:
 *
 *   machine cadence  the pair's intervals sit on the hourly grid: a call count on a timer
 *   bursty           measured intervals, irregular: the shape of demand
 *   unmeasured       too few blocks to judge — a state, never `0`
 *
 * Nothing here is typed: every number is read from `payer-cadence.generated.json`, the mirror of
 * the ops artifact `docs/state/payer-cadence-2026-12-21.json` (written by `bin/payer-cadence.mjs`
 * from the R756 logs). `readPayerCadence` validates on read, so a surface cannot print a class the
 * artifact does not carry.
 */
import GENERATED from "@/lib/payer-cadence.generated.json";

export const PAYER_CADENCE_SCHEMA = "payer-cadence/1";
export const PAYER_CADENCE_MEASURED_ON = "2026-12-21";
export const PAYER_CADENCE_METHOD_URL = "https://402board.com/method";

/** The sentence every scheduled figure travels with. */
export const MACHINE_CADENCE_SENTENCE =
  "a scheduled fleet is a machine cadence: a fixed hourly interval, equal per-payee counts and one price per payee, so its count is calls on a timer, not independent customers";

export const CADENCE_CLASSES = ["scheduled", "bursty", "unmeasured"] as const;
export type CadenceClass = (typeof CADENCE_CLASSES)[number];

export const CLASS_LABELS: Record<CadenceClass, string> = {
  scheduled: "machine cadence",
  bursty: "bursty",
  unmeasured: "unmeasured",
};

export interface CadenceCell {
  wallets: number;
  calls: number;
  transfers: number;
}

export interface CadencePayee {
  name: string | null;
  wallets: number;
  calls: number;
  transfers: number;
  classes: Record<CadenceClass, CadenceCell>;
}

export interface CadenceClassRow extends CadenceCell {
  label: string;
  definition: string;
  pairs: number;
}

export interface PayerCadence {
  schema: string;
  row: number;
  subject: string;
  measured_on: string;
  at: string | null;
  method_url: string;
  source?: { file?: string; rpc?: string | null; senders?: number; transfers?: number };
  window?: { fromBlock?: number; toBlock?: number; hours?: number; definition?: string };
  definitions: Record<string, string>;
  fleet: {
    wallets_paying_both_on_the_grid: number;
    equal_per_payee_counts: number;
    calls_to_each: number;
    one_price_per_payee: boolean;
    definition: string;
  };
  classes: Record<CadenceClass, CadenceClassRow>;
  payees: Record<string, CadencePayee>;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** Validate the generated mirror, naming the missing field rather than rendering a 0. */
export function readPayerCadence(raw: unknown = GENERATED): PayerCadence {
  if (!isObject(raw)) throw new Error("payer-cadence: the generated mirror is not an object");
  if (raw.schema !== PAYER_CADENCE_SCHEMA) throw new Error(`payer-cadence: schema is ${JSON.stringify(raw.schema)}, expected ${PAYER_CADENCE_SCHEMA}`);
  if (raw.measured_on !== PAYER_CADENCE_MEASURED_ON) throw new Error(`payer-cadence: measured_on is ${JSON.stringify(raw.measured_on)}, expected ${PAYER_CADENCE_MEASURED_ON}`);
  if (!isObject(raw.classes)) throw new Error("payer-cadence: classes is missing");
  for (const cls of CADENCE_CLASSES) {
    const row = raw.classes[cls];
    if (!isObject(row)) throw new Error(`payer-cadence: classes.${cls} is missing`);
    for (const key of ["wallets", "calls", "transfers", "pairs"]) {
      if (!count(row[key])) throw new Error(`payer-cadence: classes.${cls}.${key} is not a non-negative integer`);
    }
    if (row.label !== CLASS_LABELS[cls]) throw new Error(`payer-cadence: classes.${cls}.label is ${JSON.stringify(row.label)}, expected ${JSON.stringify(CLASS_LABELS[cls])}`);
    if (!row.definition) throw new Error(`payer-cadence: classes.${cls}.definition is missing`);
  }
  if (!isObject(raw.payees)) throw new Error("payer-cadence: payees is missing");
  for (const [address, payee] of Object.entries(raw.payees)) {
    if (!isObject(payee)) throw new Error(`payer-cadence: payees.${address} is not an object`);
    const classes = isObject(payee.classes) ? payee.classes : null;
    if (!classes) throw new Error(`payer-cadence: payees.${address}.classes is missing`);
    let sum = 0;
    for (const cls of CADENCE_CLASSES) {
      const cell = classes[cls];
      if (!isObject(cell)) throw new Error(`payer-cadence: payees.${address}.classes.${cls} is missing`);
      for (const key of ["wallets", "calls", "transfers"]) {
        if (!count(cell[key])) throw new Error(`payer-cadence: payees.${address}.classes.${cls}.${key} is not a non-negative integer`);
      }
      sum += cell.calls as number;
    }
    if (!count(payee.calls)) throw new Error(`payer-cadence: payees.${address}.calls is not a non-negative integer`);
    if (sum !== payee.calls) throw new Error(`payer-cadence: payees.${address} class calls sum to ${sum}, not ${payee.calls}`);
  }
  if (!isObject(raw.fleet) || !count(raw.fleet.wallets_paying_both_on_the_grid) || !count(raw.fleet.calls_to_each)) {
    throw new Error("payer-cadence: fleet is missing its wallet count or calls");
  }
  if (!raw.method_url) throw new Error("payer-cadence: method_url is missing");
  return raw as unknown as PayerCadence;
}

export const PAYER_CADENCE: PayerCadence = readPayerCadence();

const fmt = (n: number) => n.toLocaleString("en-US");

/** The named fleet payees, heaviest first. */
export function fleetPayees(cadence: PayerCadence = PAYER_CADENCE): Array<[string, CadencePayee]> {
  return Object.entries(cadence.payees)
    .filter(([, payee]) => payee.name !== null)
    .sort((a, b) => b[1].transfers - a[1].transfers);
}

/** One payee's count as one line: wallets · calls · each class with calls, unmeasured never `0`. */
export function cadenceBesideCount(payee: CadencePayee): string {
  const parts = [`${fmt(payee.wallets)} wallets`, `${fmt(payee.calls)} calls`];
  for (const cls of CADENCE_CLASSES) {
    const cell = payee.classes[cls];
    if (cell.wallets === 0 && cell.calls === 0) continue;
    parts.push(`${fmt(cell.wallets)} of them ${CLASS_LABELS[cls]}${cls === "unmeasured" ? "" : ` (${fmt(cell.calls)} calls)`}`);
  }
  return parts.join(" · ");
}

/** The one-sentence summary the panel prints first. */
export function cadenceHeadline(cadence: PayerCadence = PAYER_CADENCE): string {
  const s = cadence.classes.scheduled;
  return (
    `${fmt(s.wallets)} wallets are on a machine cadence in this measurement: ${fmt(s.calls)} calls on a fixed hourly interval, ` +
    `not ${fmt(s.wallets)} independent customers.`
  );
}
