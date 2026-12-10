import { NextResponse } from "next/server";
import { buildX402Discovery } from "../../../../../hosted/src/x402-discovery";

/**
 * The apex's `/.well-known/x402`, re-exported from the API host's builder (#957).
 *
 * It has to answer on both hosts: agents pay the API host, directories check the apex. What it must
 * not do is answer with a second copy — the previous version of this route carried three hand-typed
 * resources while the API host carried six plus a derived seller list, so an indexer that checked the
 * apex saw a document that was wrong in exactly the way this file is supposed to prevent.
 *
 * `../../../../../hosted/src/x402-discovery` is the same module `apps/hosted/src/routes/well-known.ts`
 * calls. It assembles the seller list from `generated/x402-sellers.generated.json`, which
 * `scripts/gen-x402-sellers.mjs --check` keeps in step with the committed artefacts. There is one
 * source and two hosts.
 *
 * The API host remains the one that answers the challenge; this only advertises where to ask. The
 * apex adds no `ownershipProofs` because it does not hold the `PAYSTAGE_PAY_TO` binding — every
 * seller row already carries its own `payTo`.
 */
export const dynamic = "force-static";
export const revalidate = 3600;

export function GET() {
  return NextResponse.json(buildX402Discovery(), {
    headers: {
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}
