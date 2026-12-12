import { NextResponse } from "next/server";
import { recordPageview } from "@/lib/pageview";

export const dynamic = "force-dynamic";

/**
 * One landing-page view, recorded as an `events` row (#407, #991).
 *
 * Always answers **204**: a malformed body, a missing service key, a database error, a rejected path and a rejected
 * referrer/destination are all the same outcome from the browser's side. The response says nothing about whether a
 * row was written, because that is not the page's business and a tracking failure must never become a visible
 * failure.
 *
 * The body is read defensively: `{ path, referrer, destination }`. There is **still no cookie and no IP**; the raw
 * user-agent is passed to the classifier and dropped there — only the class is stored. `referrer` and `destination`
 * are allowed to be absent or null (both columns are nullable), and when present they must be HTTPS URLs on the
 * request's own host or one of the project's own hosts — anything else rejects the whole event, not just the field.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const fields = body as { path?: unknown; referrer?: unknown; destination?: unknown } | null;

    // The host of this request, so a page always counts its own origin as valid even on a preview host. Not an
    // allowlist bypass: `parsePageviewUrl` still enforces HTTPS, the length cap and the no-credentials rule.
    let selfHost: string | null = null;
    try {
      selfHost = new URL(request.url).hostname;
    } catch {
      selfHost = null;
    }

    await recordPageview({
      path: fields?.path,
      referrer: fields?.referrer,
      destination: fields?.destination,
      userAgent: request.headers.get("user-agent"),
      selfHost,
    });
  } catch {
    // Deliberately silent. The page must not be able to tell tracking failed.
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
