/**
 * The hosted pass artifact source, linked to the mandate it was issued against (#1111).
 *
 * `vouchguard_passes.mandate_serial` names the signed mandate behind a pass (or the explicit
 * `no-mandate` marker). Serving a stored pass must read that mandate's live state, because a
 * revoked mandate has to void the pass even while the pass row's own `revoked_at` is still null.
 *
 * The source reads the pass row and, when linked, the `mandates` table; the test feeds a hosted
 * `mandates.state = 'revoked'` row and checks the next fetch returns `voided: 1`, while a pass
 * with no mandate is unaffected and its mandate is never read.
 */

import type { PassArtifact, PassArtifactSource } from "./routes/pass-web-service.js";

export interface PassRowLike {
  id: string;
  max_per_call_usdc: string | number;
  max_per_day_usdc: string | number;
  max_total_usdc?: string | number | null;
  expires_at: string;
  payees: string[] | null;
  allowed_networks?: string[] | null;
  mandate_serial?: string | null;
  revoked_at: string | null;
}

export interface PassArtifactRenderInput {
  passTypeIdentifier: string;
  serialNumber: string;
  row: PassRowLike;
  voided: 1 | 0;
  mandateState: "active" | "revoked" | "expired" | null;
  revokedAt: string | null;
}

export interface SupabasePassArtifactSourceOptions {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /**
   * Turns the verified pass row + voided flag into `.pkpass` bytes. Returning null keeps the
   * route's honest 404 (`pass_not_stored`) until a signer is configured.
   */
  render: (input: PassArtifactRenderInput) => PassArtifact | null | Promise<PassArtifact | null>;
}

const NO_MANDATE = "no-mandate";

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function headers(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };
}

/**
 * Build a `PassArtifactSource` over the Supabase tables. With no bindings it still returns an
 * object whose `get` returns null (the route keeps answering 404 rather than a fabricated pass).
 */
export function createPassArtifactSource(
  options: SupabasePassArtifactSourceOptions & { supabaseUrl?: string; serviceRoleKey?: string },
): PassArtifactSource {
  const url = String(options.supabaseUrl ?? "").trim().replace(/\/+$/, "");
  const key = String(options.serviceRoleKey ?? "").trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const configured = nonEmpty(url) && nonEmpty(key);

  return {
    async get(passTypeIdentifier: string, serialNumber: string): Promise<PassArtifact | null> {
      if (!configured) return null;
      const id = String(serialNumber ?? "").trim();
      if (!id) return null;

      let row: PassRowLike | null = null;
      try {
        const query = `?select=id,max_per_call_usdc,max_per_day_usdc,max_total_usdc,expires_at,payees,allowed_networks,mandate_serial,revoked_at&id=eq.${encodeURIComponent(id)}&limit=1`;
        const res = await fetchImpl(`${url}/rest/v1/vouchguard_passes${query}`, { headers: headers(key) });
        if (!res.ok) return null;
        const rows = (await res.json()) as unknown;
        if (!Array.isArray(rows) || rows.length === 0 || !isRecord(rows[0])) return null;
        const candidate = rows[0];
        if (typeof candidate.id !== "string" || !candidate.id) return null;
        row = candidate as unknown as PassRowLike;
      } catch {
        return null;
      }

      const mandateRaw = typeof row.mandate_serial === "string" ? row.mandate_serial.trim() : "";
      const mandateSerial = !mandateRaw || mandateRaw === NO_MANDATE ? null : mandateRaw;
      let mandateState: PassArtifactRenderInput["mandateState"] = null;
      let mandateRevoked = false;
      let mandateRevokedAt: string | null = null;

      if (mandateSerial !== null) {
        try {
          const query = `?serial=eq.${encodeURIComponent(mandateSerial)}&select=state,revoked_at&limit=1`;
          const res = await fetchImpl(`${url}/rest/v1/mandates${query}`, { headers: headers(key) });
          if (!res.ok) return null;
          const rows = (await res.json()) as unknown;
          if (!Array.isArray(rows) || rows.length === 0 || !isRecord(rows[0])) return null;
          const mandate = rows[0];
          if (mandate.state === "active" || mandate.state === "revoked" || mandate.state === "expired") {
            mandateState = mandate.state;
          } else {
            return null;
          }
          mandateRevoked = mandateState === "revoked" || typeof mandate.revoked_at === "string";
          if (typeof mandate.revoked_at === "string") mandateRevokedAt = mandate.revoked_at;
        } catch {
          return null;
        }
      }

      const expiresMs = Date.parse(String(row.expires_at ?? ""));
      const expired = !Number.isFinite(expiresMs) || expiresMs <= now().getTime();
      const passRevoked = Boolean(row.revoked_at);
      const voided: 1 | 0 = passRevoked || mandateRevoked || expired ? 1 : 0;
      const revokedAt =
        typeof row.revoked_at === "string"
          ? row.revoked_at
          : mandateRevoked
            ? (mandateRevokedAt ?? (mandateState === "revoked" ? now().toISOString() : null))
            : null;

      const artifact = await options.render({
        passTypeIdentifier,
        serialNumber: id,
        row,
        voided,
        mandateState,
        revokedAt,
      });
      if (artifact === null) return null;
      return { ...artifact, voided };
    },
  };
}
