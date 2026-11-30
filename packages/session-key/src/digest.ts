/**
 * The digest a passkey signs at issuance (#437).
 *
 * The policy is serialised exactly the way the receipt and mandate envelopes are — JSON with
 * recursively sorted keys and no insignificant whitespace — then hashed with SHA-256. The account's
 * owner validator recomputes the same bytes from the policy it stored, so a policy that was edited
 * after issuance does not verify.
 *
 * Deliberately no signature verification here: a WebAuthn assertion carries authenticator data and a
 * client-data JSON that the owner validator must parse, and parsing those is the passkey flow's job.
 * This function produces the bytes; it does not claim the bytes were signed.
 */

import type { SessionKeyPolicy } from "./types.js";

/** Canonical JSON: recursively sorted object keys, arrays in order, no whitespace. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const body = Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",");
  return `{${body}}`;
}

/** The exact UTF-8 bytes a passkey signs. Exported so a browser flow and the validator cannot differ. */
export function sessionKeyPayload(policy: SessionKeyPolicy): string {
  return canonicalJson(policy);
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `0x` + 32-byte SHA-256 of the canonical policy. */
export async function sessionKeyDigest(policy: SessionKeyPolicy): Promise<`0x${string}`> {
  const payload = new TextEncoder().encode(sessionKeyPayload(policy));
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return `0x${toHex(new Uint8Array(digest))}`;
}
