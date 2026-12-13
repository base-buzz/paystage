/**
 * `@x402/fetch`, with the gate installed on the caller's client.
 *
 * `@x402/fetch@2.32.0` exposes `wrapFetchWithPayment(fetch, client)` and takes the `x402Client` the caller
 * built (`dist/esm/index.mjs`: `function wrapFetchWithPayment(fetch, client)`; it calls
 * `client.createPaymentPayload(paymentRequired)` and never constructs the client itself). So the hook goes on
 * that client, and the wrapper keeps owning the 402 loop.
 *
 *   const guarded = createGuardedFetch({ client, policy });
 *   const res = await guarded("https://api.example.com/paid");
 *
 * `guardedFetch(url, options)` does the same for a single call.
 */

import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import type { x402Client as X402ClientInstance, x402ClientConfig } from "@x402/fetch";
import {
  applySettlement,
  decodeSettlement,
  exceedsCeiling,
  SETTLEMENT_OVER_CEILING,
  SettlementOverCeilingError,
  type SettlementDecode,
} from "@paystage/x402-guard";
import {
  installGateWithRecorder,
  type GuardDecisionOptions,
  type VerdictLike,
} from "./hook.js";

export type GuardedFetchRunner = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface GuardedFetchOptions extends GuardDecisionOptions {
  /** The caller-built client, i.e. the object `onBeforePaymentCreation` lives on. */
  client: X402ClientInstance;
  /** Injected for tests; defaults to `globalThis.fetch`. */
  fetchImpl?: typeof globalThis.fetch;
}

/** Per-call options: a normal `RequestInit` plus the client and policy to judge the 402 with. */
export type GuardedFetchInit = RequestInit & GuardedFetchOptions;

/**
 * The settled amount from the final response's `PAYMENT-RESPONSE`.
 *
 * Absent, undecodable, unsuccessful or amount-less receipts all decode to
 * `settledAtomic: "unknown"` with a reason — never the ceiling, never zero.
 */
function settlementFromResponse(response: Response): SettlementDecode {
  return decodeSettlement(
    response.headers.get("PAYMENT-RESPONSE") ??
      response.headers.get("payment-response") ??
      response.headers.get("X-PAYMENT-RESPONSE"),
  );
}

/** Deliver the one record for a call; a throw from the caller's logger never changes the result. */
function deliver(onVerdict: GuardDecisionOptions["onVerdict"], record: VerdictLike): void {
  try {
    onVerdict?.(record);
  } catch {
    // A caller's logger must never decide whether a payment is allowed.
  }
}

/**
 * Wrap a fetch with the gate installed — the replacement for `wrapFetchWithPayment(fetch, client)`.
 *
 * Refuses at construction time if `client` cannot register the hook.
 *
 * The allow verdict is reported once, after the paid response arrives, so its `settledAtomic` is
 * the amount in that response's `PAYMENT-RESPONSE` — not the ceiling the client signed for. A
 * response with no header reports `settledAtomic: "unknown"`; the ceiling is never substituted.
 *
 * A seller that settles **above** the signed ceiling is a violation: the record names
 * `paystage_settlement_over_ceiling` and the call rejects with `SettlementOverCeilingError`
 * instead of returning a response that reads as a clean paid call.
 */
export function createGuardedFetch(options: GuardedFetchOptions): GuardedFetchRunner {
  const { client, fetchImpl = globalThis.fetch, ...guard } = options;
  const { client: gated, takePendingVerdict } = installGateWithRecorder(client, guard);
  const run = wrapFetchWithPayment(fetchImpl, gated);

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let response: Response;
    try {
      response = await run(input, init);
    } catch (error) {
      // The gate allowed the payment but a later step failed: still report the decision, with the
      // settlement honestly unknown because no final response exists.
      const pending = takePendingVerdict();
      if (pending) {
        deliver(
          guard.onVerdict,
          applySettlement(pending, {
            settledAtomic: null,
            settledReason: "settlement_outcome_unknown",
          }),
        );
      }
      throw error;
    }

    const pending = takePendingVerdict();
    if (!pending) return response;

    const record = applySettlement(pending, settlementFromResponse(response));
    if (exceedsCeiling(record)) {
      const refusal: VerdictLike = {
        ...record,
        verdict: "do_not_pay",
        reasonCodes: [...record.reasonCodes, SETTLEMENT_OVER_CEILING],
      };
      deliver(guard.onVerdict, refusal);
      throw new SettlementOverCeilingError(
        record.ceilingAtomic,
        record.settledAtomic,
        record.deltaAtomic ?? "0",
      );
    }

    deliver(guard.onVerdict, record);
    return response;
  };
}

/**
 * One paid fetch: `guardedFetch(url, { client, policy, ...init })`.
 *
 * The guard fields are removed before the request is made, so nothing PayStage-specific reaches the wire.
 */
export function guardedFetch(input: RequestInfo | URL, init: GuardedFetchInit): Promise<Response> {
  const { client, policy, onReview, onVerdict, timeoutMs, check, fetchImpl, ...requestInit } = init;
  const run = createGuardedFetch({ client, policy, onReview, onVerdict, timeoutMs, check, fetchImpl });
  return run(input, requestInit);
}

/**
 * The smallest swap from `wrapFetchWithPaymentFromConfig(fetch, config)`: PayStage builds the client so it
 * can install the hook before the first payment exists.
 */
export function guardedFetchFromConfig(
  config: x402ClientConfig,
  guard: GuardDecisionOptions,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): GuardedFetchRunner {
  return createGuardedFetch({ client: x402Client.fromConfig(config), ...guard, fetchImpl });
}
