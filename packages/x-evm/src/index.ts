/**
 * PayStage guard for `@x402/evm`.
 *
 * `@x402/evm` does the thing that matters and does it well: it builds and signs an EVM payment
 * payload. That is exactly why it cannot be the place a policy is enforced — by the time
 * `createPaymentPayload` runs, the decision has already been made to sign.
 *
 * This wraps that method. `createPaymentPayload(x402Version, requirements, context)` is the single
 * choke point every scheme variant goes through, so one wrapper covers `ExactEvmScheme`,
 * `UptoEvmScheme`, `BatchSettlementEvmScheme` and anything else that inherits it.
 *
 * A refusal is a thrown error, not a return value: a caller that ignores a return value would sign
 * anyway, and the whole point is that it cannot.
 */

import { evaluatePayment, normalizePaymentRequired } from "@paystage/preflight";
import type { Policy } from "@paystage/policy";

export interface GuardOptions {
  /** The policy to evaluate against. No policy means no payment — see `requirePolicy`. */
  policy: Policy;
  /** Called with every verdict, before the decision is enforced. Never receives a signature. */
  onVerdict?: (verdict: GuardVerdict) => void;
  /** Default true. When false, a `review` verdict is allowed through and only denials throw. */
  refuseReview?: boolean;
}

export interface GuardVerdict {
  decision: "pay" | "review" | "do_not_pay";
  reasons: Array<{ code: string; detail?: string }>;
  network?: string;
  /** The atomic amount the policy was evaluated on (the deposit amount for batch-settlement). */
  amount?: string;
  /** `deposit` for batch-settlement; absent for per-call exact schemes. */
  settlement?: "voucher";
}

export class PaymentRefusedError extends Error {
  readonly verdict: GuardVerdict;
  constructor(verdict: GuardVerdict) {
    const codes = verdict.reasons.map((r) => r.code).join(", ") || "no reason given";
    super(`PayStage refused this payment (${verdict.decision}): ${codes}`);
    this.name = "PaymentRefusedError";
    this.verdict = verdict;
  }
}

/** The shape of the scheme method we wrap. Deliberately structural, not a dependency on its types. */
interface SchemeLike {
  scheme?: string;
  depositPolicy?: { depositMultiplier?: number };
  createPaymentPayload(
    x402Version: number,
    paymentRequirements: unknown,
    context?: unknown,
  ): Promise<unknown>;
}

interface RequirementsLike {
  scheme?: string;
  amount?: string;
  extra?: Record<string, unknown>;
}

function atomicString(value: unknown): string | null {
  return typeof value === "string" && /^[0-9]+$/.test(value) && BigInt(value) > 0n ? value : null;
}

/**
 * The amount of money a batch-settlement call actually moves out of the wallet on the deposit.
 *
 * `BatchSettlementEvmScheme.createPaymentPayload` receives the per-call price as
 * `requirements.amount`, but on the first call it signs an ERC-3009 deposit for the channel's
 * minimum deposit (the server's `extra.minDeposit`, or `depositMultiplier × price`). Checking the
 * policy against the per-call amount would let a $0.002 call debit a $0.01 deposit under a $0.005
 * wallet cap. So the guard evaluates the deposit instead: `minDeposit` when the challenge names
 * one, otherwise the scheme's multiplier, capped by any client `context.maxAmountPerPayment` the
 * same way the scheme caps it.
 */
function batchDepositAmount(
  scheme: SchemeLike,
  requirements: RequirementsLike,
  context: unknown,
): string | null {
  const isBatch = scheme.scheme === "batch-settlement" || requirements.scheme === "batch-settlement";
  if (!isBatch) return null;
  const amount = atomicString(requirements.amount);
  if (amount === null) return null;
  const extra = requirements.extra ?? {};
  const announced = atomicString(extra.minDeposit) ?? atomicString(extra.depositAmount);
  const multiplierRaw = scheme.depositPolicy?.depositMultiplier ?? 5;
  const multiplier = Number.isInteger(multiplierRaw) && multiplierRaw > 0 ? BigInt(multiplierRaw) : 5n;
  const requestAmount = BigInt(amount);
  let deposit = announced !== null && BigInt(announced) >= requestAmount
    ? BigInt(announced)
    : requestAmount * multiplier;
  if (deposit < requestAmount) deposit = requestAmount;
  const maxPerPayment =
    context !== null && typeof context === "object"
      ? atomicString((context as { maxAmountPerPayment?: unknown }).maxAmountPerPayment)
      : null;
  if (maxPerPayment !== null) {
    const maxDeposit = BigInt(maxPerPayment) * multiplier;
    if (deposit > maxDeposit) deposit = maxDeposit;
  }
  return deposit.toString();
}

function toVerdict(
  result: ReturnType<typeof evaluatePayment>,
  options: { amount?: string; settlement?: "voucher" } = {},
): GuardVerdict {
  // `@paystage/preflight` returns reasons as sentences, not coded objects — the sentence is what a
  // human reads in a log, so it is carried through unchanged rather than re-parsed into a code.
  const reasons = (result.reasons ?? []).map((text) => ({ code: String(text) }));
  return {
    decision: result.decision as GuardVerdict["decision"],
    reasons,
    ...(options.amount === undefined ? {} : { amount: options.amount }),
    ...(options.settlement === undefined ? {} : { settlement: options.settlement }),
  };
}

/**
 * Wrap a scheme instance so its payload creation is gated.
 *
 * Returns the same object rather than a copy, so identity checks and `instanceof` keep working.
 */
export function guardScheme<T extends SchemeLike>(scheme: T, options: GuardOptions): T {
  const refuseReview = options.refuseReview !== false;
  const original = scheme.createPaymentPayload.bind(scheme);

  scheme.createPaymentPayload = async function guarded(x402Version, paymentRequirements, context) {
    const req = paymentRequirements as RequirementsLike;
    const depositAmount = batchDepositAmount(scheme as unknown as SchemeLike, req, context);
    const evaluatedRequirements =
      depositAmount === null ? paymentRequirements : { ...req, amount: depositAmount };

    const challenge = normalizePaymentRequired({
      x402Version,
      accepts: [evaluatedRequirements],
    } as never);

    const result = evaluatePayment(challenge as never, options.policy as never);
    const verdict = toVerdict(result, {
      ...(depositAmount === null ? {} : { amount: depositAmount, settlement: "voucher" as const }),
    });
    options.onVerdict?.(verdict);

    const blocked =
      verdict.decision === "do_not_pay" || (verdict.decision === "review" && refuseReview);
    if (blocked) throw new PaymentRefusedError(verdict);

    return original(x402Version, paymentRequirements, context);
  } as T["createPaymentPayload"];

  return scheme;
}

/** Convenience: construct a scheme already guarded. */
export function createGuardedScheme<T extends SchemeLike>(
  Scheme: new (...args: any[]) => T,
  args: ConstructorParameters<typeof Scheme>,
  options: GuardOptions,
): T {
  return guardScheme(new Scheme(...args), options);
}
