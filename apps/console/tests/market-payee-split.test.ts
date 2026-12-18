import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ChainSplitPage from "@/app/market/chain-split/page";
import PayeeMarketPage from "@/app/market/payees/page";
import {
  PAYEE_SPLIT,
  splitChainScopeSentence,
  splitDatesLabel,
  splitHeadlineSentence,
  splitOtherChainSentence,
  splitZeroFieldSentence,
} from "@/lib/market-payee-split";

/**
 * #1557 / R452 — the paid/tail split renders with its chain scope and both capture dates.
 *
 * R452 read the 681 Base-EVM payees outside the shipping cohort with no Base-USDC receipt in the
 * observatory's 7-day field: 37/681 advertise a non-Base EVM chain, 4/681 have a USDC receipt on
 * Arbitrum/Polygon/Optimism (only api.blackforge.so matches a listed price, through EIP-3009), and
 * 677/681 have none on the three chains read. Ethereum, eip155:5042, eip155:4663 and Solana were
 * unread, and the field is a Base-USDC field — never "no recorded payment".
 */
const text = (html: string) =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x2F;/g, "/");

const payeesHtml = text(renderToStaticMarkup(createElement(PayeeMarketPage)));
const chainSplitHtml = text(renderToStaticMarkup(createElement(ChainSplitPage)));

describe("#1557 the split's own numbers", () => {
  it("closes the cohort arithmetic and pins the row's figures", () => {
    const p = PAYEE_SPLIT.population;
    expect(p.baseEvmPayees).toBe(2207);
    expect(p.shippingCohort).toBe(275);
    expect(p.outsideCohort).toBe(1932);
    expect(p.outsidePaid).toBe(1251);
    expect(p.outsideUnpaid).toBe(681);
    expect(p.shippingCohort + p.outsideCohort).toBe(p.baseEvmPayees);
    expect(p.outsidePaid + p.outsideUnpaid).toBe(p.outsideCohort);
    expect(p.outsideUnpaidPct).toBe(35.2);
    expect(PAYEE_SPLIT.exposure.advertiseAnyNonBaseEvm).toBe(37);
    expect(PAYEE_SPLIT.exposure.advertiseAnyNonBaseEvmPct).toBe(5.4);
    expect(PAYEE_SPLIT.otherChainRead.payeesWithReceipt).toBe(4);
    expect(PAYEE_SPLIT.otherChainRead.payeesWithNoReceipt).toBe(677);
    expect(PAYEE_SPLIT.otherChainRead.payeesWithNoReceipt + PAYEE_SPLIT.otherChainRead.payeesWithReceipt).toBe(681);
  });

  it("carries both capture dates, the read chains and the unread chains", () => {
    expect(splitDatesLabel()).toBe("sweep 2026-12-14 · volume 2026-12-16");
    expect(PAYEE_SPLIT.sources.sweep.date).toBe("2026-12-14");
    expect(PAYEE_SPLIT.sources.volume.date).toBe("2026-12-16");
    const scope = splitChainScopeSentence();
    for (const chain of ["Arbitrum", "Polygon", "Optimism"]) expect(scope).toContain(chain);
    for (const unread of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) expect(scope).toContain(unread);
  });

  it("names one listed-price receipt and keeps the other three as address inflows", () => {
    const receipts = PAYEE_SPLIT.otherChainRead.receipts;
    expect(receipts).toHaveLength(4);
    const priced = receipts.filter((row) => row.atListedPrice);
    expect(priced).toHaveLength(1);
    expect(priced[0].host).toBe("api.blackforge.so");
    expect(priced[0].shape).toContain("EIP-3009");
    expect(priced[0].listedPriceUsd).toBe(0.005);
    expect(priced[0].amountUsd).toBe(0.01);
    for (const receipt of receipts) {
      if (!receipt.atListedPrice) expect(receipt.shape).not.toContain("EIP-3009");
      expect(receipt.reportedTransfers7d).toBe(0);
    }
  });
});

describe("#1557 the pages render the split with its chain scope and dates", () => {
  for (const [label, html] of [
    ["payee market", payeesHtml],
    ["chain split", chainSplitHtml],
  ] as const) {
    it(`${label} shows both dates, the chain scope, the unread chains and the 37/681 and 4/681 figures`, () => {
      expect(html).toContain(splitHeadlineSentence());
      expect(html).toContain(splitDatesLabel());
      expect(html).toContain("sweep 2026-12-14");
      expect(html).toContain("volume 2026-12-16");
      expect(html).toContain(splitChainScopeSentence());
      expect(html).toContain("Chain scope:");
      expect(html).toContain("Unread chains:");
      for (const chain of ["Arbitrum", "Polygon", "Optimism", "Ethereum", "eip155:5042", "eip155:4663", "Solana"]) {
        expect(html).toContain(chain);
      }
      expect(html).toContain("37/681 (5.4%)");
      expect(html).toContain("4 of 681 (0.59%, 4/681)");
      expect(html).toContain("677 of 681 (99.41%, 677/681)");
      expect(html).toContain(splitOtherChainSentence());
      expect(html).toContain(splitZeroFieldSentence());
      expect(html).toContain("no Base-USDC receipt in the observatory's 7-day field");
      expect(html).toContain("data-payee-split");
      expect(html).toContain('data-payee-split-dates="sweep 2026-12-14 · volume 2026-12-16"');
      expect(html).toMatch(/data-payee-split-chain-scope="[^"]*Chain scope:/);
    });

    it(`${label} never prints the banned wording without the chain`, () => {
      expect(html).not.toMatch(/no recorded payment/i);
      expect(html).not.toMatch(/no transfers/i);
    });
  }

  it("the payee market prints all four other-chain receipts beside the split", () => {
    expect(payeesHtml).toContain("api.blackforge.so");
    expect(payeesHtml).toContain("api.ftkai.io");
    expect(payeesHtml).toContain("x402-v1.sky-1.org");
    expect(payeesHtml).toContain("check.sheya7.com");
    expect(payeesHtml).toContain("$1,148.800044");
    expect(payeesHtml).toContain("$6.9979");
    expect(payeesHtml).toContain("not x402 revenue");
    expect(payeesHtml).toContain("id=\"payee-split\"");
  });
});
