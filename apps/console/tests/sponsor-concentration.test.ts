import { describe, expect, it } from "vitest";

import {
  PAYTO_REVENUE_THIRD_ADDRESS,
  SPONSOR_CONCENTRATION,
  explanationNamesThreeAddresses,
} from "@/lib/sponsor-concentration";
import { splitSentence } from "@/lib/network-coverage";

/**
 * #946 — the `payTo ≠ revenue` explanation must name the third address.
 *
 * R106 decoded 54 Solana challenges and found a fee sponsor in `extra.feePayer` on every one, with
 * four sponsors across the 54 sellers and one covering 45 (83%). The explanation used to read as a
 * two-address flow (payer → payTo); these tests fail if it reverts, and if the concentration
 * sentence loses its numbers, its source or its date.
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
