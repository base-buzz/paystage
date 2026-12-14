import { handleSiweVerify } from "../../../../lib/siwe-handlers";

/**
 * `POST /api/siwe/verify` (#1091) — message + signature in, `vg_siwe_session` out for a wallet that owns a pass.
 *
 * Its own cookie, so the wallet door cannot overwrite an email session and sign-out can clear both.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  return handleSiweVerify(request);
}
