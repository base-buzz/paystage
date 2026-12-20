import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ScanResultCard } from "@/components/board-site/ScanResults";
import { ONE_SHOT_PAYEE_LABEL, ONE_SHOT_PAYEES, oneShotPayeeFact, oneShotPayeeFor } from "@/lib/one-shot-payees";
import { searchScan } from "@/lib/scan";

const HOSTS = ["parallelmpp.dev", "x402.browserbase.com", "x402.tavily.com", "x402.wraithfireai.com"];

describe("#1752 one-shot payee display", () => {
  it("carries the four hosts with the class label and the sample date", () => {
    expect(ONE_SHOT_PAYEE_LABEL).toBe("one-shot payee (per request)");
    expect(ONE_SHOT_PAYEES.hosts.map((host) => host.host).sort()).toEqual(HOSTS);
    expect(ONE_SHOT_PAYEES.sampleDate).toBe("2026-12-19");
    expect(ONE_SHOT_PAYEES.walletFamilyInferred).toBe(false);
    for (const host of ONE_SHOT_PAYEES.hosts) {
      expect(oneShotPayeeFor(host.host)?.label).toBe("one-shot payee (per request)");
      expect(oneShotPayeeFor(host.host)?.sampleDate).toBe("2026-12-19");
      expect(oneShotPayeeFor(host.host)?.notSellerWallet).toBe(true);
      expect(oneShotPayeeFact(host.host)?.value).toBe("one-shot payee (per request)");
      expect(oneShotPayeeFact(host.host)?.note).toContain("sampled 2026-12-19");
    }
    expect(oneShotPayeeFor("stable.example")).toBeNull();
  });

  it("shows the label and sample date on every host's scan result, never the plain sampled address", () => {
    for (const host of HOSTS) {
      const hit = searchScan(host).find((result) => result.kind === "host" && result.title === host);
      expect(hit, host).toBeTruthy();
      expect(hit!.basis).toBe("listing");
      expect(hit!.href).toBeNull();
      const payee = hit!.facts.find((fact) => fact.label === "payee");
      expect(payee?.value).toBe("one-shot payee (per request)");
      expect(payee?.note).toBe("sampled 2026-12-19 · not a seller wallet");
      const html = renderToStaticMarkup(createElement(ScanResultCard, { result: hit! }));
      expect(html).toContain("one-shot payee (per request)");
      expect(html).toContain("sampled 2026-12-19");
      expect(html).not.toMatch(/0x[0-9a-f]{6,}/i);
      expect(html).not.toMatch(/\b(HD|CREATE2|BIP-?44|wallet family)\b/i);
    }
  });
});
