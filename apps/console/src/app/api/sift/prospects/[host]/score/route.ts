import { NextResponse } from "next/server";

import {
  authorizeSiftRequest,
  siftProspectsReturnPath,
  siftUnauthorized,
} from "@/lib/sift-auth";
import { findProspect, writeScore, type ScoreWrite } from "@/lib/sift-prospects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

function refusal(reason: Exclude<ScoreWrite, { ok: true }>["reason"], message: string): Response {
  const status =
    reason === "invalid_host" || reason === "invalid_score"
      ? 400
      : reason === "forbidden"
        ? 403
        : reason === "not_configured" || reason === "no_service_key" || reason === "unwritable"
          ? 503
          : 500;
  return NextResponse.json({ ok: false, reason, error: message }, { status, headers: NO_STORE });
}

/**
 * `POST /api/sift/prospects/:host/score` — the one write in the dashboard (#668).
 *
 * A plain HTML form posts here, so the page needs no client JavaScript and no second auth path. The
 * gate is the same `authorizeSiftRequest` the middleware uses; the address that wrote the row is
 * stored with it.
 *
 * A host not in the committed catalogue is a 400, not a new prospect: a score must point at a real
 * row. A score outside 0..5 is a 400 and nothing is written.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ host: string }> },
): Promise<Response> {
  const auth = await authorizeSiftRequest(request);
  if (!auth.ok) {
    const unauthorized = siftUnauthorized(auth);
    return new Response(unauthorized.body, {
      status: unauthorized.status,
      headers: unauthorized.headers,
    });
  }

  // A form post from another origin is refused when the browser tells us the origin. SameSite=Lax on
  // the session cookie already blocks cross-site POSTs; this is the second lock.
  const origin = request.headers.get("origin");
  const hostHeader = request.headers.get("host");
  if (origin && hostHeader) {
    try {
      if (new URL(origin).host !== hostHeader) {
        return new Response("Cross-origin score writes are refused.\n", {
          status: 403,
          headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" },
        });
      }
    } catch {
      return new Response("The Origin header is not a URL.\n", {
        status: 400,
        headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" },
      });
    }
  }

  const { host: rawHost } = await context.params;
  let host: string;
  try {
    host = decodeURIComponent(rawHost ?? "").trim().toLowerCase();
  } catch {
    return refusal("invalid_host", "The host in the path is not URL-encoded correctly.");
  }

  if (!host || !findProspect(host)) {
    return refusal("invalid_host", `No prospect in the committed catalogue has the host ${JSON.stringify(host)}.`);
  }

  let score: unknown;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      score = body.score;
    } catch {
      return refusal("invalid_score", "The body is not JSON.");
    }
  } else {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return refusal("invalid_score", "The body is not a form.");
    }
    score = form.get("score");
  }

  if (score === null || score === undefined || (typeof score === "string" && score.trim() === "")) {
    return refusal("invalid_score", "A score is required. An empty value is not zero; leave the row unscored instead.");
  }

  const result = await writeScore(host, score, auth.address ?? (auth.identity ? `${auth.identity.provider}:${auth.identity.subject}` : "oauth"));
  if (!result.ok) {
    const messages: Record<Exclude<ScoreWrite, { ok: true }>["reason"], string> = {
      invalid_host: "No prospect in the committed catalogue has that host.",
      invalid_score: "The score must be a whole number from 0 to 5.",
      not_configured: "Supabase is not configured on this deployment, so the score was not saved.",
      no_service_key: "The Supabase service key is missing, so the score was not saved.",
      forbidden: "Supabase refused the write (401/403); the score was not saved.",
      unwritable: "Supabase did not return the saved row; the score was not saved.",
    };
    return refusal(result.reason, messages[result.reason]);
  }

  // The reload is the read-back: the page re-queries the same table on the next request.
  const url = new URL(siftProspectsReturnPath(hostHeader), request.url);
  url.searchParams.set("saved", result.row.host);
  return NextResponse.redirect(url, {
    status: 303,
    headers: { ...NO_STORE, "x-sift-saved-host": result.row.host },
  });
}
