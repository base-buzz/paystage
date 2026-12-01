import { NextResponse } from "next/server";
import { recordPageview } from "@/lib/pageview";

export const dynamic = "force-dynamic";

/**
 * One landing-page view, recorded as an `events` row (#407).
 *
 * Always answers **204**: a malformed body, a missing service key, a database error and a rejected path are all
 * the same outcome from the browser's side. The response says nothing about whether a row was written, because
 * that is not the page's business and a tracking failure must never become a visible failure.
 *
 * The body is read defensively: `{ path }`, a string, no cookies, no IP, no referrer. The raw user-agent is
 * passed to the classifier and dropped there — only the class is stored.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const path = (body as { path?: unknown } | null)?.path;
    await recordPageview({ path, userAgent: request.headers.get("user-agent") });
  } catch {
    // Deliberately silent. The page must not be able to tell tracking failed.
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
