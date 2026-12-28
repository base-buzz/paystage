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
 * project. Nothing here writes an email in the clear: the deployed column is `owner_email_hash` and holds the session's
 * salted hash, or the write is refused.
 *
 * **The column names are the contract with the deployed table, and they were wrong.** On 2026-12-12 the live project
 * (`dtfvyvhziduhkkazpblb`) answered the old query with `400 · 42703 · column vouchguard_passes.owner_email does not
 * exist` and the insert with `400 · PGRST204 · Could not find the 'owner_email' column … in the schema cache`. The table
 * has `owner_email_hash` and no `pass_bytes`; the app now asks for exactly those columns. A PostgREST error is carried
 * back as machine detail (`status · code · message`) so the dashboard can print it instead of the generic sentence.
 */

import { buildStoredApplePass, type PassAssets } from "@paystage/pass";
import { readAuthConfig, type AuthEnv, type Session } from "./auth.ts";
import { markPassUpdated, type PassUpdateResult } from "./pass-updates.ts";
import { passLimits, type PassLimits } from "./pass-limits.ts";
import { passAssetBytes } from "./pass-assets.generated.ts";
import {
  readRevocationSigningKey,
  signRevocationStatement,
  type RevocationStatement,
} from "./revocation.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const PASSES_TABLE = "vouchguard_passes";

/**
 * The explicit "no mandate" marker kept for source compatibility with lanes that wrote it before
 * #937 made `null` the recorded form. Main's migration keeps `null` for a dashboard-issued row;
 * readers treat either spelling as no mandate.
 */
export const NO_MANDATE_SERIAL = "no-mandate";

/** What one row is, as the deployed PostgREST table returns it. The deployed table has no `pass_bytes` column. */
export interface PassRow {
  id: string;
  owner_id: string | null;
  owner_email_hash: string | null;
  /**
   * The wallet that holds this pass (#1256), and null for every pass issued before SIWE. **The conflict this line came from is worth recording:** the
   * lane branched 135 commits back, when the column was `owner_email` in the clear, and main has since renamed it `owner_email_hash` because nothing here
   * writes an email unhashed. Taking the lane's side would have un-hashed a privacy fix while adding a wallet column — two changes, one of them a
   * regression, hidden behind a textual conflict.
   */
  holder_address?: string | null;
  max_per_call_usdc: string | number;
  max_per_day_usdc: string | number;
  /** The lifetime / 30-day cap (#1079). Absent on a table that predates the column. */
  max_total_usdc?: string | number | null;
  expires_at: string;
  payees: string[] | null;
  /** CAIP-2 ids the pass is limited to (#1079); absent on a table that predates the column. */
  allowed_networks?: string[] | null;
  /**
   * The serial of the signed mandate this pass records (#937). `null` on a row issued by the
   * dashboard form, which is a local record and not a signed authority. When present, it is the
   * serial the card's QR and the VERIFY link point at.
   */
  mandate_serial?: string | null;
  created_at: string;
  revoked_at: string | null;
  /** Optional display label for the agent; the face falls back to `YOUR AGENT` when absent. */
  agent_label?: string | null;
}

export type PassStatus = "active" | "revoked" | "expired";

export interface OwnedPass {
  id: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  /** The lifetime / 30-day cap; `null` on a legacy row with no such column value. */
  maxTotalUsdc?: string | null;
  expiresAt: string;
  payees: string[];
  allowedNetworks?: string[];
  /** The signed mandate serial this pass records; absent on a locally-issued row (#937). */
  mandateSerial?: string | null;
  createdAt: string;
  revokedAt: string | null;
  status: PassStatus;
  /** The bound wallet, when there is one. The card's ACTING FOR names it instead of the filler "this account". */
  holderAddress?: string | null;
  /** The stored `agent_label`; null when the row has none (the face says YOUR AGENT). */
  agentLabel?: string | null;
}

/**
 * A failed store call. The fixed `message` is the sentence the dashboard shows; `status`, `code` and `detail` are the
 * machine facts behind it, captured from the upstream answer so the next investigation starts from `400 · PGRST204 ·
 * …` rather than from the same generic sentence the operator already saw.
 */
export type StoreFailure = {
  ok: false;
  reason: string;
  message: string;
  /** HTTP status of the upstream answer, when there was one. */
  status?: number;
  /** PostgREST/Supabase error code, e.g. `42501`, `42703`, `PGRST204`. */
  code?: string | null;
  /** One machine line: `403 · 42501 · permission denied for table vouchguard_passes`. */
  detail?: string;
};
export type ListResult = { ok: true; passes: OwnedPass[] } | StoreFailure;
export type IssueResult = { ok: true; pass: OwnedPass } | StoreFailure;
export type UpdateResult = { ok: true; pass: OwnedPass } | StoreFailure;
export type RevokeResult =
  | {
      ok: true;
      pass: OwnedPass;
      /** The signed statement that authorised the write; `null` on an idempotent repeat of an existing revoke. */
      statement: RevocationStatement | null;
      /** True when the row was already revoked and the first timestamp was returned unchanged. */
      alreadyRevoked: boolean;
      /** Whether the Wallet web-service update tag moved, and how many device registrations it touched. */
      passUpdate: PassUpdateResult | null;
    }
  | StoreFailure;

/** Named failures in the words the dashboard will show. No address, no token. */
export const PASS_STORE_ERRORS: Record<string, string> = {
  "auth-not-configured": "The pass store is not configured on this deployment, so nothing could be read or written.",
  "not-authorised": "The pass store refused this session. Sign in again.",
  "store-unreachable": "The pass store could not be reached. Nothing was read or written.",
  "invalid-response": "The pass store answered with a shape this page does not understand. Nothing was shown.",
  "invalid-amount": "Enter a positive amount in dollars, for example 0.50.",
  "invalid-expiry": "Choose an expiry in the future.",
  "invalid-payees": "Add at least one allowed payee.",
  "invalid-networks": "A network must be a CAIP-2 id such as eip155:8453.",
  "invalid-mandate-serial": "The mandate serial must be a full vch_ serial (22–64 URL-safe characters) or the explicit no-mandate marker.",
  "invalid-cap": "Enter a positive lifetime cap in dollars, or leave it blank for a pass with only a daily limit.",
  "email-hash-unavailable": "This deployment has no email-hash salt, so a pass cannot be recorded without storing an address in the clear. Set VOUCHGUARD_EMAIL_SALT (or SURVEY_IP_SALT) first.",
  "sign-in-required": "Sign in to issue or edit a pass.",
  "wallet-issuing-not-configured": "This deployment has no service key, so a wallet session cannot write a pass. Set VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY on the Worker and deploy again.",
  "invalid-holder-address": "The holder wallet must be a 0x-prefixed 40-hex-character address, or left empty.",
  "write-refused": "The pass store refused the write. Nothing was recorded.",
  "edit-refused": "The pass store refused the edit. Nothing was changed.",
  "not-found": "No pass with that id belongs to this session.",
  "pass-revoked": "This pass is revoked. A revoke is terminal and cannot be undone; issue a new pass instead.",
  "pass-expired": "This pass has expired and cannot be edited; issue a new pass instead.",
  "pass-not-active": "This pass is no longer active, so it cannot be edited. Nothing was changed.",
  "invalid-pass-id": "Open a stored pass before revoking it.",
  "revocation-key-unavailable": "This deployment has no revocation signing key, so nothing was revoked. Set VOUCHGUARD_REVOCATION_KEY (or SIWE_SESSION_SECRET) first.",
  "wallet-revoke-not-configured": "This deployment has no service key, so a wallet session cannot revoke a pass. Set VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY on the Worker and deploy again.",
};

export function messageForPassStoreReason(reason: string): string {
  return PASS_STORE_ERRORS[reason] ?? `The pass store failed (${reason}). Nothing was changed.`;
}

function storeFailure(reason: string): StoreFailure {
  return { ok: false, reason, message: messageForPassStoreReason(reason) };
}

/** Upstream detail is for a human debugging the page, not a place for a token or a body dump. */
const MAX_DETAIL_LENGTH = 200;

function cleanDetailText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH - 1)}…` : text;
}

/**
 * `status · code · message`, with the empty parts dropped. This is the line the operator asked for: `403 · 42501 ·
 * permission denied for table vouchguard_passes`.
 */
export function formatStoreDetail(status: number, code: string | null, upstreamMessage: string | null): string {
  return [String(status), code, upstreamMessage].filter((part): part is string => Boolean(part)).join(" · ");
}

/**
 * Turn a non-ok PostgREST answer into a named failure that keeps the upstream facts. The body is read here and only
 * here: a success path must still be able to read it, so this is never called on an ok response.
 *
 * A body that is not JSON, or is not the expected object, is not an error in the error path — the status alone is
 * still worth carrying.
 */
export async function failureFromResponse(response: Response, reason: string): Promise<StoreFailure> {
  let code: string | null = null;
  let upstreamMessage: string | null = null;
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      code = cleanDetailText(record.code);
      upstreamMessage =
        cleanDetailText(record.message) ?? cleanDetailText(record.error_description) ?? cleanDetailText(record.error);
    }
  } catch {
    // No JSON body; the status is still carried below.
  }
  return {
    ok: false,
    reason,
    message: messageForPassStoreReason(reason),
    status: response.status,
    code,
    detail: formatStoreDetail(response.status, code, upstreamMessage),
  };
}

/** Exactly the deployed columns — see the header. Asking for a column the table does not have is the bug this list fixes. */
const SELECT_COLUMNS_BASE = [
  "id",
  "owner_id",
  "owner_email_hash",
  "holder_address",
  "max_per_call_usdc",
  "max_per_day_usdc",
  "max_total_usdc",
  "expires_at",
  "payees",
  "allowed_networks",
  "mandate_serial",
  "created_at",
  "revoked_at",
];

/**
 * The columns a project had before `sql/pass_limits.sql` and `sql/pass_mandate.sql` were applied.
 * A read that asks for a column the live table does not have answers `400 · 42703`; the dashboard
 * then retries once with this list, so deploying the code before the DDL is applied does not blank
 * the pass list. A legacy row has no lifetime cap, which the page renders as "none" rather than
 * inventing one.
 */
const SELECT_COLUMNS_BEFORE_LIMITS = [
  "id",
  "owner_id",
  "owner_email_hash",
  "holder_address",
  "max_per_call_usdc",
  "max_per_day_usdc",
  "expires_at",
  "payees",
  "created_at",
  "revoked_at",
].join(",");
/** #1521 adds `agent_label`; keep a fallback list for a project that has not applied that column yet. */
const SELECT_COLUMNS = [...SELECT_COLUMNS_BASE, "agent_label"].join(",");
const SELECT_COLUMNS_WITHOUT_AGENT_LABEL = SELECT_COLUMNS_BASE.join(",");

async function missingAgentLabelColumn(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    const code = typeof body.code === "string" ? body.code : "";
    const message = typeof body.message === "string" ? body.message : "";
    return (code === "PGRST204" || code === "42703") && message.includes("agent_label");
  } catch {
    return false;
  }
}

/** A PostgREST `42703` body, read through a clone so the caller can still classify the response. */
async function isUndefinedColumn(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    return body !== null && typeof body === "object" && body.code === "42703";
  } catch {
    return false;
  }
}

function passStatus(row: Pick<PassRow, "revoked_at" | "expires_at">, now: Date): PassStatus {
  if (row.revoked_at) return "revoked";
  const expires = Date.parse(row.expires_at);
  if (Number.isFinite(expires) && expires <= now.getTime()) return "expired";
  return "active";
}

/** Read the mandate link; `null` and the legacy `no-mandate` marker both mean no mandate (#937/#1319). */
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
    holderAddress: typeof row.holder_address === "string" && row.holder_address.length > 0 ? row.holder_address : null,
    agentLabel: typeof row.agent_label === "string" && row.agent_label.trim().length > 0 ? row.agent_label.trim() : null,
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
  // A wallet session has no Supabase JWT and no `owner_id`; its rows are the ones whose `holder_address` is the signed
  // address, read through the one RPC that scopes to that address (#1256).
  if (session?.walletAddress) return listPassesForHolder(session.walletAddress, options);
  if (!session?.userId || !session?.accessToken) return storeFailure("not-authorised");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const queryFor = (select: string) =>
    new URLSearchParams({
      select,
      owner_id: `eq.${session.userId}`,
      order: "created_at.desc",
    }).toString();
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = {
    apikey: config.key,
    Authorization: `Bearer ${session.accessToken}`,
    Accept: "application/json",
  };
  try {
    let response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${queryFor(SELECT_COLUMNS)}`, {
      headers,
      cache: "no-store",
    });
    // #1521: `agent_label` is a new column; a project without it answers PGRST204/42703 naming it.
    if (!response.ok && (await missingAgentLabelColumn(response))) {
      response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${queryFor(SELECT_COLUMNS_WITHOUT_AGENT_LABEL)}`, {
        headers,
        cache: "no-store",
      });
    }
    // The limits/mandate columns predate that; a 42703 here means an older table, so ask for the older list.
    if (response.status === 400 && (await isUndefinedColumn(response))) {
      response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${queryFor(SELECT_COLUMNS_BEFORE_LIMITS)}`, {
        headers,
        cache: "no-store",
      });
    }
    if (!response.ok) return failureFromResponse(response, statusFor(response));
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

/**
 * The passes a wallet holds (#1256), for a wallet session.
 *
 * `vouchguard_passes_for_holder` is a `security definer` function that returns only rows whose `holder_address` equals
 * its argument; the client filters again by that address, the same two-layer rule `listPasses` applies to `owner_id`.
 */
export async function listPassesForHolder(addressInput: string, options: StoreCallOptions = {}): Promise<ListResult> {
  const address = String(addressInput ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) return storeFailure("not-authorised");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/rpc/vouchguard_passes_for_holder`, {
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
    if (!response.ok) return storeFailure(statusFor(response));
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return storeFailure("invalid-response");
    const mine = (rows as PassRow[]).filter(
      (row) =>
        row &&
        typeof row === "object" &&
        typeof row.id === "string" &&
        typeof row.holder_address === "string" &&
        row.holder_address.toLowerCase() === address,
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

/**
 * A CAIP-2 network id. The pattern is deliberately structural (`namespace:reference`), not a chain
 * allow-list: the pass should refuse a malformed id, not refuse a chain this code has not heard of.
 */
export function normaliseNetworks(value: unknown): string[] | null {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]/) : null;
  if (!raw) return null;
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") return null;
    const network = entry.trim();
    if (!network) continue;
    if (!/^[a-z0-9-]+:[A-Za-z0-9]{1,64}$/.test(network)) return null;
    seen.add(network);
  }
  if (seen.size === 0 || seen.size > 10) return null;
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
 * The mandate a pass is issued against, or `NO_MANDATE_SERIAL` when the form names none. A short
 * code is a display handle, not a capability, so it is refused here as it is at the hosted mint.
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

function normaliseExpiry(value: unknown, now: Date): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  // A bare date means the end of that day, so "expires tomorrow" is not already in the past at 00:01.
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T23:59:59.999Z`) : new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getTime() <= now.getTime() + 60_000) return null;
  return parsed.toISOString();
}

export interface PassLimitsInput {
  maxPerCallUsdc: unknown;
  maxPerDayUsdc: unknown;
  expiresAt: unknown;
  payees: unknown;
}

export interface IssuePassInput extends PassLimitsInput {
  /** #1079: the lifetime / 30-day cap. Optional so an older caller keeps working. */
  maxTotalUsdc?: unknown;
  /** #1079: CAIP-2 ids. Optional; the operator envelope sends `["eip155:8453"]`. */
  allowedNetworks?: unknown;
  /** The signed mandate this pass is issued against (#1111/#1319), or omitted for no mandate. */
  mandateSerial?: unknown;
  /** Optional: the wallet that will hold the pass and may later sign in with it (#1256). */
  holderAddress?: unknown;
}

export interface PassFields {
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  expiresAt: string;
  payees: string[];
}

/**
 * The validation issue and edit share. Keeping one function is the point of "validated like issue":
 * an edit cannot drift to a looser amount or payee rule than the write that created the row.
 */
export function normalisePassFields(
  input: PassLimitsInput | null | undefined,
  now: Date,
): { ok: true; fields: PassFields } | StoreFailure {
  const maxPerCallUsdc = normaliseAmount(input?.maxPerCallUsdc);
  if (!maxPerCallUsdc) return storeFailure("invalid-amount");
  const maxPerDayUsdc = normaliseAmount(input?.maxPerDayUsdc);
  if (!maxPerDayUsdc) return storeFailure("invalid-amount");
  const expiresAt = normaliseExpiry(input?.expiresAt, now);
  if (!expiresAt) return storeFailure("invalid-expiry");
  const payees = normalisePayees(input?.payees);
  if (!payees) return storeFailure("invalid-payees");
  return { ok: true, fields: { maxPerCallUsdc, maxPerDayUsdc, expiresAt, payees } };
}

/** A holder address is optional, but when present it is claimed exactly: lower-case, 0x + 40 hex. `false` is invalid. */
export function normaliseHolderAddress(value: unknown): string | null | false {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return false;
  const address = value.trim().toLowerCase();
  if (address === "") return null;
  return /^0x[0-9a-f]{40}$/.test(address) ? address : false;
}

/**
 * Write one pass for the signed-in user.
 *
 * `owner_id` comes from `session.userId` and nothing else, so a form that posts `ownerId=someone-else` is ignored. The
 * email is hashed before it leaves this function; a deployment without a salt fails by name instead of storing it.
 */
export async function issuePass(session: Session, input: IssuePassInput, options: StoreCallOptions = {}): Promise<IssueResult> {
  const walletAddress = session?.walletAddress ?? null;
  /**
   * **A wallet session can issue too ($2026-12-15).** It has no Supabase JWT and no auth.uid(), so the row is written with
   * the service-role key and carries `holder_address` = the signing wallet (the RLS insert policy stays unchanged for
   * email sessions). The wallet column is the owner for a wallet-issued pass; owner_id / owner_email_hash are null.
   */
  if (!walletAddress && (!session?.userId || !session?.accessToken)) return storeFailure("sign-in-required");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const now = options.now ?? new Date();
  const validated = normalisePassFields(input, now);
  if (!validated.ok) return validated;
  const { maxPerCallUsdc: maxPerCall, maxPerDayUsdc: maxPerDay, expiresAt, payees } = validated.fields;
  const maxTotal = input?.maxTotalUsdc === undefined || input?.maxTotalUsdc === null || input?.maxTotalUsdc === ""
    ? null
    : normaliseAmount(input.maxTotalUsdc);
  if (input?.maxTotalUsdc !== undefined && input?.maxTotalUsdc !== null && input?.maxTotalUsdc !== "" && !maxTotal) {
    return storeFailure("invalid-amount");
  }
  const allowedNetworks =
    input?.allowedNetworks === undefined || input?.allowedNetworks === null || input?.allowedNetworks === ""
      ? []
      : normaliseNetworks(input.allowedNetworks);
  if (input?.allowedNetworks !== undefined && input?.allowedNetworks !== null && input?.allowedNetworks !== "" && allowedNetworks === null) {
    return storeFailure("invalid-networks");
  }
  const mandateSerial = normaliseMandateSerial(input?.mandateSerial);
  if (!mandateSerial) return storeFailure("invalid-mandate-serial");
  const formHolder = normaliseHolderAddress(input?.holderAddress);
  if (formHolder === false && !walletAddress) return storeFailure("invalid-holder-address");
  /** A wallet session cannot choose another holder: the signing address is the holder. */
  const holderAddress = walletAddress ?? formHolder;

  const ownerEmail: string | null = walletAddress ? null : session.emailHash;
  if (!walletAddress && !ownerEmail) return storeFailure("email-hash-unavailable");
  const serviceKey = walletAddress
    ? ((env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim() || null)
    : null;
  if (walletAddress && !serviceKey) return storeFailure("wallet-issuing-not-configured");

  const row: PassRow = {
    id: globalThis.crypto.randomUUID(),
    owner_id: walletAddress ? null : session.userId,
    owner_email_hash: ownerEmail,
    max_per_call_usdc: maxPerCall,
    max_per_day_usdc: maxPerDay,
    max_total_usdc: maxTotal,
    expires_at: expiresAt,
    payees,
    allowed_networks: allowedNetworks,
    // The dashboard's own form names no signed mandate: `null`, which main's migration records (#937).
    mandate_serial: mandateSerial === NO_MANDATE_SERIAL ? null : mandateSerial,
    created_at: now.toISOString(),
    revoked_at: null,
    // Omitted, not nulled, when the deployment has not applied the #1256 migration: a pass issued with no holder address
    // keeps working against the pre-migration table, which is what "the magic-link path is unchanged" means in practice.
    ...(holderAddress ? { holder_address: holderAddress } : {}),
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}`, {
      method: "POST",
      headers: {
        apikey: walletAddress ? (serviceKey as string) : config.key,
        Authorization: `Bearer ${walletAddress ? (serviceKey as string) : session.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(row),
      cache: "no-store",
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }
    const body = (await response.json()) as unknown;
    const inserted = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    // Never trust the echo for ownership: a returned row for another user is a refusal, not a pass.
    if (walletAddress) {
      if (!inserted || String(inserted.holder_address ?? "").toLowerCase() !== walletAddress) return storeFailure("write-refused");
    } else if (!inserted || inserted.owner_id !== session.userId) {
      return storeFailure("write-refused");
    }
    return { ok: true, pass: toOwnedPass(inserted, now) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/**
 * Lower (or set) the lifetime cap on an existing pass (#1079).
 *
 * The read that follows uses the same `listPasses` path, so the next dashboard render and the next
 * `.pkpass` build both see the new number. There is no cache between the write and the read: the
 * PostgREST calls are `cache: "no-store"` and the page is `force-dynamic`.
 *
 * Ownership is sent as a filter as well as being enforced by RLS: `owner_id` for an email session,
 * `holder_address` with the service key for a wallet session. Another account's id answers
 * `not-found` rather than changing it.
 */
export async function setPassCap(
  session: Session,
  id: string,
  maxTotalUsdc: unknown,
  options: StoreCallOptions = {},
): Promise<IssueResult> {
  const owner = ownerForRevoke(session);
  if (!owner) return storeFailure("not-authorised");
  const cap = normaliseAmount(maxTotalUsdc);
  if (!cap) return storeFailure("invalid-amount");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");

  let headers: Record<string, string>;
  if (owner.wallet) {
    const serviceKey = (env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
    if (!serviceKey) return storeFailure("wallet-issuing-not-configured");
    headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: "return=representation",
    };
  } else {
    headers = {
      apikey: config.key,
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: "return=representation",
    };
  }

  const params = new URLSearchParams({ id: `eq.${id}` });
  if (owner.wallet) params.set("holder_address", `eq.${owner.value}`);
  else params.set("owner_id", `eq.${owner.value}`);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${params.toString()}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ max_total_usdc: cap }),
      cache: "no-store",
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }
    const body = (await response.json()) as unknown;
    const updated = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    const owned = updated && (owner.wallet
      ? String(updated.holder_address ?? "").toLowerCase() === owner.value
      : updated.owner_id === owner.value);
    if (!updated || !owned) return storeFailure("not-found");
    return { ok: true, pass: toOwnedPass(updated, options.now ?? new Date()) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/**
 * Edit an active pass owned by the signed-in user (#1307).
 *
 * The same four fields issue writes are accepted, validated by `normalisePassFields`. Ownership is enforced three
 * ways: `getPass` reads only the session's row, the PATCH URL names `owner_id=eq.<session user>`, and RLS's USING
 * clause matches only `owner_id = auth.uid()`. The PATCH also filters `revoked_at=is.null` and `expires_at=gt.<now>`,
 * and the body never contains `revoked_at` or `owner_id`: a revoked or expired row matches zero rows, and no edit can
 * un-revoke it. A zero-row answer is a named refusal, never a silent success.
 *
 * Wallet sessions are holders, not Supabase owners (`owner_id` is null for wallet-issued rows and someone else's for
 * email-issued rows), so editing is refused for them rather than crossing the owner boundary with a service key.
 */
export async function updatePass(
  session: Session,
  id: unknown,
  input: PassLimitsInput,
  options: StoreCallOptions = {},
): Promise<UpdateResult> {
  if (session?.walletAddress) return storeFailure("not-authorised");
  if (!session?.userId || !session?.accessToken) return storeFailure("sign-in-required");
  const passId = typeof id === "string" ? id.trim() : "";
  if (!passId) return storeFailure("not-found");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const now = options.now ?? new Date();
  const validated = normalisePassFields(input, now);
  if (!validated.ok) return validated;

  const current = await getPass(session, passId, { ...options, env, now });
  if (!current.ok) return current;
  if (current.pass.status === "revoked") return storeFailure("pass-revoked");
  if (current.pass.status === "expired") return storeFailure("pass-expired");
  if (current.pass.status !== "active") return storeFailure("pass-not-active");

  const params = new URLSearchParams({
    id: `eq.${passId}`,
    owner_id: `eq.${session.userId}`,
    revoked_at: "is.null",
    expires_at: `gt.${now.toISOString()}`,
  });
  const patch = {
    max_per_call_usdc: validated.fields.maxPerCallUsdc,
    max_per_day_usdc: validated.fields.maxPerDayUsdc,
    expires_at: validated.fields.expiresAt,
    payees: validated.fields.payees,
  };
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${params.toString()}`, {
      method: "PATCH",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(patch),
      cache: "no-store",
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "edit-refused";
      return failureFromResponse(response, reason);
    }
    const body = (await response.json()) as unknown;
    const updated = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    // Zero rows means the row stopped matching the active/owner filter between the read and the PATCH.
    if (!updated || typeof updated.id !== "string") return storeFailure("pass-not-active");
    if (updated.id !== passId) return storeFailure("edit-refused");
    if (updated.owner_id !== session.userId) return storeFailure("edit-refused");
    if (updated.revoked_at) return storeFailure("pass-revoked");
    return { ok: true, pass: toOwnedPass(updated, now) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

function ownerForRevoke(session: Session): { value: string; wallet: boolean } | null {
  if (typeof session?.walletAddress === "string" && /^0x[0-9a-f]{40}$/.test(session.walletAddress)) {
    return { value: session.walletAddress, wallet: true };
  }
  if (typeof session?.userId === "string" && session.userId !== "" && typeof session?.accessToken === "string" && session.accessToken !== "") {
    return { value: session.userId, wallet: false };
  }
  return null;
}

async function missingStatementColumn(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    const code = typeof body.code === "string" ? body.code : "";
    const message = typeof body.message === "string" ? body.message : "";
    return (code === "PGRST204" || code === "42703") && message.includes("revocation_statement");
  } catch {
    return false;
  }
}

/**
 * Revoke one of this session's own stored passes (#1306).
 *
 * The write is a **signed statement**, never a bare toggle: `signRevocationStatement` binds the pass
 * serial, the owner (Supabase user id or holder wallet), the revoke instant and the server key; the
 * statement is sent with the PATCH and stored in `revocation_statement` when the optional migration is
 * applied (on an older table the write falls back to `revoked_at` alone). Everything else is a guard:
 *
 *   - **ownership** is checked twice: `getPass` reuses `listPasses` (owner filter + client filter), and
 *     the PATCH itself repeats `owner_id=eq.<user>` / `holder_address=eq.<wallet>` and validates the
 *     echoed row's owner;
 *   - **terminal** is structural: a revoked row returns the first `revoked_at` with no write, the PATCH
 *     names `revoked_at=is.null`, and the SQL migration's trigger refuses any un-revoke at the database;
 *   - **next download** is already honest: `toOwnedPass` maps the row to `status: "revoked"`, and
 *     `buildPkpass` emits `voided: true` for a revoked row;
 *   - **Wallet fetch** sees the change because the registration store's `updated_tag` moves after the
 *     write (#719); a failed tag move is reported in `passUpdate`, not hidden, and never rolls back a
 *     revocation that already succeeded.
 */
export async function revokePass(
  session: Session,
  idInput: unknown,
  options: StoreCallOptions = {},
): Promise<RevokeResult> {
  const owner = ownerForRevoke(session);
  if (!owner) return storeFailure("not-authorised");
  const id = typeof idInput === "string" ? idInput.trim() : "";
  if (!id || id.length > 200 || /[\s\u0000-\u001f\u007f]/.test(id)) return storeFailure("invalid-pass-id");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;

  // Read first: this is the owner-scoped check and the source of the current state (revoked rows are
  // terminal, so the first timestamp must win without a second write).
  const current = await getPass(session, id, { env, fetchImpl, now });
  if (!current.ok) return current;
  if (current.pass.revokedAt) {
    return {
      ok: true,
      pass: current.pass,
      statement: null,
      alreadyRevoked: true,
      passUpdate: null,
    };
  }

  const secret = readRevocationSigningKey(env);
  if (!secret) return storeFailure("revocation-key-unavailable");
  let statement: RevocationStatement;
  try {
    statement = await signRevocationStatement(
      { serial: current.pass.id, owner: owner.value, revokedAt: now },
      { secret, now },
    );
  } catch {
    return storeFailure("revocation-key-unavailable");
  }

  let headers: Record<string, string>;
  if (owner.wallet) {
    const serviceKey = (env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
    if (!serviceKey) return storeFailure("wallet-revoke-not-configured");
    headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: "return=representation",
    };
  } else {
    headers = {
      apikey: config.key,
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: "return=representation",
    };
  }

  const params = new URLSearchParams({ id: `eq.${current.pass.id}`, revoked_at: "is.null" });
  if (owner.wallet) params.set("holder_address", `eq.${owner.value}`);
  else params.set("owner_id", `eq.${owner.value}`);
  const patchUrl = `${config.url}/rest/v1/${PASSES_TABLE}?${params.toString()}`;

  const send = async (body: Record<string, unknown>): Promise<Response> =>
    fetchImpl(patchUrl, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
    });

  try {
    let response: Response;
    try {
      response = await send({ revoked_at: statement.revoked_at, revocation_statement: statement });
    } catch {
      return storeFailure("store-unreachable");
    }
    if (!response.ok && (await missingStatementColumn(response))) {
      // The deployed table predates the optional `revocation_statement` column: `revoked_at` is still
      // the contract the scan and download read, so apply the revoke without inventing a column.
      try {
        response = await send({ revoked_at: statement.revoked_at });
      } catch {
        return storeFailure("store-unreachable");
      }
    }
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }

    const body = (await response.json().catch(() => null)) as unknown;
    if (!Array.isArray(body)) return storeFailure("invalid-response");
    const updated = body[0] as PassRow | undefined;
    if (body.length === 0) {
      // The `revoked_at=is.null` filter matched nothing: either a concurrent revoke won or the row is
      // no longer this session's. Re-read through the owner-scoped path to tell the two apart.
      const after = await getPass(session, id, { env, fetchImpl, now });
      if (after.ok && after.pass.revokedAt) {
        return { ok: true, pass: after.pass, statement: null, alreadyRevoked: true, passUpdate: null };
      }
      if (!after.ok && after.reason === "not-found") return storeFailure("not-found");
      return storeFailure("write-refused");
    }
    const echoedOwnerMatches = owner.wallet
      ? String(updated?.holder_address ?? "").toLowerCase() === owner.value
      : updated?.owner_id === owner.value;
    const echoedTimeMatches =
      typeof updated?.revoked_at === "string" &&
      Number.isFinite(Date.parse(updated.revoked_at)) &&
      Date.parse(updated.revoked_at) === Date.parse(statement.revoked_at);
    if (!updated || updated.id !== current.pass.id || !echoedOwnerMatches || !echoedTimeMatches) {
      return storeFailure("write-refused");
    }

    const revokedPass = toOwnedPass(updated, now);
    let passUpdate: PassUpdateResult | null = null;
    const passTypeIdentifier = String(env.APPLE_PASS_TYPE_ID ?? "").trim();
    if (passTypeIdentifier) {
      try {
        passUpdate = await markPassUpdated(passTypeIdentifier, revokedPass.id, statement.revoked_at, {
          env,
          fetchImpl,
        });
      } catch {
        passUpdate = { ok: false, updated: 0, reason: "pass-update-store-unreachable" };
      }
    } else {
      passUpdate = { ok: false, updated: 0, reason: "pass-type-id-missing" };
    }
    return {
      ok: true,
      pass: revokedPass,
      statement,
      alreadyRevoked: false,
      passUpdate,
    };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/**
 * The one owner-scoped read the detail page and the download route share.
 *
 * It deliberately reuses `listPasses` rather than adding a second PostgREST query: the ownership check, the
 * column list and the upstream-error shape live in one place, and a by-id read that forgot `owner_id` would
 * be the tenant leak this file exists to prevent. The list is small (one account's passes).
 */
export type GetPassResult = { ok: true; pass: OwnedPass } | StoreFailure;

export async function getPass(session: Session, id: string, options: StoreCallOptions = {}): Promise<GetPassResult> {
  const result = await listPasses(session, options);
  if (!result.ok) return result;
  const pass = result.passes.find((candidate) => candidate.id === id);
  if (!pass) {
    return {
      ok: false,
      reason: "not-found",
      message: "No pass with that id belongs to this session.",
    };
  }
  return { ok: true, pass };
}

/** The four names the Worker must be given, in the order a person would set them. */
export const APPLE_PASS_ENV_NAMES = [
  "APPLE_PASS_P12_BASE64",
  "APPLE_PASS_P12_PASSWORD",
  "APPLE_PASS_TYPE_ID",
  "APPLE_TEAM_ID",
] as const;

export type PkpassReadiness = { ready: true } | { ready: false; reason: string };

/**
 * Whether a `.pkpass` can be built, **before** doing the expensive PKCS#12 parse.
 *
 * The page uses this to show the Add to Apple Wallet button or to keep saying `card=unavailable` with the
 * exact missing variable. It reads names only; no secret is logged, echoed or returned. A deployment with
 * some but not all of the four is refused rather than half-configured.
 */
export function pkpassReadiness(env: AuthEnv = process.env): PkpassReadiness {
  const missing = APPLE_PASS_ENV_NAMES.filter((name) => {
    const value = env[name];
    return typeof value !== "string" || value.trim() === "";
  });
  if (missing.length === 0) return { ready: true };
  return {
    ready: false,
    reason:
      `The pass was recorded, but its .pkpass card could not be built: ` +
      `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set on this deployment. ` +
      `The row is real; the card is not.`,
  };
}

/** The generic sentence a caller can show when it does not know which variable is missing. */
export const PASS_SIGNING_UNAVAILABLE =
  "The pass was recorded, but its .pkpass card could not be built: the Apple Pass Type ID secrets are not set on this deployment. The row is real; the card is not.";

/** Apple needs the images to be passed in: a Worker has no filesystem for the package's default loader. */
function bundledPassAssets(): PassAssets {
  return {
    icon: passAssetBytes("icon"),
    icon2x: passAssetBytes("icon2x"),
    icon3x: passAssetBytes("icon3x"),
    logo: passAssetBytes("logo"),
    logo2x: passAssetBytes("logo2x"),
    strip: passAssetBytes("strip"),
    strip2x: passAssetBytes("strip2x"),
    background: passAssetBytes("background"),
    background2x: passAssetBytes("background2x"),
    background3x: passAssetBytes("background3x"),
  };
}

/**
 * The stored row as the pass face's display input.
 *
 * The row carries the limits, the expiry and the serial. It does **not** carry a signed mandate, so this
 * maps to `PassRecord` — a display record — rather than inventing a `signature` field the store never had.
 * `principal` and `agent` are the honest generic labels for a vouchguard-issued pass; the limits are the
 * row's own numbers.
 */
export function storedPassToRecord(pass: OwnedPass) {
  const holder = pass.holderAddress ? `${pass.holderAddress.slice(0, 6)}…${pass.holderAddress.slice(-4)}` : "this account";
  const limits: PassLimits = passLimits(pass);
  const rawAgentLabel = (pass as OwnedPass & { agent_label?: string | null }).agentLabel
    ?? (pass as OwnedPass & { agent_label?: string | null }).agent_label;
  const agentLabel = typeof rawAgentLabel === "string" && rawAgentLabel.trim().length > 0 ? rawAgentLabel.trim() : "YOUR AGENT";
  return {
    // A mandate-backed row prints the mandate's serial, because that is the page the QR opens
    // (#937). A form-issued row has no mandate, so the legacy `pass.id` stays as the display serial;
    // the detail page says plainly that such a row has no verification page.
    serial: pass.mandateSerial ?? pass.id,
    principal: holder,
    agent: agentLabel,
    agentLabel,
    perPayment: limits.perCallUsdc,
    windowAmount: limits.per24hUsdc,
    windowSeconds: 86_400,
    ...(limits.totalCapUsdc === null ? {} : { totalCap: limits.totalCapUsdc, totalWindowDays: 30 }),
    payees: limits.payees,
    allowedNetworks: limits.allowedNetworks,
    issuedAt: pass.createdAt,
    expiresAt: limits.expiresAt,
    fundedFrom: "account credits",
  };
}

export type PkpassResult =
  | { ok: true; bytes: Buffer; filename: string }
  | { ok: false; reason: string };

export interface BuildPkpassOptions {
  env?: AuthEnv;
  now?: Date;
  assets?: PassAssets;
}

/**
 * Build the `.pkpass` for one stored pass, or return a named reason.
 *
 * The request path is here, not a script beside the app: `GET /dashboard/passes/<serial>/pkpass` calls this
 * after `getPass`, so the same owner check that lists a pass is the one that releases its card. A revoked row
 * is built with `voided: true` (Wallet's own state) rather than refused or printed as fresh.
 */
export async function buildPkpass(pass: OwnedPass, options: BuildPkpassOptions = {}): Promise<PkpassResult> {
  const env = options.env ?? (await runtimeEnv());
  const readiness = pkpassReadiness(env);
  if (!readiness.ready) return { ok: false, reason: readiness.reason };

  try {
    const artifact = await buildStoredApplePass(storedPassToRecord(pass), {
      certificateBase64: env.APPLE_PASS_P12_BASE64,
      certificatePassword: env.APPLE_PASS_P12_PASSWORD,
      passTypeIdentifier: env.APPLE_PASS_TYPE_ID,
      teamIdentifier: env.APPLE_TEAM_ID,
      assets: options.assets ?? bundledPassAssets(),
      now: options.now,
      voided: pass.status === "revoked",
    });
    return { ok: true, bytes: artifact.buffer, filename: artifact.filename };
  } catch (error) {
    // The package's errors name the failing input and never include the password or key bytes.
    const detail = error instanceof Error ? error.message.split("\n")[0] : "the signer failed";
    return { ok: false, reason: `The pass was recorded, but its .pkpass card could not be built: ${detail}` };
  }
}
