import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  FEE_SPONSOR_IS_OPTIONAL,
  PAYTO_REVENUE_THIRD_ADDRESS,
  SPONSOR_ABSENCE,
  SPONSOR_CONCENTRATION,
  explanationCallsSponsorAPartyToACut,
  explanationNamesThreeAddresses,
  explanationSaysSponsorIsOptional,
} from "@/lib/sponsor-concentration";
import { splitSentence } from "@/lib/network-coverage";

const SRC = new URL("../src/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

/**
 * #946 — the `payTo ≠ revenue` explanation must name the third address.
 *
 * R106 decoded 54 Solana challenges and found a fee sponsor in `extra.feePayer` on every one, with
 * four sponsors across the 54 sellers and one covering 45 (83%). The explanation used to read as a
 * two-address flow (payer → payTo); these tests fail if it reverts, and if the concentration
 * sentence loses its numbers, its source or its date.
 *
 * #1055 — the sponsor is optional and can be absent from the settlement.
 *
 * R266 (measured 2026-12-12) found the advertised sponsor in 0 of 8 incoming USDC payments, with the
 * buyer paying the fee in six and the payee in two; the sponsors' own txs pay ~0.00001 SOL of gas and
 * receive nothing. These tests fail if the optionality clause, the 0-of-8 figure or its caveat is
 * dropped, or if the copy calls the sponsor a party taking a cut.
 */
describe("the payTo ≠ revenue explanation names the fee sponsor", () => {
  it("names the payer, the payTo and the fee sponsor as three addresses", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(explanationNamesThreeAddresses(copy)).toBe(true);
    expect(copy.toLowerCase()).toContain("fee sponsor");
    expect(copy).toContain("extra.feePayer");
    expect(copy).toContain(SPONSOR_CONCENTRATION.largestSponsor);
  });

  it("fails the three-address check when the explanation reverts to two addresses", () => {
    const twoAddressExplanation =
      "The payer sends USDC to the payTo address, and what arrives is not revenue.";
    expect(explanationNamesThreeAddresses(twoAddressExplanation)).toBe(false);
  });

  it("states 4 sponsors covering 54 sellers, one with 45 (83%)", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(copy).toContain(`${SPONSOR_CONCENTRATION.sponsors} fee sponsors`);
    expect(copy).toContain(`${SPONSOR_CONCENTRATION.sellers} sampled Solana sellers`);
    expect(copy).toContain(`${SPONSOR_CONCENTRATION.largestSponsorSellers} (${SPONSOR_CONCENTRATION.largestSponsorSharePct}%)`);
  });

  it("keeps the sponsor sentence's source and date", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(copy).toContain("docs/research/r106-solana-splits-are-invisible-but-the-sponsor-is-not.md");
    expect(copy).toContain("2026-12-07");
    expect(copy).toContain("read 2026-12-10");
  });

  it("prints the sponsor sentence wherever the split explanation is published", () => {
    expect(splitSentence()).toContain(PAYTO_REVENUE_THIRD_ADDRESS);
  });
});

describe("the sponsor copy says the sponsor is optional, with the 0-of-8 measurement (#1055)", () => {
  it("states the sponsor is optional and can be absent, with 0 of 8", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(explanationSaysSponsorIsOptional(copy)).toBe(true);
    expect(copy).toContain("optional");
    expect(copy).toContain("absent");
    expect(copy).toContain(`${SPONSOR_ABSENCE.withAdvertisedSponsor} of ${SPONSOR_ABSENCE.settlements}`);
  });

  it("fails the optionality check when the copy only says the sponsor pays the fee", () => {
    const oldSentence =
      "the fee sponsor in the challenge's extra.feePayer, which pays the network fee.";
    expect(explanationSaysSponsorIsOptional(oldSentence)).toBe(false);
  });

  it("says the fee is SOL gas, not a cut of the USDC", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(copy).toContain("SOL");
    expect(copy).toContain("gas");
    expect(copy.toLowerCase()).toContain("takes no cut of the usdc");
  });

  it("says the settlement may proceed without it, and who pays then", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(copy).toContain("may proceed without it");
    expect(copy).toContain("buyer or the payee then pays the fee");
  });

  it("carries the measurement's date, source, who paid, and the caveat", () => {
    const copy = PAYTO_REVENUE_THIRD_ADDRESS;
    expect(copy).toContain("2026-12-12");
    expect(copy).toContain(SPONSOR_ABSENCE.source);
    expect(copy).toContain(`buyer paid the fee in ${SPONSOR_ABSENCE.buyerPaidFee}`);
    expect(copy).toContain(`payee in ${SPONSOR_ABSENCE.payeePaidFee}`);
    expect(copy).toContain("may not all be x402 settlements");
  });

  it("never calls the sponsor a party taking a cut", () => {
    expect(explanationCallsSponsorAPartyToACut(PAYTO_REVENUE_THIRD_ADDRESS)).toBe(false);
    expect(explanationCallsSponsorAPartyToACut(FEE_SPONSOR_IS_OPTIONAL)).toBe(false);
    expect(explanationCallsSponsorAPartyToACut("the fee sponsor takes a 1% cut of every payment")).toBe(true);
  });

  it("prints the optionality on every surface that names the sponsor", () => {
    // The board method page and the facilitator settling panel both describe the three addresses;
    // neither may describe the sponsor without saying it is optional.
    const method = read("app/board/method/page.tsx");
    expect(method).toContain("SPONSOR_ABSENCE");
    expect(method).toContain("optional");
    expect(method).toContain("absent");
    expect(method).toContain("SPONSOR_ABSENCE.withAdvertisedSponsor");
    expect(method).toContain("SPONSOR_ABSENCE.settlements");
    const panel = read("components/FacilitatorSettlingPanel.tsx");
    expect(panel).toContain("FEE_SPONSOR_IS_OPTIONAL");
    expect(panel).toMatch(/data-fee-sponsor-optional/);
  });
});
