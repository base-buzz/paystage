/**
 * Real mandate records, read live (#456).
 *
 * The dashboard used to render two hard-coded fixtures while a real minted mandate existed elsewhere — two answers to
 * the same question. This reads `GET /v1/mandate/:serial` for the serials the operator configured, at request time.
 *
 * Three rules, each learned the hard way elsewhere in this project:
 *   1. **never fall back to a fixture.** A demo that silently shows a prettier past is worse than one that says it could
 *      not read. Unreachable → a named error state, not the old data.
 *   2. **no scanning.** The serials come from config, not from listing the table: a dashboard that discovers tenants is a
 *      dashboard that leaks them.
 *   3. **the fetch time is part of the answer.** "active" without "as of when" is a claim about the past dressed as the
 *      present.
 */
import brand from "../../../../brand.json" with { type: "json" };
import { configuredApiBase, mandateJsonUrl } from "./verify.ts";

export type LiveStatus = "active" | "revoked" | "expired" | "unknown";

/** One charge attempt as the mandate read returns it (#1031). No payer and no total. */
export interface LivePassCharge {
  at: string;
  amount: string | null;
  requestId: string | null;
  txHash: string | null;
  outcome: "allowed" | "refused";
  rule: string | null;
}

export interface LivePass {
  serial: string;
  status: LiveStatus;
  principal: string | null;
  perPayment: string | null;
  windowAmount: string | null;
  windowLabel: string;
  expiresAt: string | null;
  /** The signed scope's CAIP-2 allow-list (#1037); empty when the mandate names no network. */
  allowedNetworks: string[];
  verdictForSeller: string | null;
  /** Per-attempt rows for the rolling window; empty when `chargesNote` is set. */
  charges: LivePassCharge[];
  /** `no charges recorded`, or the migration reason when charges cannot be computed. */
  chargesNote: string | null;
}

export interface LivePassesResult {
  passes: LivePass[];
  /** When the API answered, ISO. Present even when `error` is set — the failure has a time too. */
  fetchedAt: string;
  /** A named failure, in the words the page will show. `null` when every fetch answered. */
  error: string | null;
}

const API_BASE = configuredApiBase();
const SERIALS = ((brand as { demoSerials?: string[] }).demoSerials ?? []).filter(Boolean);

/** Seconds, because a dashboard may be open all day and a mandate's state can change under it. */
const REVALIDATE = 30;

function windowLabel(seconds: number): string {
  if (seconds % 86400 === 0) return `per ${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `per ${seconds / 3600}h`;
  return `per ${seconds}s`;
}

async function one(serial: string): Promise<LivePass | { serial: string; error: string }> {
  try {
    const res = await fetch(mandateJsonUrl(serial, API_BASE), {
      next: { revalidate: REVALIDATE },
      headers: { accept: "application/json" },
    });
    if (!res.ok) return { serial, error: `the API answered ${res.status}` };
    const body = (await res.json()) as {
      status?: LiveStatus;
      principal?: { display?: string } | null;
      scope?: {
        per_payment?: string;
        window_amount?: string;
        window_seconds?: number;
        expires_at?: string;
        allowed_networks?: unknown;
      } | null;
      verdict_for_seller?: string | null;
      charges?: Array<{
        at?: unknown;
        amount?: unknown;
        request_id?: unknown;
        tx_hash?: unknown;
        outcome?: unknown;
        rule?: unknown;
      }>;
      charges_note?: unknown;
    };
    const charges: LivePassCharge[] = [];
    for (const row of Array.isArray(body.charges) ? body.charges : []) {
      if (typeof row?.at !== "string" || (row.outcome !== "allowed" && row.outcome !== "refused")) continue;
      charges.push({
        at: row.at,
        amount: typeof row.amount === "string" ? row.amount : null,
        requestId: typeof row.request_id === "string" ? row.request_id : null,
        txHash: typeof row.tx_hash === "string" ? row.tx_hash : null,
        outcome: row.outcome,
        rule: typeof row.rule === "string" ? row.rule : null,
      });
    }
    return {
      serial,
      status: body.status ?? "unknown",
      principal: body.principal?.display ?? null,
      perPayment: body.scope?.per_payment ?? null,
      windowAmount: body.scope?.window_amount ?? null,
      windowLabel: body.scope?.window_seconds ? windowLabel(body.scope.window_seconds) : "",
      expiresAt: body.scope?.expires_at ?? null,
      allowedNetworks: Array.isArray(body.scope?.allowed_networks)
        ? body.scope.allowed_networks.filter(
            (network): network is string => typeof network === "string" && network.trim() !== "",
          )
        : [],
      verdictForSeller: body.verdict_for_seller ?? null,
      charges,
      chargesNote: typeof body.charges_note === "string" ? body.charges_note : null,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : "unknown error";
    return { serial, error: `could not reach the API (${reason})` };
  }
}

export async function getLivePasses(): Promise<LivePassesResult> {
  const fetchedAt = new Date().toISOString();
  if (SERIALS.length === 0) {
    return { passes: [], fetchedAt, error: "no serials are configured for this dashboard (brand.json → demoSerials)" };
  }
  const results = await Promise.all(SERIALS.map(one));
  const failures = results.filter((r): r is { serial: string; error: string } => "error" in r);
  if (failures.length > 0) {
    return {
      passes: [],
      fetchedAt,
      error: `${failures.length} of ${results.length} could not be read — ${failures.map((f) => `${f.serial}: ${f.error}`).join("; ")}`,
    };
  }
  return { passes: results as LivePass[], fetchedAt, error: null };
}
