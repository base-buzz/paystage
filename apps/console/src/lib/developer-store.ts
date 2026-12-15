import "server-only";

import {
  isSupabaseConfigured,
  selectRowsStrict,
  upsertRow,
  insertRow,
  updateRows,
} from "@/lib/supabase";
import {
  publicApp,
  publicMember,
  type DeveloperApp,
  type DeveloperAppRow,
  type DeveloperMember,
  type DeveloperPropertyId,
  type MembershipRow,
} from "@/lib/developer-program";

/**
 * Server-side storage for the developer program (#1171).
 *
 * Two tables, both written only through the service-role Supabase helper and never from a browser:
 *   - `developer_members`: one row per wallet address that signed in and joined;
 *   - `developer_apps`: one row per app, owned by that address and scoped to one property.
 *
 * Membership is a server row, not a cookie claim: app listing and creation re-read
 * `developer_members` for the address in the sealed session cookie. A valid cookie without a row is
 * a signed-in wallet, not a member.
 */

export const MEMBERS_TABLE = "developer_members";
export const APPS_TABLE = "developer_apps";

export type StoreFailure = "not_configured" | "unreachable" | "conflict" | "not_found";

export type StoreResult<T> = { ok: true; value: T } | { ok: false; reason: StoreFailure };

function fail(reason: string): StoreResult<never> {
  if (reason === "not_configured" || reason === "no_service_key") {
    return { ok: false, reason: "not_configured" };
  }
  if (reason === "conflict") return { ok: false, reason: "conflict" };
  if (reason === "not_found") return { ok: false, reason: "not_found" };
  return { ok: false, reason: "unreachable" };
}

/** Read the membership row for an address. `ok: true, value: null` means not a member. */
export async function getMembership(address: string): Promise<StoreResult<MembershipRow | null>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<MembershipRow>(
    MEMBERS_TABLE,
    `select=address,created_at&address=eq.${encodeURIComponent(address)}&limit=1`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows[0] ?? null };
}

/** Join: idempotently store the address in `developer_members`. */
export async function joinMembership(address: string): Promise<StoreResult<DeveloperMember>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const saved = await upsertRow<MembershipRow>(MEMBERS_TABLE, { address }, "address");
  if (!saved) return { ok: false, reason: "unreachable" };
  return { ok: true, value: publicMember(saved) };
}

/** Every app owned by the address, newest first. Revoked records stay listed with `revoked_at` set. */
export async function listApps(address: string): Promise<StoreResult<DeveloperApp[]>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<DeveloperAppRow>(
    APPS_TABLE,
    `select=id,address,property,name,key_prefix,created_at,revoked_at&address=eq.${encodeURIComponent(address)}&order=created_at.desc`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows.map((row) => publicApp(row)) };
}

export async function createAppRecord(input: {
  id: string;
  address: string;
  property: DeveloperPropertyId;
  name: string;
  keyPrefix: string;
  keyHash: string;
  createdAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await insertRow<DeveloperAppRow>(APPS_TABLE, {
    id: input.id,
    address: input.address,
    property: input.property,
    name: input.name,
    key_prefix: input.keyPrefix,
    key_hash: input.keyHash,
    created_at: input.createdAt,
    revoked_at: null,
  });
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: publicApp(res.row) };
}

/**
 * Revoke one app owned by the address. Another owner's id answers `not_found` rather than revealing
 * that it exists; revoking an already-revoked app returns the record unchanged.
 */
export async function revokeAppRecord(input: {
  address: string;
  id: string;
  revokedAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const filter = `id=eq.${encodeURIComponent(input.id)}&address=eq.${encodeURIComponent(input.address)}`;
  const found = await selectRowsStrict<DeveloperAppRow>(
    APPS_TABLE,
    `select=id,address,property,name,key_prefix,created_at,revoked_at&${filter}&limit=1`,
  );
  if (!found.ok) return fail(found.reason);
  const row = found.rows[0];
  if (!row) return { ok: false, reason: "not_found" };
  if (row.revoked_at) return { ok: true, value: publicApp(row) };

  const updated = await updateRows<DeveloperAppRow>(APPS_TABLE, { revoked_at: input.revokedAt }, filter);
  if (!updated.ok) return fail(updated.reason);
  return { ok: true, value: publicApp(updated.row) };
}
