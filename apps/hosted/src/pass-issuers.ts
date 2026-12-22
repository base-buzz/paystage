/**
 * The issuer key a business presents to mint a pass (#1069).
 *
 * A pass is a discrete billable object, not a metered evaluation, so an API key is the right
 * authorisation here: the caller is a business backend, not a browser session and not an x402 agent.
 * Three rules are load-bearing:
 *
 *  1. **The key is never stored.** `pass_issuer_keys.key_sha256` holds the SHA-256 of the bearer
 *     token; the token itself is shown once when it is created and cannot be read back. A database
 *     dump therefore leaks no usable credential.
 *  2. **Revocation is a row, not a deploy.** Every mint asks the store for the row and refuses when
 *     `revoked_at` is set or `active` is false, so `pass-issuer-key revoke` takes effect on the next
 *     request with no Worker release.
 *  3. **Fail closed.** With no store configured the route answers 503; an absent header is 401 and an
 *     unknown key is 401, and neither reveals whether the other exists.
 */

export const PASS_ISSUER_KEYS_TABLE = "pass_issuer_keys";

export interface IssuerKey {
  id: string;
  name: string;
  /**
   * The principal this key may mint for. `null` means the key is not bound (a rendering key):
   * it may present any verified mandate. The operator should set it for a business key.
   */
  principal: string | null;
  keySha256: string;
  createdAt: string;
  revokedAt: string | null;
  active: boolean;
}

export interface IssuerKeyStore {
  /** One row by the SHA-256 of the presented token, or null. `undefined` means the lookup failed. */
  findByHash(keySha256: string): Promise<IssuerKey | null | undefined>;
}

export interface IssuerKeyStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

const SELECT = "id,name,principal,key_sha256,created_at,revoked_at,active";

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toIssuerKey(value: unknown): IssuerKey | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id === "") return null;
  if (typeof value.key_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(value.key_sha256)) return null;
  return {
    id: value.id,
    name: typeof value.name === "string" ? value.name : "",
    principal: typeof value.principal === "string" && value.principal.trim() !== "" ? value.principal : null,
    keySha256: value.key_sha256,
    createdAt: typeof value.created_at === "string" ? value.created_at : "",
    revokedAt: typeof value.revoked_at === "string" ? value.revoked_at : null,
    active: value.active !== false,
  };
}

/** SHA-256 hex. WebCrypto is present in Workers and Node; no dependency. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The bearer token from `Authorization: Bearer <key>`, or null. Never accepts a bare ApplePass token. */
export function presentedIssuerKey(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export interface IssuerAuth {
  ok: true;
  issuer: IssuerKey;
}
export interface IssuerAuthFailure {
  ok: false;
  /** `missing` = no header · `unknown` = no row · `revoked` = a row that may not mint · `unavailable` = store failed. */
  reason: "missing" | "unknown" | "revoked" | "unavailable";
}
export type IssuerAuthentication = IssuerAuth | IssuerAuthFailure;

/**
 * Authenticate one request. A revoked key and an unknown key both answer 401; the reason is kept apart
 * for the body and for an operator reading logs, never to tell a caller whether a key once existed.
 */
export async function authenticateIssuerKey(
  authorization: string | undefined,
  store: IssuerKeyStore | undefined,
): Promise<IssuerAuthentication> {
  if (store === undefined) return { ok: false, reason: "unavailable" };
  const token = presentedIssuerKey(authorization);
  if (token === null) return { ok: false, reason: "missing" };
  const hash = await sha256Hex(token);
  let row: IssuerKey | null | undefined;
  try {
    row = await store.findByHash(hash);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (row === null || row === undefined) return { ok: false, reason: "unknown" };
  // Compare the stored hash again in constant-ish time: the query selected by hash, but a proxy that
  // ignored the filter must not make a wrong row acceptable.
  if (row.keySha256 !== hash) return { ok: false, reason: "unknown" };
  if (!row.active || row.revokedAt !== null) return { ok: false, reason: "revoked" };
  return { ok: true, issuer: row };
}

/** A Supabase REST-backed key store, or undefined when this deployment has no storage configured. */
export function supabaseIssuerKeyStore(env: IssuerKeyStorageEnv): IssuerKeyStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/${PASS_ISSUER_KEYS_TABLE}`;

  return {
    async findByHash(keySha256: string): Promise<IssuerKey | null | undefined> {
      const query = new URLSearchParams({ select: SELECT, key_sha256: `eq.${keySha256}`, limit: "1" });
      const response = await fetch(`${endpoint}?${query.toString()}`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
        },
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as unknown;
      if (!Array.isArray(body)) return undefined;
      return body.length === 0 ? null : toIssuerKey(body[0]);
    },
  };
}
