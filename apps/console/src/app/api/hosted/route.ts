import { NextResponse } from "next/server";

import { HOSTED_BY_LABEL, parseHostedEndpointInput, type HostedEndpoint } from "@/lib/hosted-endpoints";
import { lookupSnapshot } from "@/lib/mint/snapshot-store";
import { isSupabaseConfigured, upsertRow } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * `POST /api/hosted` — register a hosted endpoint. No deploy, no Worker, one row.
 *
 * The row is what `/api/hosted/<slug>` reads when it builds a 402, and what `/operators` lists. Registration is
 * keyed by slug, so a second submission updates the first; there is no account and therefore no ownership check in
 * this lane. That is stated in the response and on the form rather than implied — an endpoint that can be
 * re-registered by anyone is not an endpoint with an owner yet.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, errors: ["the body is not JSON"] }, { status: 400, headers: NO_STORE });
  }

  const parsed = await parseHostedEndpointInput(body, { lookupSnapshot });
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, errors: parsed.errors }, { status: parsed.status ?? 400, headers: NO_STORE });
  }

  if (!isSupabaseConfigured()) {
    // The registry is a deployment fact. Saying "saved" without a store would be the lie this route exists to avoid.
    return NextResponse.json(
      {
        ok: false,
        errors: [
          "the hosted-endpoint registry is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
        ],
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const saved = await upsertRow<HostedEndpoint>(
    "hosted_endpoints",
    {
      slug: parsed.row.slug,
      price_micro_usd: parsed.row.price_micro_usd,
      handler: parsed.row.handler,
      pay_to: parsed.row.pay_to,
      network: parsed.row.network,
    },
    "slug",
  );
  if (!saved) {
    return NextResponse.json(
      { ok: false, errors: ["the registry rejected the row; it was not saved"] },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      endpoint: saved,
      url: `/api/hosted/${saved.slug}`,
      label: HOSTED_BY_LABEL,
      ownership:
        "unverified: this lane has no accounts, so anyone who knows a slug can re-register it. Do not route real revenue to a slug you did not create.",
    },
    { status: 201, headers: NO_STORE },
  );
}
