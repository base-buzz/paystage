/**
 * API-key accounts on the hosted API (#1631).
 *
 * The key is the account credential: `Authorization: Bearer psk_…` identifies an account row in
 * `developer_accounts` (matched by SHA-256 hash, never by the plaintext). The row's optional
 * `owner_address` is the wallet that signed a SIWE claim; it is null for an anonymous key.
 *
 * Key = identity + allowance. A valid key authenticates the caller and gets the per-account free
 * allowance; it never bypasses x402, so an over-allowance or paid-only route still answers 402.
 * Every call made with a key writes one `developer_usage` row naming the account and the key
 * prefix. No IP, user agent or personal detail is stored in that row.
 */
import type { MiddlewareHandler } from "hono";

export const API_KEY_ACCOUNT_VAR = "apiKeyAccount";
export const API_KEY_STORE_VAR = "apiKeyStore";

export interface ApiKeyAccount {
  id: string;
  owner_address: string | null;
  property: string;
  name: string;
  key_prefix: string;
  created_at: string;
  claimed_at: string | null;
  revoked_at: string | null;
}

export interface ApiKeyUsageRecord {
  account_id: string;
  key_prefix: string;
  path: string;
  method: string;
  status: number;
  decision: string;
  occurred_at: string;
}

export interface ApiKeyStore {
  /** Look up one account by the SHA-256 hash of its key. Returns revoked rows too. */
  findByKeyHash(keyHash: string): Promise<ApiKeyAccount | null>;
  /** Record one keyed call. Failures are logged, never allowed to fail the call. */
  recordUsage(record: ApiKeyUsageRecord): Promise<void>;
}

export interface ApiKeyStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function hex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}

/** SHA-256 of a full key, hex encoded. Only this digest is stored in `developer_accounts`. */
export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return hex(new Uint8Array(digest));
}

export type BearerKeyResult =
  | { state: "absent" }
  | { state: "malformed" }
  | { state: "present"; key: string };

/**
 * Read `Authorization: Bearer psk_…`. Any other Authorization scheme (for example
 * `Bearer <MANDATE_MINT_TOKEN>` or `ApplePass …`) is left alone and reported absent.
 */
export function bearerApiKey(header: string | null | undefined): BearerKeyResult {
  if (!header) return { state: "absent" };
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return { state: "absent" };
  const value = match[1]!;
  if (!value.startsWith("psk_")) return { state: "absent" };
  if (!/^psk_[0-9a-f]{48}$/.test(value)) return { state: "malformed" };
  return { state: "present", key: value };
}

function supabaseHeaders(key: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

/** A Supabase REST-backed key store, or undefined when storage is not configured. */
export function supabaseApiKeyStore(env: ApiKeyStorageEnv | undefined): ApiKeyStore | undefined {
  const rawUrl = env?.SUPABASE_URL;
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const base = rawUrl.replace(/\/+$/, "");
  const accounts = `${base}/rest/v1/developer_accounts`;
  const usage = `${base}/rest/v1/developer_usage`;
  const headers = supabaseHeaders(key);

  return {
    async findByKeyHash(hash: string): Promise<ApiKeyAccount | null> {
      const query =
        `?key_hash=eq.${encodeURIComponent(hash)}` +
        "&select=id,owner_address,property,name,key_prefix,created_at,claimed_at,revoked_at&limit=1";
      const res = await fetch(`${accounts}${query}`, { headers, cache: "no-store" });
      if (!res.ok) throw new Error(`api key lookup failed (HTTP ${res.status})`);
      const rows = (await res.json()) as ApiKeyAccount[];
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },

    async recordUsage(record: ApiKeyUsageRecord): Promise<void> {
      const res = await fetch(usage, {
        method: "POST",
        headers: { ...headers, Prefer: "return=minimal" },
        body: JSON.stringify(record),
      });
      if (!res.ok) {
        // Status only: never log the key, the account row or any caller detail.
        console.log(JSON.stringify({ level: "warn", msg: "api_key_usage_write_failed", status: res.status }));
      }
    },
  };
}

function paymentHeaderPresent(get: (name: string) => string | undefined): boolean {
  return Boolean(
    get("payment-signature") ||
      get("PAYMENT-SIGNATURE") ||
      get("x-payment") ||
      get("X-PAYMENT"),
  );
}

/**
 * Authenticate `Authorization: Bearer psk_…` on `/v1` routes and record usage per key.
 *
 * A missing key is a pass-through (the free tier and x402 behave exactly as before). A malformed,
 * unknown or revoked key answers 401 so a bad credential is never silently treated as anonymous.
 * A key store that is unavailable answers 503 rather than admitting the request.
 */
export function apiKeyMiddleware(options: { store?: ApiKeyStore | null } = {}): MiddlewareHandler {
  return async (c, next) => {
    const bearer = bearerApiKey(c.req.header("authorization"));
    if (bearer.state === "absent") return next();
    if (bearer.state === "malformed") {
      return c.json(
        {
          error: "invalid_api_key",
          detail: "Authorization must be `Bearer psk_` followed by 48 hex characters.",
        },
        401,
      );
    }

    const store = options.store;
    if (!store) {
      return c.json(
        {
          error: "api_key_store_unavailable",
          detail: "API key storage is not configured on this deployment.",
        },
        503,
      );
    }

    let account: ApiKeyAccount | null;
    try {
      account = await store.findByKeyHash(await hashApiKey(bearer.key));
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "warn",
          msg: "api_key_lookup_failed",
          detail: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(
        {
          error: "api_key_store_unavailable",
          detail: "API key storage could not be read; the request was not authenticated.",
        },
        503,
      );
    }
    if (!account) {
      return c.json(
        { error: "invalid_api_key", detail: "No account matches that API key." },
        401,
      );
    }
    if (account.revoked_at) {
      return c.json(
        { error: "revoked_api_key", detail: "That API key has been revoked." },
        401,
      );
    }

    c.set(API_KEY_ACCOUNT_VAR, account);
    c.header("x-paystage-key-prefix", account.key_prefix);

    await next();

    const status = c.res.status;
    const free =
      c.get("paystageFree") === true ||
      c.get("nzEntityFree") === true ||
      c.get("propertyFree" as never) === true ||
      c.get("intel402Free" as never) === true;
    const decision =
      status === 402
        ? "payment_required"
        : free
          ? status >= 400
            ? "error"
            : "free"
          : paymentHeaderPresent((name) => c.req.header(name))
            ? status >= 400
              ? "error"
              : "paid"
            : status >= 400
              ? "error"
              : "answered";

    try {
      await store.recordUsage({
        account_id: account.id,
        key_prefix: account.key_prefix,
        path: c.req.path,
        method: c.req.method,
        status,
        decision,
        occurred_at: new Date().toISOString(),
      });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "warn",
          msg: "api_key_usage_failed",
          detail: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };
}
