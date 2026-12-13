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

import { paystageClientHook, type SettlementAccounting } from "@paystage/x402-guard";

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

export interface VerdictLike extends SettlementAccounting {
  verdict: string;
  reasonCodes: string[];
  payTo?: string;
  at: string;
}

export type GuardOutcome = void | { abort: true; reason: string };

export interface GuardDecisionOptions {
  /** Policy document or pre-parsed policy, same schema as `@paystage/policy`. */
  policy: unknown;
  /** `pay` lets a `review` verdict proceed; anything else refuses it. Default `pay`. */
  onReview?: "pay" | "refuse";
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
   * so the one record the caller sees carries the settled amount from `PAYMENT-RESPONSE` instead
   * of an early `settled: unknown`. Refusals are delivered immediately because there is no
   * response to wait for.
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

/** The same permission rule as `interpretOutcome`, named so the deferred path cannot drift from it. */
function isAllowedVerdict(verdict: string | undefined, onReview: "pay" | "refuse"): boolean {
  return verdict === "pay" || (verdict === "review" && onReview === "pay");
}

/**
 * Copy the accounting half of the inner verdict without inventing a value.
 *
 * The inner hook always sends the three amount fields, but a custom `check` may not; defaults are
 * explicit `"unknown"` / `null` with a reason, never a number.
 */
function buildRecord(verdict: string | undefined, inner: VerdictLike | undefined): VerdictLike {
  const ceilingAtomic = inner?.ceilingAtomic ?? "unknown";
  const settledAtomic = inner?.settledAtomic ?? "unknown";
  const deltaAtomic = inner?.deltaAtomic ?? null;
  const record: VerdictLike = {
    verdict: verdict ?? "unknown",
    reasonCodes: reasonCodesOf(inner?.reasonCodes),
    payTo: inner?.payTo,
    at: inner?.at ?? new Date().toISOString(),
    ceilingAtomic,
    settledAtomic,
    deltaAtomic,
  };
  const settledReason =
    inner?.settledReason ?? (settledAtomic === "unknown" ? "settlement_pending" : undefined);
  const deltaReason =
    inner?.deltaReason ??
    (deltaAtomic === null
      ? ceilingAtomic === "unknown"
        ? "ceiling_unknown"
        : "settled_unknown"
      : undefined);
  if (settledReason !== undefined) record.settledReason = settledReason;
  if (deltaReason !== undefined) record.deltaReason = deltaReason;
  return record;
}

/**
 * Build the hook to register with `client.onBeforePaymentCreation(...)`.
 *
 * It returns `void` only when the check produced a verdict this wrapper recognises as permission
 * (`pay`, or `review` when `onReview: "pay"`); every other path returns `{ abort: true, reason }`.
 */
export function failClosedHook(options: GuardDecisionOptions) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const onReview = options.onReview ?? "pay";

  // The last verdict the check reported. Used to validate an "allow": `paystageClientHook` reports every
  // decision through `onVerdict`, so an allow with no verdict is a check that did not run.
  let lastVerdict: string | undefined;

  const check =
    options.check ??
    paystageClientHook({
      policy: options.policy,
      onReview,
      onVerdict: (verdict) => {
        lastVerdict = typeof verdict?.verdict === "string" ? verdict.verdict : undefined;
        const record = buildRecord(lastVerdict, verdict);
        // An allow only becomes final after the response: that is where `PAYMENT-RESPONSE` lives.
        // When the wrapper asked to hold it, report once with the settled amount included rather
        // than twice or with `settled: unknown` while the answer is still in flight.
        if (options.deferAllowTo && isAllowedVerdict(record.verdict, onReview)) {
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

    return interpretOutcome(outcome, lastVerdict, onReview);
  };
}

/**
 * Turn whatever the check returned into permission or refusal.
 *
 * Everything that is not a recognised permission value is a refusal — including `null`, a string, and
 * `{ abort: false }`, all of which a broken check can return and none of which is the protocol's allow.
 */
export function interpretOutcome(
  outcome: unknown,
  lastVerdict: string | undefined,
  onReview: "pay" | "refuse",
): GuardOutcome {
  if (outcome === undefined) {
    if (lastVerdict === "pay") return;
    if (lastVerdict === "review" && onReview === "pay") return;
    return { abort: true, reason: "paystage_unparseable_decision" };
  }

  if (outcome !== null && typeof outcome === "object" && (outcome as { abort?: unknown }).abort === true) {
    const reason = (outcome as { reason?: unknown }).reason;
    return {
      abort: true,
      reason: typeof reason === "string" && reason.length > 0 ? reason : "paystage_refused_without_reason",
    };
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
