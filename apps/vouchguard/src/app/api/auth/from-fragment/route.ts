import { handleAuthFromFragment } from "../../../../lib/auth-handlers";

/**
 * `POST /api/auth/from-fragment` — the implicit-flow magic link.
 *
 * The browser reads the fragment Supabase returned, posts the access token here once, and the server sets the same
 * httpOnly session cookie `GET /api/auth/callback?token_hash=…` sets. The token is never logged and never appears in a
 * redirect: the client strips the fragment with `history.replaceState` before this call is made.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleAuthFromFragment(request);
}
