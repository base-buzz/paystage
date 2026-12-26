import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MppOfferPanel } from "@/components/board-site/MppOfferPanel";
import { sellersFromDirectory } from "@/lib/board-model";
import { MPP_OFFER, formatMppCount, mppClassCounts, mppForHost, mppRowsForDomain, mppSplitSentence, readMppOffer } from "@/lib/mpp-offer";

function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1623 the MPP offer class per service host", () => {
  it("publishes the 54/15/1/73 split with its probe date", () => {
    const counts = mppClassCounts();
    expect(counts.map((entry) => [entry.name, entry.count])).toEqual([
      ["mpp-only", 54],
      ["both", 15],
      ["x402-only", 1],
      ["unclassified", 73],
    ]);
    const text = textOf(createElement(MppOfferPanel));
    expect(text).toContain("54 mpp-only");
    expect(text).toContain("15 both");
    expect(text).toContain("1 x402-only");
    expect(text).toContain("73 unclassified");
    expect(text).toContain("of 143 services on 102 hosts (probe 2026-12-18)");
    expect(text).toContain(mppSplitSentence());
  });

  it("names the 8 mpp-only hosts the x402 census does not hold", () => {
    expect(MPP_OFFER.census.missed).toHaveLength(8);
    const html = renderToStaticMarkup(createElement(MppOfferPanel));
    const text = textOf(createElement(MppOfferPanel));
    for (const domain of MPP_OFFER.census.missed) {
      expect(html).toContain(`data-mpp-missed="true"`);
      expect(text).toContain(domain);
    }
    expect(text).toContain("domains the x402 census does not hold (8)");
    expect(text).toContain("not part of the x402 host count");
  });

  it("keeps unclassified unknown rather than a fourth market, and says a class is a probe answer", () => {
    const text = textOf(createElement(MppOfferPanel));
    expect(text).toContain("unknown, not a fourth market");
    expect(text).toContain("not a verdict on the service");
  });

  it("renders a mixed host with its per-class counts, not one flattened label", () => {
    const row = MPP_OFFER.host_rows.find((entry) => Object.values(entry.classes).filter((value) => value > 0).length > 1);
    expect(row, "the 2026-12-18 probe has a host whose services differ").toBeTruthy();
    const html = renderToStaticMarkup(createElement(MppOfferPanel));
    expect(html).toContain(`data-mpp-host="${row!.host}"`);
    expect(html).toContain(`data-mpp-host-class="${row!.mpp}"`);
    expect(textOf(createElement(MppOfferPanel))).toContain(`${formatMppCount(row!.service_count)}`);
  });

  it("joins a seller host by exact host only, and a neighbour by registrable domain", () => {
    expect(mppForHost("api.exa.ai")).toBe("both");
    expect(mppForHost("not-listed.example")).toBeNull();
    expect(mppRowsForDomain("api.exa.ai").map((row) => row.host)).toEqual(["api.exa.ai"]);
    expect(mppRowsForDomain("sub.orthogonal.com").map((row) => row.host)).toContain("mpp.orthogonal.com");
  });

  it("refuses a committed record whose split does not add up", () => {
    const broken = JSON.parse(JSON.stringify(MPP_OFFER));
    broken.classes["mpp-only"] += 1;
    expect(() => readMppOffer(broken)).toThrow(/classes sum/);
    const noMissed = JSON.parse(JSON.stringify(MPP_OFFER));
    noMissed.census.missed = [];
    expect(() => readMppOffer(noMissed)).toThrow(/missed/);
  });
});

describe("#1623 the seller record carries the MPP class", () => {
  it("joins a seller host by exact host and leaves an unlisted host null, never unclassified", () => {
    const { sellers } = sellersFromDirectory();
    const exa = sellers.find((seller) => seller.host === "api.exa.ai");
    expect(exa, "api.exa.ai is a checked seller and an MPP service host").toBeTruthy();
    expect(exa!.mpp).toBe("both");
    for (const seller of sellers) {
      if (mppForHost(seller.host) === null) expect(seller.mpp).toBeNull();
    }
  });
});
