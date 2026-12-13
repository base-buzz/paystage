import { NextResponse } from "next/server";

import { authorizeProducer, producerStatus, runIdFrom } from "@/lib/property-producer-auth";
import { syncNpmInstalls } from "@/lib/property-producers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/property/installs` — the scheduled npm-registry installs sync (#1099).
 *
 * The route is the producer's entry point, for the same reason `/api/property/conversion` is: the Worker holds the
 * `events` credential and the scheduled job on GitHub holds only `PROPERTY_CONVERSION_TOKEN`. It reads npm's
 * `last-day` series for every published package, sums it by property, and calls `recordConversion` once per property
 * whose day total changed. A run with no change writes no row; the response says which properties were skipped and
 * why.
 *
 * The body is optional (`{ "runId": "..." }`). `x-run-id` works too, and with neither the request generates one. The
 * run id is the `evidence` on every row, so a row can always be traced back to the job that observed it.
 *
 * It never answers 201 for a run that wrote nothing, and never 200 for one that only refused: an all-refusal run is
 * the deployment problem the caller needs to see.
 */
const CACHE = { "cache-control": "no-store" };

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: CACHE });
}

export async function POST(request: Request): Promise<Response> {
  const auth = authorizeProducer(request);
  if (!auth.ok) return json(auth.body, auth.status);

  let body: unknown = {};
  try {
    const text = await request.text();
    body = text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    return json({ ok: false, error: "invalid_json", detail: "the body must be a JSON object, or empty" }, 400);
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, error: "invalid_body", detail: "the body must be a JSON object" }, 400);
  }

  const runId = runIdFrom(request, body);
  const result = await syncNpmInstalls({ runId });

  if (!result.ok) {
    return json({ ok: false, error: result.reason, detail: result.detail }, producerStatus(result.reason));
  }

  const status = result.written.length > 0 ? 201 : result.errors.length > 0 ? 503 : 200;
  return json(
    {
      ok: true,
      runId: result.runId,
      written: result.written,
      skipped: result.skipped,
      errors: result.errors,
    },
    status,
  );
}
