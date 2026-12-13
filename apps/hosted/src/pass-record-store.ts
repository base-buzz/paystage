/**
 * The vouchguard pass record the Wallet web service authenticates against (#1038).
 *
 * The registration store (`pass-registration-store.ts`) says **which devices** subscribe to a serial. This
 * store answers the two questions the web service must not guess:
 *
 *  1. does this serial exist, and what is its per-pass `authentication_token`? An unknown serial is a 401, not
 *     a 404 — the row's contract — and a token is never accepted for a serial that has no row.
 *  2. is the pass revoked (`revoked_at`)? A revoked pass is served as a voided card by the fetch route.
 *
 * It reads `vouchguard_passes` with the **service role**, server-side only. That table's RLS is owner-scoped
 * for user JWTs, and the web service has no user: a device presents only the pass token. The service-role key
 * is already the deployment's Supabase binding (mandates, telemetry); no new secret is introduced.
 *
 * The token is selected here and nowhere else in `apps/hosted`, is never logged and never enters a response.
 * The memory adapter exists so the routes and the round-trip are tested without a database; no fixture carries
 * a real token.
 */

export const VOUCHGUARD_PASSES_TABLE = "vouchguard_passes";

/** One pass, projected to only what the web service needs. No owner, no limits, no email hash. */
export interface PassCredential {
  serialNumber: string;
  /** Null until the additive migration is applied and the row is reissued; the verifier refuses null. */
  authenticationToken: string | null;
  /** Non-null means revoked; Apple's contract renders the fetched card as `voided`. */
  revokedAt: string | null;
}

export interface PassRecordSource {
  /** One pass by serial, or null when this deployment has no such row. */
  get(serialNumber: string): Promise<PassCredential | null>;
}

export interface PassRecordStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A stored row, shape-checked. A malformed row is an outage, not a pass with no token. */
function toCredential(value: unknown): PassCredential {
  if (!isRecord(value)) throw new Error("pass record is not an object");
  if (typeof value.id !== "string" || value.id === "") throw new Error("pass record has no id");
  const token = value.authentication_token;
  const revokedAt = value.revoked_at;
  if (token !== null && token !== undefined && typeof token !== "string") {
    throw new Error("pass record authentication_token is not a string");
  }
  if (revokedAt !== null && revokedAt !== undefined && typeof revokedAt !== "string") {
    throw new Error("pass record revoked_at is not a string");
  }
  return {
    serialNumber: value.id,
    authenticationToken: typeof token === "string" ? token : null,
    revokedAt: typeof revokedAt === "string" ? revokedAt : null,
  };
}

/**
 * `undefined` means this deployment has no pass store configured: the route answers a named 503 rather than
 * keeping a per-isolate credential table that would authenticate nothing in production.
 */
export function supabasePassRecordStore(env: PassRecordStorageEnv): PassRecordSource | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/${VOUCHGUARD_PASSES_TABLE}`;

  return {
    async get(serialNumber: string): Promise<PassCredential | null> {
      const params = new URLSearchParams({
        select: "id,authentication_token,revoked_at",
        id: `eq.${serialNumber}`,
        limit: "1",
      });
      const response = await fetch(`${endpoint}?${params.toString()}`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
        },
      });
      if (!response.ok) throw new Error(`pass record read failed (HTTP ${response.status})`);
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("pass record read returned a non-array body");
      return rows.length === 0 ? null : toCredential(rows[0]);
    },
  };
}

/** In-memory store for tests and local wiring checks. Same projection and same null rules as the adapter. */
export function createMemoryPassRecordStore(seed: PassCredential[] = []): PassRecordSource {
  const rows = new Map<string, PassCredential>();
  for (const credential of seed) rows.set(credential.serialNumber, { ...credential });

  return {
    async get(serialNumber: string): Promise<PassCredential | null> {
      const row = rows.get(serialNumber);
      return row === undefined ? null : { ...row };
    },
  };
}
