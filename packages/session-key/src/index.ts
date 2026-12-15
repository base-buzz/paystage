/**
 * `@paystage/session-key` — the policy a session key carries, the refusal rules an on-chain validator
 * must enforce, and the mapping from the mandate we already issue.
 *
 * This package is the specification made executable. It does not deploy an account, hold a passkey or
 * sign a user operation; see `docs/specs/session-key-account.md` for the deployment blockers.
 */

export {
  CAIP2_BASE,
  CAIP2_BASE_SEPOLIA,
  SESSION_KEY_VERSION,
  SESSION_KEY_WINDOW_SECONDS,
} from "./types.js";
export type {
  SessionKeyGrant,
  SessionKeyPolicy,
  SessionKeyPayload,
  SessionKeyRefusal,
  SessionKeyRule,
  SessionKeySigner,
  SessionKeySpend,
  SessionKeySpendRecord,
  SessionKeyValidation,
  ValidateSessionKeySpendAcrossMandatesInput,
  ValidateSessionKeySpendInput,
} from "./types.js";

export { validateSessionKeySpend, validateSessionKeySpendAcrossMandates } from "./validate.js";

export { sessionKeyDigest, sessionKeyPayload } from "./digest.js";

export { sessionKeyFromMandate } from "./mandate.js";
export type { MandateToSessionKeyOptions } from "./mandate.js";
