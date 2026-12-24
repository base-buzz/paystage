import { NextResponse } from "next/server";

import { SHAPE } from "@/lib/market-shape";

/**
 * The committed shape curve (#1178), served as JSON.
 *
 * Read-only: the route serves `market-shape.generated.json` exactly as the generator wrote it,
 * including the append-only series, the five thresholds per capture, the capture date and the
 * named excluded outlier.
 */
export const dynamic = "force-static";

export async function GET() {
  return NextResponse.json(SHAPE, {
    headers: { "Cache-Control": "no-store" },
  });
}
