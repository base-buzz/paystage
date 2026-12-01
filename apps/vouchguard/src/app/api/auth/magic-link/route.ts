import { handleMagicLinkRequest } from "../../../../lib/auth-handlers";

/**
 * `POST /api/auth/magic-link` (#607) — ask Supabase to mail a sign-in link.
 *
 * The contract lives in `lib/auth-handlers.ts` so `node --test` can assert the exact bytes: the same sentence for every
 * address, and no address anywhere in the response. `force-dynamic` because a cached answer would claim a link was sent
 * when the request never happened.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleMagicLinkRequest(request);
}
