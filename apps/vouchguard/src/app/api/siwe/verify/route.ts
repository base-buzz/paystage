import { handleSiweVerify } from "../../../../lib/siwe-handlers";

/**
 * `POST /api/siwe/verify` (#1256) — message + signature in, `vg_session` out for a wallet that holds a pass.
 *
 * The same cookie the magic-link callback writes, so the dashboard has one notion of "signed in" whatever the door.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleSiweVerify(request);
}
