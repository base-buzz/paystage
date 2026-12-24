import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChainSplitPage from "@/app/market/chain-split/page";
import PayeeMarketPage from "@/app/market/payees/page";
import { SolanaSharedLegPanel } from "@/components/SolanaSharedLegPanel";
import {
  SOLANA_LEG,
  formatSolanaCount,
  formatSolanaUsd,
  solanaLegBoundSentence,
  solanaLegHeadlineSentence,
  solanaLegHostsSentence,
  solanaLegMarketClaim,
  solanaLegMoonbeamOwnSentence,
} from "@/lib/market-solana-leg";

/**
 * #1951 / R808 — the Solana leg of the shared bitrefill/moonbeam payee set is labelled on the
 * chain-split page and in the shared-payee notes, its bounded read says lower bound, and the shared
 * wallet is marked as two host records (bitrefill and moonbeam disagree on payoutAddressShared).
 */
const text = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x2F;/g, "/")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2026;/g, "…");

const panelHtml = text(renderToStaticMarkup(createElement(SolanaSharedLegPanel)));
const chainSplitHtml = text(renderToStaticMarkup(createElement(ChainSplitPage)));
const payeesHtml = text(renderToStaticMarkup(createElement(PayeeMarketPage)));

describe("#1951 the Solana leg's numbers", () => {
  it("pins the 7-day shared wallet figures and the comparison", () => {
    expect(SOLANA_LEG.wallet.address).toBe("5yASLjtNssGXDv6bR9e71WXKxRymDiUzbgkGPqkQNgRn");
    expect(SOLANA_LEG.sevenDay.usdc).toBe(448638.39);
    expect(SOLANA_LEG.sevenDay.transfers).toBe(3274);
    expect(SOLANA_LEG.sevenDay.senders).toBe(1059);
    expect(SOLANA_LEG.comparison.evmThreeChainTotalUsd).toBe(401153.84);
    expect(SOLANA_LEG.comparison.solanaVsEvmRatio).toBe(1.12);
    expect(SOLANA_LEG.comparison.sharedSetTotalUsd).toBe(806483.66);
    expect(SOLANA_LEG.comparison.solanaShareOfSharedSetPct).toBe(55.6);
  });

  it("says the bounded read is a lower bound, 16.6% under the 7-day figure", () => {
    expect(SOLANA_LEG.boundedRead.isLowerBound).toBe(true);
    expect(SOLANA_LEG.boundedRead.usdc).toBe(384685.82);
    expect(SOLANA_LEG.boundedRead.overBoundPct).toBe(16.6);
    expect(solanaLegBoundSentence()).toContain("lower bound");
    expect(solanaLegBoundSentence()).toContain("$384,685.82");
    expect(solanaLegBoundSentence()).toContain("$63,952.57");
    expect(solanaLegBoundSentence()).toContain("16.6%");
  });

  it("marks the shared wallet as named by both bitrefill and moonbeam, flags disagreeing", () => {
    expect(SOLANA_LEG.sharedSet.namedByBothHosts).toBe(true);
    expect(SOLANA_LEG.sharedSet.sharedAsTwoHostRecords).toBe(true);
    expect(SOLANA_LEG.sharedSet.payoutAddressSharedDisagrees).toBe(true);
    const hosts = solanaLegHostsSentence();
    expect(hosts).toContain("api.bitrefill.com (payoutAddressShared false)");
    expect(hosts).toContain("next.moonbeam.network (payoutAddressShared true)");
    expect(hosts).toContain("two host records");
  });

  it("names the Solana shared wallet in every market claim", () => {
    const claim = solanaLegMarketClaim();
    expect(claim).toContain("5yASLjtN…");
    expect(claim).toContain(SOLANA_LEG.wallet.address);
    expect(claim).toContain("$448,638.39");
    expect(claim).toContain("3,274");
    expect(claim).toContain("1,059");
    expect(claim).toContain("55.6%");
    expect(claim).toContain("1.12×");
    expect(claim).toContain("$401,153.84");
    expect(claim).toMatch(/EVM-only claim omits this wallet/i);
    expect(solanaLegHeadlineSentence()).toContain("5yASLjtN…");
    expect(solanaLegMoonbeamOwnSentence()).toContain("GQcEn5p…");
  });

  it("formats counts and USD with the unit beside the number", () => {
    expect(formatSolanaCount(3274)).toBe("3,274");
    expect(formatSolanaCount(1059)).toBe("1,059");
    expect(formatSolanaUsd(448638.39)).toBe("$448,638.39");
  });
});

describe("#1951 the panel and pages show the Solana leg", () => {
  it("renders Solana per chain with the 7-day figure, senders, bound and both host records", () => {
    expect(panelHtml).toContain("data-solana-shared-leg");
    expect(panelHtml).toContain(`data-solana-shared-leg-wallet="${SOLANA_LEG.wallet.address}"`);
    expect(panelHtml).toContain(`data-solana-shared-leg-usdc="${SOLANA_LEG.sevenDay.usdc}"`);
    expect(panelHtml).toContain(`data-solana-shared-leg-transfers="${SOLANA_LEG.sevenDay.transfers}"`);
    expect(panelHtml).toContain(`data-solana-shared-leg-senders="${SOLANA_LEG.sevenDay.senders}"`);
    expect(panelHtml).toContain("Solana");
    expect(panelHtml).toContain("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
    expect(panelHtml).toContain("$448,638.39");
    expect(panelHtml).toContain("3,274");
    expect(panelHtml).toContain("1,059");
    expect(panelHtml).toContain("$384,685.82");
    expect(panelHtml).toContain("lower bound");
    expect(panelHtml).toContain("16.6%");
    expect(panelHtml).toContain("55.6%");
    expect(panelHtml).toContain("1.12×");
    expect(panelHtml).toContain("$401,153.84");
    expect(panelHtml).toContain("$806,483.66");
    expect(panelHtml).toContain('data-solana-shared-leg-host="api.bitrefill.com"');
    expect(panelHtml).toContain('data-solana-shared-leg-host="next.moonbeam.network"');
    expect(panelHtml).toContain("payoutAddressShared false");
    expect(panelHtml).toContain("payoutAddressShared true");
    expect(panelHtml).toContain(solanaLegMarketClaim());
  });

  it("is mounted on the chain-split page and in the shared-payee notes on the payee page", () => {
    for (const html of [chainSplitHtml, payeesHtml]) {
      expect(html).toContain("data-solana-shared-leg");
      expect(html).toContain("$448,638.39");
      expect(html).toContain("lower bound");
      expect(html).toContain("next.moonbeam.network");
      expect(html).toContain("api.bitrefill.com");
      expect(html).toContain(solanaLegMarketClaim());
    }
    const sharedSection = payeesHtml.slice(payeesHtml.indexOf("data-shared-payee-attribution"), payeesHtml.indexOf("data-payee-source-sets"));
    expect(sharedSection).toContain("data-solana-shared-leg");
  });

  it("never renders an EVM-only claim that omits the Solana shared wallet", () => {
    for (const html of [panelHtml, chainSplitHtml, payeesHtml]) {
      expect(html).not.toMatch(/>\s*EVM-only\s*[:(]/i);
      expect(html).toContain(solanaLegMarketClaim());
      expect(html).toContain("Solana shared wallet 5yASLjtN…");
    }
  });
});
