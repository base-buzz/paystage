import { NextResponse } from "next/server";
import { selectRows, isSupabaseConfigured } from "@/lib/supabase";
import { settledTotals, type SettledRow } from "@/lib/settled";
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
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

type Row = SettledRow;

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ configured: false }, { headers: { "cache-control": "no-store" } });
  }

  // `amount_usdc::text` (#1106): PostgREST decodes `numeric` as a JSON float otherwise, and the total below
  // is integer arithmetic. The cast keeps the exact decimal string the database stores.
  const rows = await selectRows<Row>(
    "events",
    "select=amount_usdc::text,ts,source&decision=eq.settled&order=ts.desc&limit=500",
  );

  if (rows === null) {
    return NextResponse.json({ configured: true, error: "unreadable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }

  // BigInt micro-USDC, then one exact decimal string: the same decoder the accrual and the board use.
  const totals = settledTotals(rows);
  const priced = totals.priced;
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
      // The exact decimal string, not a float. `totalMinor` rides beside it so a consumer never has to
      // parse the string to do integer arithmetic.
      totalUsdc: totals.totalUsdc,
      totalMinor: totals.totalMinor.toString(),
      // Rows written before 2026-11-17 carry no amount (#131). Summing them as zero made "35 settled,
      // 0.002 USDC" look like a measured total when it was one priced row and 34 unknowns — so the
      // count of unpriced rows is part of the answer, not a footnote.
      priced,
      withoutAmount: totals.withoutAmount,
      provenance,
      external,
      ours: rows.length - external,
      last: rows[0]?.ts ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
