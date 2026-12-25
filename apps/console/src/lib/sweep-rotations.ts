/**
 * Payee rotations from the retained host sweeps (#1137, paystage half).
 *
 * The record is derived from the committed `docs/state/host-sweep-YYYY-MM-DD.json` files by
 * `scripts/gen-sweep-rotations.mjs`; the diff rule and the denominator live in
 * `scripts/lib/sweep-rotations.mjs`, so the generator, the guard and the assertion here cannot
 * disagree. Nothing in this file is typed by hand.
 *
 * A **rotation** is a host whose `payTo` differs between two **adjacent** dated sweeps, with a
 * decoded non-null `payTo` in both. A host in only one sweep is an add or a remove, never a
 * rotation; a host with a null `payTo` in either sweep is a coverage change. The denominator is
 * the hosts with a decoded `payTo` in both sweeps.
 *
 * **The guard.** A new-payer correction factor is a multiplier on market size. It may only be
 * applied once at least one rotation has been observed. While the count is 0 the factor is
 * refused; the record's `newPayerCorrection` decision is derived from the count, and this module
 * exposes the refusal so a surface or test can name the reason.
 */
import generated from "@/lib/sweep-rotations.generated.json";

export interface SweepRotationChange {
  host: string;
  from: string;
  to: string;
}

export interface SweepRotationPair {
  from: string;
  to: string;
  /** Hosts present in both adjacent sweeps. */
  hostsInBoth: number;
  /** Hosts with a decoded (non-null) payTo in both — the rotation denominator. */
  hostsWithPayToInBoth: number;
  rotationsObserved: number;
  rotations: SweepRotationChange[];
  /** Same EVM address re-cased; a differing payTo string, not a changed address (#1749). */
  caseOnlyRotations: number;
  caseOnly: SweepRotationChange[];
  added: number;
  removed: number;
  payeeAppeared: number;
  payeeDisappeared: number;
  nullPayeeBoth: number;
}

export interface SweepSource {
  date: string;
  file: string;
  rows: number;
  at: string | null;
  complete: boolean | null;
  fetched: number | null;
  sourceTotal: number | null;
  sha256: string | null;
  duplicateHosts: number;
}

export interface SweepRotationRecord {
  schema: string;
  rule: string;
  sweeps: SweepSource[];
  pairs: SweepRotationPair[];
  rotationsObserved: number;
  hostsCompared: number;
  pairsCompared: number;
  caseOnlyRotations: number;
  newPayerCorrection: { allowed: boolean; reason: string };
  line: string;
}

export const SWEEP_ROTATIONS = generated as SweepRotationRecord;

/** The definition sentence printed beside the count. */
export const ROTATION_DEFINITION = SWEEP_ROTATIONS.rule;

/** `rotations observed: N — …`, the line the row asks for, with the dates and denominator. */
export function rotationLine(record: SweepRotationRecord = SWEEP_ROTATIONS): string {
  return record.line;
}

/** The retained dated sweeps, e.g. `2026-12-06 → 2026-12-19`. */
export function rotationSpan(record: SweepRotationRecord = SWEEP_ROTATIONS): string {
  const dates = record.pairs.flatMap((pair) => [pair.from, pair.to]);
  const unique = [...new Set(dates)].sort();
  return unique.length === 0 ? "no adjacent pair" : unique.length === 1 ? unique[0] : `${unique[0]} → ${unique.at(-1)}`;
}

/**
 * Whether the guard lets a new-payer correction factor exist. Derived from the observed rotation
 * count, never from a stored boolean alone — `record.newPayerCorrection.allowed` must agree.
 */
export function newPayerCorrectionAllowed(record: SweepRotationRecord = SWEEP_ROTATIONS): boolean {
  return record.rotationsObserved > 0 && record.newPayerCorrection.allowed === true;
}

/** Null when allowed; otherwise the sentence naming why a correction factor is refused. */
export function newPayerCorrectionRefusal(record: SweepRotationRecord = SWEEP_ROTATIONS): string | null {
  if (newPayerCorrectionAllowed(record)) return null;
  return record.newPayerCorrection.reason;
}
