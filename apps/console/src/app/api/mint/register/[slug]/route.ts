import { NextResponse } from "next/server";

import {
  KEY_IDENTITY_NOT_PAYMENT,
  keyIdentityMeta,
  readBearerAccount,
} from "@/lib/api-key-auth";
import {
  deleteExternalEndpointForAccount,
  findExternalEndpoint,
  updateExternalEndpointForAccount,
} from "@/lib/external-registry";
import {
  externalEndpointLabel,
  parseExternalRegistrationInput,
  probeSentence,
  type ExternalEndpoint,
} from "@/lib/mint/external";
import { probeExternalEndpointDefault } from "@/lib/mint/external-probe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/;

type RouteContext = { params: Promise<{ slug: string }> };

function error(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json(
    { ok: false, error: code, reason: code, detail, identity_not_payment: KEY_IDENTITY_NOT_PAYMENT, ...extra },
    { status, headers: NO_STORE },
  );
}

function storeFailure(reason: "not_configured" | "unreadable"): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: reason,
      reason,
      detail:
        reason === "not_configured"
          ? "the registered-endpoint store is not configured on this deployment"
          : "the registered-endpoint store could not be read; nothing was changed",
      identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
    },
    { status: 503, headers: NO_STORE },
  );
}

async function requireAccount(
  request: Request,
): Promise<{ ok: true; account: NonNullable<Extract<Awaited<ReturnType<typeof readBearerAccount>>, { state: "present" }>["account"]> } | { ok: false; response: NextResponse }> {
  const auth = await readBearerAccount(request);
  if (auth.state === "absent") {
    return {
      ok: false,
      response: error(401, "missing_key", "send `Authorization: Bearer psk_…` to manage your registered endpoints"),
    };
  }
  if (auth.state === "error") return { ok: false, response: auth.response };
  return { ok: true, account: auth.account };
}

function priceString(microUsd: number): string {
  const value = (microUsd / 1_000_000).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return value === "" ? "0" : value;
}

/** The stored row as parser input, so a PATCH can change one field without resending all of them. */
function parserInputOf(row: ExternalEndpoint): Record<string, unknown> {
  return {
    serviceName: row.service_name,
    endpointUrl: row.endpoint_url,
    method: row.method,
    price: priceString(row.price_micro_usd),
    networks: row.networks,
    payTo: row.pay_to,
    tags: row.tags,
    exampleUrl: row.example_url,
    description: row.description,
    parameters: row.parameters,
    responseFormat: row.response_format,
    responseExample: row.response_example,
    rateLimit: row.rate_limit,
    sourceUrl: row.source_url,
  };
}

const FIELD_ALIASES: Record<string, string[]> = {
  serviceName: ["serviceName", "service_name", "name"],
  endpointUrl: ["endpointUrl", "endpoint_url"],
  method: ["method"],
  price: ["price"],
  networks: ["networks", "network"],
  payTo: ["payTo", "pay_to"],
  tags: ["tags"],
  exampleUrl: ["exampleUrl", "example_url"],
  description: ["description"],
  parameters: ["parameters"],
  responseFormat: ["responseFormat", "response_format"],
  responseExample: ["responseExample", "response_example"],
  rateLimit: ["rateLimit", "rate_limit"],
  sourceUrl: ["sourceUrl", "source_url"],
};

function mergedInput(base: Record<string, unknown>, body: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...base };
  for (const [canonical, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const alias of aliases) {
      if (Object.prototype.hasOwnProperty.call(body, alias)) {
        merged[canonical] = body[alias];
        break;
      }
    }
  }
  return merged;
}

function probeFields(row: ExternalEndpoint, probe: Awaited<ReturnType<typeof probeExternalEndpointDefault>>): ExternalEndpoint {
  return {
    ...row,
    probe_status: probe.probed ? probe.status : null,
    probe_at: probe.at,
    probe_challenged: probe.challenged,
    probe_pay_to: probe.payTo,
    probe_network: probe.network,
    probe_amount_atomic: probe.amountAtomic,
    probe_matched: probe.matchedPayTo,
    probe_detail: probe.detail,
  };
}

function endpointResponse(row: ExternalEndpoint, accountId: string, keyPrefix: string): Record<string, unknown> {
  return {
    ok: true,
    endpoint: row,
    url: row.endpoint_url,
    exampleUrl: row.example_url,
    listingUrl: `/operators#endpoint-${row.slug}`,
    label: externalEndpointLabel(row),
    key: keyIdentityMeta({ id: accountId, key_prefix: keyPrefix }),
    identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
    probe: {
      status: row.probe_status,
      at: row.probe_at,
      challenged: row.probe_challenged,
      payTo: row.probe_pay_to,
      network: row.probe_network,
      amountAtomic: row.probe_amount_atomic,
      matchedPayTo: row.probe_matched,
      detail: row.probe_detail,
      sentence: probeSentence(row),
    },
    ownership:
      "owned by the API-key account that registered it; the key is identity, not payment — the seller's own x402 endpoint receives the payment. Registration is not verification.",
    proxied: false,
  };
}

/** `GET /api/mint/register/:slug` — read one endpoint owned by the caller's key (#1636). */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireAccount(request);
  if (!auth.ok) return auth.response;
  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return error(404, "not_found", "no endpoint owned by this account has that slug");

  const found = await findExternalEndpoint(slug);
  if (!found.ok) return storeFailure(found.reason);
  if (!found.row || found.row.account_id !== auth.account.id) {
    return error(404, "not_found", "no endpoint owned by this account has that slug");
  }

  return NextResponse.json(
    endpointResponse(found.row, auth.account.id, auth.account.key_prefix),
    { headers: NO_STORE },
  );
}

/** `PATCH /api/mint/register/:slug` — update one endpoint owned by the caller's key (#1636). */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireAccount(request);
  if (!auth.ok) return auth.response;
  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return error(404, "not_found", "no endpoint owned by this account has that slug");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "invalid_json", "the body is not JSON");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return error(400, "invalid_input", "the update body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  if (record.slug !== undefined && String(record.slug).trim().toLowerCase() !== slug) {
    return error(400, "slug_immutable", "a registered endpoint's slug cannot be renamed; register a new slug instead");
  }

  const found = await findExternalEndpoint(slug);
  if (!found.ok) return storeFailure(found.reason);
  if (!found.row || found.row.account_id !== auth.account.id) {
    return error(404, "not_found", "no endpoint owned by this account has that slug");
  }

  const parsed = parseExternalRegistrationInput(mergedInput(parserInputOf(found.row), record));
  if (!parsed.ok) {
    return error(400, "invalid_input", parsed.errors[0] ?? "the update is not valid", { errors: parsed.errors });
  }
  const input = parsed.row;
  if (input.slug !== slug) {
    return error(400, "slug_immutable", "a registered endpoint's slug cannot be renamed; register a new slug instead");
  }

  const probe = await probeExternalEndpointDefault({
    url: input.example_url || input.endpoint_url,
    method: input.method,
    payTo: input.pay_to,
  });
  const updatedRow = probeFields(
    {
      ...input,
      account_id: auth.account.id,
      created_at: found.row.created_at ?? new Date().toISOString(),
    } as ExternalEndpoint,
    probe,
  );
  const updated = await updateExternalEndpointForAccount({
    slug,
    accountId: auth.account.id,
    row: updatedRow,
  });
  if (!updated.ok) {
    if (updated.reason === "not_found") {
      return error(404, "not_found", "no endpoint owned by this account has that slug");
    }
    return storeFailure(updated.reason === "not_configured" ? "not_configured" : "unreadable");
  }

  return NextResponse.json(
    endpointResponse(updated.value, auth.account.id, auth.account.key_prefix),
    { headers: NO_STORE },
  );
}

/** `DELETE /api/mint/register/:slug` — delete one endpoint owned by the caller's key (#1636). */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireAccount(request);
  if (!auth.ok) return auth.response;
  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return error(404, "not_found", "no endpoint owned by this account has that slug");

  const deleted = await deleteExternalEndpointForAccount({ slug, accountId: auth.account.id });
  if (!deleted.ok) {
    if (deleted.reason === "not_found") {
      return error(404, "not_found", "no endpoint owned by this account has that slug");
    }
    return storeFailure(deleted.reason === "not_configured" ? "not_configured" : "unreadable");
  }

  return NextResponse.json(
    {
      ok: true,
      deleted: true,
      slug,
      key: keyIdentityMeta(auth.account),
      identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
    },
    { headers: NO_STORE },
  );
}
