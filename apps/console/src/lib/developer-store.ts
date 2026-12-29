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
  type DeveloperAccountRow,
  type DeveloperApp,
  type DeveloperMember,
  type DeveloperPropertyId,
  type MembershipRow,
} from "@/lib/developer-program";

/**
 * Server-side storage for the developer program and the account layer (#1171, #1631).
 *
 * Tables, both written only through the service-role Supabase helper and never from a browser:
 *   - `developer_members`: one row per wallet address that signed in and joined;
 *   - `developer_accounts`: one row per API-key account, created with no session. The optional
 *     `owner_address` is set only by a signed SIWE claim;
 *   - `developer_usage`: one row per keyed call, attributed to the account and the key prefix.
 *
 * The account is the key-generated record; a wallet is an optional claim on it. A valid cookie
 * without a membership row is a signed-in wallet, not a member.
 */

export const MEMBERS_TABLE = "developer_members";
export const ACCOUNTS_TABLE = "developer_accounts";
/** #1171 name kept as an alias: the app record is the account record. */
export const APPS_TABLE = ACCOUNTS_TABLE;
export const USAGE_TABLE = "developer_usage";

const ACCOUNT_COLUMNS =
  "id,owner_address,property,name,key_prefix,key_hash,created_at,claimed_at,rotated_at,revoked_at";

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

/** Every account claimed by the address, newest first. Revoked records stay listed with `revoked_at` set. */
export async function listApps(address: string): Promise<StoreResult<DeveloperApp[]>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&owner_address=eq.${encodeURIComponent(address)}&order=created_at.desc`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows.map((row) => publicApp(row)) };
}

/**
 * Every account a wallet has claimed, newest first (#1633). Same rows as `listApps`, but this is
 * the dashboard's door: it reads by the session's address and returns the full account rows so the
 * page can pick one and show its claimed wallet, key prefix and app records together.
 */
export async function listAccountRowsByOwner(address: string): Promise<StoreResult<DeveloperAccountRow[]>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&owner_address=eq.${encodeURIComponent(address)}&order=created_at.desc`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows };
}

/** One account by its record id, server-side only (includes the key hash for access checks). */
export async function getAccountRow(id: string): Promise<StoreResult<DeveloperAccountRow | null>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&id=eq.${encodeURIComponent(id)}&limit=1`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows[0] ?? null };
}

/** One account by key hash. A revoked row is returned so the caller can name the refusal. */
export async function getAccountRowByKeyHash(hash: string): Promise<StoreResult<DeveloperAccountRow | null>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&key_hash=eq.${encodeURIComponent(hash)}&limit=1`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows[0] ?? null };
}

export async function createAppRecord(input: {
  id: string;
  ownerAddress: string | null;
  property: DeveloperPropertyId;
  name: string;
  keyPrefix: string;
  keyHash: string;
  createdAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await insertRow<DeveloperAccountRow>(ACCOUNTS_TABLE, {
    id: input.id,
    owner_address: input.ownerAddress,
    property: input.property,
    name: input.name,
    key_prefix: input.keyPrefix,
    key_hash: input.keyHash,
    created_at: input.createdAt,
    claimed_at: input.ownerAddress ? input.createdAt : null,
    rotated_at: null,
    revoked_at: null,
  });
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: publicApp(res.row) };
}

/**
 * Claim an anonymous account with a signed SIWE session. The caller must also present the key
 * (its hash is matched), so a wallet cannot claim a key it does not hold. Claiming an account
 * already claimed by the same wallet is idempotent; another wallet answers conflict.
 */
export async function claimAppRecord(input: {
  id: string;
  keyHash: string;
  ownerAddress: string;
  claimedAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const found = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&id=eq.${encodeURIComponent(input.id)}&key_hash=eq.${encodeURIComponent(input.keyHash)}&limit=1`,
  );
  if (!found.ok) return fail(found.reason);
  const row = found.rows[0];
  if (!row || row.revoked_at) return { ok: false, reason: "not_found" };

  const owner = input.ownerAddress.toLowerCase();
  if (row.owner_address) {
    if (row.owner_address.toLowerCase() === owner) return { ok: true, value: publicApp(row) };
    return { ok: false, reason: "conflict" };
  }

  const updated = await updateRows<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    { owner_address: owner, claimed_at: input.claimedAt },
    `id=eq.${encodeURIComponent(input.id)}&owner_address=is.null`,
  );
  if (!updated.ok) {
    if (updated.reason !== "not_found") return fail(updated.reason);
    // Lost a race with another claim: re-read to answer idempotently or as a conflict.
    const again = await getAccountRow(input.id);
    if (!again.ok) return fail(again.reason);
    const current = again.value;
    if (current && current.key_hash === input.keyHash && current.owner_address?.toLowerCase() === owner) {
      return { ok: true, value: publicApp(current) };
    }
    return { ok: false, reason: "conflict" };
  }
  return { ok: true, value: publicApp(updated.row) };
}

/** Replace the key on an account. The old key hash is gone, so the old key stops working immediately. */
export async function rotateAccountKey(input: {
  id: string;
  keyPrefix: string;
  keyHash: string;
  rotatedAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const updated = await updateRows<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    { key_prefix: input.keyPrefix, key_hash: input.keyHash, rotated_at: input.rotatedAt },
    `id=eq.${encodeURIComponent(input.id)}`,
  );
  if (!updated.ok) return fail(updated.reason);
  return { ok: true, value: publicApp(updated.row) };
}

/** Revoke one account by id. Revoking an already-revoked account returns the record unchanged. */
export async function revokeAccountById(input: {
  id: string;
  revokedAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const found = await getAccountRow(input.id);
  if (!found.ok) return fail(found.reason);
  const row = found.value;
  if (!row) return { ok: false, reason: "not_found" };
  if (row.revoked_at) return { ok: true, value: publicApp(row) };

  const updated = await updateRows<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    { revoked_at: input.revokedAt },
    `id=eq.${encodeURIComponent(input.id)}`,
  );
  if (!updated.ok) return fail(updated.reason);
  return { ok: true, value: publicApp(updated.row) };
}

/**
 * Revoke one account owned by the address. Another owner's id answers `not_found` rather than
 * revealing that it exists; revoking an already-revoked account returns the record unchanged.
 */
export async function revokeAppRecord(input: {
  address: string;
  id: string;
  revokedAt: string;
}): Promise<StoreResult<DeveloperApp>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const filter = `id=eq.${encodeURIComponent(input.id)}&owner_address=eq.${encodeURIComponent(input.address)}`;
  const found = await selectRowsStrict<DeveloperAccountRow>(
    ACCOUNTS_TABLE,
    `select=${ACCOUNT_COLUMNS}&${filter}&limit=1`,
  );
  if (!found.ok) return fail(found.reason);
  const row = found.rows[0];
  if (!row) return { ok: false, reason: "not_found" };
  if (row.revoked_at) return { ok: true, value: publicApp(row) };

  const updated = await updateRows<DeveloperAccountRow>(ACCOUNTS_TABLE, { revoked_at: input.revokedAt }, filter);
  if (!updated.ok) return fail(updated.reason);
  return { ok: true, value: publicApp(updated.row) };
}

/** One offer's click and conversion counts, kept apart so "looked" and "took it" are never one number. */
export interface OfferCounterRow {
  offer_id: string;
  account_id: string;
  clicks: number;
  conversions: number;
}

export const OFFER_COUNTERS_TABLE = "developer_offer_counters";

/**
 * This account's offer counters, keyed by offer id (#1635). A failed read returns the reason
 * instead of an empty map, so the page can say "not counted" rather than show 0.
 */
export async function listOfferCounters(accountId: string): Promise<StoreResult<Record<string, { clicks: number; conversions: number }>>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await selectRowsStrict<OfferCounterRow>(
    OFFER_COUNTERS_TABLE,
    `select=offer_id,account_id,clicks,conversions&account_id=eq.${encodeURIComponent(accountId)}`,
  );
  if (!res.ok) return fail(res.reason);
  const counters: Record<string, { clicks: number; conversions: number }> = {};
  for (const row of res.rows) counters[row.offer_id] = { clicks: row.clicks, conversions: row.conversions };
  return { ok: true, value: counters };
}

/**
 * Count one click or one conversion for an offer on this account.
 *
 * Read-then-upsert on `(offer_id, account_id)`: the two columns are the row's key, so a second click
 * increments the same row instead of adding a row. The count is per account on purpose — one
 * account's interest never inflates another's, and the pair is never summed into a market number.
 */
export async function recordOfferEvent(input: {
  offerId: string;
  accountId: string;
  kind: "click" | "conversion";
}): Promise<StoreResult<{ clicks: number; conversions: number }>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const current = await listOfferCounters(input.accountId);
  if (!current.ok) return current;
  const existing = current.value[input.offerId] ?? { clicks: 0, conversions: 0 };
  const next = {
    offer_id: input.offerId,
    account_id: input.accountId,
    clicks: existing.clicks + (input.kind === "click" ? 1 : 0),
    conversions: existing.conversions + (input.kind === "conversion" ? 1 : 0),
  };
  const saved = await upsertRow<OfferCounterRow>(OFFER_COUNTERS_TABLE, next, "offer_id,account_id");
  if (!saved) return { ok: false, reason: "unreachable" };
  return { ok: true, value: { clicks: saved.clicks, conversions: saved.conversions } };
}

/**
 * Record one keyed call (#1631, used by the 402board keyed feed #1637).
 *
 * One row names the account, the key prefix, the path, method, status, decision and UTC time —
 * never an IP, user agent or contact detail. The caller logs a failure and the keyed call still answers.
 */
export async function recordAccountUsage(record: {
  account_id: string;
  key_prefix: string;
  path: string;
  method: string;
  status: number;
  decision: string;
  occurred_at: string;
}): Promise<StoreResult<typeof record>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const res = await insertRow<typeof record>(USAGE_TABLE, record);
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.row };
}

/** One usage row as the store returns it. Named so a reader (the dashboard) can type against it. */
export interface UsageRowLike {
  account_id: string;
  key_prefix: string;
  path: string;
  method: string;
  status: number;
  decision: string;
  occurred_at: string;
}

/** Recent usage rows for an account, newest first. The dashboard layers read this in #1634/#1633. */
export async function listAccountUsage(accountId: string, limit = 100): Promise<StoreResult<UsageRowLike[]>> {
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
  const capped = Math.max(1, Math.min(500, Math.floor(limit)));
  const res = await selectRowsStrict<{
    account_id: string;
    key_prefix: string;
    path: string;
    method: string;
    status: number;
    decision: string;
    occurred_at: string;
  }>(
    USAGE_TABLE,
    `select=account_id,key_prefix,path,method,status,decision,occurred_at&account_id=eq.${encodeURIComponent(accountId)}&order=occurred_at.desc&limit=${capped}`,
  );
  if (!res.ok) return fail(res.reason);
  return { ok: true, value: res.rows };
}
