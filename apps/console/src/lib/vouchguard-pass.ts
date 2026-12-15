/**
 * `/m/<uuid>` — the VouchGuard pass record (#937, #1036).
 *
 * A pass issued from the vouchguard.app dashboard is a row in `public.vouchguard_passes`, not a hosted mandate:
 * `mandate_serial` is null for it (row #1111 is the work that links the two). Its .pkpass carries the row's id in
 * the QR, so `/m/<id>` must resolve that row instead of answering "that is not a serial". This reads the row with
 * the console's service key and exposes only what a counterparty needs to judge the pass: status, the two caps,
 * the expiry and the holding wallet. The payee list and the owner id stay off the page.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isVouchPassId(serial: string): boolean {
  return UUID_RE.test(serial.trim());
}

export type VouchPassStatus = "active" | "revoked" | "expired";

export interface VouchPassRecord {
  id: string;
  status: VouchPassStatus;
  perPayment: string;
  windowAmount: string;
  expiresAt: string;
  holderAddress: string | null;
  createdAt: string;
}

export type VouchPassRead =
  | { kind: "pass"; record: VouchPassRecord; readAt: string }
  | { kind: "unknown" }
  | { kind: "unreadable"; reason: string };

type FetchLike = typeof fetch;

interface PassRowShape {
  id?: unknown;
  max_per_call_usdc?: unknown;
  max_per_day_usdc?: unknown;
  expires_at?: unknown;
  revoked_at?: unknown;
  holder_address?: unknown;
  created_at?: unknown;
}

export async function readVouchPass(
  id: string,
  options: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike; now?: Date } = {},
): Promise<VouchPassRead> {
  const env = options.env ?? process.env;
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) {
    return { kind: "unreadable", reason: "the pass record store is not configured on this deployment" };
  }
  const cleanId = id.trim().toLowerCase();
  const select = "id,max_per_call_usdc,max_per_day_usdc,expires_at,revoked_at,holder_address,created_at";
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(
      `${url}/rest/v1/vouchguard_passes?id=eq.${encodeURIComponent(cleanId)}&select=${select}&limit=1`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
        cache: "no-store",
      },
    );
  } catch {
    return { kind: "unreadable", reason: "the pass record service could not be reached" };
  }
  if (response.status === 404) return { kind: "unknown" };
  if (!response.ok) return { kind: "unreadable", reason: `the pass record store answered ${response.status}` };
  let rows: unknown;
  try {
    rows = await response.json();
  } catch {
    return { kind: "unreadable", reason: "the pass record store answered with no readable JSON" };
  }
  if (!Array.isArray(rows)) return { kind: "unreadable", reason: "the pass record store answered with an unexpected shape" };
  if (rows.length === 0) return { kind: "unknown" };
  const row = rows[0] as PassRowShape;
  const perPayment = typeof row.max_per_call_usdc === "number" || typeof row.max_per_call_usdc === "string" ? String(row.max_per_call_usdc) : null;
  const windowAmount = typeof row.max_per_day_usdc === "number" || typeof row.max_per_day_usdc === "string" ? String(row.max_per_day_usdc) : null;
  if (
    typeof row.id !== "string" ||
    perPayment === null ||
    windowAmount === null ||
    typeof row.expires_at !== "string" ||
    typeof row.created_at !== "string" ||
    !Number.isFinite(Date.parse(row.expires_at))
  ) {
    return { kind: "unreadable", reason: "the pass record is missing a field this page needs" };
  }
  const now = options.now ?? new Date();
  const revokedAt = typeof row.revoked_at === "string" && row.revoked_at.length > 0 ? row.revoked_at : null;
  const status: VouchPassStatus =
    revokedAt !== null ? "revoked" : Date.parse(row.expires_at) <= now.getTime() ? "expired" : "active";
  return {
    kind: "pass",
    readAt: now.toISOString(),
    record: {
      id: row.id,
      status,
      perPayment,
      windowAmount,
      expiresAt: row.expires_at,
      holderAddress: typeof row.holder_address === "string" && row.holder_address.length > 0 ? row.holder_address : null,
      createdAt: row.created_at,
    },
  };
}
