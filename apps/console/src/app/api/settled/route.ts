import { NextResponse } from "next/server";
import { decimalToMinor, formatMinor } from "@/lib/accrual";
import { selectRows, isSupabaseConfigured } from "@/lib/supabase";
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

  // The column is selected `::text` and summed as integer micro-USDC; a float never touches the total.
  let totalMinor = 0n;
  for (const row of rows) {
    if (row.amount_usdc === null || row.amount_usdc === undefined) continue;
    try {
      totalMinor += decimalToMinor(row.amount_usdc) ?? 0n;
    } catch {
      // A shape this column should never hold is not an amount; it is already counted as unpriced below.
    }
  }
  const priced = rows.filter((r) => r.amount_usdc !== null && r.amount_usdc !== undefined).length;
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
      // Exact decimal string, not a float: 6 places because `amount_usdc` is `numeric(18,6)`.
      totalUsdc: formatMinor(totalMinor),
      // Rows written before 2026-11-17 carry no amount (#131). Summing them as zero made "35 settled,
      // 0.002 USDC" look like a measured total when it was one priced row and 34 unknowns — so the
      // count of unpriced rows is part of the answer, not a footnote.
      priced,
      withoutAmount: rows.length - priced,
      provenance,
      external,
      ours: rows.length - external,
      last: rows[0]?.ts ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
