import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayeeBuyerClassPanel, PayeeLivePanel } from "@/components/board-site/PayeePanels";
import {
  BUYER_CLASS,
  buyerClassDefinitionsSentence,
  buyerClassOf,
  stellarDemandCaveat,
  stellarMonitorTestSentence,
  stellarMonitorWallets,
  stellarOtherSenders,
  stellarTopSixFigure,
  summariseBuyerClasses,
} from "@/lib/buyer-class";
import type { PayeeLiveLookup } from "@/lib/payee-live";

const VET402_STELLAR = "GCEOU7BSH7RIVZXYQJUYBS76YCTNVB63XWZGT5ZNPWMJW6MUQKN2KX7C";
const VET402_BASE = "0xc9c7b38c0942914fc8ea12063bc92dcd3b581670";
const LUMI_STELLAR = "GCKTH26VNR4H4WLCXS5DX6563XRQQXWP5QKQWFD6CHOGTZJ2N5GKBU2L";
const LUMI_BASE_1 = "0x5e617bac19912e6d212cb303ae84655e9e203532";
const LUMI_BASE_2 = "0x7722dfae6bbed2fd02dc07455c2f5bf14be25e4a";
const AGENT402 = "GBA2DDJ4KQXQCGNB7RUU5I2BK5SXROJFUNZV7EZ4XUS7RXFOXEPNY6O4";
const AGENTPAY_AGENT = "GBCVQCNFWPM3GDO4GPT4YEQ42ZHPY67QTJA3WN5ERQIKQDXKBX62SLNJ";
const AGENTPAY_GATEWAY = "GB7THTEVT2T7CZQ5TFUOIQSI32XCJ7BHWS35OBTAI2V4FNL7BXZZ2GM2";
const AGENTLEDGER = "GA5WN2JBYTPARINB7YCAVGBHPV65475GY37DN7VDKU2VXYSY6MQAIUA3";
const UNLABELLED = `0x${"6".repeat(40)}`;

/**
 * #1629 — a buyer_class travels with every monitor/test wallet (source + date), and the payee
 * page shows monitor/test spend beside demand and never sums them.
 */
describe("#1629 buyer_class labels for the monitor/test wallets", () => {
  const byAddress = new Map(BUYER_CLASS.wallets.map((wallet) => [wallet.address, wallet]));

  it("labels vet402 and Lumi on both chains", () => {
    expect(byAddress.get(VET402_STELLAR)).toMatchObject({ chain: "stellar", buyer_class: "monitor" });
    expect(byAddress.get(VET402_BASE)).toMatchObject({ chain: "base", buyer_class: "monitor" });
    expect(byAddress.get(LUMI_STELLAR)).toMatchObject({ chain: "stellar", buyer_class: "monitor" });
    expect(byAddress.get(LUMI_BASE_1)).toMatchObject({ chain: "base", buyer_class: "monitor" });
    expect(byAddress.get(LUMI_BASE_2)).toMatchObject({ chain: "base", buyer_class: "monitor" });
  });

  it("labels the test and integration-test wallets with their source and date", () => {
    expect(BUYER_CLASS.wallets.map((wallet) => wallet.buyer_class).sort()).toEqual(
      ["integration-test", "monitor", "monitor", "monitor", "monitor", "monitor", "test", "test", "test"],
    );
    expect(byAddress.get(AGENT402)).toMatchObject({ buyer_class: "test" });
    expect(byAddress.get(AGENTPAY_AGENT)).toMatchObject({ buyer_class: "test" });
    expect(byAddress.get(AGENTPAY_GATEWAY)).toMatchObject({ buyer_class: "test" });
    expect(byAddress.get(AGENTLEDGER)).toMatchObject({ buyer_class: "integration-test" });
    for (const wallet of BUYER_CLASS.wallets) {
      expect(wallet.source.trim().length, `${wallet.address} source`).toBeGreaterThan(0);
      expect(wallet.date, `${wallet.address} date`).toBe("2026-12-18");
      expect(["monitor", "test", "integration-test"]).toContain(wallet.buyer_class);
    }
  });

  it("keeps AgentPay's monitor list labelled and records the missing store field", () => {
    expect(BUYER_CLASS.agentpay_monitor_list.addresses).toHaveLength(3);
    for (const entry of BUYER_CLASS.agentpay_monitor_list.addresses) {
      expect(byAddress.get(entry.address)?.buyer_class).toBe("monitor");
    }
    expect(BUYER_CLASS.measured_at).toBe("2026-12-18");
    expect(BUYER_CLASS.demand_rule).toMatch(/never summed/);
  });

  it("classifies an EVM address case-insensitively and leaves an unlabelled wallet unlabelled", () => {
    expect(buyerClassOf(`0x${VET402_BASE.slice(2).toUpperCase()}`)).toBe("monitor");
    expect(buyerClassOf(UNLABELLED)).toBe("unlabelled");
  });
});

describe("#1629 a labelled monitor and an unlabelled wallet yield two classes, never summed", () => {
  it("puts the monitor transfer in monitor/test spend and the unlabelled transfer in demand", () => {
    const summary = summariseBuyerClasses([
      { payer: VET402_BASE, amountUsd: 0.02 },
      { payer: UNLABELLED, amountUsd: 2 },
    ]);
    expect(summary.monitorTest).toEqual({ transfers: 1, micros: 20_000 });
    expect(summary.demand).toEqual({ transfers: 1, micros: 2_000_000 });
    expect(summary.classes.monitor.transfers).toBe(1);
    expect(summary.classes.unlabelled.transfers).toBe(1);
    // Demand excludes the labelled monitor transfer, and there is no combined total on the summary.
    expect(summary.demand.transfers).not.toBe(summary.rows.length);
    expect(summary).not.toHaveProperty("total");
    expect(summary).not.toHaveProperty("combined");
  });

  it("renders both classes in the live panel with the separate totals and the never-summed rule", () => {
    const tx = `0x${"ab".repeat(32)}`;
    const live: PayeeLiveLookup = {
      status: "live",
      reason: null,
      readAt: "2026-12-18T00:00:00.000Z",
      cached: false,
      rateLimited: false,
      window: { fromBlock: 100, toBlock: 2_099, blocks: 2_000, approxSeconds: 400 },
      endpoint: "https://mainnet.base.org",
      transfers: [
        { tx, block: 1_234, payer: VET402_BASE, amountUsd: 0.02 },
        { tx: `0x${"cd".repeat(32)}`, block: 1_233, payer: UNLABELLED, amountUsd: 2 },
      ],
      totalInWindow: 2,
      truncated: false,
    };
    const html = renderToStaticMarkup(createElement(PayeeLivePanel, { lookup: live }));
    expect(html).toContain('data-buyer-class-total="demand"');
    expect(html).toContain('data-buyer-class-total="monitor-test"');
    expect(html).toContain('data-buyer-class-transfers="1"');
    expect(html).toContain('data-buyer-class="monitor"');
    expect(html).toContain('data-buyer-class="unlabelled"');
    expect(html).toContain("vet402 observatory (Base)");
    expect(html).toContain("never summed");
    expect(html).toContain("$2.00");
    expect(html).toContain("$0.02");
  });
});

describe("#1629 the payee page prints the buyer-class panel", () => {
  it("renders every labelled wallet with its full address, class, source and date", () => {
    const html = renderToStaticMarkup(createElement(PayeeBuyerClassPanel));
    for (const address of [VET402_STELLAR, VET402_BASE, LUMI_STELLAR, LUMI_BASE_1, LUMI_BASE_2, AGENT402, AGENTPAY_AGENT, AGENTPAY_GATEWAY, AGENTLEDGER]) {
      expect(html).toContain(address);
    }
    expect(html).toContain("2026-12-18");
    expect(html).toContain("monitor");
    expect(html).toContain("test");
    expect(html).toContain("integration-test");
    expect(html).toContain("unlabelled");
    expect(html).toContain("never summed");
    expect(html).toContain("beside demand");
    expect(html).toContain("6.6106");
    expect(html).toContain("12.5626");
    expect(html).toContain("1,197");
    expect(html).toContain("81");
    expect(html).toContain("source:");
    expect(html).toContain('data-buyer-class-spend="other-senders"');
    expect(html).toContain('data-buyer-class-spend="monitor-test"');
    expect(html).toContain("data-buyer-class-demand-caveat");
    expect(html).toContain("data-stellar-monitor-wallets");
    expect(html).toContain("data-stellar-sender-class");
    expect(html).toContain("Top six of 1,278");
    expect(html).toContain("1,197 of 1,278 transfers (93.7%)");
    expect(html).toContain("6.6106 of 19.1732 USDC (34.5%)");
    expect(html).toContain("not demand without the monitor class");
    expect(html).toContain("other senders");
    expect(html).not.toContain("Stellar · demand");
  });

  it("states the definitions and the Stellar split without summing them", () => {
    expect(buyerClassDefinitionsSentence()).toContain("monitor");
    expect(buyerClassDefinitionsSentence()).toContain("integration-test");
    expect(buyerClassDefinitionsSentence()).toMatch(/never summed/);
    expect(stellarMonitorTestSentence()).toContain("1,197");
    expect(stellarMonitorTestSentence()).toContain("93.7%");
    expect(stellarMonitorTestSentence()).toContain("never summed into it");
    expect(stellarMonitorTestSentence()).not.toMatch(/demand\s*\+\s*monitor/i);
  });

  it("labels the six largest Stellar senders as monitors/tests and states the top-six figure", () => {
    const wallets = stellarMonitorWallets();
    expect(wallets).toHaveLength(6);
    expect(new Set(wallets.map((wallet) => wallet.chain))).toEqual(new Set(["stellar"]));
    expect(new Set(wallets.map((wallet) => wallet.buyer_class))).toEqual(
      new Set(["monitor", "test", "integration-test"]),
    );
    const vet402 = wallets.find((wallet) => wallet.address === VET402_STELLAR);
    const lumi = wallets.find((wallet) => wallet.address === LUMI_STELLAR);
    expect(vet402?.buyer_class).toBe("monitor");
    expect(lumi?.buyer_class).toBe("monitor");
    expect(vet402?.evidence).toContain("494 transfers / 4.9980 USDC");
    expect(lumi?.evidence).toContain("184 transfers / 0.7970 USDC");
    expect(stellarTopSixFigure()).toBe("1,197 of 1,278 transfers (93.7%) · 6.6106 of 19.1732 USDC (34.5%)");
  });

  it("shows only the residual as other senders and says the total is not demand", () => {
    const other = stellarOtherSenders();
    expect(other.transfers).toBe(81);
    expect(other.usdc_display).toBe("12.5626");
    expect(other.wallets).toBe(24);
    expect(other.transfers).not.toBe(BUYER_CLASS.chain_spend.stellar.total.transfersAllTime);
    const caveat = stellarDemandCaveat();
    expect(caveat).toContain("1,278 transfers / 19.1732 USDC total is not demand without the monitor class");
    expect(caveat).toContain("1,197 of 1,278 transfers (93.7%)");
    expect(caveat).toContain("6.6106 of 19.1732 USDC (34.5%)");
    expect(caveat).toContain('Only the residual is "other senders"');
    expect(caveat).not.toMatch(/\b1,278\s+transfers?\s+(?:is|are|=)\s+(?:market\s+)?demand\b/i);
  });
});
