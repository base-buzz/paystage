import { NextResponse } from "next/server";

import { LOOP_SERIES, assertLoopSeries } from "@/lib/loop-series";

/**
 * The committed weekly loop series (#1202), served as JSON.
 *
 * Read-only: the route serves `loop-series.generated.json` exactly as the generator wrote it, and never
 * derives a closure, reliability or doubling figure. A caller that finds `merges: null` is looking at a
 * window the loop store did not measure; it is not zero, and `mergeNote` says why.
 */
export const dynamic = "force-static";

export async function GET() {
  try {
    assertLoopSeries(LOOP_SERIES);
  } catch (error) {
    return NextResponse.json(
      { error: "the published loop series is incomplete", detail: error instanceof Error ? error.message : String(error) },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(LOOP_SERIES, { headers: { "Cache-Control": "no-store" } });
}
