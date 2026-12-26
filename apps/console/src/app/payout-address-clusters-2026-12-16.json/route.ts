import ARTIFACT from "@/lib/payout-address-clusters.generated.json";

/**
 * `/payout-address-clusters-2026-12-16.json` — the dated member list linked from /method (#1368).
 *
 * The body is byte-identical to ops `docs/state/payout-address-clusters-2026-12-16.json`: every shared
 * payout address with its host count, its income counted once, and the observatory's per-host
 * `payoutAddressShared` split. It is the member list behind the summary table on /method, not a second
 * grouping path: the grouping key is the address.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(ARTIFACT), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    },
  });
}
