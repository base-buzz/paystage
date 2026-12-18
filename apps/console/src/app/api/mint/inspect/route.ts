import { NextResponse } from "next/server";

import { parseHostedPaymentMode } from "@/lib/hosted-endpoints";
import { mintPayTo } from "@/lib/mint/config";
import { inspectSourceDefault } from "@/lib/mint/inspect";
import { parseMintKind } from "@/lib/mint/kind";
import { mintPrice } from "@/lib/mint/pricing";
import { MINT_TERMS_HASH, MINT_TERMS_POLICY_PATH, MINT_TERMS_VERSION } from "@/lib/mint/terms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/** The failures that mean "we did not try": the input is bad, before any request leaves the Worker. */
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
 * `POST /api/mint/inspect` — fetch the source and report what we saw.
 *
 * No proxy, no rendering, no stored row: this route is the wizard's first step, and its answer is the facts a person
 * decides from. The SSRF guard is inside `inspectSource`, not here, so the same checks cover redirects and the
 * advertised-surface probes.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json", detail: "the body is not JSON" }, { status: 400, headers: NO_STORE });
  }

  const url = (body as { url?: unknown; kind?: unknown } | null)?.url;
  const kind = parseMintKind((body as { kind?: unknown } | null)?.kind);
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

  let payTo: string;
  try {
    payTo = mintPayTo();
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        reason: "bad_config",
        detail: error instanceof Error ? error.message : "MINT402_PAY_TO is not a valid address",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      inspection: outcome,
      price,
      payTo,
      paymentMode: paymentMode.mode,
      terms: { version: MINT_TERMS_VERSION, hash: MINT_TERMS_HASH, path: MINT_TERMS_POLICY_PATH },
    },
    { headers: NO_STORE },
  );
}
