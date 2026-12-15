/**
 * The tenant boundary (#607).
 *
 * A pass row belongs to one Supabase user. The dashboard's done-when is not "there is a list" but **a second user's pass
 * is absent from the first user's list**, so ownership is enforced twice on purpose:
 *
 *   1. the read asks PostgREST for `owner_id=eq.<session user>` and is issued with the **user's** access token, so RLS
 *      (`docs/specs/vouchguard-passes.md`) is the barrier;
 *   2. the rows that come back are filtered again against the session user, so a misconfigured policy or a proxy that
 *      ignores the query is still not a disclosure.
 *
 * Every function takes its `fetch` and environment by injection, which is how the tests prove both layers without a live
 * project. Nothing here writes an email in the clear: `owner_email` is the session's salted hash, or the write is refused.
 */

import { readAuthConfig, type AuthEnv, type Session } from "./auth.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const PASSES_TABLE = "vouchguard_passes";

/**
 * The explicit marker for a pass issued with no mandate (#1111). A null column is legacy and is
 * read as the same thing by `mandateSerialOf`, so the reader never confuses "not linked yet" with
 * "linked to a mandate that happens not to have a row".
 */
export const NO_MANDATE_SERIAL = "no-mandate";

/** What one row is, as PostgREST returns it. `pass_bytes` stays null until a signer exists. */
export interface PassRow {
  id: string;
  owner_id: string;
  owner_email: string | null;
  max_per_call_usdc: string | number;
  max_per_day_usdc: string | number;
  max_total_usdc?: string | number | null;
  expires_at: string;
  payees: string[] | null;
  allowed_networks?: string[] | null;
  mandate_serial?: string | null;
  created_at: string;
  revoked_at: string | null;
  pass_bytes: string | null;
}

export type PassStatus = "active" | "revoked" | "expired";

export interface OwnedPass {
  id: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  maxTotalUsdc: string | null;
  expiresAt: string;
  payees: string[];
  allowedNetworks: string[];
  mandateSerial: string | null;
  createdAt: string;
  revokedAt: string | null;
  status: PassStatus;
}

export type StoreFailure = { ok: false; reason: string; message: string };
export type ListResult = { ok: true; passes: OwnedPass[] } | StoreFailure;
export type IssueResult = { ok: true; pass: OwnedPass } | StoreFailure;

/** Named failures in the words the dashboard will show. No address, no token. */
export const PASS_STORE_ERRORS: Record<string, string> = {
  "auth-not-configured": "The pass store is not configured on this deployment, so nothing could be read or written.",
  "not-authorised": "The pass store refused this session. Sign in again.",
  "store-unreachable": "The pass store could not be reached. Nothing was read or written.",
  "invalid-response": "The pass store answered with a shape this page does not understand. Nothing was shown.",
  "invalid-amount": "Enter a positive amount in dollars, for example 0.50.",
  "invalid-expiry": "Choose an expiry in the future.",
  "invalid-payees": "Add at least one allowed payee.",
  "invalid-mandate-serial": "The mandate serial must be a full vch_ serial (22–64 URL-safe characters) or the explicit no-mandate marker.",
  "invalid-networks": "Allowed networks must be CAIP-2 ids such as eip155:8453.",
  "email-hash-unavailable": "This deployment has no email-hash salt, so a pass cannot be recorded without storing an address in the clear. Set VOUCHGUARD_EMAIL_SALT (or SURVEY_IP_SALT) first.",
  "sign-in-required": "Sign in to issue a pass.",
  "write-refused": "The pass store refused the write. Nothing was recorded.",
};

export function messageForPassStoreReason(reason: string): string {
  return PASS_STORE_ERRORS[reason] ?? `The pass store failed (${reason}). Nothing was changed.`;
}

function storeFailure(reason: string): StoreFailure {
  return { ok: false, reason, message: messageForPassStoreReason(reason) };
}

const SELECT_COLUMNS = [
  "id",
  "owner_id",
  "owner_email",
  "max_per_call_usdc",
  "max_per_day_usdc",
  "max_total_usdc",
  "expires_at",
  "payees",
  "allowed_networks",
  "mandate_serial",
  "created_at",
  "revoked_at",
  "pass_bytes",
].join(",");

function passStatus(row: Pick<PassRow, "revoked_at" | "expires_at">, now: Date): PassStatus {
  if (row.revoked_at) return "revoked";
  const expires = Date.parse(row.expires_at);
  if (Number.isFinite(expires) && expires <= now.getTime()) return "expired";
  return "active";
}

/** Read the mandate link, treating a missing/null column as the explicit no-mandate marker. */
export function mandateSerialOf(row: Pick<PassRow, "mandate_serial">): string | null {
  const value = typeof row.mandate_serial === "string" ? row.mandate_serial.trim() : "";
  if (!value || value === NO_MANDATE_SERIAL) return null;
  return value;
}

export function toOwnedPass(row: PassRow, now = new Date()): OwnedPass {
  return {
    id: row.id,
    maxPerCallUsdc: String(row.max_per_call_usdc),
    maxPerDayUsdc: String(row.max_per_day_usdc),
    maxTotalUsdc: row.max_total_usdc === null || row.max_total_usdc === undefined ? null : String(row.max_total_usdc),
    expiresAt: row.expires_at,
    payees: Array.isArray(row.payees) ? row.payees : [],
    allowedNetworks: Array.isArray(row.allowed_networks) ? row.allowed_networks : [],
    mandateSerial: mandateSerialOf(row),
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    status: passStatus(row, now),
  };
}

function statusFor(response: Response): string {
  if (response.status === 401 || response.status === 403) return "not-authorised";
  return "store-unreachable";
}

export interface StoreCallOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/**
 * The signed-in user's passes. `owner_id` is taken from the session only — never from a query string, a form or a
 * caller-supplied argument — and the result is filtered to that same id even when the store returns more.
 */
export async function listPasses(session: Session, options: StoreCallOptions = {}): Promise<ListResult> {
  if (!session?.userId || !session?.accessToken) return storeFailure("not-authorised");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const params = new URLSearchParams({
    select: SELECT_COLUMNS,
    owner_id: `eq.${session.userId}`,
    order: "created_at.desc",
  });
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${params.toString()}`, {
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${session.accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) return storeFailure(statusFor(response));
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return storeFailure("invalid-response");
    const mine = (rows as PassRow[]).filter(
      (row) => row && typeof row === "object" && row.owner_id === session.userId && typeof row.id === "string",
    );
    const now = options.now ?? new Date();
    return { ok: true, passes: mine.map((row) => toOwnedPass(row, now)) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/** A USDC amount as a decimal string with at most six places. `0` is not a cap. */
export function normaliseAmount(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return text;
}

/** A payee may be a host or an address; either way it is stored trimmed and lower-cased, de-duplicated. */
export function normalisePayees(value: unknown): string[] | null {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]/) : null;
  if (!raw) return null;
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") return null;
    const payee = entry.trim().toLowerCase();
    if (!payee) continue;
    if (payee.length > 200) return null;
    if (!/^[a-z0-9][a-z0-9._:/@-]*$/.test(payee)) return null;
    seen.add(payee);
  }
  if (seen.size === 0 || seen.size > 20) return null;
  return [...seen];
}

/** Optional lifetime ceiling. Empty/absent means no lifetime cap beyond the daily one. */
export function normaliseOptionalAmount(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value === "string" && value.trim() === "") return { ok: true, value: null };
  const amount = normaliseAmount(value);
  if (!amount) return { ok: false };
  return { ok: true, value: amount };
}

/**
 * The mandate a pass was issued against (#1111), or the explicit `no-mandate` marker. A short code
 * is a display handle, not a capability, so it is refused here just as the hosted mint refuses it.
 */
export function normaliseMandateSerial(value: unknown): string | null {
  if (value === undefined || value === null) return NO_MANDATE_SERIAL;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return NO_MANDATE_SERIAL;
  if (text === NO_MANDATE_SERIAL) return NO_MANDATE_SERIAL;
  if (!/^vch_[A-Za-z0-9_-]{22,64}$/.test(text)) return null;
  return text;
}

/** CAIP-2 network ids, de-duplicated and lower-cased; an empty list means no network restriction. */
export function normaliseNetworks(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n,]/)
      : null;
  if (!raw) return null;
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    // `eip155:` is case-insensitive; a Solana base58 network id is not and keeps its case.
    const lowered = trimmed.toLowerCase();
    const network = lowered.startsWith("eip155:") ? lowered : trimmed;
    if (!/^eip155:\d+$/.test(network) && !/^solana:\*$/.test(network) && !/^solana:[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(network)) {
      return null;
    }
    seen.add(network);
  }
  if (seen.size > 20) return null;
  return [...seen];
}

function normaliseExpiry(value: unknown, now: Date): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  // A bare date means the end of that day, so "expires tomorrow" is not already in the past at 00:01.
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T23:59:59.999Z`) : new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getTime() <= now.getTime() + 60_000) return null;
  return parsed.toISOString();
}

export interface IssuePassInput {
  maxPerCallUsdc: unknown;
  maxPerDayUsdc: unknown;
  expiresAt: unknown;
  payees: unknown;
  /** Optional lifetime cap and network allowlist (#1319), used by the pass guard. */
  maxTotalUsdc?: unknown;
  allowedNetworks?: unknown;
  /** The mandate serial this pass is issued against, or omitted for explicit no-mandate (#1111). */
  mandateSerial?: unknown;
}

/**
 * Write one pass for the signed-in user.
 *
 * `owner_id` comes from `session.userId` and nothing else, so a form that posts `ownerId=someone-else` is ignored. The
 * email is hashed before it leaves this function; a deployment without a salt fails by name instead of storing it.
 */
export async function issuePass(session: Session, input: IssuePassInput, options: StoreCallOptions = {}): Promise<IssueResult> {
  if (!session?.userId || !session?.accessToken) return storeFailure("sign-in-required");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const now = options.now ?? new Date();
  const maxPerCall = normaliseAmount(input?.maxPerCallUsdc);
  if (!maxPerCall) return storeFailure("invalid-amount");
  const maxPerDay = normaliseAmount(input?.maxPerDayUsdc);
  if (!maxPerDay) return storeFailure("invalid-amount");
  const expiresAt = normaliseExpiry(input?.expiresAt, now);
  if (!expiresAt) return storeFailure("invalid-expiry");
  const payees = normalisePayees(input?.payees);
  if (!payees) return storeFailure("invalid-payees");
  const maxTotal = normaliseOptionalAmount(input?.maxTotalUsdc);
  if (!maxTotal.ok) return storeFailure("invalid-amount");
  const allowedNetworks = normaliseNetworks(input?.allowedNetworks);
  if (!allowedNetworks) return storeFailure("invalid-networks");
  const mandateSerial = normaliseMandateSerial(input?.mandateSerial);
  if (!mandateSerial) return storeFailure("invalid-mandate-serial");

  const ownerEmail: string | null = session.emailHash;
  if (!ownerEmail) return storeFailure("email-hash-unavailable");

  const row: PassRow = {
    id: globalThis.crypto.randomUUID(),
    owner_id: session.userId,
    owner_email: ownerEmail,
    max_per_call_usdc: maxPerCall,
    max_per_day_usdc: maxPerDay,
    max_total_usdc: maxTotal.value,
    expires_at: expiresAt,
    payees,
    allowed_networks: allowedNetworks,
    mandate_serial: mandateSerial,
    created_at: now.toISOString(),
    revoked_at: null,
    pass_bytes: null,
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(row),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) return storeFailure("not-authorised");
    if (!response.ok) return storeFailure("write-refused");
    const body = (await response.json()) as unknown;
    const inserted = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    // Never trust the echo for ownership: a returned row for another user is a refusal, not a pass.
    if (!inserted || inserted.owner_id !== session.userId) return storeFailure("write-refused");
    return { ok: true, pass: toOwnedPass(inserted, now) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/**
 * The `.pkpass` for a recorded pass.
 *
 * Returns `null` **by design**: `@paystage/pass` is a workspace package that `apps/vouchguard` does not depend on, it
 * needs an Apple Pass Type ID certificate this app has not been given, and it fails closed rather than emit an unsigned
 * card. When the signer is wired in, this is the one function that changes; the row's `pass_bytes` column and the
 * `card=unavailable` note in the dashboard are already in place. See `docs/specs/vouchguard-passes.md`.
 */
export function buildPkpass(_pass: OwnedPass): { bytes: Uint8Array; filename: string } | null {
  return null;
}

export const PASS_SIGNING_UNAVAILABLE =
  "The pass was recorded, but its .pkpass card could not be built: this app has no Apple Pass Type ID certificate and does not depend on @paystage/pass. The row is real; the card is not.";
