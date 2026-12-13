import { NextResponse } from "next/server";

import {
  recordConversion,
  readConversionCounts,
  type ConversionRefusalReason,
} from "@/lib/property-conversions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/property/conversion` — record one conversion for one property (#1008).
 *
 * The route is a thin adapter over `recordConversion`: it does not re-implement the rules, and it does not answer
 * 200 for anything that did not write. Every refusal keeps its name in `error` and its sentence in `detail`, because
 * the caller is a producer (the pass-auth path, a counter sync) and needs to know which rule it broke.
 *
 * ## Why a bearer token
 *
 * This is a write endpoint on a public Worker. `events` is the table every published aggregate reads, so an open
 * conversion writer would let anyone inflate a property's headline number — the "unlabelled number" failure with a
 * stranger's hand on it. `PROPERTY_CONVERSION_TOKEN` is a server-to-server credential, and an unset token refuses
 * every request rather than falling open. It is a conversion writer's credential, not a user credential: no browser
 * holds it.
 *
 * ## The drop-if this route surfaces
 *
 * `events` has no property column today, so a correctly validated conversion still cannot be stored until that
 * migration lands. The route answers **503 `events_missing_column`** in that case, naming the column PostgREST
 * refused — never 200, and never a row whose property was dropped. See `lib/property-conversions.ts` for the full
 * column evidence.
 *
 * `GET /api/property/conversion?from=<iso>&to=<iso>` is the matching read: per-property counts for a window.
 */

const CACHE = { "cache-control": "no-store" };

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: CACHE });
}

function tokenFromEnv(): string {
  return (process.env.PROPERTY_CONVERSION_TOKEN ?? "").trim();
}

/** Constant-time-ish comparison: length first, then an XOR accumulation. Neither token is logged. */
function tokenMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** The gate every method shares. Fail closed, with the missing setting named. */
function authorize(request: Request): { ok: true } | { ok: false; status: number; body: unknown } {
  const expected = tokenFromEnv();
  if (expected === "") {
    return {
      ok: false,
      status: 503,
      body: {
        ok: false,
        error: "not_configured",
        detail:
          "PROPERTY_CONVERSION_TOKEN is not set, so this write endpoint refuses every request rather than accepting unauthenticated conversions",
      },
    };
  }
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (bearer === "" || !tokenMatches(bearer, expected)) {
    return {
      ok: false,
      status: 401,
      body: {
        ok: false,
        error: "unauthorized",
        detail: "send Authorization: Bearer <PROPERTY_CONVERSION_TOKEN>; the conversion was not recorded",
      },
    };
  }
  return { ok: true };
}

/** API status for each refusal. A validation refusal is the caller's error; a schema failure is ours. */
function statusFor(reason: ConversionRefusalReason): number {
  switch (reason) {
    case "unknown_metric":
    case "unknown_property":
    case "missing_evidence":
    case "invalid_value":
    case "invalid_at":
      return 400;
    case "not_configured":
    case "events_missing_column":
      return 503;
    case "write_failed":
    case "read_failed":
      return 502;
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = authorize(request);
  if (!auth.ok) return json(auth.body, auth.status);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid_json", detail: "the body must be a JSON object" }, 400);
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, error: "invalid_body", detail: "the body must be a JSON object" }, 400);
  }

  const input = body as Record<string, unknown>;
  const result = await recordConversion({
    property: input.property,
    metric: input.metric,
    value: input.value,
    at: input.at,
    evidence: input.evidence,
  });

  if (!result.ok) {
    return json({ ok: false, error: result.reason, detail: result.detail }, statusFor(result.reason));
  }

  return json(
    {
      ok: true,
      recorded: {
        property: result.property,
        metric: result.metric,
        value: result.value,
        at: result.at,
      },
    },
    201,
  );
}

export async function GET(request: Request): Promise<Response> {
  const auth = authorize(request);
  if (!auth.ok) return json(auth.body, auth.status);

  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (from === "" || to === "") {
    return json(
      { ok: false, error: "invalid_window", detail: "from and to are required ISO 8601 timestamps" },
      400,
    );
  }

  const result = await readConversionCounts({ from, to });
  if (!result.ok) {
    return json({ ok: false, error: result.reason, detail: result.detail }, statusFor(result.reason));
  }

  return json(
    {
      ok: true,
      from,
      to,
      rows: result.rows,
      truncated: result.truncated,
      counts: result.counts,
    },
    200,
  );
}
