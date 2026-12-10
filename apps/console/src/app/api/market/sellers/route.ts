import { NextResponse } from "next/server";

import CENSUS from "@/lib/census.generated.json";
import {
  PAYEE_CAPTURE_DATE,
  assertSellerDisclosure,
  sellerCountDisclosure,
} from "@/lib/payee-map";

/**
 * The market's seller count as JSON (#976), with the four facts a bare numeral omits:
 * what the count is over (`countPopulation`), when it was captured (`captureDate`), what it
 * deliberately refuses (`exclusions`, each with its rule, its count, its unit and its basis),
 * and which network buckets are inside it rather than excluded (`includes`).
 *
 * The payload is not a second copy of the page's numbers: both call `sellerCountDisclosure()`
 * from `payee-map.ts`, and the test compares the two exclusion lists by rule id and count.
 * `assertSellerDisclosure` runs here as it does on the page, so a field cannot be dropped from
 * the endpoint without the route failing as well.
 */
export const dynamic = "force-static";

export function GET(): Response {
  const disclosure = sellerCountDisclosure();
  try {
    assertSellerDisclosure(disclosure);
  } catch (error) {
    return NextResponse.json(
      {
        schema: "paystage-seller-count/v1",
        error: "the published seller count is incomplete",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const totals = CENSUS.supply.listingTotals;
  return NextResponse.json(
    {
      schema: "paystage-seller-count/v1",
      count: disclosure.count,
      countPopulation: disclosure.countPopulation,
      captureDate: disclosure.captureDate,
      exclusions: disclosure.exclusions,
      includes: {
        testnetAccepts: totals.testnet,
        unclassifiedAccepts: totals.unclassified,
        mainnetAccepts: totals.mainnet,
        allAccepts: totals.all,
        note:
          "Testnet and unclassified accepts are inside this payee count and deliberately not subtracted: a payee " +
          "is an address, not a listing, so a network split would double-count an address advertising on both. " +
          "The mainnet-only accepts total excludes them separately (#941).",
      },
      source: {
        artefact: "apps/console/src/lib/census.generated.json",
        capture: "2026-12-05 supply snapshot",
        derivation: "scripts/lib/census.mjs deriveSupplyCensus()",
        revision: "#976",
        captureDate: PAYEE_CAPTURE_DATE,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
