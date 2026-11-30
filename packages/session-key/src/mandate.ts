/**
 * Map the mandate we already issue onto a session-key policy (#437).
 *
 * A mandate is a seller-facing document signed by a principal; a session key is an account-local
 * permission signed by the account owner. They express the same intent at different layers, so this
 * mapping is deliberately total for the fields that mean the same thing and deliberately refusing for
 * the ones that do not.
 *
 * Two decisions a reader should not have to infer:
 *
 * 1. **Only a 24h mandate window maps.** The on-chain policy has one window (`per_24h`). A mandate
 *    with `window_seconds: 3600` would have to be rescaled or silently widened to become a 24h cap,
 *    and both change the authority the principal signed. So a non-24h window throws instead.
 * 2. **An omitted mandate `allowed_payees` maps to an empty list, which denies every payee.** The
 *    mandate reads an omitted list as "any payee"; a session key must never widen a signed authority
 *    by omission. The caller that really means "any payee" has to say so with an explicit list.
 *
 * `network`, `asset`, `account` and `key` are supplied by the caller: the mandate has no chain, asset
 * or account field in v1, and a session key that guessed them would be binding a cap to the wrong
 * token. A caller must pass a mandate it has already verified; this function maps, it does not verify.
 */

import type { Mandate } from "@paystage/mandate";
import {
  SESSION_KEY_VERSION,
  SESSION_KEY_WINDOW_SECONDS,
  type SessionKeyPolicy,
  type SessionKeySigner,
} from "./types.js";

export interface MandateToSessionKeyOptions {
  /** The smart account the key is installed on. */
  account: string;
  /** The agent's key, e.g. `{ type: "p256", public_key: "0x…" }`. */
  key: SessionKeySigner;
  /** ERC-20 (or native sentinel) the mandate's decimal caps are denominated in. */
  asset: string;
  /** CAIP-2 chain the account lives on, e.g. `eip155:84532`. */
  network: string;
}

function nonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${field} must be a non-empty string`);
  return value;
}

/**
 * Build the session-key policy a mandate authorises.
 *
 * Throws (never silently narrows or widens) when the mandate's window is not 24h, or when a required
 * identity field is missing.
 */
export function sessionKeyFromMandate(
  mandate: Mandate,
  options: MandateToSessionKeyOptions,
): SessionKeyPolicy {
  if (mandate === null || typeof mandate !== "object" || mandate.scope === null || typeof mandate.scope !== "object") {
    throw new Error("mandate has no scope to map");
  }
  if (mandate.scope.window_seconds !== SESSION_KEY_WINDOW_SECONDS) {
    throw new Error(
      `mandate window_seconds is ${String(mandate.scope.window_seconds)}; a session key only carries a ${SESSION_KEY_WINDOW_SECONDS}s window, and rescaling would change the signed authority`,
    );
  }

  const allowed = mandate.scope.allowed_payees;
  if (allowed !== undefined && !Array.isArray(allowed)) {
    throw new Error("mandate scope.allowed_payees is not an array");
  }

  return {
    v: SESSION_KEY_VERSION,
    account: nonEmpty(options.account, "account"),
    key: options.key,
    per_purchase: nonEmpty(mandate.scope.per_payment, "scope.per_payment"),
    per_24h: nonEmpty(mandate.scope.window_amount, "scope.window_amount"),
    payees: [...(allowed ?? [])],
    expiry: nonEmpty(mandate.expires_at, "expires_at"),
    network: nonEmpty(options.network, "network"),
    asset: nonEmpty(options.asset, "asset"),
  };
}
