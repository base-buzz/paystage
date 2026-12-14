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
import { passAssetBytes } from "./pass-assets.generated.ts";
import { passLimits, type PassLimits } from "./pass-limits.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const PASSES_TABLE = "vouchguard_passes";

/** What one row is, as the deployed PostgREST table returns it. The deployed table has no `pass_bytes` column. */
export interface PassRow {
  id: string;
  owner_id: string;
  owner_email_hash: string | null;
  max_per_call_usdc: string | number;
  max_per_day_usdc: string | number;
  /** The lifetime / 30-day cap (#1079). Absent on a table that predates the column. */
  max_total_usdc: string | number | null;
  expires_at: string;
  payees: string[] | null;
  /** CAIP-2 ids the pass is limited to (#1079); absent on a table that predates the column. */
  allowed_networks: string[] | null;
  /**
   * The serial of the signed mandate this pass records (#937). `null` on a row issued by the
   * dashboard form, which is a local record and not a signed authority. When present, it is the
   * serial the card's QR and the VERIFY link point at.
   */
  mandate_serial: string | null;
  created_at: string;
  revoked_at: string | null;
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
  "invalid-cap": "Enter a positive lifetime cap in dollars, or leave it blank for a pass with only a daily limit.",
  "email-hash-unavailable": "This deployment has no email-hash salt, so a pass cannot be recorded without storing an address in the clear. Set VOUCHGUARD_EMAIL_SALT (or SURVEY_IP_SALT) first.",
  "sign-in-required": "Sign in to issue a pass.",
  "write-refused": "The pass store refused the write. Nothing was recorded.",
  "not-found": "No pass with that id belongs to this session.",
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
const SELECT_COLUMNS = [
  "id",
  "owner_id",
  "owner_email_hash",
  "max_per_call_usdc",
  "max_per_day_usdc",
  "max_total_usdc",
  "expires_at",
  "payees",
  "allowed_networks",
  "mandate_serial",
  "created_at",
  "revoked_at",
].join(",");

/**
 * The columns a project had before `apps/vouchguard/sql/pass_limits.sql` was applied. A read that asks for a
 * column the live table does not have answers `400 · 42703`; the dashboard then retries once with this list, so
 * deploying the code before the operator applies the DDL does not blank the pass list. A legacy row has no
 * lifetime cap, which the page renders as "none" rather than inventing one.
 */
const SELECT_COLUMNS_BEFORE_LIMITS = [
  "id",
  "owner_id",
  "owner_email_hash",
  "max_per_call_usdc",
  "max_per_day_usdc",
  "expires_at",
  "payees",
  "created_at",
  "revoked_at",
].join(",");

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

export function toOwnedPass(row: PassRow, now = new Date()): OwnedPass {
  return {
    id: row.id,
    maxPerCallUsdc: String(row.max_per_call_usdc),
    maxPerDayUsdc: String(row.max_per_day_usdc),
    maxTotalUsdc: row.max_total_usdc === null || row.max_total_usdc === undefined ? null : String(row.max_total_usdc),
    expiresAt: row.expires_at,
    payees: Array.isArray(row.payees) ? row.payees : [],
    allowedNetworks: Array.isArray(row.allowed_networks) ? row.allowed_networks : [],
    mandateSerial: typeof row.mandate_serial === "string" && row.mandate_serial !== "" ? row.mandate_serial : null,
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
    const request = (query: URLSearchParams) =>
      fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${query.toString()}`, {
        headers: {
          apikey: config.key,
          Authorization: `Bearer ${session.accessToken}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });
    let response = await request(params);
    if (response.status === 400 && (await isUndefinedColumn(response))) {
      params.set("select", SELECT_COLUMNS_BEFORE_LIMITS);
      response = await request(params);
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
  /** #1079: the lifetime / 30-day cap. Optional so an older caller keeps working. */
  maxTotalUsdc?: unknown;
  expiresAt: unknown;
  payees: unknown;
  /** #1079: CAIP-2 ids. Optional; the operator envelope sends `["eip155:8453"]`. */
  allowedNetworks?: unknown;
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
  const expiresAt = normaliseExpiry(input?.expiresAt, now);
  if (!expiresAt) return storeFailure("invalid-expiry");
  const payees = normalisePayees(input?.payees);
  if (!payees) return storeFailure("invalid-payees");

  const ownerEmail: string | null = session.emailHash;
  if (!ownerEmail) return storeFailure("email-hash-unavailable");

  const row: PassRow = {
    id: globalThis.crypto.randomUUID(),
    owner_id: session.userId,
    owner_email_hash: ownerEmail,
    max_per_call_usdc: maxPerCall,
    max_per_day_usdc: maxPerDay,
    max_total_usdc: maxTotal,
    expires_at: expiresAt,
    payees,
    allowed_networks: allowedNetworks,
    // The dashboard's own form does not have a signed mandate to name (#937).
    mandate_serial: null,
    created_at: now.toISOString(),
    revoked_at: null,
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
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }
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
 * Lower (or set) the lifetime cap on an existing pass (#1079).
 *
 * The read that follows uses the same `listPasses` path, so the next dashboard render and the next
 * `.pkpass` build both see the new number. There is no cache between the write and the read: the
 * PostgREST calls are `cache: "no-store"` and the page is `force-dynamic`.
 *
 * `owner_id` is sent as a filter as well as being enforced by RLS. A caller can only narrow their own
 * pass; another account's id answers `not-found` rather than changing it.
 */
export async function setPassCap(
  session: Session,
  id: string,
  maxTotalUsdc: unknown,
  options: StoreCallOptions = {},
): Promise<IssueResult> {
  if (!session?.userId || !session?.accessToken) return storeFailure("not-authorised");
  const cap = normaliseAmount(maxTotalUsdc);
  if (!cap) return storeFailure("invalid-amount");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");

  const params = new URLSearchParams({ id: `eq.${id}`, owner_id: `eq.${session.userId}` });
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
      body: JSON.stringify({ max_total_usdc: cap }),
      cache: "no-store",
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }
    const body = (await response.json()) as unknown;
    const updated = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    if (!updated || updated.owner_id !== session.userId) return storeFailure("not-found");
    return { ok: true, pass: toOwnedPass(updated, options.now ?? new Date()) };
  } catch {
    return storeFailure("store-unreachable");
  }
}

/**
 * Revoke a stored pass (#1079). `revoked_at` is the only column written; the row stays readable and the
 * next `.pkpass` build emits a voided card.
 *
 * This is the state the hosted evaluator reads when a payment attempt names the pass, so the next
 * attempt returns `do_not_pay` with the revocation in its reason.
 */
export async function revokePass(
  session: Session,
  id: string,
  options: StoreCallOptions = {},
): Promise<IssueResult> {
  if (!session?.userId || !session?.accessToken) return storeFailure("not-authorised");
  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) return storeFailure("auth-not-configured");
  const now = options.now ?? new Date();

  const params = new URLSearchParams({ id: `eq.${id}`, owner_id: `eq.${session.userId}` });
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
      body: JSON.stringify({ revoked_at: now.toISOString() }),
      cache: "no-store",
    });
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "not-authorised" : "write-refused";
      return failureFromResponse(response, reason);
    }
    const body = (await response.json()) as unknown;
    const updated = Array.isArray(body) ? (body[0] as PassRow | undefined) : undefined;
    if (!updated || updated.owner_id !== session.userId) return storeFailure("not-found");
    return { ok: true, pass: toOwnedPass(updated, now) };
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
    strip: passAssetBytes("strip"),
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
  const limits: PassLimits = passLimits(pass);
  return {
    // A mandate-backed row prints the mandate's serial, because that is the page the QR opens
    // (#937). A form-issued row has no mandate, so the legacy `pass.id` stays as the display serial;
    // the detail page says plainly that such a row has no verification page.
    serial: pass.mandateSerial ?? pass.id,
    principal: "this account",
    agent: "your agent",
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
