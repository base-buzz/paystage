import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CoverageLabel } from "@/components/CoverageLabel";
import {
  COMMITTED_OBSERVATORY_COVERAGE,
  COMMITTED_X402_COVERAGE,
  OBSERVATORY_INCOME_SOURCE_SENTENCE,
  OBSERVATORY_UNREAD_CHAINS,
  PUBLISHED_FIGURES,
  TOP20_CHAIN_PROBE,
  indexPathCoverage,
  intel402OriginsCoverage,
  intel402PriceCoverage,
  observatoryCoverage,
  observatorySplit,
  sellerCoverage,
  splitSentence,
  x402ShareCoverage,
} from "@/lib/network-coverage";

/**
 * #690 — a published figure carries its networks, derived from committed bytes.
 *
 * The two fixtures the row asks for are here: a seller that advertises Base **and** Solana must
 * render a different label from a seller that advertises Base only, and neither may collapse to the
 * other. The observatory total is source-reported, chain undocumented and may never be labelled an
 * all-networks count or a Base-only market total; the x402 share is Base only and must say so.
 */
const MULTI = ["eip155:8453", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"];
const BASE_ONLY = ["eip155:8453"];

function render(id: string, coverage: ReturnType<typeof sellerCoverage>): string {
  return renderToStaticMarkup(createElement(CoverageLabel, { id, coverage }));
}

describe("a seller's networks become a coverage label", () => {
  it("renders a multi-chain provider as the chains it advertises", () => {
    const coverage = sellerCoverage(MULTI);
    expect(coverage.kind).toBe("multi-chain");
    expect(coverage.label).toBe("multi-chain: Base, Solana");
    expect(coverage.networks).toEqual(["Base", "Solana"]);
    const html = render("fixture.multi", coverage);
    expect(html).toContain("multi-chain: Base, Solana");
    expect(html).toContain('data-network-coverage="fixture.multi"');
    expect(html).toContain('data-coverage-kind="multi-chain"');
  });

  it("renders a Base-only provider as Base only", () => {
    const coverage = sellerCoverage(BASE_ONLY);
    expect(coverage.kind).toBe("base-only");
    expect(coverage.label).toBe("Base only");
    const html = render("fixture.base", coverage);
    expect(html).toContain("Base only");
    expect(html).toContain('data-coverage-kind="base-only"');
  });

  it("gives the multi-chain and Base-only fixtures different labels", () => {
    expect(render("fixture.multi", sellerCoverage(MULTI))).not.toBe(
      render("fixture.base", sellerCoverage(BASE_ONLY)),
    );
    expect(sellerCoverage(MULTI).label).not.toBe(sellerCoverage(BASE_ONLY).label);
  });

  it("never calls a provider with no recorded networks Base only", () => {
    for (const value of [[], null, undefined, "eip155:8453"]) {
      const coverage = sellerCoverage(value);
      expect(coverage.kind).toBe("unstated");
      expect(coverage.label).toBe("coverage unstated");
      expect(render("fixture.unstated", coverage)).not.toContain("Base only");
    }
  });
});

describe("the observatory total is source-reported, chain undocumented, derived from its committed definition", () => {
  it("derives the label from the row's own words, not a literal in a component", () => {
    expect(COMMITTED_OBSERVATORY_COVERAGE.kind).toBe("source-reported");
    expect(COMMITTED_OBSERVATORY_COVERAGE.label).toBe("source-reported, chain undocumented");
    // The capture names no set, so the model must not invent one.
    expect(COMMITTED_OBSERVATORY_COVERAGE.networks).toBeNull();
    expect(COMMITTED_OBSERVATORY_COVERAGE.statement).toContain(OBSERVATORY_INCOME_SOURCE_SENTENCE);
    for (const chain of OBSERVATORY_UNREAD_CHAINS) {
      expect(COMMITTED_OBSERVATORY_COVERAGE.statement).toContain(chain);
    }
    expect(COMMITTED_OBSERVATORY_COVERAGE.statement).not.toMatch(/all[- ]networks/i);
  });

  it("falls back to unstated when the definition omits the source-reported, chain-undocumented scope", () => {
    expect(observatoryCoverage(undefined).kind).toBe("unstated");
    expect(observatoryCoverage("USDC transfers on Base").kind).toBe("unstated");
    expect(observatoryCoverage("USDC on Base, all networks").kind).toBe("unstated");
  });

  it("refuses to publish a per-chain split it cannot derive", () => {
    expect(observatorySplit().derivable).toBe(false);
    const sentence = splitSentence();
    expect(sentence).toContain("not derivable from this capture");
    expect(sentence).toContain("top-20");
    expect(sentence).toContain("not x402 revenue");
  });

  it("quotes the separate top-20 probe, not as a decomposition", () => {
    expect(TOP20_CHAIN_PROBE.chains.map((chain) => chain.name)).toEqual([
      "Solana",
      "Base",
      "Arbitrum One",
      "Polygon PoS",
    ]);
    expect(TOP20_CHAIN_PROBE.notProbed).toBe("Lightning");
    expect(splitSentence()).toContain("Lightning was not probed");
  });
});

describe("the Base-only figures say Base only", () => {
  it("derives the x402 share's coverage from the committed asset network", () => {
    expect(COMMITTED_X402_COVERAGE.kind).toBe("base-only");
    expect(COMMITTED_X402_COVERAGE.label).toContain("Base only");
    expect(x402ShareCoverage("eip155:8453").kind).toBe("base-only");
    expect(x402ShareCoverage("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp").kind).toBe("unstated");
  });

  it("states Base only for our index and the intel402 prices, and unstated for the origins count", () => {
    expect(indexPathCoverage().kind).toBe("base-only");
    expect(intel402PriceCoverage().kind).toBe("base-only");
    expect(intel402OriginsCoverage().kind).toBe("unstated");
  });
});

describe("the figure registry", () => {
  it("has a unique id for every published figure, each with a known coverage kind", () => {
    const ids = PUBLISHED_FIGURES.map((figure) => figure.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const figure of PUBLISHED_FIGURES) {
      expect(["base-only", "multi-chain", "source-reported", "unstated"]).toContain(figure.coverage);
      expect(["lab", "board", "intel402"]).toContain(figure.surface);
    }
  });

  it("registers the aggregate as source-reported, chain undocumented and the x402 share as Base only", () => {
    expect(PUBLISHED_FIGURES.find((f) => f.id === "observatory.income")?.coverage).toBe("source-reported");
    expect(PUBLISHED_FIGURES.find((f) => f.id === "board.income")?.coverage).toBe("source-reported");
    expect(PUBLISHED_FIGURES.find((f) => f.id === "x402share")?.coverage).toBe("base-only");
  });
});
