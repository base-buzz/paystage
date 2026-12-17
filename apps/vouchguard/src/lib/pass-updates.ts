/**
 * The Wallet web-service update tag (#719) for a stored VouchGuard pass.
 *
 * When a pass is revoked its `.pkpass` changes (Wallet's `voided` flag), so every device registered to
 * that serial must be able to learn that it changed. The registration store
 * (`pass_registrations`, `apps/hosted/sql/pass_registrations.sql`) carries `updated_tag` per
 * (device, pass type, serial); moving that tag is what makes the next `GET /v1/passes` list and
 * `GET /v1/passes/:passTypeId/:serial` fetch see the new state. APNs push is a separate seam
 * (`apps/hosted/src/pass-push.ts`) and is not required for the tag to move.
 *
 * This module only performs the store write. It reads the server-side service key from the Worker
 * environment, never from a request; the app's public reads keep using the anon key plus the user JWT.
 */

import type { AuthEnv } from "./auth.ts";

export const PASS_REGISTRATIONS_TABLE = "pass_registrations";

export interface PassUpdateResult {
  ok: boolean;
  /** How many device registrations had their `updated_tag` moved (0 when no device holds this pass). */
  updated: number;
  reason?: string;
  status?: number;
  detail?: string;
}

export interface PassUpdateOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function passStoreUrl(env: AuthEnv): string | null {
  const raw =
    env.VOUCHGUARD_SUPABASE_URL ??
    env.SUPABASE_URL ??
    env.NEXT_PUBLIC_SUPABASE_URL ??
    env.SURVEY_SUPABASE_URL ??
    "";
  const url = String(raw).trim().replace(/\/+$/, "");
  return url || null;
}

function passStoreServiceKey(env: AuthEnv): string | null {
  const raw =
    env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ??
    env.SUPABASE_SERVICE_ROLE_KEY ??
    "";
  const key = String(raw).trim();
  return key || null;
}

function clean(value: unknown, limit = 160): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/**
 * Move `updated_tag` for every registration of this pass serial.
 *
 * A deployment without a service key (or without the pass type identifier) returns a named failure
 * instead of pretending the tag moved; the caller deliberately keeps the revocation itself successful
 * because `revoked_at` and the next download are already true. The failure travels back in the result
 * so the page (and the tests) can say whether a device will be told.
 */
export async function markPassUpdated(
  passTypeIdentifier: string,
  serialNumber: string,
  updatedTag: string,
  options: PassUpdateOptions = {},
): Promise<PassUpdateResult> {
  const passType = String(passTypeIdentifier ?? "").trim();
  const serial = String(serialNumber ?? "").trim();
  const tag = String(updatedTag ?? "").trim();
  if (!passType || !serial || !Number.isFinite(Date.parse(tag))) {
    return { ok: false, updated: 0, reason: "invalid-pass-update-input" };
  }
  const env = options.env ?? process.env;
  const url = passStoreUrl(env);
  const serviceKey = passStoreServiceKey(env);
  if (!url || !serviceKey) {
    return { ok: false, updated: 0, reason: "pass-update-store-not-configured" };
  }
  if (!nonEmpty(passType)) return { ok: false, updated: 0, reason: "pass-type-id-missing" };

  const params = new URLSearchParams({
    pass_type_identifier: `eq.${passType}`,
    serial_number: `eq.${serial}`,
  });
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${url}/rest/v1/${PASS_REGISTRATIONS_TABLE}?${params.toString()}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ updated_tag: tag, updated_at: tag }),
      cache: "no-store",
    });
    if (!response.ok) {
      let code: string | null = null;
      let message: string | null = null;
      try {
        const body = (await response.json()) as unknown;
        if (body && typeof body === "object") {
          const record = body as Record<string, unknown>;
          code = clean(record.code);
          message = clean(record.message);
        }
      } catch {
        // The status is enough; never echo a raw upstream body.
      }
      return {
        ok: false,
        updated: 0,
        reason: "pass-update-store-refused",
        status: response.status,
        detail: [String(response.status), code, message].filter(Boolean).join(" · "),
      };
    }
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) {
      return { ok: false, updated: 0, reason: "pass-update-invalid-response" };
    }
    return { ok: true, updated: body.length };
  } catch {
    return { ok: false, updated: 0, reason: "pass-update-store-unreachable" };
  }
}
