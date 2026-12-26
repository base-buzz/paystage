import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LivenessHostRows } from "@/components/board-site/LivenessHostRows";
import { mcpCatalogue, mcpCatalogueLabel, mcpOnlyRows, HOST_LIVENESS } from "@/lib/host-liveness";

const BASE = {
  host: "erc8004.heyanon.ai",
  rootStatus: 404,
  discoveryStatus: 200,
  resourcesProbed: 0,
  resourcesTotal: 0,
  rootUrl: "https://erc8004.heyanon.ai/",
  discoveryUrl: "https://erc8004.heyanon.ai/.well-known/x402",
  handlerState: null,
  handlerKind: null,
  handlerSamplePath: null,
  handlerSampleStatus: null,
  payee: null,
  payees: [],
  sampleCount: 0,
  multiPayee: false,
  zeroPayToRoutes: 0,
  payToLabels: [],
  state: "discovery-only" as const,
  live: false,
  resourceCount: 0,
  probedUrl: "https://erc8004.heyanon.ai/.well-known/x402",
  probedUrls: [],
  reason: "root 404; discovery file answered 200 and lists no resources — discovery-only, not live",
};

/** The #1386 fixture: enabled: false, and /mcp answered 201 with 37 tools. */
const DISABLED_WITH_MCP = {
  ...BASE,
  enabled: false,
  mcp: { status: 201, toolsCount: 37, error: null },
};

describe("#1386 a disabled manifest is not the last word when /mcp serves a catalogue", () => {
  it("renders `disabled · MCP 37 tools` beside the state badge", () => {
    const markup = renderToStaticMarkup(createElement(LivenessHostRows, { rows: [DISABLED_WITH_MCP] }));
    expect(markup).toContain('data-state="discovery-only"');
    expect(markup).toContain('data-mcp="true"');
    expect(markup).toContain('data-mcp-tools="37"');
    expect(markup).toContain("disabled · MCP 37 tools");
    expect(markup).toContain('data-enabled="false"');
    expect(markup).toContain("manifest disabled");
    expect(markup).toContain("https://erc8004.heyanon.ai/mcp");
    // The flag and its catalogue are one wrapping unit: the flag cannot be orphaned onto the next line.
    expect(markup).toMatch(/<span class="bs-liveness-mcp-pair"><span class="bs-liveness-mcp"[^>]*>disabled · MCP 37 tools<\/span><span class="bs-liveness-enabled"[^>]*>manifest disabled<\/span><\/span>/);
  });

  it("says `MCP 37 tools` with no disabled prefix when the manifest is enabled or silent", () => {
    const row = { ...DISABLED_WITH_MCP, enabled: null };
    expect(mcpCatalogueLabel(row)).toBe("MCP 37 tools");
    const markup = renderToStaticMarkup(createElement(LivenessHostRows, { rows: [row] }));
    expect(markup).not.toContain("disabled · MCP");
    expect(markup).not.toContain("data-enabled");
  });

  it("prints no catalogue for a /mcp that 404s or lists no tools", () => {
    expect(mcpCatalogue({ ...DISABLED_WITH_MCP, mcp: { status: 404, toolsCount: null, error: "no tools array" } })).toBeNull();
    expect(mcpCatalogue({ ...DISABLED_WITH_MCP, mcp: { status: 200, toolsCount: 0, error: "no tools array" } })).toBeNull();
    expect(mcpCatalogue({ ...DISABLED_WITH_MCP, mcp: null })).toBeNull();
    const markup = renderToStaticMarkup(
      createElement(LivenessHostRows, { rows: [{ ...DISABLED_WITH_MCP, mcp: { status: 404, toolsCount: null, error: null } }] }),
    );
    expect(markup).not.toContain('data-mcp="true"');
  });

  it("counts no host with a live MCP server as dead, and the committed view carries the disabled catalogue", () => {
    const deadWithCatalogue = HOST_LIVENESS.rows.filter((row) => row.state === "dead" && mcpCatalogue(row) !== null);
    expect(deadWithCatalogue).toEqual([]);
    const mcpOnly = mcpOnlyRows();
    expect(mcpOnly.length).toBeGreaterThan(0);
    for (const row of mcpOnly) {
      expect(row.state).toBe("mcp-only");
      expect(row.mcp?.toolsCount).toBeGreaterThan(0);
    }
    const erc8004 = HOST_LIVENESS.rows.find((row) => row.host === "erc8004.heyanon.ai");
    expect(erc8004?.enabled).toBe(false);
    expect(erc8004?.mcp?.toolsCount).toBe(37);
    expect(mcpCatalogueLabel(erc8004!)).toBe("disabled · MCP 37 tools");
  });
});
