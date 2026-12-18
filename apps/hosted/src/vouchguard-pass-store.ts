/**
 * The read the evaluator needs from a VouchGuard pass (#1079).
 *
 * A VouchGuard pass is not a signed mandate: it is a row in `vouchguard_passes` with limits, an expiry and
 * a `revoked_at`. The evaluator cannot verify it offline, but it can consult the issuer's own record
 * before letting a payment through — which is exactly what "revoking makes the next payment attempt
 * return `do_not_pay`" requires.
 *
 * This adapter deliberately reads a **small projection**: `id`, `revoked_at`, `expires_at`. It never
 * returns an owner id, an email hash or a token. The service-role key is server-side only; no public
 * route mounts this.
 *
 * The table lives in the VouchGuard Supabase project, which is not necessarily the hosted telemetry
 * project. The variables are therefore the VouchGuard ones, not `SUPABASE_*`.
 */

export interface VouchguardPassState {
  id: string;
  revokedAt: string | null;
  expiresAt: string | null;
}

/**
 * The evaluator's seam. Implementations return `null` for an unknown pass and throw only for an outage:
 * "no such pass" and "could not read" must not collapse into the same answer.
 */
export interface VouchguardPassSource {
  get(id: string): Promise<VouchguardPassState | null>;
}

export interface VouchguardPassStorageEnv {
  VOUCHGUARD_SUPABASE_URL?: string;
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A Supabase REST-backed pass read. `undefined` means the deployment has no VouchGuard store configured;
 * the evaluator then skips the check rather than inventing a pass state.
 */
export function supabaseVouchguardPassSource(env: VouchguardPassStorageEnv): VouchguardPassSource | undefined {
  const rawUrl = env.VOUCHGUARD_SUPABASE_URL;
  const key = env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/vouchguard_passes`;

  return {
    async get(id: string): Promise<VouchguardPassState | null> {
      const query = `?id=eq.${encodeURIComponent(id)}&select=id,revoked_at,expires_at&limit=1`;
      const response = await fetch(`${endpoint}${query}`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
        },
      });
      if (!response.ok) throw new Error(`vouchguard pass read failed (HTTP ${response.status})`);
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("vouchguard pass read returned a non-array body");
      if (rows.length === 0) return null;
      const row = rows[0];
      if (!isRecord(row) || typeof row.id !== "string" || row.id === "") {
        throw new Error("vouchguard pass row has no id");
      }
      return {
        id: row.id,
        revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
        expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
      };
    },
  };
}
