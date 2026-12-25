import { createHash, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { syncExternalCitations, syncNpmInstalls } from "@/lib/property-producers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function keysMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function refused(status: number, reason: string, error: string): Response {
  return NextResponse.json({ ok: false, reason, error }, { status, headers: NO_STORE });
}

/**
 * `POST /api/property-sync` — run one property conversion producer (#1099).
 *
 * Body: `{ "action": "installs" | "citations", "runId": "<github run id>" }`.
 *
 * Server-to-server from the scheduled `property-conversions-sync` workflow with
 * `Authorization: Bearer $PROPERTY_CONVERSION_TOKEN`. The middleware deliberately does not apply the dashboard's
 * SIWE gate here: a workflow has no session cookie. The route therefore authenticates the shared token itself and
 * fails closed with 503 when the deployment has no token configured. A wrong or missing token is 401 and writes
 * nothing.
 */
export async function POST(request: Request): Promise<Response> {
  const expected = (process.env.PROPERTY_CONVERSION_TOKEN ?? "").trim();
  if (expected === "") {
    return refused(
      503,
      "not_configured",
      "PROPERTY_CONVERSION_TOKEN is not configured on this deployment; no conversion was read or written",
    );
  }
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (provided === "") return refused(401, "unauthorized", "Authorization: Bearer <token> is required");
  if (!keysMatch(provided, expected)) return refused(401, "unauthorized", "the property conversion token is wrong");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refused(400, "invalid_body", "the body must be JSON");
  }
  const input = (body ?? {}) as Record<string, unknown>;
  const action = input.action;
  const runId = typeof input.runId === "string" ? input.runId : "";
  if (action !== "installs" && action !== "citations") {
    return refused(400, "invalid_action", 'action must be "installs" or "citations"');
  }
  if (runId.trim() === "") {
    return refused(400, "missing_run_id", "runId is required; it is the evidence on install rows");
  }

  const result =
    action === "installs" ? await syncNpmInstalls({ runId }) : await syncExternalCitations({ runId });

  if (!result.ok) {
    const status =
      result.reason === "not_configured"
        ? 503
        : result.reason === "invalid_ledger" || result.reason === "invalid_run_id"
          ? 400
          : result.reason === "forbidden"
            ? 403
            : 502;
    return refused(status, result.reason, result.detail);
  }

  return NextResponse.json({ action, ...result }, { status: 200, headers: NO_STORE });
}
