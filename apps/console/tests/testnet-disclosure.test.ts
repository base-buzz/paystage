import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CENSUS from "@/lib/census.generated.json";
import StateOfX402 from "@/app/state-of-x402/page";
import { NetworkVerdictChip } from "@/components/NetworkVerdictChip";
import {
  NETWORK_CLASSIFICATIONS,
  assertAllClassified,
  assertTotalDisclosure,
  classifyNetwork,
  excludedSentence,
  mainnetOnlySentence,
  splitListingTotals,
  type PublishedTotal,
} from "@/lib/network-classification";
import { SUPPLY_TOTALS } from "@/lib/supply-totals";

/**
 * Backlog #941 — the catalogue totals are mainnet-only, the testnet/non-classified rows are named and excluded, and a
 * missing classification is a failure rather than a quiet fourth bucket.
 *
 * The three failure modes the row names are each a case here: a total published without the exclusion disclosure, a
 * testnet listing rendered without its marker, and a capture network absent from the classification file.
 */
const breakdown = CENSUS.supply.networkBreakdown as Array<{ network: string; accepts: number; verdict: string }>;

describe("every network in the committed capture is classified", () => {
  it("names each capture network in networks.json with a cited source", () => {
    expect(breakdown.length).toBeGreaterThan(0);
    for (const row of breakdown) {
      expect(NETWORK_CLASSIFICATIONS[row.network], row.network).toBeDefined();
      const entry = NETWORK_CLASSIFICATIONS[row.network];
      expect(["mainnet", "testnet", "unclassified"]).toContain(entry.verdict);
      expect(entry.verdict).toBe(row.verdict);
      expect(entry.source).toMatch(/^https:\/\//);
      expect(entry.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.evidence.trim().length).toBeGreaterThan(10);
    }
    expect(breakdown.reduce((sum, row) => sum + row.accepts, 0)).toBe(CENSUS.supply.accepts);
  });

  it("fails on a network the file does not name, rather than counting it either way", () => {
    expect(() => assertAllClassified(["eip155:999999"])).toThrow(/missing 1 network/);
    expect(() => splitListingTotals([{ network: "eip155:999999", accepts: 1 }])).toThrow(
      /network classification is missing/,
    );
  });

  it("classifies the capture's testnet and its unknown reference from the cited source, not the label", () => {
    expect(classifyNetwork("eip155:999")?.verdict).toBe("testnet");
    expect(classifyNetwork("eip155:999")?.name).toContain("Wanchain Testnet");
    expect(classifyNetwork("solana:5eykt4UsFv8P8NJdTREpY1vzqKqWZvdp")?.verdict).toBe("unclassified");
    // The same chain's other reference is mainnet; the classifier distinguishes them, so the string is not renamed.
    expect(classifyNetwork("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")?.verdict).toBe("mainnet");
  });
});

describe("the published totals count mainnet only and state what was excluded", () => {
  it("adds to the rows read, with the excluded counts in their own buckets", () => {
    const totals = splitListingTotals(breakdown);
    expect(totals.mainnet + totals.testnet + totals.unclassified).toBe(totals.all);
    expect(totals.all).toBe(CENSUS.supply.accepts);
    expect(totals.testnet).toBeGreaterThan(0);
    expect(totals.mainnet).toBeLessThan(totals.all);
  });

  it("carries the excluded-testnet disclosure beside every mainnet total on the page", () => {
    const totals = splitListingTotals(breakdown);
    const sentence = excludedSentence(totals);
    expect(SUPPLY_TOTALS.accepts.value).toBe(totals.mainnet);
    expect(SUPPLY_TOTALS.accepts.basis).toBe("mainnet-only");
    expect(SUPPLY_TOTALS.accepts.note).toContain(sentence);
    expect(sentence).toContain("testnet excluded");
    expect(mainnetOnlySentence(totals)).toContain("testnet excluded");
  });

  it("makes an all-networks figure say that it cannot be separated", () => {
    expect(SUPPLY_TOTALS.advertised.basis).toBe("all-networks-not-separable");
    expect(SUPPLY_TOTALS.advertised.note).toMatch(/cannot be separated/);
    expect(SUPPLY_TOTALS.payees.note).toMatch(/cannot be separated/);
  });

  it("fails a total published without its excluded-testnet disclosure", () => {
    const totals = splitListingTotals(breakdown);
    const noDisclosure: PublishedTotal = {
      id: "fixture.no-disclosure",
      label: "accepts",
      value: totals.mainnet,
      basis: "mainnet-only",
      totals,
      note: "all the accepts, mainnet only",
    };
    expect(() => assertTotalDisclosure(noDisclosure)).toThrow(/testnet excluded/);
    expect(() => assertTotalDisclosure({ ...noDisclosure, note: excludedSentence(totals) })).not.toThrow();
  });

  it("fails a total that would publish a mixed figure with no separation statement", () => {
    expect(() =>
      assertTotalDisclosure({
        id: "fixture.mixed",
        label: "accepts",
        value: CENSUS.supply.accepts,
        basis: "all-networks-not-separable",
        note: "every accept we read",
      }),
    ).toThrow(/cannot be separated/);
  });
});

describe("a testnet row is visibly marked", () => {
  const render = (network: string) => renderToStaticMarkup(createElement(NetworkVerdictChip, { network }));

  it("renders the word testnet, not only a colour", () => {
    const html = render("eip155:999");
    expect(html).toContain(">testnet<");
    expect(html).toContain('data-network-verdict="testnet"');
  });

  it("marks an unclassified network as unclassified", () => {
    const html = render("solana:5eykt4UsFv8P8NJdTREpY1vzqKqWZvdp");
    expect(html).toContain(">unclassified<");
  });

  it("leaves mainnet rows unmarked, because mainnet is the default the total describes", () => {
    expect(render("eip155:8453")).toBe("");
  });
});

describe("the rendered catalogue page carries the disclosure and the marker", () => {
  const html = renderToStaticMarkup(createElement(StateOfX402));

  it("shows the mainnet figure and the excluded-testnet count on the published page", () => {
    const totals = splitListingTotals(breakdown);
    expect(html).toContain(totals.mainnet.toLocaleString("en-US"));
    expect(html).toContain("mainnet accepts");
    expect(html).toContain(`${totals.testnet.toLocaleString("en-US")} testnet excluded`);
    expect(html).toContain("unclassified excluded");
  });

  it("renders the testnet chip inside the excluded-network row, as text", () => {
    const index = html.indexOf("eip155:999");
    expect(index).toBeGreaterThan(-1);
    const row = html.slice(index, index + 1600);
    expect(row).toContain("Wanchain Testnet");
    expect(row).toContain('data-network-verdict="testnet"');
    expect(row).toContain(">testnet<");
  });
});
