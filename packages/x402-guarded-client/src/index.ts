/**
 * @paystage/x402-guarded-client — the PayStage check, installed inside x402's own v2 client.
 *
 * The 402 arrives in the client, which is exactly where a payment-authorisation check belongs: a buyer
 * should not have to remember to call us. These helpers wrap `@x402/fetch` and `@x402/axios` with
 * `onBeforePaymentCreation` attached to the client the caller supplies.
 *
 * Fail-closed is the contract: if the check throws, hangs, or answers something that is not a recognised
 * verdict, the payment is not signed.
 */

export {
  DEFAULT_TIMEOUT_MS,
  failClosedHook,
  installGate,
  installGateWithRecorder,
  interpretOutcome,
  type GuardDecisionOptions,
  type GuardOutcome,
  type StepUpProceed,
  type HookableClient,
  type InstalledGate,
  type PaymentCreationContextLike,
  type PaymentRequirementsLike,
  type VerdictLike,
} from "./hook.js";

export { verdictPolicy, type PaymentPolicyLike, type PolicyDecision, type PolicyOptions } from "./policy.js";

export {
  createGuardedFetch,
  guardedFetch,
  guardedFetchFromConfig,
  type GuardedFetchInit,
  type GuardedFetchOptions,
  type GuardedFetchRunner,
} from "./fetch.js";

export {
  guardedAxios,
  guardedAxiosFromConfig,
  type GuardedAxiosOptions,
} from "./axios.js";
