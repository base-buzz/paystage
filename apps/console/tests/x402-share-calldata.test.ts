import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CALLDATA_JSON from "@/lib/x402-share-calldata.generated.json";
import { X402ShareFigure } from "@/components/X402ShareFigure";
import {
  EVIDENCE_SCHEMA,
  TRANSFER_WITH_AUTHORIZATION_SELECTOR,
  X402_PERMIT2_PROXY_SELECTOR,
  readCalldataEvidence,
  shareClaimProblem,
  type CalldataEvidence,
} from "@/lib/x402-share-calldata";

/**
 * #2002 — **the share note states the calldata evidence, and a share claim that quotes none is red.**
 *
 * The share counts USDC transfers to known payees; it does not say how the payment was made. R849 read
 * the transaction calldata in the penny band: almost all of it is an EIP-3009
 * `transferWithAuthorization`, a little is the x402 Permit2 proxy, a handful is a plain transfer. The
 * tests below pin that evidence to its committed artefact, pin the witness's stated limit (the HTTP
 * `PAYMENT-SIGNATURE` header is not on chain), and prove the guard turns red on a bare percentage.
 *
 * Offline: committed bytes and literals, no network.
 */
const committed = (): CalldataEvidence => readCalldataEvidence(structuredClone(CALLDATA_JSON));

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("committed calldata evidence", () => {
  it("reads through the typed reader and re-derives every share from its count", () => {
    const evidence = committed();
    expect(evidence.schema).toBe(EVIDENCE_SCHEMA);
    expect(evidence.researchId).toBe("R849");
    const total = evidence.band.transfers;
    expect(total).toBe(12911);
    expect(evidence.classes.reduce((sum, entry) => sum + entry.count, 0)).toBe(total);
    for (const entry of evidence.classes) {
      expect(entry.share).toBeCloseTo(entry.count / total, 12);
    }
    expect(evidence.transferWithAuthorization.count).toBe(12744);
    expect(evidence.transferWithAuthorization.selector).toBe(TRANSFER_WITH_AUTHORIZATION_SELECTOR);
    expect(evidence.classes.find((entry) => entry.id === "x402Permit2Proxy")?.selector).toBe(X402_PERMIT2_PROXY_SELECTOR);
    expect(evidence.settlementPath.count).toBe(12898);
    expect(evidence.settlementPath.share).toBeCloseTo(12898 / total, 12);
    expect(evidence.plainTransfer.count).toBe(5);
  });

  it("credits AX1 wholly to EIP-3009 and no plain transfer", () => {
    const evidence = committed();
    expect(evidence.ax1.payTo).toBe("0x7284d41b5b852f2bd4c99bdf95043d84452d299c");
    expect(evidence.ax1.transfers).toBe(10338);
    expect(evidence.ax1.transferWithAuthorization).toBe(10338);
    expect(evidence.ax1.plainTransfer).toBe(0);
    expect(evidence.ax1.shareTransferWithAuthorization).toBe(1);
    expect(evidence.ax1.percentTransferWithAuthorization).toBe("100%");
  });

  it("names the calldata witness and says the HTTP PAYMENT-SIGNATURE header is not on chain", () => {
    const evidence = committed();
    expect(evidence.witness.what).toMatch(/calldata/i);
    expect(evidence.witness.whatItDoesNotShow).toMatch(/PAYMENT-SIGNATURE/);
    expect(evidence.witness.whatItDoesNotShow).toMatch(/not on chain/);
    expect(evidence.note).toContain(evidence.witness.whatItDoesNotShow);
  });

  it("quotes the evidence in its claim: the EIP-3009 share and fraction, the settlement path, the plain share", () => {
    const evidence = committed();
    expect(evidence.claim).toContain("EIP-3009 transferWithAuthorization 12,744 of 12,911");
    expect(evidence.claim).toContain(`(${evidence.transferWithAuthorization.sharePercent}`);
    expect(evidence.claim).toContain(evidence.transferWithAuthorization.sharePercent);
    expect(evidence.claim).toContain("settlement path 12,898 of 12,911");
    expect(evidence.claim).toContain(`(${evidence.settlementPath.sharePercent})`);
    expect(evidence.claim).toContain("plain transfer 5 of 12,911");
    expect(evidence.claim).toContain(`(${evidence.plainTransfer.sharePercent})`);
  });

  it("quotes R849's stated 98.70% beside the re-derived 98.71% and names the 12,912 band it divides by", () => {
    const evidence = committed();
    expect(evidence.previousBand?.transfers).toBe(12912);
    expect(evidence.previousBand?.eip3009Share).toBeCloseTo(12744 / 12912, 12);
    expect(evidence.previousBand?.eip3009SharePercent).toBe("98.70%");
    expect(evidence.claim).toContain("98.70%");
    expect(evidence.claim).toContain("R796's 12,912");
  });

  it("rejects a share that does not re-derive, and a witness that does not limit itself", () => {
    const drifted = structuredClone(CALLDATA_JSON) as CalldataEvidence;
    drifted.classes[0].share = 0.5;
    expect(() => readCalldataEvidence(drifted)).toThrow(/does not re-derive/);
    const vague = structuredClone(CALLDATA_JSON) as CalldataEvidence;
    vague.witness.whatItDoesNotShow = "nothing else";
    expect(() => readCalldataEvidence(vague)).toThrow(/not on chain/);
  });
});

describe("a share claim that quotes no calldata evidence", () => {
  it("is accepted when the note names the witness and the EIP-3009 evidence", () => {
    expect(shareClaimProblem(committed().note)).toBeNull();
  });

  it("is rejected when the note quotes a percentage with no calldata witness", () => {
    expect(shareClaimProblem("The x402 share is 98.71% of transfers.")).toMatch(/no calldata witness/);
  });

  it("is rejected when the note names calldata but no EIP-3009 evidence", () => {
    expect(shareClaimProblem("By calldata, 98.71% of transfers are a settlement.")).toMatch(/no EIP-3009 evidence/);
  });

  it("says nothing about a note with no share claim at all", () => {
    expect(shareClaimProblem("A transfer to a real seller outside the map counts as other.")).toBeNull();
  });
});

describe("published calldata note (#2002)", () => {
  it("renders the claim and the witness beside the share", () => {
    const evidence = committed();
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    const text = plainText(html);
    expect(html).toContain("data-x402-share-calldata");
    expect(text).toContain(evidence.claim);
    expect(text).toContain("98.70%");
    expect(text).toContain("PAYMENT-SIGNATURE");
    expect(text).toContain("not on chain");
    expect(text).toContain(`Transfers to AX1's payTo: 10,338 of 10,338 used EIP-3009 and 0 used a plain transfer`);
  });

  it("fails the render when the witness stops saying the header is not on chain", () => {
    const evidence = committed();
    evidence.witness.whatItDoesNotShow = "nothing beyond the selector";
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { calldata: evidence }))).toThrow(/not on chain/);
  });

  it("fails the render when the claim loses its EIP-3009 figure", () => {
    const evidence = committed();
    evidence.claim = `${evidence.settlementPath.sharePercent} settlement path`;
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { calldata: evidence }))).toThrow(/claim/i);
  });
});
