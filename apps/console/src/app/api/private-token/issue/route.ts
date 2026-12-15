import { NextResponse } from "next/server";

import { buildHostedChallenge, hostedFacilitatorUrl, verifyAndSettleHostedPayment } from "@/lib/hosted-challenge";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { getPrivateRailStore } from "@/lib/private-rail/store";
import { issuePrivacyPassToken } from "@/lib/private-rail/privacy-pass";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = {
  "cache-control": "no-store",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
  vary: "PAYMENT-SIGNATURE",
} as const;

const MAX_TOKEN_REQUEST_BYTES = 4_096;

/**
 * `POST /api/private-token/issue?slug=<slug>` — buy one Privacy Pass blind token with an x402 USDC payment.
 *
 * The request body is an RFC 9578 `application/private-token-request`. Without `PAYMENT-SIGNATURE` the route answers
 * with the same x402 402 such an endpoint advertises; with a verified+settled payment it signs the blinded message
 * and returns `application/private-token-response`. It writes the deposit row (tx/payer/amount) and nothing linking
 * that row to the token: the blind signature makes the token unlinkable to this request.
 */
export async function POST(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const slug = url.searchParams.get("slug")?.trim().toLowerCase() ?? "";
  if (!slug) {
    return NextResponse.json(
      { ok: false, error: "missing_slug", detail: "pass ?slug=<hosted endpoint slug>" },
      { status: 400, headers: NO_STORE },
    );
  }
  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    return NextResponse.json(
      { ok: false, error: "registry_unavailable", detail: "the hosted-endpoint registry could not be read" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!lookup.endpoint) {
    return NextResponse.json(
      { ok: false, error: "unknown_slug", detail: `no hosted endpoint is registered as ${slug}` },
      { status: 404, headers: NO_STORE },
    );
  }
  const endpoint = lookup.endpoint;
  if (endpoint.payment_mode !== "private") {
    return NextResponse.json(
      {
        ok: false,
        error: "private_rail_not_enabled",
        detail: "this endpoint was minted with the USDC exact rail only; re-mint it with the private rail to issue tokens",
      },
      { status: 409, headers: NO_STORE },
    );
  }

  const resourceUrl = `${url.origin}/api/hosted/${endpoint.slug}`;
  const challenge = await buildHostedChallenge(endpoint, resourceUrl);
  const headers = {
    ...NO_STORE,
    "payment-required": challenge.header,
    ...(challenge.wwwAuthenticate ? { "www-authenticate": challenge.wwwAuthenticate } : {}),
  } as Record<string, string>;

  const signature = request.headers.get("payment-signature");
  if (!signature) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        ok: false,
        error: "payment_required",
        private_rail: "privacy-pass",
        slug: endpoint.slug,
        token_request_content_type: "application/private-token-request",
        token_response_content_type: "application/private-token-response",
        issuer_directory: `${url.origin}/.well-known/private-token-issuer-directory`,
      },
      { status: 402, headers },
    );
  }

  if (!hostedFacilitatorUrl()) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        ok: false,
        error: "payment_verification_not_configured",
        detail:
          "this deployment has no FACILITATOR_URL, so the USDC deposit for a token cannot be verified or settled; no token is issued",
      },
      { status: 402, headers },
    );
  }

  const payment = await verifyAndSettleHostedPayment(signature, challenge.paymentRequired.accepts);
  if (!payment.ok) {
    return NextResponse.json(
      { ...challenge.paymentRequired, ok: false, error: "payment_not_verified", detail: payment.reason },
      { status: 402, headers },
    );
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return NextResponse.json(
      { ok: false, error: "invalid_token_request", detail: "the request body is empty" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (bytes.byteLength > MAX_TOKEN_REQUEST_BYTES) {
    return NextResponse.json(
      { ok: false, error: "invalid_token_request", detail: `the token request exceeds ${MAX_TOKEN_REQUEST_BYTES} bytes` },
      { status: 413, headers: NO_STORE },
    );
  }

  const issued = await issuePrivacyPassToken({
    requestBytes: bytes,
    store: getPrivateRailStore(),
    verifyDeposit: async () => ({ ok: true, transaction: payment.transaction, payer: payment.payer }),
    endpointSlug: endpoint.slug,
    amountMicroUsd: endpoint.price_micro_usd,
  });
  if (!issued.ok) {
    const status = issued.reason === "invalid_token_request" ? 400 : issued.reason === "deposit_refused" ? 402 : 503;
    return NextResponse.json(
      { ok: false, error: issued.reason, detail: issued.detail },
      { status, headers: NO_STORE },
    );
  }
  return new Response(Buffer.from(issued.responseBytes), {
    status: 200,
    headers: {
      "content-type": "application/private-token-response",
      "cache-control": "no-store",
      "x-private-rail": "privacy-pass",
    },
  });
}
