import { NextResponse } from "next/server";

import { HOSTED_BY_LABEL, HOSTED_NETWORK, declaredSource, paidDataHandoffLinks } from "@/lib/hosted-endpoints";
import { buildHostedChallenge, hostedFacilitatorUrl, verifyAndSettleHostedPayment } from "@/lib/hosted-challenge";
import { runHostedHandler, readBodyLimited } from "@/lib/hosted-handlers";
import { recordHostedPaidCall } from "@/lib/hosted-paid-events";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { HOSTED_STATIC_PAYLOAD_PATH, staticPayloadFor } from "@/lib/hosted-static";
import { channelLabel, isActiveTakedown, publicSuspension } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;
const HANDOFF_HEADERS = paidDataHandoffLinks();

/**
 * `/api/hosted/<slug>` — the paid endpoint.
 *
 * Unpaid: a real x402 v2 402 with a `PAYMENT-REQUIRED` header built from the registered row (price, network, payTo).
 * Paid: the handler's answer, after the facilitator has verified **and settled** the payment. A `PAYMENT-SIGNATURE`
 * header alone is not payment — if the deployment has no `FACILITATOR_URL`, the route says verification is not
 * configured and serves no answer.
 *
 * The listing label travels on the response too (`x-hosted-by` and `hosted_by` in the body): a caller that found this
 * URL directly, without the page, still learns who the counterparty is.
 */
async function handle(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const startedAt = Date.now();
  const { slug } = await context.params;
  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    const message =
      lookup.reason === "not_configured"
        ? "the hosted-endpoint registry is not configured on this deployment"
        : "the hosted-endpoint registry could not be read";
    return NextResponse.json(
      { ok: false, error: lookup.reason, detail: message },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!lookup.endpoint) {
    return NextResponse.json(
      { ok: false, error: "unknown_slug", detail: `no hosted endpoint is registered as ${slug}`, slug },
      { status: 404, headers: NO_STORE },
    );
  }

  const endpoint = lookup.endpoint;

  /**
   * #1243: a live takedown row suspends *this* endpoint only. It is checked before the network, body and payment
   * branches so a PAYMENT-SIGNATURE header cannot buy an answer from a suspended endpoint. Another slug reads its own
   * row (or none) and is unaffected.
   */
  const takedown = await activeTakedownFor(endpoint.slug);
  if (!takedown.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "takedown_state_unavailable",
        detail: "the takedown register could not be read, so this endpoint cannot answer until its status is known",
      },
      { status: 503, headers: NO_STORE },
    );
  }
  if (takedown.takedown && isActiveTakedown(takedown.takedown)) {
    const notice = publicSuspension(takedown.takedown);
    return NextResponse.json(
      {
        ok: false,
        error: "endpoint_suspended",
        slug: endpoint.slug,
        notice_id: notice.recordId,
        suspended_at: notice.actedAt,
        requested_by: notice.requestedBy,
        request_channel: notice.requestChannel,
        request_channel_label: channelLabel(notice.requestChannel),
        received_at: notice.receivedAt,
        deadline_at: notice.deadlineAt,
        reason: notice.reason,
        removed: notice.removed,
        seller_notice: notice.sellerNotice,
        seller_notified_at: notice.sellerNotifiedAt,
        seller_notified_via: notice.sellerNotifiedVia,
        detail: `this endpoint is suspended (record ${notice.recordId}); the rest of the service is unaffected`,
      },
      {
        status: 451,
        headers: {
          ...NO_STORE,
          "x-robots-tag": "noindex, nofollow",
          "x-takedown-id": notice.recordId,
        },
      },
    );
  }

  if (endpoint.network !== HOSTED_NETWORK) {
    // This lane registers one network. A row that says otherwise was not written by this app, and pretending to
    // build a valid challenge for it would be inventing payment terms.
    return NextResponse.json(
      { ok: false, error: "unsupported_network", detail: `this lane serves ${HOSTED_NETWORK} only`, network: endpoint.network },
      { status: 503, headers: NO_STORE },
    );
  }

  const source = declaredSource(endpoint);
  const provenance =
    source.kind === "declared"
      ? { source: source.label, source_url: source.url }
      : { source: source.label, source_url: null };

  const body = await readBodyLimited(request);
  if (!body.ok) {
    return NextResponse.json(
      { ok: false, error: "body_too_large", detail: "request bodies are limited to 65,536 characters" },
      { status: 413, headers: NO_STORE },
    );
  }

  const origin = new URL(request.url).origin;
  const challenge = await buildHostedChallenge(endpoint, `${origin}/api/hosted/${endpoint.slug}`);
  const challengeHeaders = {
    ...NO_STORE,
    "payment-required": challenge.header,
    "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
    vary: "PAYMENT-SIGNATURE",
  };

  const paymentSignature = request.headers.get("payment-signature");
  if (!paymentSignature) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        hosted_by: HOSTED_BY_LABEL,
        ...provenance,
        handler: endpoint.handler,
        price_micro_usd: endpoint.price_micro_usd,
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  if (!hostedFacilitatorUrl()) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        error: "payment_verification_not_configured",
        detail:
          "this deployment can serve the 402 challenge and the handler, but has no facilitator to verify or settle a payment, so no answer is served. FACILITATOR_URL must be set for paid calls.",
        hosted_by: HOSTED_BY_LABEL,
        handler: endpoint.handler,
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  const payment = await verifyAndSettleHostedPayment(paymentSignature, challenge.paymentRequired.accepts);
  if (!payment.ok) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        error: "payment_not_verified",
        detail: payment.reason,
        hosted_by: HOSTED_BY_LABEL,
        handler: endpoint.handler,
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  /**
   * The payment has settled, so this is a paid call. Record it under `hosted:<slug>` before answering; the
   * conversion count joins on that namespace and filters on the payer address. A logging failure must never
   * fail an answer we already took money for, so the result is ignored here.
   */
  await recordHostedPaidCall({
    endpoint,
    transaction: payment.transaction,
    payer: payment.payer,
    sourceHeader: request.headers.get("x-paystage-source"),
    requestId: request.headers.get("x-paystage-request-id"),
    latencyMs: Date.now() - startedAt,
  });

  /**
   * A `json` handler's answer is a committed static asset (`lib/hosted-static.ts`), so it is served from those exact
   * bytes after settlement rather than re-assembled. The 402 challenge still travels in the `PAYMENT-REQUIRED` header
   * on the unpaid response above; the asset is only handed out here, after the facilitator has settled.
   */
  const staticPayload = staticPayloadFor(endpoint.handler);
  if (staticPayload) {
    return NextResponse.json(
      { hosted_by: HOSTED_BY_LABEL, ...staticPayload },
      {
        status: 200,
        headers: {
          ...challengeHeaders,
          ...HANDOFF_HEADERS,
          // The answer is a fixed document, so the paid copy can be cached without holding a payment response.
          "cache-control": "public, max-age=60",
          "payment-response": payment.responseHeader,
          "x-hosted-by": HOSTED_BY_LABEL,
          "x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH,
          "x-payment-transaction": payment.transaction,
        },
      },
    );
  }

  const answer = await runHostedHandler(endpoint.handler, request, body.body);
  const payload =
    answer.body !== null && typeof answer.body === "object" && !Array.isArray(answer.body)
      ? { hosted_by: HOSTED_BY_LABEL, ...provenance, ...(answer.body as Record<string, unknown>) }
      : { hosted_by: HOSTED_BY_LABEL, ...provenance, result: answer.body };

  return NextResponse.json(
    payload,
    {
      status: answer.status,
      headers: {
        ...NO_STORE,
        ...HANDOFF_HEADERS,
        "payment-response": payment.responseHeader,
        "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
        "x-hosted-by": HOSTED_BY_LABEL,
        "x-payment-transaction": payment.transaction,
      },
    },
  );
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}
