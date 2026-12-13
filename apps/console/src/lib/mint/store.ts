/**
 * Persisting a mint.
 *
 * One mint writes two rows through the existing PostgREST helper: a `mint_requests` row (the thing the receipt page
 * reads, and the seller's record) and a `hosted_endpoints` row (the thing `/api/hosted/<slug>` reads when it builds a
 * 402). The endpoint row is what makes the receipt provable: the URL a receipt names answers a real challenge because
 * a separate table says so, not because the receipt page says so.
 *
 * The first challenge is captured here, immediately after registration, and stored with its timestamp. The receipt
 * page still makes its own live call — a stored challenge is evidence of what happened, not proof the endpoint
 * answers now.
 */
import { randomUUID } from "node:crypto";
import "server-only";

import { HOSTED_NETWORK, type HostedEndpoint } from "@/lib/hosted-endpoints";
import { isSupabaseConfigured, insertRow, selectRowsStrict, upsertRow } from "@/lib/supabase";

import { parseChallenge } from "./challenge";
import { mintPayTo } from "./config";
import type { InspectResult } from "./inspect";
import type { MintPrice } from "./pricing";
import type { MintRequestRow } from "./receipt";

export interface CreateMintInput {
  inspect: InspectResult;
  price: MintPrice;
  origin: string;
  fetchImpl: typeof fetch;
}

export type CreateMintResult =
  | { ok: true; row: MintRequestRow }
  | { ok: false; reason: "not_configured" | "write_failed" | "bad_config"; detail: string };

/** `mint-` + the first eight hex characters of a UUID: 13 characters, inside the hosted slug rule. */
function slugFor(id: string): string {
  return `mint-${id.replace(/-/g, "").slice(0, 8)}`;
}

/**
 * Register the 402 endpoint, then persist the request. If registration fails nothing is written: a mint row whose
 * endpoint URL 404s would be a receipt page that cannot ever print a receipt, which is worse than an honest error.
 */
export async function createMint(input: CreateMintInput): Promise<CreateMintResult> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      reason: "not_configured",
      detail:
        "the mint store is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
    };
  }

  let payTo: string;
  try {
    payTo = mintPayTo();
  } catch (error) {
    return { ok: false, reason: "bad_config", detail: error instanceof Error ? error.message : "invalid payTo config" };
  }

  const id = randomUUID();
  const slug = slugFor(id);
  const endpointPath = `/api/hosted/${slug}`;
  const endpointUrl = new URL(endpointPath, input.origin).href;
  const listingUrl = new URL(`/operators#endpoint-${slug}`, input.origin).href;

  const endpoint = await upsertRow<HostedEndpoint>(
    "hosted_endpoints",
    {
      slug,
      // The source is what the paid handler fetches. `fetch:` already refuses non-https and obvious private hosts;
      // `inspectSource` has already resolved this exact URL and refused private answers.
      handler: `fetch:${input.inspect.finalUrl}`,
      price_micro_usd: input.price.priceMicroUsd,
      pay_to: payTo,
      network: HOSTED_NETWORK,
    },
    "slug",
  );
  if (!endpoint) {
    return {
      ok: false,
      reason: "write_failed",
      detail: "the hosted-endpoint registry rejected the row",
    };
  }

  /**
   * The first challenge. A failure here is recorded as an absence (`null`), not as a fake 402: the receipt page will
   * make its own call and say "no challenge" if the endpoint does not answer one.
   */
  let firstStatus: number | null = null;
  let firstHeader: string | null = null;
  let firstAt: string | null = null;
  try {
    const response = await input.fetchImpl(endpointUrl, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
      headers: { accept: "application/json, */*" },
    });
    const challenge = parseChallenge(response.status, response.headers, "", new Date().toISOString());
    if (challenge.challenged) {
      firstStatus = challenge.status;
      firstHeader = challenge.header;
      firstAt = challenge.capturedAt;
    }
  } catch {
    // Absence is the fact; the receipt page reports it.
  }

  const row: MintRequestRow = {
    id,
    created_at: new Date().toISOString(),
    source_url: input.inspect.requestedUrl,
    final_url: input.inspect.finalUrl,
    status_code: input.inspect.status,
    content_type: input.inspect.contentType,
    title: input.inspect.title,
    bytes: input.inspect.bytes,
    endpoint_slug: slug,
    endpoint_url: endpointUrl,
    listing_url: listingUrl,
    price_micro_usd: input.price.priceMicroUsd,
    price_basis: input.price.basis,
    pay_to: payTo,
    network: HOSTED_NETWORK,
    first_challenge_status: firstStatus,
    first_challenge_header: firstHeader,
    first_challenge_at: firstAt,
  };

  const inserted = await insertRow<MintRequestRow>("mint_requests", row as unknown as Record<string, unknown>);
  if (!inserted.ok) {
    return {
      ok: false,
      reason: "write_failed",
      detail: `the mint request was not saved (${inserted.reason})`,
    };
  }

  return { ok: true, row: inserted.row };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReadMintResult =
  | { ok: true; row: MintRequestRow }
  | { ok: false; reason: "not_found" | "not_configured" | "unreadable" };

export async function readMintRequest(id: string): Promise<ReadMintResult> {
  if (!UUID_RE.test(id)) return { ok: false, reason: "not_found" };
  const result = await selectRowsStrict<MintRequestRow>(
    "mint_requests",
    `id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
  );
  if (!result.ok) {
    return {
      ok: false,
      reason: result.reason === "not_configured" || result.reason === "no_service_key" ? "not_configured" : "unreadable",
    };
  }
  const row = result.rows[0];
  return row ? { ok: true, row } : { ok: false, reason: "not_found" };
}
