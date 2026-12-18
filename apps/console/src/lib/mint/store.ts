/**
 * Persisting a mint.
 *
 * One mint writes two rows through the existing PostgREST helper: a `mint_requests` row (the thing the receipt page
 * reads, and the seller's record) and a `hosted_endpoints` row (the thing `/api/hosted/<slug>` reads when it builds a
 * 402). The endpoint row is what makes the receipt provable: the URL a receipt names answers a real challenge because
 * a separate table says so, not because the receipt page says so.
 *
 * The first challenge is built here, immediately after registration, from the row that was just written, and stored
 * with its timestamp. It is built, not fetched: a Worker cannot call its own public hostname (Cloudflare answers 522
 * for a same-worker subrequest), and a mint that stored `null` because of that would make every receipt say "no
 * challenge was captured". The receipt page rebuilds the same challenge at read time and gives the reader the curl
 * that crosses the wire, so the stored capture is evidence of the mint, not a substitute for the live check.
 */
import { randomUUID } from "node:crypto";
import "server-only";

import { buildHostedChallenge } from "@/lib/hosted-challenge";
import {
  HOSTED_NETWORK,
  SOURCE_PROVENANCE_LABEL,
  type HostedEndpoint,
  type HostedPaymentMode,
} from "@/lib/hosted-endpoints";
import { isSupabaseConfigured, insertRow, selectRowsStrict, upsertRow } from "@/lib/supabase";

import { parseChallenge } from "./challenge";
import { resolveMintPayTo } from "./config";
import { recordHostedEndpointOutcome } from "./hosted-health";
import type { InspectResult } from "./inspect";
import type { MintPrice } from "./pricing";
import type { MintRequestRow } from "./receipt";

export interface MintAcceptance {
  wallet: string;
  termsHash: string;
  termsVersion: string;
}

export interface CreateMintInput {
  inspect: InspectResult;
  price: MintPrice;
  origin: string;
  /** The rail the seller selected at mint (#1287); absent keeps `exact`. */
  paymentMode?: HostedPaymentMode;
  /** Validated by `checkMintAcceptance` in the route; recorded verbatim on the mint row (#1258). */
  acceptance: MintAcceptance;
  /** Raw seller-supplied `pay_to` from the request; absent or blank keeps the deployment default. */
  payTo?: unknown;
}

export type CreateMintResult =
  | { ok: true; row: MintRequestRow }
  | {
      ok: false;
      reason: "not_configured" | "write_failed" | "bad_config" | "invalid_pay_to" | "unsupported_pay_to_chain";
      detail: string;
    };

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

  const resolvedPayTo = resolveMintPayTo(input.payTo);
  if (!resolvedPayTo.ok) {
    return { ok: false, reason: resolvedPayTo.reason, detail: resolvedPayTo.detail };
  }
  const payTo = resolvedPayTo.payTo;
  const payToSource = resolvedPayTo.source;

  const id = randomUUID();
  const slug = slugFor(id);
  const endpointPath = `/api/hosted/${slug}`;
  const endpointUrl = new URL(endpointPath, input.origin).href;
  const listingUrl = new URL(`/operators#endpoint-${slug}`, input.origin).href;
  const acceptedAt = new Date().toISOString();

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
      // The buyer-visible provenance (#1258): the URL the seller gave us, labelled as a declaration not a check.
      source_url: input.inspect.requestedUrl,
      source_provenance: SOURCE_PROVENANCE_LABEL,
      data_kind: input.price.kind,
      price_basis: input.price.basis,
      payment_mode: input.paymentMode ?? "exact",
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
   * The first challenge, built from the row that was just registered. A failure here is recorded as an absence
   * (`null`), not as a fake 402: the receipt page will rebuild the challenge and say "no challenge" if it cannot.
   * The build path is the endpoint's own code (`buildHostedChallenge`), not a JSON literal, so the stored header is
   * the same bytes the route would send for this row.
   */
  let firstStatus: number | null = null;
  let firstHeader: string | null = null;
  let firstAt: string | null = null;
  try {
    const built = await buildHostedChallenge(endpoint, endpointUrl);
    const capturedAt = new Date().toISOString();
    const challenge = parseChallenge(
      402,
      new Headers({
        "payment-required": built.header,
        ...(built.wwwAuthenticate ? { "www-authenticate": built.wwwAuthenticate } : {}),
      }),
      JSON.stringify({ ...built.paymentRequired, ...(built.privateRails ? { private_rails: built.privateRails } : {}) }),
      capturedAt,
    );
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
    created_at: acceptedAt,
    source_url: input.inspect.requestedUrl,
    final_url: input.inspect.finalUrl,
    status_code: input.inspect.status,
    content_type: input.inspect.contentType,
    title: input.inspect.title,
    bytes: input.inspect.bytes,
    wallet_address: input.acceptance.wallet,
    terms_hash: input.acceptance.termsHash,
    terms_version: input.acceptance.termsVersion,
    terms_accepted_at: acceptedAt,
    endpoint_slug: slug,
    endpoint_url: endpointUrl,
    listing_url: listingUrl,
    price_micro_usd: input.price.priceMicroUsd,
    price_basis: input.price.basis,
    data_kind: input.price.kind,
    payment_mode: input.paymentMode ?? "exact",
    pay_to: payTo,
    pay_to_source: payToSource,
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

  // Seed the endpoint's uptime with the mint's own first challenge observation. Best effort, like every health write.
  if (firstStatus === 402 && firstAt) {
    await recordHostedEndpointOutcome(slug, true, 402, firstAt);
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
