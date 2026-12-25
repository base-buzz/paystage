import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { SharedPayeeAttributionCard, SharedPayeeAttributionSection } from "@/components/SharedPayeeAttributionPanel";
import {
  SHARED_PAYEE_ATTRIBUTION,
  SHARED_PAYEE_ATTRIBUTION_RULE,
  agentfuelCorrectionSentence,
  classifySharedPayeeAmount,
  formatAttributionUsd,
  sharedPayeeFor,
  sharedPayeeLabel,
  sharedPayeeSummarySentence,
} from "@/lib/shared-payee-attribution";

const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/");

/**
 * A fixture with a unique-price, a shared-price and an unmatched transfer. These three rows are the
 * done-when of #1670/#1671: the price match classifies every transfer without assigning a shared
 * payee's total to one host.
 */
const fixture = {
  candidate_hosts: [
    { host: "unique-host.example", recorded_path_price_usd: 0.004 },
    { host: "shared-a.example", recorded_path_price_usd: 0.01 },
    { host: "shared-b.example", recorded_path_price_usd: 0.01 },
    { host: "other-host.example", recorded_path_price_usd: 0.25 },
  ],
  cases: [
    { name: "unique", amount_usdc: 0.004, class: "unique", hosts: ["unique-host.example"] },
    { name: "shared", amount_usdc: 0.01, class: "ambiguous", hosts: ["shared-a.example", "shared-b.example"] },
    { name: "unmatched", amount_usdc: 49, class: "unmatched", hosts: [] },
  ],
};

describe("#1670 shared-payee attribution fixture", () => {
  it("uses a unique-price, a shared-price and an unmatched transfer", () => {
    const prices = Object.fromEntries(fixture.candidate_hosts.map((host) => [host.host, host.recorded_path_price_usd]));
    const classes = new Set<string>();
    for (const testCase of fixture.cases) {
      const got = classifySharedPayeeAmount(testCase.amount_usdc, prices);
      classes.add(got.class);
      expect(got.class, testCase.name).toBe(testCase.class);
      expect(got.matching_hosts, testCase.name).toEqual(testCase.hosts);
    }
    expect([...classes].sort()).toEqual(["ambiguous", "unique", "unmatched"]);
  });

  it("matches one host's other route where the recorded paths do not", () => {
    expect(classifySharedPayeeAmount(0.002, { "api.agentfuel.eu": 0.001, "x402-doctor.fizzl.eu": 0.001 }).class).toBe("unmatched");
    expect(
      classifySharedPayeeAmount(0.002, {
        "api.agentfuel.eu": [0.001, 0.002, 0.005],
        "x402-doctor.fizzl.eu": [0.001, 0.005, 0.01, 0.05, 0.25],
      }).class,
    ).toBe("unique");
  });
});

describe("#1670 the attribution artifact and the split it feeds to the payee view", () => {
  it("carries the 10 shared payees and the 390/1.5958, 287/0.858, 1,329/107.5879 split", () => {
    expect(SHARED_PAYEE_ATTRIBUTION.summary.shared_payees).toBe(10);
    expect(SHARED_PAYEE_ATTRIBUTION.summary.active_payees).toBe(8);
    expect(SHARED_PAYEE_ATTRIBUTION.summary.transfers7d).toBe(2006);
    expect(formatAttributionUsd(SHARED_PAYEE_ATTRIBUTION.summary.usdc)).toBe("110.0417");
    expect(SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unique).toEqual({ transfers7d: 390, usdc: 1.595796 });
    expect(SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.ambiguous).toEqual({ transfers7d: 287, usdc: 0.858 });
    expect(SHARED_PAYEE_ATTRIBUTION.summary.recorded_path.unmatched).toEqual({ transfers7d: 1329, usdc: 107.587878 });
    expect(sharedPayeeSummarySentence()).toContain("2,006 transfers / 110.0417 USDC");
    expect(sharedPayeeSummarySentence()).toContain("390 / 1.5958 unique");
    expect(sharedPayeeSummarySentence()).toContain("287 / 0.858 ambiguous");
    expect(sharedPayeeSummarySentence()).toContain("1,329 / 107.5879 unmatched");
  });

  it("labels shared payees with their candidate hosts and never attributes a total to one host", () => {
    const glim = sharedPayeeFor("0xc751344ee09b5159160173f77d4a1169bcd386a1");
    expect(glim).not.toBeNull();
    expect(sharedPayeeLabel(glim!)).toBe("shared payee · 3 candidate hosts");
    expect(glim!.candidate_hosts.map((host) => [host.host, host.recorded_path_price_usd])).toEqual([
      ["glim.sh", 0.001],
      ["surf.cascade.fyi", 0.004],
      ["twitter.surf.cascade.fyi", 0.001],
    ]);
    expect(glim!.unique_by_host["surf.cascade.fyi"]).toEqual({ transfers7d: 362, usdc: 1.448 });
    expect(sharedPayeeFor(`0x${"1".repeat(40)}`)).toBeNull();
    expect(decode(SHARED_PAYEE_ATTRIBUTION_RULE)).toContain("never shown as one host's volume");
  });

  it("states the 0x6B0F agentfuel/fizzl correction: 98.95 is not x402 at advertised prices", () => {
    const agentfuel = sharedPayeeFor("0x6b0f4651ed42893ab58139938175e4a69f175f25");
    expect(agentfuel).not.toBeNull();
    expect(agentfuel!.candidate_hosts.map((host) => host.host)).toEqual([
      "api.agentfuel.eu",
      "presign-guard.fizzl.eu",
      "presign-guard.onrender.com",
      "x402-doctor.fizzl.eu",
      "x402-doctor.onrender.com",
    ]);
    expect(agentfuel!.recorded_path).toEqual({
      unique: { transfers7d: 0, usdc: 0 },
      ambiguous: { transfers7d: 26, usdc: 0.242 },
      unmatched: { transfers7d: 32, usdc: 98.7058 },
    });
    expect(agentfuel!.other_routes?.matched).toEqual({ transfers7d: 42, usdc: 0.767 });
    expect(agentfuel!.other_routes?.unmatched).toEqual({ transfers7d: 16, usdc: 98.1808 });
    const sentence = agentfuelCorrectionSentence();
    expect(sentence).toContain("98.9478 USDC");
    expect(sentence).toContain("not x402 at advertised prices");
    expect(sentence).toContain("42 transfers / 0.767 USDC match some advertised price");
    expect(sentence).toContain("16 transfers / 98.18 USDC match none");
    expect(sentence).toContain("49 self-transfer");
  });
});

describe("#1670 the payee view renders the attribution", () => {
  const html = renderToStaticMarkup(createElement(SharedPayeeAttributionSection));
  const text = decode(html);

  it("prints the shared label, the split and each payee's candidate hosts", () => {
    expect(text).toContain("shared payee");
    expect(text).toContain("390 / 1.5958");
    expect(text).toContain("287 / 0.858");
    expect(text).toContain("1,329 / 107.5879");
    expect(text).toContain("surf.cascade.fyi");
    expect(text).toContain("api.mekler.ai");
    expect(text).toContain("x402.nsgoods.org");
    expect(text).toContain("api.agentfuel.eu");
    expect(text).toContain("not x402 at advertised prices");
    expect(text).toContain("42 / 0.767");
    expect(text).toContain("16 / 98.18");
    expect(text).toContain("never one host's volume");
  });

  it("renders the shared-payee card on a payee page and nothing for a dedicated payee", () => {
    const card = decode(renderToStaticMarkup(createElement(SharedPayeeAttributionCard, { address: "0x6b0f4651ed42893ab58139938175e4a69f175f25" })));
    expect(card).toContain("Shared payee · shared payee · 5 candidate hosts");
    expect(card).toContain("api.agentfuel.eu");
    expect(card).toContain("not x402 at advertised prices");
    expect(card).toContain("16 / 98.18");
    expect(renderToStaticMarkup(createElement(SharedPayeeAttributionCard, { address: `0x${"1".repeat(40)}` }))).toBe("");
  });

  it("renders the section inside /market/payees and marks shared rows", () => {
    const page = decode(renderToStaticMarkup(createElement(PayeeMarketPage)));
    expect(page).toContain("data-shared-payee-attribution");
    expect(page).toContain("1,329 / 107.5879");
    expect(page).toContain("shared payee");
  });
});
