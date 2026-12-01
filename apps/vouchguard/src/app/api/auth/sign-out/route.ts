import { handleSignOut } from "../../../../lib/auth-handlers";

/**
 * `POST /api/auth/sign-out` (#607) — clear the session cookie.
 *
 * POST, not GET: a link that signs someone out is a link a prefetcher can fire. The form in the account chip posts here.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleSignOut(request);
}
