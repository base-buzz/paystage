import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DirectoryPage from "@/app/directory/page";
import {
  AgenticMarketEnrichedPanel,
  EnrichedHostRow,
} from "@/components/AgenticMarketEnrichedPanel";
import {
  AGENTIC_MARKET_ENRICHED,
  ENRICHED_DISCLOSURE,
  enrichedFlags,
} from "@/lib/agentic-market-enriched";
import stableenrichFixture from "./fixtures/agentic-market-enriched-stableenrich.json";

/**
 * #1914 — the Agentic Market `enriched` flag is its own admission decision, not the Bazaar curated list.
 *
 * The panel is rendered from the dated 2026-12-23 capture. The guard this test exists for is that the two flags
 * stay separate on every row, the disclaimer travels with the flag, and stableenrich.dev renders
 * curated-but-not-enriched — including from the committed fixture, not just the full snapshot.
 */
const decode = (html: string) =>
  html.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

const panel = decode(renderToStaticMarkup(createElement(AgenticMarketEnrichedPanel)));
const directory = decode(renderToStaticMarkup(createElement(DirectoryPage)));

describe("#1914 Agentic Market enriched panel", () => {
  it("renders the disclosure sentence with the flag, the counts and the source date", () => {
    expect(panel).toContain(ENRICHED_DISCLOSURE);
    expect(directory).toContain(ENRICHED_DISCLOSURE);
    expect(panel).toContain("not the Bazaar curated list");
    expect(panel).toContain("8 of 14 curated hosts enriched, 6 not");
    expect(panel).toContain("5,436 services");
    expect(panel).toContain("73 of them enriched");
    expect(panel).toContain("read on 2026-12-23");
    expect(panel).toContain("Source: Agentic Market API, per-service bool, read 2026-12-23.");
  });

  it("names every enriched-only host that is outside the curated host list", () => {
    for (const host of ["paysponge.com", "developers.rentcast.io", "products.wolframalpha.com", "coinmarketcap.com"]) {
      expect(panel).toContain(host);
    }
    expect(panel).toContain("Enriched outside the curated host list (4)");
  });

  it("labels both flags separately on every row", () => {
    const rows = [...panel.matchAll(/<tr data-host="[^"]+">[\s\S]*?<\/tr>/g)].map((match) => match[0]);
    expect(rows.length).toBe(AGENTIC_MARKET_ENRICHED.curatedHosts.length + AGENTIC_MARKET_ENRICHED.marketOnlyEnriched.length + AGENTIC_MARKET_ENRICHED.requesters.length);
    for (const row of rows) {
      expect(row).toContain("curated:");
      expect(row).toContain("enriched:");
    }
  });

  it("renders stableenrich.dev as curated-yes / enriched-no in the panel", () => {
    const row = /<tr data-host="stableenrich\.dev">[\s\S]*?<\/tr>/.exec(panel)?.[0] ?? "";
    expect(row).toContain("curated: yes");
    expect(row).toContain("enriched: no");
    expect(row).not.toContain("enriched: yes");
  });

  it("renders the committed stableenrich fixture as curated-but-not-enriched", () => {
    const row = decode(
      renderToStaticMarkup(createElement(EnrichedHostRow, { row: stableenrichFixture })),
    );
    expect(row).toContain('data-host="stableenrich.dev"');
    expect(row).toContain("curated: yes");
    expect(row).toContain("enriched: no");
    expect(enrichedFlags(stableenrichFixture)).toEqual({
      curated: "curated: yes",
      enriched: "enriched: no",
    });
  });

  it("shows the 5 present requesters as enriched:no and names the 3 absent ones", () => {
    expect(panel).toContain("Uncurated requesters (5 present)");
    for (const requester of AGENTIC_MARKET_ENRICHED.requesters) {
      expect(panel).toContain(requester.name);
      expect(panel).toContain(requester.host);
    }
    expect(panel).toContain("Not found in the Agentic Market search");
    expect(panel).toContain("api.agents-trust.com");
  });
});
