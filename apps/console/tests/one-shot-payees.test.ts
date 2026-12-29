import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ScanResultCard } from "@/components/board-site/ScanResults";
import {
  ONE_SHOT_PAYEE_LABEL,
  ONE_SHOT_PAYEES,
  oneShotHosts,
  oneShotPayeeByAddress,
  oneShotPayeeFact,
  oneShotPayeeFor,
} from "@/lib/one-shot-payees";
import { searchScan } from "@/lib/scan";

/**
 * #1752 — the four per-request hosts are labelled as a class, not as one wallet.
 *
 * The load-bearing assertions: the payee field carries the class label and the sample date, it never
 * carries the sampled address, it opens no address page, and it asserts no wallet family.
 */
const HOSTS = ["parallelmpp.dev", "x402.browserbase.com", "x402.tavily.com", "x402.wraithfireai.com"];
const FAMILY = /\b(wallet family|derivation|derived from|HD wallet|BIP-?\d+|CREATE2|counterfactual|smart account|EOA)\b/i;

describe("#1752 one-shot payee display", () => {
  it("carries the four per-request hosts with the class label and the sample date", () => {
    expect(ONE_SHOT_PAYEE_LABEL).toBe("one-shot payee (per request)");
    expect(oneShotHosts().map((host) => host.host).sort()).toEqual(HOSTS);
    expect(ONE_SHOT_PAYEES.walletFamilyInferred).toBe(false);
    expect(ONE_SHOT_PAYEES.notSellerWallet).toBe(true);
    for (const host of oneShotHosts()) {
      expect(host.sampleDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(oneShotPayeeFor(host.host)?.host).toBe(host.host);
      expect(oneShotPayeeByAddress(host.sampledAddress.toUpperCase())?.host).toBe(host.host);
      expect(oneShotPayeeFact(host.host)?.value).toBe(ONE_SHOT_PAYEE_LABEL);
      expect(oneShotPayeeFact(host.host)?.note).toBe(`sampled ${host.sampleDate} · not a seller wallet`);
      expect(oneShotPayeeFact(host.host)?.note).not.toMatch(FAMILY);
    }
    expect(oneShotPayeeFor("stable.example")).toBeNull();
    expect(oneShotPayeeByAddress(`0x${"0".repeat(40)}`)).toBeNull();
  });

  it("shows the class and the sample date on every host's scan card, never the sampled address", () => {
    for (const host of oneShotHosts()) {
      const hit = searchScan(host.host).find((result) => result.kind === "host" && result.title === host.host);
      expect(hit, host.host).toBeTruthy();
      expect(hit!.basis).toBe("listing");
      expect(hit!.href).toBeNull();
      const payee = hit!.facts.find((fact) => fact.label === "payee");
      expect(payee?.value).toBe(ONE_SHOT_PAYEE_LABEL);
      expect(payee?.note).toBe(`sampled ${host.sampleDate} · not a seller wallet`);
      const html = renderToStaticMarkup(createElement(ScanResultCard, { result: hit! }));
      expect(html).toContain(ONE_SHOT_PAYEE_LABEL);
      expect(html).toContain(host.sampleDate);
      expect(html).not.toContain(host.sampledAddress);
      expect(html).not.toMatch(/0x[0-9a-f]{6,}/i);
      expect(html).not.toMatch(FAMILY);
    }
  });

  it("names a sampled one-shot address as the class when it is searched by address", () => {
    for (const host of oneShotHosts()) {
      const hit = searchScan(host.sampledAddress).find((result) => result.kind === "payee");
      expect(hit, host.sampledAddress).toBeTruthy();
      expect(hit!.basis).toBe("not-measured");
      expect(hit!.title).toBe(host.host);
      expect(hit!.facts.find((fact) => fact.label === "payee")?.value).toBe(ONE_SHOT_PAYEE_LABEL);
      expect(hit!.facts.find((fact) => fact.label === "payee")?.note).toBe(`sampled ${host.sampleDate} · not a seller wallet`);
      expect(hit!.facts.find((fact) => fact.label === "7-day volume")?.value).toBe("not measured");
      const html = renderToStaticMarkup(createElement(ScanResultCard, { result: hit! }));
      expect(html).toContain(ONE_SHOT_PAYEE_LABEL);
      expect(html).not.toMatch(FAMILY);
    }
  });
});
