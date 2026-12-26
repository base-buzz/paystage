import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  MCP_TOOL_CATALOGUE,
  MCP_TOOL_CATALOGUE_CAVEATS,
  MCP_TOOL_CATALOGUE_READ_ON,
  mcpToolCatalogueMatchPct,
  mcpToolCatalogueSampleSentence,
} from "@/lib/mcp-tool-catalogue";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = resolve(HERE, "../src/app/board-site/mcp/page.tsx");

/**
 * R468, row #1392 — the MCP tool catalogues are the x402 catalogue under another name. The numbers are quoted
 * from the 2026-12-16 finding; the test pins them and the sample's arithmetic so a later edit cannot drift silently.
 */
describe("the MCP tool catalogue finding (R468)", () => {
  it("quotes the 2026-12-16 read: 42 hosts, 41 lists, 1,218 tools, 929 names matched on 40 hosts", () => {
    expect(MCP_TOOL_CATALOGUE_READ_ON).toBe("2026-12-16");
    expect(MCP_TOOL_CATALOGUE.hosts).toBe(42);
    expect(MCP_TOOL_CATALOGUE.hostsWithToolList).toBe(41);
    expect(MCP_TOOL_CATALOGUE.toolsListed).toBe(1218);
    expect(MCP_TOOL_CATALOGUE.hostsWhereNamesMatch).toBe(40);
    expect(MCP_TOOL_CATALOGUE.namesMatched).toBe(929);
    expect(MCP_TOOL_CATALOGUE.hostsMentioningX402).toBe(32);
    expect([...MCP_TOOL_CATALOGUE.hostsWithNoTools]).toEqual(["erc8004.heyanon.ai"]);
  });

  it("keeps the sample's three outcomes summed to the hosts called", () => {
    const s = MCP_TOOL_CATALOGUE.sample;
    expect(s.hosts).toBe(18);
    expect(s.paymentRequired + s.free + s.validation).toBe(s.hosts);
    expect(s.paymentRequired).toBe(7);
    expect(s.free).toBe(4);
    expect(s.validation).toBe(7);
    expect(mcpToolCatalogueSampleSentence()).toContain("7 returned a payment challenge");
    expect(mcpToolCatalogueSampleSentence()).toContain("a validation error");
  });

  it("derives the match share and states every caveat", () => {
    expect(mcpToolCatalogueMatchPct()).toBe("76.3%");
    expect(MCP_TOOL_CATALOGUE_CAVEATS.join(" ")).toContain("segment heuristic");
    expect(MCP_TOOL_CATALOGUE_CAVEATS.join(" ")).toContain("erc8004.heyanon.ai");
  });

  it("renders from the module on /mcp rather than typing the numbers into JSX", () => {
    const page = readFileSync(PAGE, "utf8");
    expect(page).toContain('from "@/lib/mcp-tool-catalogue"');
    expect(page).toContain("MCP_TOOL_CATALOGUE.namesMatched");
    expect(page).toContain("mcpToolCatalogueSampleSentence()");
    expect(page).toContain("data-mcp-tool-catalogue");
    expect(page).not.toContain("929 of 1,218");
  });
});
