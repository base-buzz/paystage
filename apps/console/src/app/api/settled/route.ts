import { NextResponse } from "next/server";
import { selectRows, isSupabaseConfigured } from "@/lib/supabase";
import { asAmount } from "@/lib/numeric";
import {
  emptyProvenanceCounts,
  isOwnProvenance,
  normalizeSource,
  PROVENANCE_LABELS,
} from "@/lib/provenance";

/**
 * Settled totals, as data rather than as part of the page.
 *
 * The lander used to render this in an async server component, which added `revalidate` to a page that
 * was otherwise fully static — and a static page with incremental regeneration needs a cache binding
 * the console Worker does not have. The result was a 500 on the apex in production and a clean 200
 * locally, because the local standalone server has that cache and Workers does not.
 *
 * Keeping the page static and fetching this from the browser avoids the whole class of problem: no ISR,
 * no build-time credentials, and the failure mode is a blank strip rather than a dead homepage.
 *
 * The service key stays server-side; the browser never sees it.
 *
 * `amount_usdc::text` is deliberate: PostgREST would otherwise decode `numeric` as a JSON number, and
 * `asAmount` is the one decoder allowed to turn that exact decimal text into a float for display. A
 * value it cannot read is counted in `unreadable` and left out of the total — never summed as zero.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

type Row = { amount_usdc: string | null; ts: string; source: string };

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ configured: false }, { headers: { "cache-control": "no-store" } });
  }

  const rows = await selectRows<Row>(
    "events",
    "select=amount_usdc::text,ts,source&decision=eq.settled&order=ts.desc&limit=500",
  );

  if (rows === null) {
    return NextResponse.json({ configured: true, error: "unreadable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }

  let total = 0;
  let priced = 0;
  let unreadable = 0;
  let withoutAmount = 0;
  for (const row of rows) {
    if (row.amount_usdc === null || row.amount_usdc === undefined) {
      withoutAmount += 1;
      continue;
    }
    const amount = asAmount(row.amount_usdc);
    if (amount === null) {
      unreadable += 1;
      continue;
    }
    total += amount;
    priced += 1;
  }

  // Old rows still store `real`/`synthetic`/`test`; map both vocabularies before counting. // provenance-wording: stored-value
  const provenance = emptyProvenanceCounts();
  for (const row of rows) provenance[normalizeSource(row.source)] += 1;
  const external = PROVENANCE_LABELS.filter((label) => !isOwnProvenance(label)).reduce(
    (sum, label) => sum + provenance[label],
    0,
  );

  return NextResponse.json(
    {
      configured: true,
      settled: rows.length,
      totalUsdc: Number(total.toFixed(4)),
      // Rows written before 2026-11-17 carry no amount (#131). Summing them as zero made "35 settled,
      // 0.002 USDC" look like a measured total when it was one priced row and 34 unknowns — so the
      // count of unpriced rows is part of the answer, not a footnote. A stored value that cannot be
      // decoded is a third case: it is `unreadable`, not "no amount written".
      priced,
      withoutAmount,
      unreadable,
      provenance,
      external,
      ours: rows.length - external,
      last: rows[0]?.ts ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
