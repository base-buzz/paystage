import { NextResponse } from "next/server";

import { saveExternalEndpoint } from "@/lib/external-registry";
import {
  externalEndpointLabel,
  parseExternalRegistrationInput,
  probeSentence,
  type ExternalEndpoint,
} from "@/lib/mint/external";
import { probeExternalEndpointDefault } from "@/lib/mint/external-probe";
import { isSupabaseConfigured } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/**
 * `POST /api/mint/register` — register a seller's own (bring-your-own) x402 endpoint.
 *
 * The endpoint stays on the seller's server: we validate the route, probe it once to record what its 402 actually
 * names, save the row in `registered_endpoints`, and never proxy its data through `/api/hosted/<slug>`. The proxy
 * remains the fallback at `POST /api/mint`.
 *
 * Registration is not verification. The response carries the dated probe sentence ("probed: answered 402 on <date>"
 * or "not probed") and says so, rather than calling the row verified.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, reason: "invalid_json", detail: "the body is not JSON" },
      { status: 400, headers: NO_STORE },
    );
  }

  const parsed = parseExternalRegistrationInput(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, reason: "invalid_input", errors: parsed.errors, detail: parsed.errors[0] ?? "the registration is not valid" },
      { status: 400, headers: NO_STORE },
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        reason: "not_configured",
        errors: [
          "the registered-endpoint store is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
        ],
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const input = parsed.row;
  const probe = await probeExternalEndpointDefault({
    url: input.example_url || input.endpoint_url,
    method: input.method,
    payTo: input.pay_to,
  });

  const row: ExternalEndpoint = {
    ...input,
    created_at: new Date().toISOString(),
    probe_status: probe.probed ? probe.status : null,
    probe_at: probe.at,
    probe_challenged: probe.challenged,
    probe_pay_to: probe.payTo,
    probe_network: probe.network,
    probe_amount_atomic: probe.amountAtomic,
    probe_matched: probe.matchedPayTo,
    probe_detail: probe.detail,
  };

  const saved = await saveExternalEndpoint(row);
  if (!saved) {
    return NextResponse.json(
      { ok: false, reason: "write_failed", errors: ["the registered-endpoint store rejected the row; it was not saved"] },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      endpoint: saved,
      url: saved.endpoint_url,
      exampleUrl: saved.example_url,
      listingUrl: `/operators#endpoint-${saved.slug}`,
      label: externalEndpointLabel(saved),
      probe: {
        status: saved.probe_status,
        at: saved.probe_at,
        challenged: saved.probe_challenged,
        payTo: saved.probe_pay_to,
        network: saved.probe_network,
        amountAtomic: saved.probe_amount_atomic,
        matchedPayTo: saved.probe_matched,
        detail: saved.probe_detail,
        sentence: probeSentence(saved),
      },
      ownership:
        "unverified: registration is not verification. The probe records what the endpoint answered on the date above; there is no account, and anyone who knows a slug can re-register it.",
      proxied: false,
    },
    { status: 201, headers: NO_STORE },
  );
}
