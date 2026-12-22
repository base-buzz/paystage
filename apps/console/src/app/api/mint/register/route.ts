import { NextResponse } from "next/server";

import {
  KEY_IDENTITY_NOT_PAYMENT,
  keyIdentityMeta,
  readBearerAccount,
} from "@/lib/api-key-auth";
import {
  findExternalEndpoint,
  listExternalEndpointsForAccount,
  saveExternalEndpoint,
} from "@/lib/external-registry";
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

function storeFailure(reason: "not_configured" | "unreadable"): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      reason,
      errors: [
        reason === "not_configured"
          ? "the registered-endpoint store is not configured on this deployment"
          : "the registered-endpoint store could not be read; nothing was saved",
      ],
      identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
    },
    { status: 503, headers: NO_STORE },
  );
}

/**
 * `POST /api/mint/register` — register a seller's own (bring-your-own) x402 endpoint.
 *
 * The endpoint stays on the seller's server: we validate the route, probe it once to record what its 402 actually
 * names, save the row in `registered_endpoints`, and never proxy its data through `/api/hosted/<slug>`. The proxy
 * remains the fallback at `POST /api/mint`.
 *
 * **#1636 — the seller key.** With `Authorization: Bearer psk_…` the row is owned by that account
 * (`account_id`); another key cannot register over the same slug. A request with no key keeps the
 * original anonymous shape with `account_id` null, and can never take over a keyed row. The key is
 * identity, not payment: it names the seller account and its management scope; the seller's own x402
 * challenge is still how a buyer pays them.
 *
 * Registration is not verification. The response carries the dated probe sentence ("probed: answered 402 on <date>"
 * or "not probed") and says so, rather than calling the row verified.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await readBearerAccount(request);
  if (auth.state === "error") return auth.response;
  const account = auth.state === "present" ? auth.account : null;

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
  const existing = await findExternalEndpoint(input.slug);
  if (!existing.ok) return storeFailure(existing.reason);
  if (existing.row?.account_id && existing.row.account_id !== account?.id) {
    return NextResponse.json(
      {
        ok: false,
        reason: "slug_owned",
        errors: ["that slug is owned by another API-key account; a different slug or the owning key is required"],
        identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
      },
      { status: 409, headers: NO_STORE },
    );
  }

  const probe = await probeExternalEndpointDefault({
    url: input.example_url || input.endpoint_url,
    method: input.method,
    payTo: input.pay_to,
  });

  const row: ExternalEndpoint = {
    ...input,
    account_id: account?.id ?? existing.row?.account_id ?? null,
    created_at: existing.row?.created_at ?? new Date().toISOString(),
    probe_status: probe.probed ? probe.status : null,
    probe_at: probe.at,
    probe_challenged: probe.challenged,
    probe_pay_to: probe.payTo,
    probe_network: probe.network,
    probe_amount_atomic: probe.amountAtomic,
    probe_matched: probe.matchedPayTo,
    probe_detail: probe.detail,
  };

  const saved = await saveExternalEndpoint(row, { accountId: row.account_id ?? null });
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
      ...(account ? { key: keyIdentityMeta(account) } : {}),
      identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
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
      ownership: account
        ? "owned by the API-key account that registered it; another key cannot update or delete it. The key is identity, not payment — the seller's own x402 endpoint receives the payment. Registration is not verification: the probe records what the endpoint answered on the date above."
        : "unverified: registration is not verification. The probe records what the endpoint answered on the date above; this row has no key owner, so a key cannot manage it and anyone who knows a slug can re-register it until a key registers it.",
      proxied: false,
    },
    { status: 201, headers: NO_STORE },
  );
}

/**
 * `GET /api/mint/register` — read the endpoints owned by the caller's API key (#1636).
 *
 * The list is scoped to the account: another key's endpoints are not returned and not counted. A
 * missing key is 401; the public `/operators` listing remains public and is not this endpoint.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await readBearerAccount(request);
  if (auth.state === "absent") {
    return NextResponse.json(
      {
        ok: false,
        error: "missing_key",
        detail: "send `Authorization: Bearer psk_…` to read the endpoints owned by your account",
        identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
      },
      { status: 401, headers: NO_STORE },
    );
  }
  if (auth.state === "error") return auth.response;
  const account = auth.account;

  const listed = await listExternalEndpointsForAccount(account.id);
  if (!listed.ok) return storeFailure(listed.reason === "not_configured" ? "not_configured" : "unreadable");

  return NextResponse.json(
    {
      ok: true,
      account: account.id,
      endpoints: listed.value,
      count: listed.value.length,
      key: keyIdentityMeta(account),
      identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
    },
    { headers: NO_STORE },
  );
}
