import { NextResponse } from "next/server";

import { HOSTED_BY_LABEL, HOSTED_NETWORK, paidDataHandoffLinks, type HostedEndpoint } from "@/lib/hosted-endpoints";
import {
  buildHostedChallenge,
  hostedFacilitatorUrl,
  verifyAndSettleHostedPayment,
  type HostedChallenge,
} from "@/lib/hosted-challenge";
import { runHostedHandler, readBodyLimited } from "@/lib/hosted-handlers";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { HOSTED_STATIC_PAYLOAD_PATH, staticPayloadFor } from "@/lib/hosted-static";
import { redeemCashuToken } from "@/lib/private-rail/cashu";
import { redeemPrivacyPassToken } from "@/lib/private-rail/privacy-pass";
import { getPrivateRailStore } from "@/lib/private-rail/store";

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
 * **Private rail (#1287).** A row minted with `payment_mode = 'private'` also advertises two unlinkable bearer
 * rails in the same 402: Privacy Pass (`WWW-Authenticate: PrivateToken`, RFC 9577/9578) and Cashu ecash
 * (`X-Cashu: cashuA…`). A valid token is verified locally against the issuer/mint key, its nullifier is recorded in
 * the separated spend store, and the handler is served with no chain call and no deposit/tx written beside the
 * redemption. A replayed token is refused. The seller still sees the caller's IP, time and call content.
 */
function challengeHeadersFor(challenge: HostedChallenge, endpointPrivate: boolean): Record<string, string> {
  return {
    ...NO_STORE,
    "payment-required": challenge.header,
    ...(challenge.wwwAuthenticate ? { "www-authenticate": challenge.wwwAuthenticate } : {}),
    ...(endpointPrivate ? { "x-private-rails": "privacy-pass,cashu" } : {}),
    "access-control-expose-headers": `PAYMENT-REQUIRED, PAYMENT-RESPONSE${endpointPrivate ? ", X-PAYMENT-RAIL" : ""}`,
    vary: endpointPrivate ? "PAYMENT-SIGNATURE, Authorization, X-Cashu" : "PAYMENT-SIGNATURE",
  };
}

async function handle(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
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
  if (endpoint.network !== HOSTED_NETWORK) {
    // This lane registers one network. A row that says otherwise was not written by this app, and pretending to
    // build a valid challenge for it would be inventing payment terms.
    return NextResponse.json(
      { ok: false, error: "unsupported_network", detail: `this lane serves ${HOSTED_NETWORK} only`, network: endpoint.network },
      { status: 503, headers: NO_STORE },
    );
  }

  const body = await readBodyLimited(request);
  if (!body.ok) {
    return NextResponse.json(
      { ok: false, error: "body_too_large", detail: "request bodies are limited to 65,536 characters" },
      { status: 413, headers: NO_STORE },
    );
  }

  const origin = new URL(request.url).origin;
  const challenge = await buildHostedChallenge(endpoint, `${origin}/api/hosted/${endpoint.slug}`);
  const endpointPrivate = endpoint.payment_mode === "private";
  const challengeHeaders = challengeHeadersFor(challenge, endpointPrivate);
  const privateFields = { ...(challenge.privateRails ? { private_rails: challenge.privateRails } : {}) };

  const authorization = request.headers.get("authorization");
  const xCashu = request.headers.get("x-cashu");
  const wantsPrivacyPass = Boolean(authorization && /^PrivateToken\b/i.test(authorization.trim()));
  const wantsCashu = Boolean(xCashu && xCashu.trim());

  if (endpointPrivate && (wantsPrivacyPass || wantsCashu)) {
    if (wantsPrivacyPass && wantsCashu) {
      return NextResponse.json(
        {
          ...challenge.paymentRequired,
          ...privateFields,
          error: "ambiguous_private_token",
          detail: "send one private rail credential per call: either Authorization: PrivateToken or X-Cashu",
          hosted_by: HOSTED_BY_LABEL,
          handler: endpoint.handler,
        },
        { status: 402, headers: challengeHeaders },
      );
    }

    const store = getPrivateRailStore();
    const result = wantsCashu
      ? await redeemCashuToken(xCashu!.trim(), {
          store,
          endpointSlug: endpoint.slug,
          priceMicroUsd: endpoint.price_micro_usd,
        })
      : await redeemPrivacyPassToken(authorization, {
          store,
          endpointSlug: endpoint.slug,
          priceMicroUsd: endpoint.price_micro_usd,
        });

    if (!result.ok) {
      return NextResponse.json(
        {
          ...challenge.paymentRequired,
          ...privateFields,
          error: "private_token_refused",
          reason: result.reason,
          detail: result.detail,
          hosted_by: HOSTED_BY_LABEL,
          handler: endpoint.handler,
        },
        { status: 402, headers: challengeHeaders },
      );
    }

    return serveAnswer(endpoint, request, body, {
      ...NO_STORE,
      "x-payment-rail": result.rail,
      "access-control-expose-headers": "X-PAYMENT-RAIL",
    });
  }

  const paymentSignature = request.headers.get("payment-signature");
  if (!paymentSignature) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        ...privateFields,
        hosted_by: HOSTED_BY_LABEL,
        handler: endpoint.handler,
        price_micro_usd: endpoint.price_micro_usd,
        payment_mode: endpoint.payment_mode ?? "exact",
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  if (!hostedFacilitatorUrl()) {
    return NextResponse.json(
      {
        ...challenge.paymentRequired,
        ...privateFields,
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
        ...privateFields,
        error: "payment_not_verified",
        detail: payment.reason,
        hosted_by: HOSTED_BY_LABEL,
        handler: endpoint.handler,
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  return serveAnswer(endpoint, request, body, {
    ...NO_STORE,
    "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
    "payment-response": payment.responseHeader,
    "x-payment-transaction": payment.transaction,
    "x-payment-rail": "usdc-exact",
  });
}

/**
 * The paid answer for every rail (USDC `exact`, Privacy Pass, Cashu). A `json` handler's answer is a committed
 * static asset (`lib/hosted-static.ts`), so it is served from those exact bytes after payment rather than
 * re-assembled. The paid-data handoff links are a header on both paid branches, never on the 402 challenge.
 */
async function serveAnswer(
  endpoint: HostedEndpoint,
  request: Request,
  body: { ok: true; body: string } | { ok: false; status: number },
  headers: Record<string, string>,
): Promise<Response> {
  const staticPayload = staticPayloadFor(endpoint.handler);
  if (staticPayload) {
    return NextResponse.json(
      { hosted_by: HOSTED_BY_LABEL, ...staticPayload },
      {
        status: 200,
        headers: {
          ...headers,
          ...HANDOFF_HEADERS,
          // The answer is a fixed document, so the paid copy can be cached without holding a payment response.
          "cache-control": "public, max-age=60",
          "x-hosted-by": HOSTED_BY_LABEL,
          "x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH,
        },
      },
    );
  }
  const answer = await runHostedHandler(endpoint.handler, request, body.ok ? body.body : "");
  const payload =
    answer.body !== null && typeof answer.body === "object" && !Array.isArray(answer.body)
      ? { hosted_by: HOSTED_BY_LABEL, ...(answer.body as Record<string, unknown>) }
      : { hosted_by: HOSTED_BY_LABEL, result: answer.body };
  return NextResponse.json(payload, {
    status: answer.status,
    headers: { ...headers, ...HANDOFF_HEADERS, "x-hosted-by": HOSTED_BY_LABEL },
  });
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}
