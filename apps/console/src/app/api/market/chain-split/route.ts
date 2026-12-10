import { NextResponse } from "next/server";

import { endpointProvenance } from "@/lib/derived-provenance";
import { CHAIN_SPLIT } from "@/lib/market-chain-split";

/**
 * The committed weekly per-chain split (#691), served as JSON.
 *
 * Read-only: the route serves `market-chain-split.generated.json` exactly as the generator wrote it, and
 * never derives a per-chain figure. A caller that finds `incomeUsd: null` is looking at a chain the capture
 * cannot split — it is not zero, and the `status` beside it says `not measured`.
 *
 * `Cache-Control: no-store` matches the other measurement routes: a cached series row would outlive a new
 * week's append on the same URL.
 *
 * #964: the body also carries `provenance` — the artefact path, the sha256 prefix of its committed bytes and
 * the date its own `generatedAt` names. Additive: the series fields are untouched.
 */
export const dynamic = "force-static";

export async function GET() {
  return NextResponse.json({ ...CHAIN_SPLIT, provenance: endpointProvenance("/api/market/chain-split") }, {
    headers: { "Cache-Control": "no-store" },
  });
}
