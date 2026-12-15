import { NextResponse } from "next/server";

import { buildHostedChallenge, hostedFacilitatorUrl, verifyAndSettleHostedPayment } from "@/lib/hosted-challenge";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { CASHU_UNIT, issueCashuPromises, type CashuBlindedMessage } from "@/lib/private-rail/cashu";
import { getPrivateRailStore } from "@/lib/private-rail/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = {
  "cache-control": "no-store",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
  vary: "PAYMENT-SIGNATURE",
} as const;

const MAX_ISSUE_BYTES = 65_536;

/**
 * `POST /api/private-ecash/issue?slug=<slug>` — buy Cashu ecash proofs with one x402 USDC payment.
 *
 * The JSON body is `{ "outputs": BlindedMessage[] }` in legacy NUT-00 shape (`amount`, `id`, `B_`). The route verifies
 * and settles the deposit, returns `{ promises: BlindSignature[] }`, and writes only the deposit row — the blinded
 * messages and proofs are not stored beside it, so redemption cannot be joined to the deposit.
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
        detail: "this endpoint was minted with the USDC exact rail only; re-mint it with the private rail to issue ecash",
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
        private_rail: "cashu",
        slug: endpoint.slug,
        unit: CASHU_UNIT,
        keys_url: `${url.origin}/api/private-ecash/keys`,
        keyset_id: challenge.privateRails?.cashu?.keyset_id ?? null,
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
          "this deployment has no FACILITATOR_URL, so the USDC deposit for ecash cannot be verified or settled; no proofs are issued",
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

  const text = await request.text();
  if (text.length > MAX_ISSUE_BYTES) {
    return NextResponse.json(
      { ok: false, error: "invalid_outputs", detail: `the body exceeds ${MAX_ISSUE_BYTES} bytes` },
      { status: 413, headers: NO_STORE },
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_json", detail: "the body is not JSON" },
      { status: 400, headers: NO_STORE },
    );
  }
  const outputs = (body as { outputs?: unknown } | null)?.outputs;
  const issued = await issueCashuPromises({
    outputs: Array.isArray(outputs) ? (outputs as CashuBlindedMessage[]) : [],
    store: getPrivateRailStore(),
    verifyDeposit: async () => ({ ok: true, transaction: payment.transaction, payer: payment.payer }),
    endpointSlug: endpoint.slug,
    amountMicroUsd: endpoint.price_micro_usd,
  });
  if (!issued.ok) {
    const status = issued.reason === "invalid_outputs" ? 400 : issued.reason === "deposit_refused" ? 402 : 503;
    return NextResponse.json({ ok: false, error: issued.reason, detail: issued.detail }, { status, headers: NO_STORE });
  }
  return NextResponse.json(
    { ok: true, promises: issued.promises, keyset_id: challenge.privateRails?.cashu?.keyset_id ?? null, unit: CASHU_UNIT },
    { status: 201, headers: { ...NO_STORE, "x-private-rail": "cashu" } },
  );
}
