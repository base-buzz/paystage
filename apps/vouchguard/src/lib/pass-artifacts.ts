/**
 * The pass artifact source (#1111).
 *
 * A stored pass may be linked to a hosted mandate (`mandate_serial`). That link is only useful if
 * the next artifact fetch reads the mandate's live revocation state: a revoked mandate must void
 * the pass even when the pass row's own `revoked_at` is still null. A pass issued with the explicit
 * `no-mandate` marker is unaffected — no mandate is fetched and only its own row state applies.
 *
 * The result carries `voided: 1 | 0` so a pkpass renderer (or a fetch surface) has one numeric
 * field to branch on, matching the Apple `voided` card. Unreadable stores and unreachable mandate
 * reads are named failures, never "active".
 */

import { PASSES_TABLE, NO_MANDATE_SERIAL, mandateSerialOf, type PassRow } from "./passes.ts";

export interface PassArtifactSourceEnv {
  VOUCHGUARD_SUPABASE_URL?: string;
  VOUCHGUARD_SUPABASE_ANON_KEY?: string;
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY?: string;
  VOUCHGUARD_API_BASE?: string;
  [key: string]: string | undefined;
}

export interface PassArtifactOptions {
  env?: PassArtifactSourceEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Base URL of the hosted mandate API; defaults to VOUCHGUARD_API_BASE or the public API. */
  apiBase?: string;
}

export type MandateStatus = "active" | "revoked" | "expired" | "unknown";

export interface PassArtifact {
  serial: string;
  passId: string;
  mandateSerial: string | null;
  /** 1 when the pass or its linked mandate is revoked (or expired); 0 otherwise. */
  voided: 1 | 0;
  status: "active" | "revoked" | "expired";
  revokedAt: string | null;
  mandateStatus: MandateStatus | null;
  expiresAt: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  maxTotalUsdc: string | null;
  payees: string[];
  allowedNetworks: string[];
  fetchedAt: string;
}

export type PassArtifactResult =
  | { ok: true; artifact: PassArtifact }
  | { ok: false; reason: string; message: string };

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function storeConfig(env: PassArtifactSourceEnv): { url: string; key: string; token: string } | null {
  const url = String(
    env.VOUCHGUARD_SUPABASE_URL ?? env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.SURVEY_SUPABASE_URL ?? "",
  )
    .trim()
    .replace(/\/+$/, "");
  const serviceKey = String(
    env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  ).trim();
  const anonKey = String(
    env.VOUCHGUARD_SUPABASE_ANON_KEY ?? env.SUPABASE_ANON_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SURVEY_SUPABASE_ANON_KEY ?? "",
  ).trim();
  if (!url || (!serviceKey && !anonKey)) return null;
  return { url, key: serviceKey || anonKey, token: serviceKey || anonKey };
}

const SELECT_COLUMNS =
  "id,owner_id,max_per_call_usdc,max_per_day_usdc,max_total_usdc,expires_at,payees,allowed_networks,mandate_serial,created_at,revoked_at,pass_bytes";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseRow(value: unknown): PassRow | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id) return null;
  return value as unknown as PassRow;
}

/**
 * Read the pass row and, when it names one, the hosted mandate's revoked state.
 */
export async function getPassArtifact(
  serial: string,
  options: PassArtifactOptions = {},
): Promise<PassArtifactResult> {
  const id = String(serial ?? "").trim();
  if (!id) {
    return { ok: false, reason: "invalid-serial", message: "A pass serial is required." };
  }
  const env = options.env ?? (process.env as PassArtifactSourceEnv);
  const config = storeConfig(env);
  if (!config) {
    return {
      ok: false,
      reason: "auth-not-configured",
      message: "The pass store is not configured on this deployment, so no artifact could be read.",
    };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? new Date();
  const requestedAt = now.toISOString();

  let row: PassRow | null = null;
  try {
    const params = new URLSearchParams({ select: SELECT_COLUMNS, id: `eq.${id}`, limit: "1" });
    const response = await fetchImpl(`${config.url}/rest/v1/${PASSES_TABLE}?${params.toString()}`, {
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) {
      return {
        ok: false,
        reason: response.status === 401 || response.status === 403 ? "not-authorised" : "store-unreachable",
        message: `The pass store answered ${response.status} while reading ${id}.`,
      };
    }
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) {
      return { ok: false, reason: "invalid-response", message: "The pass store answered with a non-array body." };
    }
    row = rows.length > 0 ? parseRow(rows[0]) : null;
  } catch {
    return { ok: false, reason: "store-unreachable", message: "The pass store could not be reached." };
  }

  if (row === null) {
    return { ok: false, reason: "not-found", message: `No pass row with id ${id}.` };
  }

  const expiresAt = typeof row.expires_at === "string" ? row.expires_at : "";
  const expiresMs = Date.parse(expiresAt);
  const passExpired = !Number.isFinite(expiresMs) || expiresMs <= now.getTime();
  const passRevoked = Boolean(row.revoked_at);
  const mandateSerial = mandateSerialOf(row);

  let mandateStatus: MandateStatus | null = null;
  if (mandateSerial) {
    // Same default as brand.json → apiBase; overridable per deployment so a fork keeps its own API.
    const base = String(options.apiBase ?? env.VOUCHGUARD_API_BASE ?? "https://api.paystage.xyz")
      .trim()
      .replace(/\/+$/, "");
    try {
      const response = await fetchImpl(`${base}/v1/mandate/${encodeURIComponent(mandateSerial)}`, {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        return {
          ok: false,
          reason: "mandate-unreachable",
          message: `The mandate read for ${mandateSerial} answered ${response.status}; refusing to call the pass active.`,
        };
      }
      const body = (await response.json()) as unknown;
      if (!isRecord(body) || typeof body.status !== "string") {
        return {
          ok: false,
          reason: "mandate-unreadable",
          message: `The mandate read for ${mandateSerial} carried no status.`,
        };
      }
      if (body.status === "active" || body.status === "revoked" || body.status === "expired" || body.status === "unknown") {
        mandateStatus = body.status;
      } else {
        return {
          ok: false,
          reason: "mandate-unreadable",
          message: `The mandate read for ${mandateSerial} returned an unknown status.`,
        };
      }
    } catch {
      return {
        ok: false,
        reason: "mandate-unreachable",
        message: `The mandate read for ${mandateSerial} could not be reached; refusing to call the pass active.`,
      };
    }
  }

  const mandateVoided =
    mandateStatus === "revoked" || mandateStatus === "expired" || mandateStatus === "unknown";
  const voided: 1 | 0 = passRevoked || passExpired || mandateVoided ? 1 : 0;
  const status: PassArtifact["status"] = passRevoked || mandateStatus === "revoked" ? "revoked" : passExpired || mandateStatus === "expired" ? "expired" : "active";

  return {
    ok: true,
    artifact: {
      serial: id,
      passId: row.id,
      mandateSerial,
      voided,
      status,
      revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
      mandateStatus,
      expiresAt,
      maxPerCallUsdc: String(row.max_per_call_usdc),
      maxPerDayUsdc: String(row.max_per_day_usdc),
      maxTotalUsdc:
        row.max_total_usdc === null || row.max_total_usdc === undefined ? null : String(row.max_total_usdc),
      payees: Array.isArray(row.payees) ? row.payees : [],
      allowedNetworks: Array.isArray(row.allowed_networks) ? row.allowed_networks : [],
      fetchedAt: requestedAt,
    },
  };
}

export { NO_MANDATE_SERIAL };
