import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it } from "vitest";

import { SponsorConcentrationPanel } from "@/components/SponsorConcentrationPanel";

import {
  FEE_SPONSOR_IS_OPTIONAL,
  PAYTO_REVENUE_THIRD_ADDRESS,
  SPONSOR_ABSENCE,
  SPONSOR_CONCENTRATION,
  SPONSOR_SCAN,
  formatSol,
  sponsorPanelProblems,
  sponsorScanProblems,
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


/**
 * #1056 — the sponsor's measured gas and payees beside R106's static concentration.
 *
 * The scan (`bin/sponsor-scan.mjs`) writes `docs/state/sponsor-scan.json`; the panel renders both
 * measurements with their own window and source. A sponsor with no transactions reads "not
 * observed", never 0, and a gas figure cannot be printed without the window it was measured over.
 */
function fixtureScan(overrides: { unobserved?: boolean; missingWindow?: boolean } = {}) {
  const baseWindow = { from: "2026-12-25T05:00:00.000Z", to: "2026-12-25T06:00:00.000Z", signatures: 1, decoded: 1 };
  const payeeA = "Bd2xS189uhhnxUeBeVF3JFXrg8zQgrvqZtpqh8hgkCEQ";
  const payeeB = "7r4e5dwN8vGmE5Y8b7Rm8Q1uG6Bc2nJk3nH7F4wF9q2X";
  const sponsors = [
    {
      sponsor: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP",
      label: "BENrLo",
      advertisedBy: ["mcp.blocksize.info"],
      source: "R266, 2026-12-12",
      status: overrides.unobserved ? "not observed" : "observed",
      observed: !overrides.unobserved,
      txCount: overrides.unobserved ? null : 1,
      txs: overrides.unobserved ? null : 1,
      decodedTxCount: overrides.unobserved ? null : 1,
      feePayerTxs: overrides.unobserved ? null : 1,
      usdcTxs: overrides.unobserved ? null : 1,
      feeLamports: overrides.unobserved ? null : 5000,
      feeSol: overrides.unobserved ? null : 0.000005,
      distinctPayees: overrides.unobserved ? null : 1,
      payees: overrides.unobserved ? [] : [{ address: payeeA, txCount: 1 }],
      payeeAddresses: overrides.unobserved ? [] : [payeeA],
      window: overrides.unobserved
        ? { from: null, to: null, signatures: 0, decoded: 0 }
        : overrides.missingWindow
          ? { from: null, to: null, signatures: 1, decoded: 1 }
          : baseWindow,
    },
    {
      sponsor: "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww",
      label: "CjNFTj",
      advertisedBy: ["api.wurk.fun"],
      source: "R266, 2026-12-12",
      status: "observed",
      observed: true,
      txCount: 1,
      txs: 1,
      decodedTxCount: 1,
      feePayerTxs: 1,
      usdcTxs: 1,
      feeLamports: 6000,
      feeSol: 0.000006,
      distinctPayees: 1,
      payees: [{ address: payeeB, txCount: 1 }],
      payeeAddresses: [payeeB],
      window: baseWindow,
    },
  ];
  return {
    schema: "paystage-sponsor-scan/v1",
    scannedAt: "2026-12-25T06:05:00.000Z",
    source: {
      file: "docs/state/sponsor-scan.json",
      rpc: "https://api.mainnet-beta.solana.com",
      usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      method: "getSignaturesForAddress then getTransaction",
      signatureLimit: 40,
      sponsorSet: "the two fee sponsors advertised by the sampled Solana hosts in R266",
    },
    window: overrides.unobserved
      ? { from: "2026-12-25T05:00:00.000Z", to: "2026-12-25T06:00:00.000Z", signatures: 1, sponsorsObserved: 1 }
      : { from: "2026-12-25T05:00:00.000Z", to: "2026-12-25T06:00:00.000Z", signatures: 2, sponsorsObserved: 2 },
    sponsors,
  };
}

describe("the sponsor-concentration panel publishes measured gas and payees beside R106 (#1056)", () => {
  it("renders the committed scan with R106's static concentration, each with its own window and source", () => {
    expect(sponsorScanProblems(SPONSOR_SCAN)).toEqual([]);
    const markup = renderToStaticMarkup(createElement(SponsorConcentrationPanel));
    expect(sponsorPanelProblems(SPONSOR_SCAN, markup)).toEqual([]);
    expect(markup).toContain('data-r106-static');
    expect(markup).toContain(SPONSOR_CONCENTRATION.source);
    expect(markup).toContain(SPONSOR_CONCENTRATION.dated);
    expect(markup).toContain('data-sponsor-measured');
    expect(markup).toContain("docs/state/sponsor-scan.json");
    expect(markup).toContain(SPONSOR_SCAN.scannedAt);
    for (const sponsor of SPONSOR_SCAN.sponsors) {
      expect(markup).toContain(`data-sponsor-row="${sponsor.sponsor}"`);
      if (sponsor.observed) {
        expect(markup).toContain(sponsor.window.from);
        expect(markup).toContain(sponsor.window.to);
      }
    }
  });

  it("renders the payee count and gas total for a fixture with two sponsors and one USDC payee per tx", () => {
    const fixture = fixtureScan();
    const markup = renderToStaticMarkup(createElement(SponsorConcentrationPanel, { scan: fixture } as never as Record<string, unknown>));
    expect(sponsorPanelProblems(fixture as never, markup)).toEqual([]);
    expect(markup).toContain("1 distinct payee");
    expect(markup.match(/data-payee-count="1"/g)).toHaveLength(2);
    expect(markup).toContain(formatSol(0.000005));
    expect(markup).toContain(formatSol(0.000006));
    expect(markup).toContain("0.000005 SOL");
    expect(markup).toContain("0.000006 SOL");
    expect(markup).toContain("2026-12-25T05:00:00.000Z to 2026-12-25T06:00:00.000Z");
  });

  it("reads 'not observed' for a sponsor with no txs, never 0", () => {
    const fixture = fixtureScan({ unobserved: true });
    const markup = renderToStaticMarkup(createElement(SponsorConcentrationPanel, { scan: fixture } as never as Record<string, unknown>));
    const rowMatch = /<tr[^>]*data-sponsor-row="BENrLo[^"]*"[^>]*>([\s\S]*?)<\/tr>/.exec(markup);
    const row = rowMatch?.[0] ?? "";
    expect(row).toContain('data-observed="false"');
    expect(row).toContain("not observed");
    expect(row).not.toContain("0 tx");
    expect(row).not.toContain("0 distinct");
    expect(row).not.toContain("0 SOL");
    expect(row).not.toContain("data-gas-figure");
  });

  it("fails when the panel prints a gas figure without its window, and withholds the figure when the scan has no window", () => {
    const fixture = fixtureScan();
    const withoutWindow = fixtureScan({ missingWindow: true });
    // A guard must reject a gas figure with no window, including a broken render.
    const brokenMarkup = '<table><tr data-sponsor-row="x" data-gas-figure="0.000005"><td>0.000005 SOL</td></tr></table>';
    expect(sponsorPanelProblems(fixture as never, brokenMarkup)).toContain("the panel prints a gas figure without its window");
    expect(sponsorPanelProblems(withoutWindow as never)).toContain("BENrLo (BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP) has a gas figure without its window");
    const withheld = renderToStaticMarkup(createElement(SponsorConcentrationPanel, { scan: withoutWindow } as never as Record<string, unknown>));
    const row = /<tr[^>]*data-sponsor-row="BENrLo[^"]*"[^>]*>([\s\S]*?)<\/tr>/.exec(withheld)?.[1] ?? "";
    expect(row).toContain("window missing — gas figure withheld");
    expect(row).not.toContain("data-gas-figure");
    expect(row).not.toContain("0.000005 SOL");
  });

  it("prints the panel on the board method page and the facilitator settling panel", () => {
    const method = read("app/board/method/page.tsx");
    expect(method).toMatch(/<SponsorConcentrationPanel/);
    const facilitator = read("components/FacilitatorSettlingPanel.tsx");
    expect(facilitator).toMatch(/<SponsorConcentrationPanel/);
    const panel = read("components/SponsorConcentrationPanel.tsx");
    expect(panel).toContain("data-gas-window");
    expect(panel).toContain("window missing — gas figure withheld");
  });
});
