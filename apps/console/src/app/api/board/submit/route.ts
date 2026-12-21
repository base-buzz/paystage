import { NextResponse } from "next/server";

import { normalizeSubmitInput } from "@/lib/marketplace";
import { submitMarketListing } from "@/lib/marketplace-submit";

export const dynamic = "force-dynamic";

/**
 * `POST /api/board/submit` — the original probe (#599), now sharing the marketplace listing gate (#1172).
 *
 * A stranger adds a seller: one URL (or bare host) in, one probed row out, **no account anywhere in
 * the path**. The URL is validated before anything fetches it, and only the *probe's* outcome is
 * stored. The legacy `board_submissions` row is written for every outcome; a marketplace listing is
 * written only when the live 402 carries a resolvable payee. The response stays HTTP 200 for a
 * probe that ran — the gate verdict is in `listed`, `gate` and `meaning`, not in a status code the
 * old client would treat as a broken probe.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "the body is not JSON" }, { status: 400 });
  }

  const input = normalizeSubmitInput(body);
  if (!input.ok) {
    return NextResponse.json({ ok: false, reason: input.reason }, { status: 400 });
  }

  const result = await submitMarketListing(input.url, input.host);

  return NextResponse.json(
    {
      ok: true,
      listed: result.listed,
      host: result.host,
      outcome: result.outcome,
      probedAt: result.probedAt,
      status: result.status,
      payTo: result.payTo,
      network: result.network,
      priceUsdc: result.priceUsdc,
      detail: result.detail,
      challengeBytes: result.challengeBytes,
      gate: result.gate,
      discovery: result.discovery,
      listing: result.listing,
      stored: result.stored,
      directoryStored: result.directoryStored,
      reason: result.reason,
      meaning: result.meaning,
    },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}
