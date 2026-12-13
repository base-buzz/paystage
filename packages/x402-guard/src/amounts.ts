/**
 * The amount half of a verdict — the signed ceiling, the settled amount and the difference.
 *
 * An x402 `upto` payment authorises a maximum and lets the seller settle at or below it. A
 * decision record has to carry both facts, because "approved" and "charged" are different
 * things: a payer that only records the ceiling cannot tell a respected limit from a full
 * charge, and a payer that fills an unknown settlement with the ceiling is reporting the
 * authorisation as the charge. Both are the bug this module exists to prevent.
 *
 * Amounts stay decimal integer strings end to end. JSON numbers lose precision above 2^53, and a
 * float would turn `1000` atomic USDC into `0.001` at the wrong scale. **Unknown is the literal
 * string `"unknown"`**, never `0` and never a copy of the other number.
 */

/** An atomic amount as the integer string the wire uses, or the literal `"unknown"`. */
export type AtomicAmount = string | "unknown";

export const UNKNOWN = "unknown" as const;

/**
 * Why `settledAtomic` is unknown.
 *
 * `settlement_pending` is the honest state at client-hook time: the policy has approved a payment
 * but the final response — the only place `PAYMENT-RESPONSE` lives — has not arrived yet.
 */
export type SettlementReason =
  | "settlement_pending"
  | "settlement_not_attempted"
  | "settlement_outcome_unknown"
  | "payment_response_missing"
  | "payment_response_undecodable"
  | "settlement_unsuccessful"
  | "settlement_amount_missing"
  | "settlement_amount_unreadable";

/** Why `deltaAtomic` is null. A delta with an unknown operand is the failure this row prevents. */
export type DeltaReason = "ceiling_unknown" | "settled_unknown";

/** The accounting fields every verdict carries. */
export interface SettlementAccounting {
  /** The maximum the payer signed for, in atomic units. `"unknown"` when unreadable. */
  ceilingAtomic: AtomicAmount;
  /** What the final response's `PAYMENT-RESPONSE` reported settled. `"unknown"` when absent. */
  settledAtomic: AtomicAmount;
  /** `ceilingAtomic - settledAtomic` as a decimal string only when both are known; else `null`. */
  deltaAtomic: string | null;
  /** Present exactly when `settledAtomic` is `"unknown"`. */
  settledReason?: SettlementReason;
  /** Present exactly when `deltaAtomic` is `null`. */
  deltaReason?: DeltaReason;
}

/** The decoded settlement half, before it is combined with a ceiling. */
export interface SettlementDecode {
  settledAtomic: string | null;
  settledReason?: SettlementReason;
}

/** Read an atomic amount from a non-negative integer string or safe integer number. */
export function atomicAmount(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
  }
  return null;
}

/** base64 and base64url both appear on the wire; Node's `atob` accepts only standard alphabet. */
function decodeBase64(value: string): string {
  const normalized = value.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === "function") return atob(padded);
  return Buffer.from(padded, "base64").toString("utf8");
}

/**
 * Decode the settled `amount` from a base64 `PAYMENT-RESPONSE`.
 *
 * A missing header, unparseable receipt, `success: false`, or receipt with no readable `amount`
 * all return `settledAtomic: null` with a reason. None of them is zero: an unknown charge is not
 * a free payment.
 */
export function decodeSettlement(header: string | null | undefined): SettlementDecode {
  if (!header) return { settledAtomic: null, settledReason: "payment_response_missing" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeBase64(header)) as unknown;
  } catch {
    return { settledAtomic: null, settledReason: "payment_response_undecodable" };
  }

  if (parsed === null || typeof parsed !== "object") {
    return { settledAtomic: null, settledReason: "payment_response_undecodable" };
  }

  const receipt = parsed as { success?: unknown; amount?: unknown };
  // A failed settlement carries no charge to report, even if a malformed receipt has an amount.
  if (receipt.success === false) {
    return { settledAtomic: null, settledReason: "settlement_unsuccessful" };
  }
  if (receipt.amount === undefined || receipt.amount === null) {
    return { settledAtomic: null, settledReason: "settlement_amount_missing" };
  }

  const amount = atomicAmount(receipt.amount);
  if (amount === null) {
    return { settledAtomic: null, settledReason: "settlement_amount_unreadable" };
  }
  return { settledAtomic: amount };
}

/**
 * Combine a ceiling and a decoded settlement into the three accounting fields.
 *
 * The delta is computed **only** when both operands are known. A null delta with a reason is the
 * honest answer; `ceiling - unknown` or `ceiling - 0` is what this guard exists to stop.
 */
export function settlementAccounting(ceiling: unknown, settled: SettlementDecode): SettlementAccounting {
  const ceilingAtomic: AtomicAmount = atomicAmount(ceiling) ?? UNKNOWN;

  if (settled.settledAtomic === null) {
    return {
      ceilingAtomic,
      settledAtomic: UNKNOWN,
      deltaAtomic: null,
      settledReason: settled.settledReason ?? "settlement_pending",
      deltaReason: ceilingAtomic === UNKNOWN ? "ceiling_unknown" : "settled_unknown",
    };
  }

  const settledAtomic = settled.settledAtomic;
  if (ceilingAtomic === UNKNOWN) {
    return {
      ceilingAtomic,
      settledAtomic,
      deltaAtomic: null,
      deltaReason: "ceiling_unknown",
    };
  }

  return {
    ceilingAtomic,
    settledAtomic,
    deltaAtomic: (BigInt(ceilingAtomic) - BigInt(settledAtomic)).toString(),
  };
}

/**
 * Attach a final settlement to an already-recorded verdict.
 *
 * Only the accounting fields change: the decision and its reasons are facts from before the
 * signature and must not be rewritten by what the seller did afterwards. Stale `settledReason` /
 * `deltaReason` keys are removed rather than left behind, so a known settlement has exactly the
 * documented shape.
 */
export function applySettlement<T extends SettlementAccounting>(record: T, settled: SettlementDecode): T {
  const accounting = settlementAccounting(record.ceilingAtomic, settled);
  const next = { ...record, ...accounting } as T;
  if (accounting.settledReason === undefined) delete next.settledReason;
  if (accounting.deltaReason === undefined) delete next.deltaReason;
  return next;
}

/** `true` when both amounts are known and the seller settled above the signed maximum. */
export function exceedsCeiling(accounting: SettlementAccounting): boolean {
  return accounting.deltaAtomic !== null && BigInt(accounting.deltaAtomic) < 0n;
}

/** The named reason a settlement over the ceiling is refused with. */
export const SETTLEMENT_OVER_CEILING = "paystage_settlement_over_ceiling" as const;

/**
 * The named error an over-ceiling settlement raises.
 *
 * This is deliberately an error rather than only an `onVerdict` line: a seller that settles above
 * the signed maximum is a violation, and a caller that only logs it has recorded the breach
 * without acting on it.
 */
export class SettlementOverCeilingError extends Error {
  readonly code = SETTLEMENT_OVER_CEILING;

  constructor(
    readonly ceilingAtomic: string,
    readonly settledAtomic: string,
    readonly deltaAtomic: string,
  ) {
    super(
      `${SETTLEMENT_OVER_CEILING}: the seller settled ${settledAtomic} atomic, above the signed ceiling ${ceilingAtomic} atomic (over by ${(-BigInt(deltaAtomic)).toString()})`,
    );
    this.name = "SettlementOverCeilingError";
  }
}
