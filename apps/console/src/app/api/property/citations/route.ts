import { NextResponse } from "next/server";

import { authorizeProducer, producerStatus, runIdFrom } from "@/lib/property-producer-auth";
import { syncExternalCitations } from "@/lib/property-producers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/property/citations` — the external-citations producer (#1099).
 *
 * The citations ledger is `apps/console/src/lib/citations.ledger.json`, imported at build time. This route reads it
 * and calls `recordConversion` for every citation whose citing URL is not already in the event log. Idempotent by
 * URL: running it twice with the same ledger writes nothing.
 *
 * It is ledger-driven rather than scheduled: a daily cron would re-read the same file, and the ledger changes when a
 * citation is added. The installs sync's workflow calls it after its npm pass as a convenience, which is safe for the
 * same reason.
 *
 * The body is optional (`{ "runId": "..." }`); the run id identifies the run in the response, while each row's
 * `evidence` is the citing URL — the thing a reader checks.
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
  const result = await syncExternalCitations({ runId });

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
