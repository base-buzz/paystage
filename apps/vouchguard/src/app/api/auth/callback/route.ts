import { handleAuthCallback } from "../../../../lib/auth-handlers";

/**
 * `GET /api/auth/callback` (#607) — exchange the link's token and set the httpOnly session cookie.
 *
 * A refusal is a redirect to `/signin?error=<code>` with no cookie, so the page can name the reason. The route never
 * logs the token it was handed.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return handleAuthCallback(request);
}
