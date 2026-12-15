import { NextResponse } from "next/server";

import { parseHostedPaymentMode } from "@/lib/hosted-endpoints";
import { resolveMintPayTo } from "@/lib/mint/config";
import { inspectSourceDefault } from "@/lib/mint/inspect";
import { parseMintKind } from "@/lib/mint/kind";
import { mintPrice } from "@/lib/mint/pricing";
import { createMint } from "@/lib/mint/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

const INPUT_FAILURES = new Set([
  "not_a_string",
  "empty",
  "too_long",
  "invalid_url",
  "bad_scheme",
  "credentials",
  "private_host",
]);

/**
 * `POST /api/mint` — the deliberate act.
 *
 * The source is inspected again here rather than trusted from the wizard's earlier call: the persisted facts and the
 * endpoint's `fetch:` handler must describe a URL this server saw, not one a browser claimed to see. Then the 402
 * endpoint is registered, the request row is written, and the first challenge is captured. The response carries the
 * receipt URL; nothing is deployed and no payment is moved.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json", detail: "the body is not JSON" }, { status: 400, headers: NO_STORE });
  }

  const payload = (body ?? {}) as { url?: unknown; kind?: unknown; pay_to?: unknown; payTo?: unknown };
  const url = payload.url;
  const kind = parseMintKind(payload.kind);
  if (!kind.ok) {
    return NextResponse.json({ ok: false, reason: "bad_kind", detail: kind.detail }, { status: 400, headers: NO_STORE });
  }
  const paymentMode = parseHostedPaymentMode(
    (body as { paymentMode?: unknown; payment_mode?: unknown } | null)?.paymentMode ??
      (body as { payment_mode?: unknown } | null)?.payment_mode,
  );
  if (!paymentMode.ok) {
    return NextResponse.json(
      { ok: false, reason: "bad_payment_mode", detail: paymentMode.detail },
      { status: 400, headers: NO_STORE },
    );
  }
  const payToInput = payload.pay_to !== undefined ? payload.pay_to : payload.payTo;
  const payTo = resolveMintPayTo(payToInput);
  if (!payTo.ok) {
    const status = payTo.reason === "bad_config" ? 500 : 400;
    return NextResponse.json(
      { ok: false, reason: payTo.reason, detail: payTo.detail },
      { status, headers: NO_STORE },
    );
  }
  const outcome = await inspectSourceDefault(url);
  if (!outcome.ok) {
    const status = INPUT_FAILURES.has(outcome.reason) ? 400 : outcome.reason === "timeout" ? 504 : 422;
    return NextResponse.json(
      { ok: false, reason: outcome.reason, detail: outcome.detail, url: outcome.url ?? null },
      { status, headers: NO_STORE },
    );
  }

  let price;
  try {
    price = mintPrice(kind.kind);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        reason: "price_unavailable",
        detail: error instanceof Error ? error.message : "the advertised-price capture is not usable",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const origin = new URL(request.url).origin;
  const created = await createMint({
    inspect: outcome,
    price,
    origin,
    paymentMode: paymentMode.mode,
    payTo: payToInput,
  });
  if (!created.ok) {
    const status =
      created.reason === "write_failed" || created.reason === "not_configured"
        ? 503
        : created.reason === "invalid_pay_to" || created.reason === "unsupported_pay_to_chain"
          ? 400
          : 500;
    return NextResponse.json({ ok: false, reason: created.reason, detail: created.detail }, { status, headers: NO_STORE });
  }

  return NextResponse.json(
    {
      ok: true,
      id: created.row.id,
      receiptUrl: `/mint/${created.row.id}`,
      endpointUrl: created.row.endpoint_url,
      listingUrl: created.row.listing_url,
      paymentMode: created.row.payment_mode ?? "exact",
      payTo: created.row.pay_to,
      payToSource: created.row.pay_to_source ?? "default",
      firstChallenge: created.row.first_challenge_at
        ? { status: created.row.first_challenge_status, capturedAt: created.row.first_challenge_at }
        : null,
    },
    { status: 201, headers: NO_STORE },
  );
}
