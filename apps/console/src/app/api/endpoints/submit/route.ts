import { NextResponse } from "next/server";

import { endpointRateLimitKey, handleEndpointSubmission, problem, type ProblemDetails } from "@/lib/endpoint-registry";
import { readSubmissionBody } from "@/lib/endpoint-registry-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/endpoints/submit` (#960).
 *
 * The form action lives in the console rather than the hosted API because the page is a console page and the POST is
 * same-origin: one deployable, no cross-origin form, and no CORS hop on a write. The hosted app is the JSON API — it
 * serves the x402 surface and has no HTML, so a browser form posting there would need a second origin allowlist for
 * no gain.
 *
 * Production has no durable store for this queue and **says so**: 501 `endpoint_registry_not_configured` before the
 * body is even validated (after the size cap). Only a non-production process appends to the committed JSON queue,
 * and the response is always `pending`. There is no code path here that sets `approved`.
 */

const NO_STORE = { "cache-control": "no-store" } as const;

function problemResponse(problemBody: ProblemDetails, extraHeaders: Record<string, string> = {}): Response {
  return NextResponse.json(problemBody, {
    status: problemBody.status,
    headers: { ...NO_STORE, ...extraHeaders, "content-type": "application/problem+json; charset=utf-8" },
  });
}

export async function POST(request: Request): Promise<Response> {
  // The store decision is a deployment fact, not a request field. Production says "not configured" rather than
  // accepting a row into memory and losing it on the next isolate.
  if (process.env.NODE_ENV === "production") {
    return problemResponse(
      problem({
        status: 501,
        code: "endpoint_registry_not_configured",
        title: "The endpoint registry is not configured on this deployment",
        detail:
          "This deployment has no writable endpoint-registry store, so a submission cannot be recorded. Nothing was queued and nothing was published.",
        fix: "Run the dev server to append to the reviewed queue, or wire a writable store before deploying. The route refuses rather than accepting a submission it would silently drop.",
      }),
    );
  }

  const read = await readSubmissionBody(request);
  if (!read.ok) return problemResponse(read.problem);

  const sourceKey = await endpointRateLimitKey(request);

  let store;
  try {
    const { createFileRegistryStore } = await import("@/lib/endpoint-registry-file");
    store = createFileRegistryStore();
  } catch {
    return problemResponse(
      problem({
        status: 503,
        code: "endpoint_registry_unavailable",
        title: "The reviewed queue could not be opened",
        detail: "The dev-only queue file store failed to load. Nothing was queued.",
        fix: "Retry once. If it repeats, the deployment's filesystem is read-only, which means it needs a real store before it can accept submissions.",
        retriable: true,
        retryAfterSeconds: 5,
      }),
    );
  }

  const result = await handleEndpointSubmission({ payload: read.payload, sourceKey, store });
  const isProblem = "type" in result.body;
  return NextResponse.json(result.body, {
    status: result.status,
    headers: {
      ...result.headers,
      // RFC 9457: an error is application/problem+json, not application/json with problem-shaped fields.
      ...(isProblem ? { "content-type": "application/problem+json; charset=utf-8" } : {}),
    },
  });
}
