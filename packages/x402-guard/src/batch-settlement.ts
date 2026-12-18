/**
 * The amount a `batch-settlement` call actually moves out of the wallet.
 *
 * The requirement's `amount` is the per-call price, but the client signs one ERC-3009 deposit for the
 * channel before any call is served. A policy check against the per-call price would let a $0.002
 * call debit a $0.02 deposit under a $0.005 cap. The guard therefore evaluates the policy against
 * `extra.minDeposit` (or `extra.depositAmount`) when the challenge names one, otherwise the scheme's
 * default 5x deposit multiplier times the per-call price.
 */

export interface BatchRequirementsLike {
  scheme?: string;
  amount?: string;
  maxAmountRequired?: string;
  extra?: Record<string, unknown>;
}

const DEFAULT_DEPOSIT_MULTIPLIER = 5n;

function atomic(value: unknown): bigint | null {
  return typeof value === "string" && /^[0-9]+$/.test(value) && BigInt(value) > 0n
    ? BigInt(value)
    : null;
}

export function batchSettlementDepositAmount(
  requirements: BatchRequirementsLike,
): string | null {
  if (requirements.scheme !== "batch-settlement") return null;
  const perCall = atomic(requirements.amount ?? requirements.maxAmountRequired);
  if (perCall === null) return null;
  const extra = requirements.extra ?? {};
  const announced =
    atomic(extra.minDeposit) ??
    atomic(extra.depositAmount);
  const target =
    announced !== null && announced >= perCall
      ? announced
      : perCall * DEFAULT_DEPOSIT_MULTIPLIER;
  return (target < perCall ? perCall : target).toString();
}
