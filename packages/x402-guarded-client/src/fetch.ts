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
import { installGate, type GuardDecisionOptions } from "./hook.js";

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
 * Wrap a fetch with the gate installed — the replacement for `wrapFetchWithPayment(fetch, client)`.
 *
 * Refuses at construction time if `client` cannot register the hook.
 */
export function createGuardedFetch(options: GuardedFetchOptions): GuardedFetchRunner {
  const { client, fetchImpl = globalThis.fetch, ...guard } = options;
  return wrapFetchWithPayment(fetchImpl, installGate(client, guard));
}

/**
 * One paid fetch: `guardedFetch(url, { client, policy, ...init })`.
 *
 * The guard fields are removed before the request is made, so nothing PayStage-specific reaches the wire.
 */
export function guardedFetch(input: RequestInfo | URL, init: GuardedFetchInit): Promise<Response> {
  const {
    client,
    policy,
    pass,
    ledger,
    now,
    decimals,
    requestId,
    onReview,
    onVerdict,
    timeoutMs,
    check,
    fetchImpl,
    ...requestInit
  } = init;
  const run = createGuardedFetch({
    client,
    ...(policy === undefined ? {} : { policy }),
    ...(pass === undefined ? {} : { pass }),
    ...(ledger === undefined ? {} : { ledger }),
    ...(now === undefined ? {} : { now }),
    ...(decimals === undefined ? {} : { decimals }),
    ...(requestId === undefined ? {} : { requestId }),
    ...(onReview === undefined ? {} : { onReview }),
    ...(onVerdict === undefined ? {} : { onVerdict }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(check === undefined ? {} : { check }),
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  });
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
