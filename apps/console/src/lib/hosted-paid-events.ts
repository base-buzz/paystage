import "server-only";

import { HOSTED_NETWORK, type HostedEndpoint } from "@/lib/hosted-endpoints";
import { normalizeSource } from "@/lib/provenance";
import { hostedToolForSlug } from "@/lib/prospect-conversion-model";
import { insertRow } from "@/lib/supabase";

/**
 * The paid-call event a hosted endpoint writes after settlement (#1244).
 *
 * The event carries the endpoint's slug in the `tool` namespace `hosted:<slug>`, so the Prospects tab (and any
 * later conversion read) can join a call back to the mint that created the endpoint without a schema change.
 * The payer address is written lower-cased; the conversion count decides "external" by comparing that address
 * against the project's own wallet list, never by trusting `source`.
 *
 * Fire-and-forget from the payment path's point of view: a telemetry failure is reported as `false` and the
 * caller must never fail a paid response because the event could not be written.
 */
export interface HostedPaidEventInput {
  endpoint: Pick<HostedEndpoint, "slug" | "price_micro_usd" | "pay_to" | "network">;
  transaction: string;
  payer: string | null;
  sourceHeader: string | null | undefined;
  requestId: string | null | undefined;
  latencyMs?: number | null;
}

export function buildHostedPaidEvent(input: HostedPaidEventInput): Record<string, unknown> {
  const payer = (input.payer ?? "").trim();
  return {
    source: normalizeSource(input.sourceHeader),
    tool: hostedToolForSlug(input.endpoint.slug),
    decision: "settled",
    reason_codes: [],
    network: input.endpoint.network || HOSTED_NETWORK,
    latency_ms: typeof input.latencyMs === "number" && Number.isFinite(input.latencyMs) ? input.latencyMs : null,
    amount_usdc: input.endpoint.price_micro_usd / 1_000_000,
    pay_to: input.endpoint.pay_to.trim().toLowerCase(),
    tx_hash: input.transaction,
    payer: payer ? payer.toLowerCase() : null,
    request_id: input.requestId ?? null,
    caller_provenance: "unknown",
  };
}

export async function recordHostedPaidCall(input: HostedPaidEventInput): Promise<boolean> {
  try {
    const saved = await insertRow("events", buildHostedPaidEvent(input));
    return saved.ok;
  } catch {
    return false;
  }
}
