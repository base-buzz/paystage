/**
 * The fail-closed adapter between an `@x402/core` client and PayStage's check.
 *
 * `@x402/core` runs `onBeforePaymentCreation` hooks after the 402 is parsed and **before** the scheme
 * creates a payment payload, so a hook that aborts costs no signature and no gas. That is the seam.
 *
 * What this file adds is the part the hook contract leaves to the caller: what to do when the check
 * itself misbehaves. A gate is only a gate if its failure mode is refusal, so every way the check can
 * go wrong maps to `{ abort: true }`:
 *
 *   - it throws / rejects            -> `paystage_check_failed: …`
 *   - it never settles               -> `paystage_check_timeout`
 *   - it returns an unknown value    -> `paystage_unparseable_decision`
 *   - it says "allow" but produced no  `pay` / `review` verdict -> `paystage_unparseable_decision`
 *
 * The last rule is not theoretical. `paystageClientHook` is written to abort on its own errors, but its
 * return type is `void | { abort }`; a bug that made it resolve `void` without a verdict would otherwise
 * read as permission. The wrapper refuses to infer permission from silence: **no recognised verdict means
 * no signature**.
 */

import {
  paystageClientHook,
  type PassLedger,
  type SettlementAmounts,
  type StepUpCredential,
  type VouchPassSpec,
} from "@paystage/x402-guard";

/** The part of `PaymentCreationContext` this gate reads. Structural on purpose, so it needs no core import. */
export interface PaymentCreationContextLike {
  paymentRequired?: { x402Version?: number; accepts?: PaymentRequirementsLike[] };
  selectedRequirements?: PaymentRequirementsLike;
}

export interface PaymentRequirementsLike {
  scheme?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  payTo?: string;
  maxTimeoutSeconds?: number;
}

export interface VerdictLike extends SettlementAmounts {
  verdict: string;
  reasonCodes: string[];
  payTo?: string;
  at: string;
  /** The step-up requirement when the verdict is a `review` (#1032). */
  stepUp?: unknown;
  /** The review packet (amount, payee) when the verdict is a `review` (#1032). */
  packet?: unknown;
  /** Which pre-authorised answer was used, when a step-up review proceeded. */
  stepUpAnswer?: { answer: string; instrumentId: string };
  /** Plain-text refusal with the packet and the line that would authorise it. */
  refusal?: string;
}

export type GuardOutcome = void | { abort: true; reason: string };

/** The explicit permission a step-up review returns; `void` is never enough to authorise a review. */
export interface StepUpProceed {
  proceed: true;
  stepUpAnswer: { answer: string; instrumentId: string };
}

export interface GuardDecisionOptions {
  /** Policy document or pre-parsed policy, same schema as `@paystage/policy`. Optional with a pass. */
  policy?: unknown;
  /**
   * The VouchGuard pass read before a signature (#1319): a pass row/object, a resolver
   * function, or `{ get() }` returning one.
   */
  pass?: VouchPassSpec;
  /** Per-pass spend ledger; a file-backed ledger survives a restart. */
  ledger?: PassLedger;
  /** Injectable clock for pass expiry, W-03 and the fixed UTC day window. */
  now?: Date | (() => Date);
  /** Decimals of the challenge asset for pass caps. Defaults to 6 (USDC). */
  decimals?: number;
  requestId?: string;
  /**
   * Retained for source compatibility; a blanket `"pay"` no longer authorises a `review` (#1032).
   * A step-up review proceeds only through `stepUpInstruments`.
   */
  onReview?: "pay" | "refuse";
  /** Pre-authorised answers for a step-up review; the only way a `review` proceeds (#1032). */
  stepUpInstruments?: readonly StepUpCredential[];
  /** Called with every decision. A throw from this callback never changes the verdict. */
  onVerdict?: (verdict: VerdictLike) => void;
  /**
   * How long the check may take before the payment is refused. Default 10_000 ms.
   *
   * A check on a remote evaluator that hangs is not a slow payment, it is an unsigned one; the caller
   * gets the timeout back as the refusal reason.
   */
  timeoutMs?: number;
  /**
   * The decision function, injected. Defaults to `paystageClientHook` from `@paystage/x402-guard`.
   *
   * Exposed so the fail-closed contract can be tested against a check that throws, hangs or answers
   * nonsense — the three states a network-backed evaluator actually has. Not a policy hook.
   */
  check?: (context: PaymentCreationContextLike) => Promise<unknown>;
  /**
   * Internal seam for `guardedFetch`: hold an allow record until the final response is available,
   * so the one record the caller sees carries the settled amount instead of an early `null`.
   * Refusals are still delivered immediately.
   *
   * @internal
   */
  deferAllowTo?: (record: VerdictLike) => void;
}

export const DEFAULT_TIMEOUT_MS = 10_000;

class CheckTimeoutError extends Error {
  constructor(ms: number) {
    super(`PayStage check did not answer within ${ms} ms`);
    this.name = "CheckTimeoutError";
  }
}

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === "string" ? error : "unknown error";

const reasonCodesOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((code): code is string => typeof code === "string") : [];

/**
 * Build the hook to register with `client.onBeforePaymentCreation(...)`.
 *
 * It returns `void` only when the check produced `pay` or an explicit step-up `proceed` marker; every other
 * path returns `{ abort: true, reason }`. A `review` is never inferred as permission from `onReview` (#1032).
 */
export function failClosedHook(options: GuardDecisionOptions) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const onReview = options.onReview ?? "pay";

  // The last verdict the check reported. Used to validate an "allow": `paystageClientHook` reports every
  // decision through `onVerdict`, so an allow with no verdict is a check that did not run.
  let lastVerdict: string | undefined;
  let lastStepUpAnswer: { answer: string; instrumentId: string; mandateSerial?: string; unchecked?: string[]; revocation?: "checked" | "unverified" } | undefined;

  const check =
    options.check ??
    paystageClientHook({
      ...(options.policy === undefined ? {} : { policy: options.policy }),
      ...(options.pass === undefined ? {} : { pass: options.pass }),
      ...(options.ledger === undefined ? {} : { ledger: options.ledger }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.decimals === undefined ? {} : { decimals: options.decimals }),
      ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
      onReview,
      stepUpInstruments: options.stepUpInstruments,
      onVerdict: (verdict) => {
        lastVerdict = typeof verdict?.verdict === "string" ? verdict.verdict : undefined;
        lastStepUpAnswer = verdict?.stepUpAnswer;
        const record: VerdictLike = {
          verdict: lastVerdict ?? "unknown",
          reasonCodes: reasonCodesOf(verdict?.reasonCodes),
          payTo: verdict?.payTo,
          at: verdict?.at ?? new Date().toISOString(),
          ceilingAtomic: verdict?.ceilingAtomic ?? null,
          settledAtomic: verdict?.settledAtomic ?? null,
          deltaAtomic: verdict?.deltaAtomic ?? null,
          ...(verdict?.stepUp !== undefined ? { stepUp: verdict.stepUp } : {}),
          ...(verdict?.packet !== undefined ? { packet: verdict.packet } : {}),
          ...(verdict?.stepUpAnswer !== undefined ? { stepUpAnswer: verdict.stepUpAnswer } : {}),
          ...(verdict?.refusal !== undefined ? { refusal: verdict.refusal } : {}),
        };
        // An allow only becomes final after the response: that is where `PAYMENT-RESPONSE` lives.
        // When the wrapper asked to hold it, report once with the settled amount included rather
        // than twice or with `settled: null` while the answer is still in flight. A step-up review
        // is an allow only when the check attached the matching answer.
        const allowed = record.verdict === "pay" || record.stepUpAnswer !== undefined;
        if (options.deferAllowTo && allowed) {
          options.deferAllowTo(record);
          return;
        }
        try {
          options.onVerdict?.(record);
        } catch {
          // A caller's logger must never decide whether a payment is allowed.
        }
      },
    });

  return async (context: PaymentCreationContextLike): Promise<GuardOutcome> => {
    // Fresh per payment: a verdict from the previous 402 must never validate this one.
    lastVerdict = undefined;
    lastStepUpAnswer = undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outcome: unknown;

    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CheckTimeoutError(timeoutMs)), timeoutMs);
      });
      // `Promise.resolve().then(...)` catches a synchronous throw from the check as well as a rejection.
      outcome = await Promise.race([Promise.resolve().then(() => check(context)), timeout]);
    } catch (error) {
      return {
        abort: true,
        reason:
          error instanceof CheckTimeoutError
            ? "paystage_check_timeout"
            : `paystage_check_failed: ${describe(error)}`,
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }

    return interpretOutcome(outcome, lastVerdict, lastStepUpAnswer, onReview);
  };
}

/**
 * Turn whatever the check returned into permission or refusal.
 *
 * Everything that is not a recognised permission value is a refusal — including `null`, a string, and
 * `{ abort: false }`, all of which a broken check can return and none of which is the protocol's allow.
 *
 * #1032: a `review` is **never** permission on its own, whatever `onReview` says. It proceeds only when the
 * check returned an explicit `{ proceed: true, stepUpAnswer }` — the marker a matching pre-authorised
 * instrument produces — and that answer was also reported to `onVerdict`.
 */
export function interpretOutcome(
  outcome: unknown,
  lastVerdict: string | undefined,
  lastStepUpAnswer: { answer: string; instrumentId: string; mandateSerial?: string; unchecked?: string[]; revocation?: "checked" | "unverified" } | undefined,
  onReview: "pay" | "refuse",
): GuardOutcome {
  void onReview; // Kept for signature compatibility; a blanket opinion cannot authorise a review.

  if (outcome === undefined) {
    if (lastVerdict === "pay") return;
    return { abort: true, reason: "paystage_unparseable_decision" };
  }

  if (outcome !== null && typeof outcome === "object" && (outcome as { abort?: unknown }).abort === true) {
    const reason = (outcome as { reason?: unknown }).reason;
    return {
      abort: true,
      reason: typeof reason === "string" && reason.length > 0 ? reason : "paystage_refused_without_reason",
    };
  }

  if (
    outcome !== null &&
    typeof outcome === "object" &&
    (outcome as { proceed?: unknown }).proceed === true
  ) {
    const answer = (outcome as { stepUpAnswer?: { answer?: unknown; instrumentId?: unknown } }).stepUpAnswer;
    const valid =
      lastVerdict === "review" &&
      lastStepUpAnswer !== undefined &&
      typeof answer?.answer === "string" &&
      typeof answer?.instrumentId === "string" &&
      answer.answer === lastStepUpAnswer.answer &&
      answer.instrumentId === lastStepUpAnswer.instrumentId;
    // A proceed marker that does not match the verdict the check itself reported is a check bug, not an approval.
    if (valid) return;
    return { abort: true, reason: "paystage_unparseable_decision" };
  }

  return { abort: true, reason: "paystage_unparseable_decision" };
}

/** The minimal surface a client must have for the gate to be installable. */
export interface HookableClient {
  onBeforePaymentCreation(hook: (context: PaymentCreationContextLike) => Promise<GuardOutcome>): unknown;
}

/**
 * Attach the gate to a caller-supplied client, or refuse to wrap it.
 *
 * This is the seam check in code: `wrapFetchWithPayment` and `wrapAxiosWithPayment` both accept a client
 * the caller constructed, and that client is where the hook must go. A client that cannot register the
 * hook (for example an `x402HTTPClient`, which wraps one privately) is not a gate, so it is a named error
 * rather than a wrapper that silently signs.
 */
export function installGate<T extends object>(client: T, options: GuardDecisionOptions): T {
  hookableClient(client).onBeforePaymentCreation(failClosedHook(options));
  return client;
}

/** The gate plus the one-place hand-off for a verdict that needs the final response to be complete. */
export interface InstalledGate<T> {
  client: T;
  /** Take the held allow verdict, if one is waiting. Clears it so it cannot be reported twice. */
  takePendingVerdict: () => VerdictLike | undefined;
}

/**
 * Install the gate and hold the allow verdict until the caller has the final response.
 *
 * `guardedFetch` uses this so its one `onVerdict` record carries `settledAtomic` from
 * `PAYMENT-RESPONSE`. Refusals are not held: there is no response to wait for.
 */
export function installGateWithRecorder<T extends object>(
  client: T,
  options: GuardDecisionOptions,
): InstalledGate<T> {
  const hookable = hookableClient(client);
  // A queue, not a single slot: one runner can be called more than once, and an allow held for a
  // response must never be overwritten by a later call before its own response arrives.
  const pending: VerdictLike[] = [];
  hookable.onBeforePaymentCreation(
    failClosedHook({
      ...options,
      deferAllowTo: (record) => {
        pending.push(record);
      },
    }),
  );
  return {
    client,
    takePendingVerdict: () => pending.shift(),
  };
}

/** The seam check in one place: a client that cannot register the hook is not a gate. */
function hookableClient(client: object): HookableClient {
  const hookable = client as unknown as Partial<HookableClient>;
  if (typeof hookable?.onBeforePaymentCreation !== "function") {
    throw new Error(
      "@paystage/x402-guarded-client: this client cannot register onBeforePaymentCreation, so the payment " +
        "could be signed without PayStage's check. Pass the x402Client you constructed (not an " +
        "x402HTTPClient, and not a config that the upstream helper turns into a client internally).",
    );
  }
  return hookable as HookableClient;
}
