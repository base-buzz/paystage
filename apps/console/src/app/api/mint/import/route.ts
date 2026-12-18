import { NextResponse } from "next/server";

import { importX402JsonDefault } from "@/lib/mint/external-import";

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
 * `POST /api/mint/import` — fetch an `x402.json` (a URL, or a bare domain whose
 * `/.well-known/x402.json` / `/x402.json` is tried) and return route drafts that prefill the registration form.
 *
 * Nothing is stored here: the seller reviews the prefilled route and submits it deliberately. The fetch goes through
 * the same SSRF guard as the inspector and is capped at 256 KB and 5 seconds.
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

  const url = (body as { url?: unknown } | null)?.url;
  const outcome = await importX402JsonDefault(url);
  if (!outcome.ok) {
    const status = INPUT_FAILURES.has(outcome.reason)
      ? 400
      : outcome.reason === "timeout"
        ? 504
        : outcome.reason === "too_many_redirects" || outcome.reason === "body_too_large"
          ? 422
          : 422;
    return NextResponse.json(outcome, { status, headers: NO_STORE });
  }

  return NextResponse.json(
    { ok: true, sourceUrl: outcome.sourceUrl, route: outcome.routes[0], routes: outcome.routes },
    { headers: NO_STORE },
  );
}
