import { NextResponse } from "next/server";

import {
  HOSTED_BY_LABEL,
  HOSTED_NETWORK,
  declaredSource,
  paidDataHandoffLinks,
  type HostedEndpoint,
} from "@/lib/hosted-endpoints";
import {
  buildHostedChallenge,
  hostedFacilitatorUrl,
  verifyAndSettleHostedPayment,
  type HostedChallenge,
} from "@/lib/hosted-challenge";
import { runHostedHandler, readBodyLimited } from "@/lib/hosted-handlers";
import { recordHostedPaidCall } from "@/lib/hosted-paid-events";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { HOSTED_STATIC_PAYLOAD_PATH, staticPayloadFor } from "@/lib/hosted-static";
import {
  MINT402_CHALLENGE_SCHEMA_ID,
  MINT402_ENVELOPE_SCHEMA_ID,
  MINT402_ERROR_SCHEMA_ID,
  buildHostedEnvelope,
  mint402ErrorBody,
} from "@/lib/mint/contract";
import { recordHostedEndpointOutcome } from "@/lib/mint/hosted-health";
import { channelLabel, isActiveTakedown, publicSuspension } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";
import { redeemCashuToken } from "@/lib/private-rail/cashu";
import { redeemPrivacyPassToken } from "@/lib/private-rail/privacy-pass";
import { getPrivateRailStore } from "@/lib/private-rail/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;
const HANDOFF_HEADERS = paidDataHandoffLinks();

type Challenge = Awaited<ReturnType<typeof buildHostedChallenge>>;

function errorResponse(
  code: string,
  detail: string,
  status: number,
  slug: string | null,
  origin: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return NextResponse.json(mint402ErrorBody(code, detail, status, { slug, origin }), {
    status,
    headers: { ...NO_STORE, "x-mint402-schema": MINT402_ERROR_SCHEMA_ID, ...extraHeaders },
  });
}

/**
 * The 402 body: x402 v2's own payload plus the contract pointers every minted endpoint carries. The handshake keys
 * are the same for every endpoint and for every 402 variant (unpaid, unconfigured facilitator, failed verification);
 * `error` and `detail` are null on a clean challenge. A private-rail endpoint additionally advertises its extra rails
 * (Privacy Pass and Cashu) here and in the headers.
 */
function challengeBody(
  endpoint: { slug: string; handler: string; price_micro_usd: number; payment_mode?: string | null },
  origin: string,
  challenge: Challenge,
  provenance: { source: string; source_url: string | null },
  error: { code: string; detail: string } | null = null,
  extra: Record<string, unknown> = {},
) {
  return {
    ...challenge.paymentRequired,
    error: error?.code ?? null,
    schema_id: MINT402_CHALLENGE_SCHEMA_ID,
    envelope_schema_id: MINT402_ENVELOPE_SCHEMA_ID,
    contract: new URL(`/api/hosted/${endpoint.slug}/contract`, origin).href,
    hosted_by: HOSTED_BY_LABEL,
    ...provenance,
    handler: endpoint.handler,
    price_micro_usd: endpoint.price_micro_usd,
    payment_mode: endpoint.payment_mode ?? "exact",
    ...(challenge.privateRails ? { private_rails: challenge.privateRails } : {}),
    detail: error?.detail ?? null,
    ...extra,
  };
}

function handlerErrorDetail(body: unknown): string {
  if (body !== null && typeof body === "object" && !Array.isArray(body)) {
    const error = (body as Record<string, unknown>).error;
    if (typeof error === "string" && error.trim()) return error;
  }
  return "the registered handler did not answer";
}

/**
 * `/api/hosted/<slug>` — the paid endpoint.
 *
 * Unpaid: a real x402 v2 402 with a `PAYMENT-REQUIRED` header built from the registered row (price, network, payTo),
 * plus the contract schema ids and the per-endpoint discovery URL.
 * Paid: the handler's answer, after the facilitator has verified **and settled** the payment, wrapped in the
 * normalised `mint402.envelope.v1` JSON envelope. A `PAYMENT-SIGNATURE` header alone is not payment — if the
 * deployment has no `FACILITATOR_URL`, the route says verification is not configured and serves no answer.
 *
 * **Private rail (#1287).** A row minted with `payment_mode = 'private'` also advertises two unlinkable bearer
 * rails in the same 402: Privacy Pass (`WWW-Authenticate: PrivateToken`, RFC 9577/9578) and Cashu ecash
 * (`X-Cashu: cashuA…`). A valid token is verified locally against the issuer/mint key, its nullifier is recorded in
 * the separated spend store, and the handler is served with no chain call and no deposit/tx written beside the
 * redemption. A replayed token is refused. The seller still sees the caller's IP, time and call content.
 *
 * Every error that is not a 402 challenge uses one body shape (`mint402.error.v1`), so an agent can parse a failure
 * without knowing which endpoint it called.
 */
function challengeHeadersFor(challenge: HostedChallenge, endpointPrivate: boolean): Record<string, string> {
  return {
    ...NO_STORE,
    "payment-required": challenge.header,
    ...(challenge.wwwAuthenticate ? { "www-authenticate": challenge.wwwAuthenticate } : {}),
    ...(endpointPrivate ? { "x-private-rails": "privacy-pass,cashu" } : {}),
    "access-control-expose-headers": `PAYMENT-REQUIRED, PAYMENT-RESPONSE${endpointPrivate ? ", X-PAYMENT-RAIL" : ""}`,
    vary: endpointPrivate ? "PAYMENT-SIGNATURE, Authorization, X-Cashu" : "PAYMENT-SIGNATURE",
    "x-mint402-schema": MINT402_CHALLENGE_SCHEMA_ID,
  };
}

async function handle(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const startedAt = Date.now();
  const { slug } = await context.params;
  const origin = new URL(request.url).origin;
  const lookup = await readHostedEndpoint(slug);
  if (!lookup.ok) {
    const message =
      lookup.reason === "not_configured"
        ? "the hosted-endpoint registry is not configured on this deployment"
        : "the hosted-endpoint registry could not be read";
    return errorResponse(
      lookup.reason === "not_configured" ? "registry_not_configured" : "registry_unreadable",
      message,
      503,
      slug,
      origin,
    );
  }
  if (!lookup.endpoint) {
    return errorResponse("unknown_slug", `no hosted endpoint is registered as ${slug}`, 404, slug, origin);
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
    return errorResponse(
      "unsupported_network",
      `this lane serves ${HOSTED_NETWORK} only`,
      503,
      endpoint.slug,
      origin,
    );
  }

  const source = declaredSource(endpoint);
  const provenance =
    source.kind === "declared"
      ? { source: source.label, source_url: source.url }
      : { source: source.label, source_url: null };

  const body = await readBodyLimited(request);
  if (!body.ok) {
    return errorResponse("body_too_large", "request bodies are limited to 65,536 characters", 413, endpoint.slug, origin);
  }

  const finalize = async (response: Response): Promise<Response> => {
    const status = response.status;
    const ok = status === 402 || status < 400;
    await recordHostedEndpointOutcome(endpoint.slug, ok, status);
    return response;
  };

  const challenge = await buildHostedChallenge(endpoint, `${origin}/api/hosted/${endpoint.slug}`);
  const endpointPrivate = endpoint.payment_mode === "private";
  const challengeHeaders = challengeHeadersFor(challenge, endpointPrivate);

  const authorization = request.headers.get("authorization");
  const xCashu = request.headers.get("x-cashu");
  const wantsPrivacyPass = Boolean(authorization && /^PrivateToken\b/i.test(authorization.trim()));
  const wantsCashu = Boolean(xCashu && xCashu.trim());

  /**
   * Private rails (#1287) are checked beside the USDC `exact` rail, and only for an endpoint minted with
   * `payment_mode = 'private'`. A private redemption writes a spend/nullifier row in the separated private-rail store
   * and never writes a deposit or transaction beside it; the paid call is not recorded with a payer or tx hash.
   */
  if (endpointPrivate && (wantsPrivacyPass || wantsCashu)) {
    if (wantsPrivacyPass && wantsCashu) {
      return finalize(
        NextResponse.json(
          challengeBody(
            endpoint,
            origin,
            challenge,
            provenance,
            {
              code: "ambiguous_private_token",
              detail: "send one private rail credential per call: either Authorization: PrivateToken or X-Cashu",
            },
          ),
          { status: 402, headers: challengeHeaders },
        ),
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
      return finalize(
        NextResponse.json(
          challengeBody(
            endpoint,
            origin,
            challenge,
            provenance,
            { code: "private_token_refused", detail: result.detail },
            { reason: result.reason },
          ),
          { status: 402, headers: challengeHeaders },
        ),
      );
    }

    return serveAnswer(
      endpoint,
      request,
      body,
      {
        ...NO_STORE,
        "x-payment-rail": result.rail,
        "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RAIL",
      },
      finalize,
    );
  }

  const paymentSignature = request.headers.get("payment-signature");
  if (!paymentSignature) {
    return finalize(NextResponse.json(challengeBody(endpoint, origin, challenge, provenance), { status: 402, headers: challengeHeaders }));
  }

  if (!hostedFacilitatorUrl()) {
    return finalize(
      NextResponse.json(
        challengeBody(endpoint, origin, challenge, provenance, {
          code: "payment_verification_not_configured",
          detail:
            "this deployment can serve the 402 challenge and the handler, but has no facilitator to verify or settle a payment, so no answer is served. FACILITATOR_URL must be set for paid calls.",
        }),
        { status: 402, headers: challengeHeaders },
      ),
    );
  }

  const payment = await verifyAndSettleHostedPayment(paymentSignature, challenge.paymentRequired.accepts);
  if (!payment.ok) {
    return finalize(
      NextResponse.json(
        challengeBody(endpoint, origin, challenge, provenance, { code: "payment_not_verified", detail: payment.reason }),
        { status: 402, headers: challengeHeaders },
      ),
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

  return serveAnswer(
    endpoint,
    request,
    body,
    {
      ...NO_STORE,
      "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
      "x-payment-rail": "usdc-exact",
    },
    finalize,
    { responseHeader: payment.responseHeader, transaction: payment.transaction },
  );
}

/**
 * The paid answer for every rail (USDC `exact`, Privacy Pass, Cashu), wrapped in the mint402 envelope. A `json`
 * handler's answer is a committed static asset (`lib/hosted-static.ts`), so it is served from those exact bytes
 * after payment rather than re-assembled. The paid-data handoff links are a header on both paid branches, never on
 * the 402 challenge; the payment headers are present only for the on-chain exact rail.
 */
async function serveAnswer(
  endpoint: HostedEndpoint,
  request: Request,
  body: { ok: true; body: string } | { ok: false; status: number },
  headers: Record<string, string>,
  finalize: (response: Response) => Promise<Response>,
  payment?: { responseHeader: string; transaction: string },
): Promise<Response> {
  const origin = new URL(request.url).origin;
  const endpointUrl = `${origin}/api/hosted/${endpoint.slug}`;
  const paymentHeaders: Record<string, string> = payment
    ? { "payment-response": payment.responseHeader, "x-payment-transaction": payment.transaction }
    : {};

  const staticPayload = staticPayloadFor(endpoint.handler);
  if (staticPayload) {
    const envelope = buildHostedEnvelope({
      slug: endpoint.slug,
      endpointUrl,
      handler: endpoint.handler,
      result: { status: 200, body: staticPayload },
    });
    return finalize(
      NextResponse.json(envelope, {
        status: 200,
        headers: {
          ...headers,
          ...HANDOFF_HEADERS,
          // The answer is a fixed document, so the paid copy can be cached without holding a payment response.
          "cache-control": "public, max-age=60",
          "x-hosted-by": HOSTED_BY_LABEL,
          "x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH,
          ...paymentHeaders,
          "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
        },
      }),
    );
  }

  const answer = await runHostedHandler(endpoint.handler, request, body.ok ? body.body : "");
  if (answer.status >= 400) {
    const code = endpoint.handler.startsWith("fetch:") ? "upstream_failed" : "handler_failed";
    return finalize(
      errorResponse(code, handlerErrorDetail(answer.body), answer.status, endpoint.slug, origin, {
        ...paymentHeaders,
        "x-hosted-by": HOSTED_BY_LABEL,
      }),
    );
  }

  const envelope = buildHostedEnvelope({
    slug: endpoint.slug,
    endpointUrl,
    handler: endpoint.handler,
    result: answer,
  });

  return finalize(
    NextResponse.json(envelope, {
      status: answer.status,
      headers: {
        ...headers,
        ...HANDOFF_HEADERS,
        "x-hosted-by": HOSTED_BY_LABEL,
        ...paymentHeaders,
        "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
      },
    }),
  );
}

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  return handle(request, context);
}
