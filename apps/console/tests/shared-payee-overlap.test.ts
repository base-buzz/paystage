import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { SharedSellerOverlapPanel } from "@/components/SharedSellerOverlapPanel";
import { PayerOverlapTop8 } from "@/components/board-site/PayerOverlapTop8";
import { SharedSellerOverlapCallout } from "@/components/board-site/SharedSellerOverlapCallout";
import {
  SHARED_SELLER_OVERLAP,
  SHARED_SELLER_OVERLAP_LABELS,
  assertSharedSellerOverlapTraceable,
  type SharedSellerOverlapRecord,
} from "@/lib/shared-payee-overlap";

/**
 * #1949 / R807 (read 2026-12-24) — the shared seller row and its overlap.
 *
 * The 6 senders paying both 0x480cd4 and 0x3574 are multi-seller x402scan buyers (unique_sellers
 * 24–352); only 27 of their 15,912 transfers go to the shared address. The 46 listed buyers send
 * 188 of 18,262 to the shared address and 84% to 765 other seller rows. x402scan seller rows are
 * address-only and the overlap is not the shared payee's demand.
 */
function cloneCapture(): SharedSellerOverlapRecord {
  return JSON.parse(JSON.stringify(SHARED_SELLER_OVERLAP)) as SharedSellerOverlapRecord;
}

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1949 the shared seller row and its overlap", () => {
  it("pins the record from the R807 capture with read date 2026-12-24", () => {
    expect(SHARED_SELLER_OVERLAP.schema).toBe("paystage-shared-payee-overlap/v1");
    expect(SHARED_SELLER_OVERLAP.row).toBe(1949);
    expect(SHARED_SELLER_OVERLAP.subject).toBe("R807");
    expect(SHARED_SELLER_OVERLAP.measured_on).toBe("2026-12-24");
    expect(SHARED_SELLER_OVERLAP.source.read_on).toBe("2026-12-24");
    expect(SHARED_SELLER_OVERLAP.source.file).toContain("r807-overlap-senders-2026-12-24.json");
    expect(SHARED_SELLER_OVERLAP.source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(SHARED_SELLER_OVERLAP.captured_at.startsWith("2026-12-24T")).toBe(true);
  });

  it("pins the 6 overlap senders, the 46 listed buyers and the address-only seller rows", () => {
    expect(SHARED_SELLER_OVERLAP.overlap_six).toMatchObject({
      senders: 6,
      all_listed_x402scan_buyers: true,
      unique_sellers_min: 24,
      unique_sellers_max: 352,
      transfers_7d: 15912,
      distinct_payees: 1374,
      to_shared: 27,
      to_own: 11,
      x402scan_seller_payees: 744,
      transfers_to_sellers: 13423,
    });
    expect(SHARED_SELLER_OVERLAP.overlap_six.unique_sellers).toEqual([24, 45, 45, 120, 145, 352]);
    expect(SHARED_SELLER_OVERLAP.forty_six).toMatchObject({
      listed_buyers: 46,
      transfers_7d: 18262,
      distinct_payees: 1436,
      to_shared: 188,
      to_own: 11,
      x402scan_seller_payees: 765,
      transfers_to_sellers: 15357,
    });
    expect(SHARED_SELLER_OVERLAP.x402scan_seller_rows.address_only).toBe(true);
    expect(SHARED_SELLER_OVERLAP.x402scan_seller_rows.host_name_field).toBe(false);
    const rows = SHARED_SELLER_OVERLAP.x402scan_seller_rows.rows;
    expect(rows.find((row) => row.short === "0x480cd4")).toMatchObject({
      tx_count: 24,
      unique_buyers: 10,
      total_amount_usd: 23.662,
    });
    expect(rows.find((row) => row.short === "0x3574")).toMatchObject({
      tx_count: 5,
      unique_buyers: 4,
      total_amount_usd: 0.007028,
    });
    expect(SHARED_SELLER_OVERLAP.addresses.shared.address.toLowerCase()).toMatch(/^0x480cd4/);
    expect(SHARED_SELLER_OVERLAP.addresses.own.address.toLowerCase()).toMatch(/^0x3574/);
  });

  it("labels the overlap with the numbers and refuses a named x402scan seller", () => {
    const labels = SHARED_SELLER_OVERLAP_LABELS;
    expect(labels.headline).toContain("The overlap is not the shared payee's demand");
    expect(labels.headline).toContain("6 senders paying both payees are multi-seller x402scan buyers");
    expect(labels.headline).toContain("unique_sellers 24–352");
    expect(labels.headline).toContain("27 of their 15,912 transfers");
    expect(labels.headline).toContain("go to the shared address");

    expect(labels.six_buyers).toContain("6 overlapping senders");
    expect(labels.six_buyers).toContain("all listed x402scan buyers");
    expect(labels.six_buyers).toContain("unique_sellers 24, 45, 45, 120, 145, 352");
    expect(labels.six_buyers).toContain("15,912 Base USDC transfers to 1,374 payees");
    expect(labels.six_buyers).toContain("27 to the shared 0x480cd4");
    expect(labels.six_buyers).toContain("13,423 (84%)");

    expect(labels.listed_buyers).toContain("46 listed buyers");
    expect(labels.listed_buyers).toContain("18,262 transfers");
    expect(labels.listed_buyers).toContain("188 to the shared address");
    expect(labels.listed_buyers).toContain("84% (15,357) to 765 other x402scan seller rows");

    expect(labels.seller_rows).toContain("x402scan seller rows are address-only");
    expect(labels.seller_rows).toContain("no host/name field");
    expect(labels.seller_rows).toContain("0x480cd4 = 24 tx · 10 buyers · $23.66");
    expect(labels.seller_rows).toContain("0x3574 = 5 tx · 4 buyers · $0.007");
    expect(labels.seller_rows).toContain("x402scan names neither moonbeam nor bitrefill");

    expect(labels.rule).toContain("The overlap is not the shared payee's demand");
    expect(labels.rule).toContain("not moonbeam or bitrefill customers");

    for (const copy of Object.values(labels)) {
      expect(copy).not.toMatch(/x402scan[^.]{0,40}\bnames?\s+(?:moonbeam|bitrefill)\b/i);
      expect(copy).not.toMatch(/\boverlap is the shared payee's demand\b/i);
      expect(copy).not.toMatch(/\b6 senders are moonbeam or bitrefill customers\b/i);
    }
  });

  it("refuses a record whose parts disagree, and the render guard runs before the copy", () => {
    expect(() => assertSharedSellerOverlapTraceable()).not.toThrow();

    const date = cloneCapture();
    date.measured_on = "2026-12-25";
    expect(() => assertSharedSellerOverlapTraceable(date)).toThrow(/measured_on/);

    const addressOnly = cloneCapture();
    addressOnly.x402scan_seller_rows.address_only = false;
    expect(() => assertSharedSellerOverlapTraceable(addressOnly)).toThrow(/address_only/);

    const buyers = cloneCapture();
    buyers.x402scan_seller_rows.rows[0].unique_buyers = 11;
    expect(() => assertSharedSellerOverlapTraceable(buyers)).toThrow(/0x480cd4 unique_buyers/);

    const transfers = cloneCapture();
    transfers.overlap_six.transfers_7d = 15913;
    expect(() => assertSharedSellerOverlapTraceable(transfers)).toThrow(/transfers_7d/);

    const headline = cloneCapture();
    headline.labels.headline = headline.labels.headline.replace("not the shared payee's demand", "the shared payee's demand");
    expect(() => assertSharedSellerOverlapTraceable(headline)).toThrow(/not the shared payee's demand/);
  });

  it("renders the label on the 402board overlap section and the /market/payees panel", () => {
    const callout = renderToStaticMarkup(createElement(SharedSellerOverlapCallout));
    expect(callout).toContain("data-shared-seller-overlap");
    expect(callout).toContain('data-shared-seller-capture-date="2026-12-24"');
    expect(textOf(callout)).toContain("The shared seller row and the overlap — R807, read 2026-12-24");
    expect(textOf(callout)).toContain("x402scan names neither moonbeam nor bitrefill for these rows.");
    expect(textOf(callout)).toContain("address-only");
    expect(textOf(callout)).toContain("not the shared payee's demand");

    const board = renderToStaticMarkup(createElement(PayerOverlapTop8));
    expect(board).toContain("data-shared-seller-overlap");
    expect(textOf(board)).toContain("The overlap is not the shared payee's demand");
    expect(textOf(board)).toContain("27 of their 15,912 transfers");

    const panel = renderToStaticMarkup(createElement(SharedSellerOverlapPanel));
    expect(panel).toContain('id="shared-seller-overlap"');
    expect(panel).toContain('data-shared-seller-capture-date="2026-12-24"');
    expect(textOf(panel)).toContain("R807 · the shared seller row · read 2026-12-24");
    expect(textOf(panel)).toContain("The 46 listed buyers of the shared address");
    expect(textOf(panel)).toContain("0x480cd4 = 24 tx · 10 buyers · $23.66");

    const page = renderToStaticMarkup(createElement(PayeeMarketPage));
    expect(page).toContain('id="shared-seller-overlap"');
    expect(textOf(page)).toContain("The overlap is not the shared payee's demand");
    expect(textOf(page)).toContain("The 6 overlapping senders are all listed x402scan buyers");
  });
});
