import { keyClaimPath, keyCreateBody, type DeveloperPropertyId } from "@/lib/developer-program";

/**
 * Client-safe helpers for the `+ Create Key` CTA (#1632).
 *
 * The CTA is the one action that needs no session: `POST /api/developers/apps` with a body that
 * names the property creates an anonymous account and returns the full `psk_…` key once. SIWE is
 * the optional claim that follows, and the key lives only in the component's memory — never in
 * localStorage, sessionStorage, a cookie or the URL, so a navigation cannot show it again.
 */

export interface CreatedDeveloperKey {
  id: string;
  key: string;
  property: string;
  key_prefix: string;
  name: string;
}

export interface CreateKeyErrorBody {
  error?: unknown;
  message?: unknown;
}

export function createKeyErrorMessage(code: string, status: number): string {
  switch (code) {
    case "not_configured":
      return "Key storage is not configured on this deployment, so no key was created.";
    case "store_unavailable":
    case "unreachable":
      return "The key store could not be read just now, so no key was created. Try again shortly.";
    case "invalid_property":
      return "This property is not one of the six public properties, so no key was created.";
    case "invalid_name":
      return "The default key name was refused, so no key was created.";
    case "invalid_json":
      return "The key request was malformed, so no key was created.";
    default:
      return `The key request failed (HTTP ${status}), so no key was created.`;
  }
}

function readJson(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

/**
 * Create an anonymous key on one property and return the one-time secret.
 *
 * `credentials: "omit"` is deliberate: a visitor who happens to carry a SIWE cookie from another
 * flow still gets the same one-click key. Binding a wallet is the claim's job, never a gate on
 * getting a key.
 */
export async function createDeveloperKey(
  property: DeveloperPropertyId,
  fetchImpl: typeof fetch = fetch,
): Promise<CreatedDeveloperKey> {
  let response: Response;
  try {
    response = await fetchImpl("/api/developers/apps", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(keyCreateBody(property)),
    });
  } catch {
    throw new Error("The key request could not be sent. No key was created.");
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const data = readJson(parsed);
  if (!response.ok) {
    const code = typeof data.error === "string" ? data.error : "";
    throw new Error(createKeyErrorMessage(code, response.status));
  }
  const app = readJson(data.app ?? data.account);
  const key = typeof data.key === "string" ? data.key : "";
  const id = typeof app.id === "string" ? app.id : "";
  if (!key || !id) {
    throw new Error("The key response was incomplete, so no key is being shown. Nothing was stored in the browser.");
  }
  return {
    id,
    key,
    property: typeof app.property === "string" ? app.property : property,
    key_prefix: typeof app.key_prefix === "string" ? app.key_prefix : key.slice(0, 12),
    name: typeof app.name === "string" ? app.name : "api-key",
  };
}

export type ClaimResult =
  | { ok: true; address: string }
  | { ok: false; error: string };

export function claimKeyErrorMessage(code: string, status: number): string {
  switch (code) {
    case "no-wallet":
      return "No wallet was detected in this browser. Install or unlock one to sign in with Ethereum.";
    case "unauthorized":
    case "session_unconfigured":
      return "The SIWE session was not created, so the key was not claimed. Nothing was signed on-chain.";
    case "invalid_api_key":
      return "The key in this dialog did not match the account, so it was not claimed.";
    case "missing_key":
      return "The key was not sent with the claim, so it was not claimed.";
    case "conflict":
      return "That key is already claimed by another wallet; nothing was changed.";
    case "not_found":
      return "That key account no longer exists, so it was not claimed.";
    case "not_configured":
    case "store_unavailable":
      return "The account store is not available just now, so the key was not claimed. Nothing was changed.";
    default:
      return `The claim failed (HTTP ${status}); nothing was changed.`;
  }
}

/**
 * Claim the key in the dialog with the live SIWE session: the sealed cookie is the signature and
 * the key itself (as Bearer) proves the caller holds the account being claimed.
 */
export async function claimDeveloperKey(
  id: string,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ClaimResult> {
  let response: Response;
  try {
    response = await fetchImpl(keyClaimPath(id), {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { authorization: `Bearer ${key}` },
    });
  } catch {
    return { ok: false, error: "The claim request could not be sent. Nothing was changed." };
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const data = readJson(parsed);
  if (!response.ok) {
    const code = typeof data.error === "string" ? data.error : "";
    return { ok: false, error: claimKeyErrorMessage(code, response.status) };
  }
  const app = readJson(data.app ?? data.account);
  const address = typeof app.owner_address === "string" ? app.owner_address : "";
  if (!address) return { ok: false, error: "The claim was acknowledged without an owner address. Check the account before retrying." };
  return { ok: true, address };
}

/** The claim handoff is only used by properties on another origin (vouchguard.app today). */
export const CLAIM_MESSAGE_READY = "paystage-claim-ready";
export const CLAIM_MESSAGE_KEY = "paystage-claim-key";
export const CLAIM_MESSAGE_RESULT = "paystage-claim-result";

/** Origins allowed to hand a key to the console's claim page. */
export const CLAIM_HANDOFF_ORIGINS = ["https://vouchguard.app", "https://www.vouchguard.app"] as const;

/** True only for the vouchguard origins, plus localhost during a local preview. */
export function isAllowedClaimHandoffOrigin(origin: string, allowLocal: boolean): boolean {
  if ((CLAIM_HANDOFF_ORIGINS as readonly string[]).includes(origin)) return true;
  if (!allowLocal) return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
