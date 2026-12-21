import { describe, expect, it } from "vitest";

import fixture from "./fixtures/settlement-attribution-r806.json";
import {
  ATTRIBUTION_KEY,
  NON_ATTRIBUTION_KEYS,
  SETTLEMENT_ATTRIBUTION_RULE,
  SHARED_PAYEE_BITREFILL_MOONBEAM,
  SHARED_UNATTRIBUTED_LABEL,
  attributeTransfer,
  attributeTransfers,
  countBySeller,
  normalizeAddress,
  type AttributionTransfer,
} from "@/lib/settlement-attribution";

/**
 * #1864 / R806 / R803 — the recipient attributes, and nothing else does.
 *
 * The fixture is the worked case: one settler sends to ax1 and then xpay at consecutive nonces,
 * and a shared payee (`0x480cd4…`, bitrefill + moonbeam) is only split when a listed buyer names
 * exactly one host. The negative cases are the point: swapping the settler or the nonce must not
 * move a transfer between sellers.
 */
const transfers: (AttributionTransfer & { case: string; expected: { kind: string; seller: string | null } })[] =
  fixture.transfers;

const asTransfer = (row: (typeof transfers)[number]): AttributionTransfer => ({
  tx: row.tx,
  block: row.block,
  settler: row.settler,
  nonce: row.nonce,
  tokenSender: row.tokenSender,
  payTo: row.payTo,
});

describe("#1864 the attribution fixture: recipient only, shared payee unattributed", () => {
  it("attributes every fixture transfer exactly as its recipient (or a listed buyer) says", () => {
    for (const row of transfers) {
      const got = attributeTransfer(asTransfer(row), fixture.payees, fixture.buyers);
      expect({ kind: got.kind, seller: got.seller }, row.case).toEqual(row.expected);
    }
  });

  it("one settler sends to ax1 and xpay at consecutive nonces, and each lands by its recipient", () => {
    const settler = "0x625d8a65134079f8faaac39a7947c73d93c6ac39";
    const rows = transfers.filter((row) => (row.settler ?? "").toLowerCase() === settler);
    const nonces = rows.map((row) => Number(row.nonce));
    expect(rows.length).toBeGreaterThan(2);
    expect(nonces).toEqual([...nonces].sort((a, b) => a - b));
    const sellers = rows.map((row) => attributeTransfer(asTransfer(row), fixture.payees, fixture.buyers).seller);
    expect(new Set(sellers)).toEqual(new Set(["ax1", "xpay", "next.moonbeam.network", null]));
  });

  it("never lets the settler address or the nonce order change the seller", () => {
    for (const row of transfers) {
      const base = attributeTransfer(asTransfer(row), fixture.payees, fixture.buyers);
      const movedSettler = attributeTransfer(
        { ...asTransfer(row), settler: "0x14fda13953aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
        fixture.payees,
        fixture.buyers,
      );
      const movedNonce = attributeTransfer({ ...asTransfer(row), nonce: Number(row.nonce) + 999_999 }, fixture.payees, fixture.buyers);
      expect(movedSettler.seller, row.case).toBe(base.seller);
      expect(movedNonce.seller, row.case).toBe(base.seller);
      expect(movedSettler.kind, row.case).toBe(base.kind);
    }
  });

  it("never lets the token sender attribute a payee that belongs to one seller", () => {
    const ax1 = transfers.find((row) => row.expected.seller === "ax1")!;
    for (const sender of ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222", null]) {
      const got = attributeTransfer({ ...asTransfer(ax1), tokenSender: sender }, fixture.payees, fixture.buyers);
      expect(got.seller).toBe("ax1");
      expect(got.kind).toBe("recipient");
    }
  });

  it("labels the bitrefill+moonbeam payee shared and never credits either host without a buyer", () => {
    const shared = normalizeAddress(SHARED_PAYEE_BITREFILL_MOONBEAM)!;
    const listedOne = attributeTransfer(
      { tx: "0x1", block: 1, settler: null, nonce: null, tokenSender: "0x1111111111111111111111111111111111111111", payTo: shared },
      fixture.payees,
      fixture.buyers,
    );
    expect(listedOne.kind).toBe("buyer-side");
    expect(listedOne.seller).toBe("next.moonbeam.network");

    const noBuyer = attributeTransfer(
      { tx: "0x2", block: 2, settler: null, nonce: null, tokenSender: "0x9999999999999999999999999999999999999999", payTo: shared },
      fixture.payees,
      fixture.buyers,
    );
    expect(noBuyer.kind).toBe("shared-unattributed");
    expect(noBuyer.seller).toBeNull();
    expect(noBuyer.candidateSellers).toEqual(["api.bitrefill.com", "next.moonbeam.network"]);
    expect(noBuyer.label.startsWith(SHARED_UNATTRIBUTED_LABEL)).toBe(true);
  });

  it("with no buyer list at all, a shared payee is unattributed", () => {
    const got = attributeTransfer(
      {
        tx: "0x3",
        block: 3,
        settler: null,
        nonce: null,
        tokenSender: "0x1111111111111111111111111111111111111111",
        payTo: SHARED_PAYEE_BITREFILL_MOONBEAM,
      },
      fixture.payees,
    );
    expect(got.kind).toBe("shared-unattributed");
    expect(got.seller).toBeNull();
    expect(got.buyer?.listed).toBe(false);
  });

  it("an unknown payee is unattributed, not guessed from the sender", () => {
    const got = attributeTransfer(
      {
        tx: "0x4",
        block: 4,
        settler: "0x625d8a65134079f8faaac39a7947c73d93c6ac39",
        nonce: 1,
        tokenSender: "0x1111111111111111111111111111111111111111",
        payTo: "0x4444444444444444444444444444444444444444",
      },
      fixture.payees,
      fixture.buyers,
    );
    expect(got.kind).toBe("unknown-payee");
    expect(got.seller).toBeNull();
  });

  it("counts per seller and leaves the shared remainder out of every seller row", () => {
    const counts = countBySeller(attributeTransfers(transfers.map(asTransfer), fixture.payees, fixture.buyers));
    expect(counts.sellers).toEqual({ ax1: 2, xpay: 1, "next.moonbeam.network": 2 });
    expect(counts.unassigned).toBe(3);
    expect(counts.sharedUnattributed).toBe(3);
  });

  it("states the key it uses and the three keys it refuses", () => {
    expect(ATTRIBUTION_KEY).toContain("payTo");
    expect(NON_ATTRIBUTION_KEYS).toEqual(["settler address (tx.from)", "nonce order", "token sender (Transfer from)"]);
    expect(SETTLEMENT_ATTRIBUTION_RULE).toContain("shared/unattributed");
  });
});
