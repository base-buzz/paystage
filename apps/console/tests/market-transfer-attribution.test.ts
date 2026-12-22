import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeePage from "@/app/board-site/p/[payee]/page";
import ChainSplitPage from "@/app/market/chain-split/page";
import PayeeMarketPage from "@/app/market/payees/page";
import { PayeeSourceSetPanel } from "@/components/PayeeSourceSetPanel";
import {
  SELLER_ATTRIBUTION_KEY,
  SELLER_ATTRIBUTION_NOT_KEY,
  SHARED_UNATTRIBUTED_LABEL,
  attributionKeyProblems,
  attributionLabel,
  attributionSentence,
  attributeTransfer,
  classifyRecipient,
  sharedPayeeHostLabel,
  type TransferAttributionOptions,
  type TransferLike,
  type TransferSellerAttribution,
} from "@/lib/market-transfer-attribution";
import fixture from "./fixtures/transfer-attribution-fixture.json";

const BUYER_SELLERS = new Map<string, string[]>(Object.entries(fixture.buyerSellers));
const OPTIONS: TransferAttributionOptions = { buyerSellers: BUYER_SELLERS };
const TRANSFERS = fixture.transfers as TransferLike[];
const PAYEES = fixture.payees;
const SETTLER = fixture.settler;

const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/");

/**
 * #1864 — the fixture one settler sends to ax1 and xpay at consecutive nonces.
 * If the code ever keys on the settler, the nonce order or the token sender, the invariant's
 * mutation checks and the expected outcomes below fail.
 */
describe("#1864 a transfer is attributed to a seller by its recipient only", () => {
  it("attributes the same settler's consecutive-nonce transfers to ax1 and xpay by recipient", () => {
    const got = TRANSFERS.map((transfer) => attributeTransfer(transfer, OPTIONS));
    expect(attributionKeyProblems(TRANSFERS, OPTIONS)).toEqual([]);

    expect(got[0]).toMatchObject({
      key: SELLER_ATTRIBUTION_KEY,
      recipient: PAYEES.ax1,
      kind: "seller",
      seller: "ax1-new.vercel.app",
      sellerPayee: PAYEES.ax1,
    });
    expect(got[1]).toMatchObject({
      key: SELLER_ATTRIBUTION_KEY,
      recipient: PAYEES.xpay,
      kind: "seller",
      seller: "www.api-xpay.com",
      sellerPayee: PAYEES.xpay,
    });

    const firstTwo = TRANSFERS.slice(0, 2);
    expect(firstTwo.map((transfer) => transfer.txFrom)).toEqual([SETTLER, SETTLER]);
    expect(firstTwo.map((transfer) => transfer.nonce)).toEqual([41, 42]);
    // Grouping by settler gives one owner for both transfers; the recipient gives two sellers.
    expect(new Set(firstTwo.map((transfer) => transfer.txFrom)).size).toBe(1);
    expect(new Set(got.slice(0, 2).map((result) => result.seller))).toEqual(
      new Set(["ax1-new.vercel.app", "www.api-xpay.com"]),
    );
  });

  it("matches every fixture case, including the buyer side carried separately", () => {
    const got = TRANSFERS.map((transfer) => attributeTransfer(transfer, OPTIONS));
    const expected = fixture.expected as Array<Record<string, unknown>>;
    expect(got).toHaveLength(expected.length);
    for (let index = 0; index < expected.length; index += 1) {
      const want = expected[index];
      const have = got[index];
      expect(have.kind, `case ${index}`).toBe(want.kind);
      expect(have.seller, `case ${index}`).toBe(want.seller);
      expect(have.sellerPayee, `case ${index}`).toBe(want.sellerPayee);
      expect(have.candidateHosts, `case ${index}`).toEqual(want.candidateHosts);
      expect(have.buyerSide.kind, `case ${index}`).toBe(want.buyerSideKind);
      if (Array.isArray(want.buyerSideSellers)) {
        expect(have.buyerSide.sellers, `case ${index}`).toEqual(want.buyerSideSellers);
      }
    }
  });

  it("labels 0x480cd4 (bitrefill+moonbeam) shared/unattributed, not ax1, xpay or bitrefill", () => {
    const shared = classifyRecipient(PAYEES.shared);
    expect(shared.kind).toBe("shared");
    expect(shared.seller).toBeNull();
    expect(shared.sellerPayee).toBeNull();
    expect(shared.candidateHosts).toEqual(["api.bitrefill.com", "next.moonbeam.network"]);
    expect(attributionLabel(shared)).toBe(SHARED_UNATTRIBUTED_LABEL);
    for (const wrong of ["ax1-new.vercel.app", "www.api-xpay.com", "api.bitrefill.com", "next.moonbeam.network"]) {
      expect(shared.seller).not.toBe(wrong);
    }

    const sharedWithBuyer = attributeTransfer(TRANSFERS[2], OPTIONS);
    expect(sharedWithBuyer.kind).toBe("shared");
    expect(sharedWithBuyer.seller).toBeNull();
    expect(sharedWithBuyer.buyerSide).toMatchObject({
      source: "x402scan",
      kind: "one-seller",
      sellers: ["buyer-named-seller.example"],
    });
    expect(attributeTransfer(TRANSFERS[3], OPTIONS).buyerSide.kind).toBe("not-listed");
    expect(attributeTransfer(TRANSFERS[4], OPTIONS)).toMatchObject({
      kind: "seller",
      seller: "next.moonbeam.network",
      sellerPayee: PAYEES.moonbeam,
    });
  });

  it("does not attribute a report-only payoutAddress that no 402 challenge names", () => {
    const reportOnly = classifyRecipient("0x1caa1962428382106eb3f29b9719bdf797621c90");
    expect(reportOnly.kind).toBe("unattributed");
    expect(reportOnly.seller).toBeNull();
  });

  it("fails the invariant when the code keys on the settler, the nonce order or the token sender", () => {
    const base = (transfer: TransferLike): TransferSellerAttribution => attributeTransfer(transfer, OPTIONS);
    const isFleetRecipient = (transfer: TransferLike) =>
      transfer.to.toLowerCase() === PAYEES.ax1 || transfer.to.toLowerCase() === PAYEES.xpay;

    const bySettler = (transfer: TransferLike): TransferSellerAttribution => {
      if (transfer.txFrom !== SETTLER || !isFleetRecipient(transfer)) return base(transfer);
      return { ...base(transfer), kind: "seller", seller: "ax1-new.vercel.app", sellerPayee: PAYEES.ax1 };
    };
    expect(attributionKeyProblems(TRANSFERS, OPTIONS, bySettler).some((problem) => /settler address/.test(problem.message))).toBe(true);

    const byNonce = (transfer: TransferLike): TransferSellerAttribution => {
      if (!isFleetRecipient(transfer)) return base(transfer);
      const odd = Number(transfer.nonce) % 2 === 1;
      return {
        ...base(transfer),
        kind: "seller",
        seller: odd ? "ax1-new.vercel.app" : "www.api-xpay.com",
        sellerPayee: odd ? PAYEES.ax1 : PAYEES.xpay,
      };
    };
    expect(attributionKeyProblems(TRANSFERS, OPTIONS, byNonce).some((problem) => /nonce order/.test(problem.message))).toBe(true);

    const byTokenSender = (transfer: TransferLike): TransferSellerAttribution => {
      if (!isFleetRecipient(transfer)) return base(transfer);
      const isAx1Buyer = transfer.from.toLowerCase() === fixture.buyers.ax1;
      return {
        ...base(transfer),
        kind: "seller",
        seller: isAx1Buyer ? "ax1-new.vercel.app" : "www.api-xpay.com",
        sellerPayee: isAx1Buyer ? PAYEES.ax1 : PAYEES.xpay,
      };
    };
    expect(
      attributionKeyProblems(TRANSFERS, OPTIONS, byTokenSender).some((problem) => /token sender/.test(problem.message)),
    ).toBe(true);
  });
});

describe("#1864 the market page shows the rule and the shared payee as unattributed", () => {
  const page = decode(renderToStaticMarkup(createElement(PayeeMarketPage)));
  const panel = decode(renderToStaticMarkup(createElement(PayeeSourceSetPanel)));

  it("prints the recipient key and the forbidden keys", () => {
    expect(page).toContain("data-transfer-attribution-rule");
    expect(page).toContain("data-transfer-attribution-key-sentence");
    expect(page).toContain("the payTo in the 402");
    expect(page).toContain(SELLER_ATTRIBUTION_NOT_KEY);
    expect(panel).toContain("data-transfer-attribution-not-key");
    expect(page).toContain("settler address");
    expect(page).toContain("nonce order");
    expect(page).toContain("token sender");
  });

  it("labels 0x480cd4 shared/unattributed with both candidate hosts and the x402scan buyer-side link", () => {
    expect(page).toContain(`data-shared-recipient-unattributed="${PAYEES.shared}"`);
    expect(page).toContain('data-transfer-attribution-kind="shared"');
    expect(page).toContain("shared/unattributed");
    expect(page).toContain("api.bitrefill.com");
    expect(page).toContain("next.moonbeam.network");
    expect(page).toContain("x402scan buyer list");
    expect(page).toContain("46 (4.5%)");
    // The prose shortens the address (a 42-character hex string wraps mid-word at 390px); the full value stays in the data attribute.
    expect(page).toContain("Shared payee 0x480c…846a");
    expect(attributionSentence(classifyRecipient(PAYEES.shared))).not.toContain(PAYEES.shared);
  });

  it("renders the shared notice on the payee profile page too", async () => {
    const html = decode(renderToStaticMarkup(await PayeePage({ params: Promise.resolve({ payee: PAYEES.shared }) })));
    expect(html).toContain(`data-shared-recipient-unattributed="${PAYEES.shared}"`);
    expect(html).toContain("shared/unattributed");
    expect(html).toContain("not attributed to any one host");
  });

  it("labels moonbeam and bitrefill rows on /market/chain-split shared/unattributed, not one host", () => {
    const html = decode(renderToStaticMarkup(createElement(ChainSplitPage)));
    expect(html).toContain('data-shared-payee-host="next.moonbeam.network"');
    expect(html).toContain('data-shared-payee-host="api.bitrefill.com"');
    expect(html).toContain("shared/unattributed on chain");
    expect(sharedPayeeHostLabel("next.moonbeam.network")).toContain("shared/unattributed on chain");
    expect(sharedPayeeHostLabel("api.bitrefill.com")).toContain("shared/unattributed on chain");
    expect(sharedPayeeHostLabel("ax1-new.vercel.app")).toBeNull();
  });
});
