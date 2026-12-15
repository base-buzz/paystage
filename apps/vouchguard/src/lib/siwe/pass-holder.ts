/**
 * Does this address hold a VouchGuard pass? (#1256)
 *
 * SIWE proves control of an address; it says nothing about whether that address has any business in this dashboard. The
 * gate is the pass table, and it is read through one narrowly-scoped Postgres function rather than a table query:
 *
 *   - the Worker holds only the anon key on a public path (a service key is refused by `readAuthConfig`);
 *   - RLS on `vouchguard_passes` grants reads to `authenticated` only, and a wallet visitor has no Supabase JWT;
 *   - a policy that let `anon` read the table would expose every tenant's caps and payees to be the sign-in oracle.
 *
 * So the function takes one address and returns one boolean. It reveals exactly the fact a sign-in surface has to reveal —
 * "this identity exists here" — and no row. The DDL is in `docs/specs/vouchguard-passes.md`.
 */

import { readAuthConfig, type AuthEnv } from "../auth.ts";

/** The boolean gate used by SIWE verify. */
export const HOLDER_LOOKUP_RPC = "vouchguard_address_holds_pass";
/** The row reader used by a wallet session's dashboard. Returns only rows whose `holder_address` is the caller's. */
export const HOLDER_PASSES_RPC = "vouchguard_passes_for_holder";

export type HolderLookup = { ok: true; holds: boolean } | { ok: false; reason: string };

export interface HolderLookupOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
}

export function isWalletAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-f]{40}$/.test(value);
}

function statusReason(status: number): string {
  if (status === 401 || status === 403) return "not-authorised";
  if (status === 404) return "holder-lookup-missing";
  return "holder-lookup-failed";
}

export async function addressHoldsPass(addressInput: string, options: HolderLookupOptions = {}): Promise<HolderLookup> {
  const address = typeof addressInput === "string" ? addressInput.trim().toLowerCase() : "";
  if (!isWalletAddress(address)) return { ok: false, reason: "invalid-address" };
  const env = options.env ?? process.env;
  const config = readAuthConfig(env);
  if (!config) return { ok: false, reason: "auth-not-configured" };
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/rpc/${HOLDER_LOOKUP_RPC}`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ addr: address }),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, reason: statusReason(response.status) };
    const body = (await response.json()) as unknown;
    if (typeof body !== "boolean") return { ok: false, reason: "holder-lookup-failed" };
    return { ok: true, holds: body };
  } catch {
    return { ok: false, reason: "holder-lookup-unreachable" };
  }
}
