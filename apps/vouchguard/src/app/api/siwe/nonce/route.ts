import { handleSiweNonce } from "../../../../lib/siwe-handlers";

/**
 * `GET /api/siwe/nonce` (#1256) — issue a sealed, five-minute, single-use challenge.
 *
 * The same pattern as the console's route: the nonce is returned for the message *and* sealed into an httpOnly cookie, so
 * verify can tell whether the client it is talking to is the one that asked.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return handleSiweNonce(request);
}
