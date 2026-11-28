/**
 * `@x402/axios`, with the gate installed on the caller's client.
 *
 * `@x402/axios@2.32.0` exposes `wrapAxiosWithPayment(axiosInstance, client)` — it takes the instance **and**
 * the caller-built `x402Client` (`dist/esm/index.mjs`: `function wrapAxiosWithPayment(axiosInstance, client)`),
 * adds one response interceptor, and calls `client.createPaymentPayload(paymentRequired)`. So the hook goes
 * on that client and the interceptor keeps handling the 402.
 *
 *   const api = guardedAxios(axios.create(), { client, policy });
 *   const res = await api.get("https://api.example.com/paid");
 */

import { wrapAxiosWithPayment, x402Client } from "@x402/axios";
import type { x402Client as X402ClientInstance, x402ClientConfig } from "@x402/axios";
import type { AxiosInstance } from "axios";
import { installGate, type GuardDecisionOptions } from "./hook.js";

export interface GuardedAxiosOptions extends GuardDecisionOptions {
  /** The caller-built client, i.e. the object `onBeforePaymentCreation` lives on. */
  client: X402ClientInstance;
}

/**
 * Wrap an axios instance with the gate installed — the replacement for
 * `wrapAxiosWithPayment(instance, client)`.
 *
 * Refuses at construction time if `client` cannot register the hook.
 */
export function guardedAxios(instance: AxiosInstance, options: GuardedAxiosOptions): AxiosInstance {
  const { client, ...guard } = options;
  return wrapAxiosWithPayment(instance, installGate(client, guard));
}

/**
 * The smallest swap from `wrapAxiosWithPaymentFromConfig(instance, config)`: PayStage builds the client so
 * it can install the hook before the first payment exists.
 */
export function guardedAxiosFromConfig(
  instance: AxiosInstance,
  config: x402ClientConfig,
  guard: GuardDecisionOptions,
): AxiosInstance {
  return guardedAxios(instance, { client: x402Client.fromConfig(config), ...guard });
}
