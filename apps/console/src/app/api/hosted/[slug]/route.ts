import { NextResponse } from "next/server";

import {
  HOSTED_BY_LABEL,
  HOSTED_NETWORK,
  declaredSource,
  paidDataHandoffLinks,
  type HostedEndpoint,
} from "@/lib/hosted-endpoints";
import { buildHostedChallenge, hostedFacilitatorUrl, verifyAndSettleHostedPayment } from "@/lib/hosted-challenge";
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
import { supabaseSnapshotStore } from "@/lib/mint/snapshot-store";
import { suspendedEndpointResponse, takedownStateUnavailableResponse } from "@/lib/mint/hosted-suspension";
import { isActiveTakedown } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";
import {
  blindPackUrl,
  hasPrivateTokenAuthorization,
  privateRailServer,
} from "@/lib/mint/private-rail";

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
 * `error` and `detail` are null on a clean challenge.
 */
function challengeBody(
  endpoint: { slug: string; handler: string; price_micro_usd: number; private_rail?: "blind-pack" | null },
  origin: string,
  challenge: Challenge,
  provenance: { source: string; source_url: string | null },
  error: { code: string; detail: string } | null = null,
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
    /**
     * #1287: the private rail is advertised only when the seller selected it at mint. A token-paid call does not
     * return a challenge at all; this tells a buyer how to buy a pack before making one.
     */
    private_rail:
      endpoint.private_rail === "blind-pack"
        ? {
            rail: "blind-pack",
            pack_url: blindPackUrl(origin, endpoint.slug),
            call_header: 'Authorization: PrivateToken token="…"',
          }
        : null,
    detail: error?.detail ?? null,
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
 * Answer a call that already presented a valid `PrivateToken`.
 *
 * There is no per-call settlement on this path: the buyer paid once for the pack at `/api/hosted/<slug>/pack`, and
 * the middleware verified and consumed one token locally. The response therefore carries **no** `PAYMENT-RESPONSE`,
 * no `x-payment-transaction` and no payer field — exactly what the privacy property promises — and the seller's
 * `hosted:<slug>` paid-call event is not written (it would be a per-call row with no settlement behind it).
 *
 * What is recorded for such a call: the middleware's in-memory redemption log `{at, tokenId: sha256(token), outcome,
 * reason}` — no payer, pack, transaction or request headers; and the endpoint's own uptime observation (slug, ok,
 * status, timestamp). Nothing that joins a token to the deposit.
 */
async function privateTokenAnswer(
  endpoint: HostedEndpoint,
  origin: string,
  request: Request,
  bodyText: string,
): Promise<Response> {
  const endpointUrl = `${origin}/api/hosted/${endpoint.slug}`;
  const headers = {
    ...NO_STORE,
    ...HANDOFF_HEADERS,
    "x-hosted-by": HOSTED_BY_LABEL,
    "x-paystage-private-rail": "blind-pack",
  };

  const staticPayload = staticPayloadFor(endpoint.handler);
  if (staticPayload) {
    const envelope = buildHostedEnvelope({
      slug: endpoint.slug,
      endpointUrl,
      handler: endpoint.handler,
      result: { status: 200, body: staticPayload },
    });
    return NextResponse.json(envelope, {
      status: 200,
      headers: {
        ...headers,
        "x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH,
        "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
      },
    });
  }

  const answer = await runHostedHandler(endpoint.handler, request, bodyText, {
    readSnapshot: (id) => supabaseSnapshotStore.get(id),
  });
  if (answer.raw) {
    return new Response(answer.raw.bytes, {
      status: answer.status,
      headers: {
        ...headers,
        ...answer.extraHeaders,
        "content-type": answer.raw.contentType,
        "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
        "access-control-expose-headers":
          "X-SNAPSHOT-ID, X-SNAPSHOT-TOTAL-BYTES, X-SNAPSHOT-OFFSET, X-SNAPSHOT-NEXT-OFFSET, X-SNAPSHOT-EOF",
      },
    });
  }
  if (answer.status >= 400) {
    const code = endpoint.handler.startsWith("fetch:") ? "upstream_failed" : "handler_failed";
    return errorResponse(code, handlerErrorDetail(answer.body), answer.status, endpoint.slug, origin, headers);
  }
  const envelope = buildHostedEnvelope({
    slug: endpoint.slug,
    endpointUrl,
    handler: endpoint.handler,
    result: answer,
  });
  return NextResponse.json(envelope, {
    status: answer.status,
    headers: { ...headers, "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID },
  });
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
 * Every error that is not a 402 challenge uses one body shape (`mint402.error.v1`), so an agent can parse a failure
 * without knowing which endpoint it called.
 */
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
  if (!takedown.ok) return takedownStateUnavailableResponse();
  if (takedown.takedown && isActiveTakedown(takedown.takedown)) {
    return suspendedEndpointResponse(takedown.takedown);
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

  /**
   * #1287: the private rail. A request carrying `Authorization: PrivateToken` on a blind-pack endpoint is verified
   * and consumed by the pack middleware (local crypto, replay store consumed before the handler) and never enters
   * the x402 settlement branch. Without a configured issuer key the rail refuses honestly and the standard x402
   * 402 below is still available. A replay is a 401 from the middleware and the handler is not served.
   */
  if (endpoint.private_rail === "blind-pack" && hasPrivateTokenAuthorization(request)) {
    const server = await privateRailServer(endpoint, origin);
    if (!server) {
      return finalize(
        errorResponse(
          "private_rail_not_configured",
          "this endpoint selected the blind-pack rail, but this deployment has no blind-pack issuer key, so a PrivateToken cannot be verified; the standard x402 rail is unaffected",
          503,
          endpoint.slug,
          origin,
        ),
      );
    }
    const response = await server.middleware(request, (tokenRequest) =>
      privateTokenAnswer(endpoint, origin, tokenRequest, body.body),
    );
    return finalize(response);
  }

  const challenge = await buildHostedChallenge(endpoint, `${origin}/api/hosted/${endpoint.slug}`);
  const challengeHeaders = {
    ...NO_STORE,
    "payment-required": challenge.header,
    "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
    vary: "PAYMENT-SIGNATURE",
    "x-mint402-schema": MINT402_CHALLENGE_SCHEMA_ID,
  };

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

  const endpointUrl = `${origin}/api/hosted/${endpoint.slug}`;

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
   * bytes after settlement rather than re-assembled. The answer still travels inside the contract envelope so a
   * minted endpoint has one paid response shape regardless of handler.
   */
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
          ...challengeHeaders,
          ...HANDOFF_HEADERS,
          // The answer is a fixed document, so the paid copy can be cached without holding a payment response.
          "cache-control": "public, max-age=60",
          "payment-response": payment.responseHeader,
          "x-hosted-by": HOSTED_BY_LABEL,
          "x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH,
          "x-payment-transaction": payment.transaction,
          "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
        },
      }),
    );
  }

  const answer = await runHostedHandler(endpoint.handler, request, body.body, {
    readSnapshot: (id) => supabaseSnapshotStore.get(id),
  });
  if (answer.raw) {
    return finalize(
      new Response(answer.raw.bytes, {
        status: answer.status,
        headers: {
          ...challengeHeaders,
          ...answer.extraHeaders,
          "content-type": answer.raw.contentType,
          "payment-response": payment.responseHeader,
          "x-hosted-by": HOSTED_BY_LABEL,
          "x-payment-transaction": payment.transaction,
          "access-control-expose-headers":
            "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-SNAPSHOT-ID, X-SNAPSHOT-TOTAL-BYTES, X-SNAPSHOT-OFFSET, X-SNAPSHOT-NEXT-OFFSET, X-SNAPSHOT-EOF",
        },
      }),
    );
  }
  if (answer.status >= 400) {
    const code = endpoint.handler.startsWith("fetch:") ? "upstream_failed" : "handler_failed";
    return finalize(
      errorResponse(code, handlerErrorDetail(answer.body), answer.status, endpoint.slug, origin, {
        "payment-response": payment.responseHeader,
        "x-payment-transaction": payment.transaction,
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
        ...NO_STORE,
        ...HANDOFF_HEADERS,
        "payment-response": payment.responseHeader,
        "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
        "x-hosted-by": HOSTED_BY_LABEL,
        "x-payment-transaction": payment.transaction,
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
