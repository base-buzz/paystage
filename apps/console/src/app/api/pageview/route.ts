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
 * The body is read defensively: `{ path, referrer?, destination? }`, a string and two optional declared property
 * labels; no cookies, no IP, no `Referer` header. The raw user-agent is passed to the classifier and dropped there —
 * only the class is stored. `referrer` and `destination` are values our own page sends, not anything inferred from the
 * request.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const fields = (body ?? {}) as { path?: unknown; referrer?: unknown; destination?: unknown };
    await recordPageview({
      path: fields.path,
      userAgent: request.headers.get("user-agent"),
      // Reading these two from the body is the whole point: the `Referer` header is never consulted.
      referrer: fields.referrer,
      destination: fields.destination,
    });
  } catch {
    // Deliberately silent. The page must not be able to tell tracking failed.
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
