import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";

import { createServer, TOOL_NAMES } from "../src/server.js";
import {
  CAP_PROVENANCE,
  MCP_PRICING,
  pricingLabel,
  pricingMetaFor,
  validatePricingDocument,
  type McpPricingDocument,
  type PricedToolPricing,
} from "../src/pricing.js";
import { deriveMcpPricing, readToolNames, OPENAPI_SOURCE, TOOLS_SOURCE } from "../../../scripts/gen-mcp-pricing.mjs";
import { loadOpenApiDocument } from "../../../scripts/check-openapi-parity.mjs";
import { PASS_ARCHIVE_FILE } from "../../../scripts/lib/pass-cap.mjs";

/**
 * #983: the MCP tool manifest states, per tool, what a call costs and the pass cap that bounds
 * repeated calls. Four failures are red here:
 *
 *  - a tool with neither a price nor `free: true` (or a classification for a tool that does not exist);
 *  - a priced tool with no price, no unit, no USDC/Base label, or no cap;
 *  - a free tool published with a price;
 *  - a figure that no longer matches its source artefact — the OpenAPI document's `x-payment-info`
 *    for the price, and the committed demo pass archive (through #958's `derivePassCap`) for the cap.
 *
 * The derivation is imported from the generator, not re-implemented: a second derivation that agreed
 * with itself would pass the exact drift this test exists to catch.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const readJson = (relative: string) => JSON.parse(readFileSync(`${ROOT}${relative}`, "utf8"));

const committedOn = (relative: string) =>
  execFileSync("git", ["log", "-1", "--format=%cs", "--", relative], { cwd: ROOT, encoding: "utf8" }).trim();

const archiveCommittedOn = committedOn(PASS_ARCHIVE_FILE);
const priceSourceCommittedOn = committedOn(OPENAPI_SOURCE);

const fresh = deriveMcpPricing({
  toolNames: readToolNames(readFileSync(`${ROOT}${TOOLS_SOURCE}`, "utf8")),
  openapi: loadOpenApiDocument(`${ROOT}${OPENAPI_SOURCE}`),
  archive: readFileSync(`${ROOT}${PASS_ARCHIVE_FILE}`),
  committedOn: archiveCommittedOn,
  priceCommittedOn: priceSourceCommittedOn,
}) as McpPricingDocument;

const priced = Object.entries(MCP_PRICING.tools).filter(([, pricing]) => pricing.free !== true) as Array<
  [string, PricedToolPricing]
>;
const free = Object.entries(MCP_PRICING.tools).filter(([, pricing]) => pricing.free === true);

async function toolsList(): Promise<
  Array<{ name: string; inputSchema: unknown; _meta?: Record<string, unknown> }>
> {
  const handler = createMcpHandler(() => createServer());
  const res = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    }),
  );
  const text = await res.text();
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("data: "));
  if (!line) throw new Error(`no SSE data frame: ${text}`);
  return (JSON.parse(line.slice("data: ".length)) as { result: { tools: Array<{ name: string; inputSchema: unknown; _meta?: Record<string, unknown> }> } })
    .result.tools;
}

describe("every MCP tool is classified", () => {
  it("classifies exactly the ten registered tools, none omitted and none invented", () => {
    expect(TOOL_NAMES).toHaveLength(10);
    expect(Object.keys(MCP_PRICING.tools).sort()).toEqual([...TOOL_NAMES].sort());
    expect(readToolNames(readFileSync(`${ROOT}${TOOLS_SOURCE}`, "utf8"))).toEqual([...TOOL_NAMES]);
  });

  it("has at least one priced tool — a manifest that classifies everything free has not published a price", () => {
    expect(priced.length).toBeGreaterThan(0);
  });
});

describe("the committed figures derive from their artefacts", () => {
  it("matches a fresh derivation from the OpenAPI document and the demo pass archive", () => {
    expect(MCP_PRICING).toEqual(fresh);
    expect(readFileSync(`${ROOT}packages/mcp/src/pricing.generated.json`, "utf8")).toBe(
      `${JSON.stringify(fresh, null, 2)}\n`,
    );
    expect(MCP_PRICING.tools).toEqual(fresh.tools);
    expect(MCP_PRICING.sources.cap.committedOn).toBe(archiveCommittedOn);
    expect(MCP_PRICING.sources.prices.committedOn).toBe(priceSourceCommittedOn);
  });

  it("dates the cap from the archive's commit, never the wall clock", () => {
    expect(archiveCommittedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(MCP_PRICING.sources.cap.committedOn).toBe(archiveCommittedOn);
    expect(CAP_PROVENANCE).toContain(archiveCommittedOn);
    expect(CAP_PROVENANCE).toContain(PASS_ARCHIVE_FILE);
  });

  it("labels the cap as a demo value, not a live store record", () => {
    expect(CAP_PROVENANCE).toContain("demo value");
    expect(CAP_PROVENANCE).toContain("not a live store record");
    expect(CAP_PROVENANCE).toContain("scope.per_payment");
    expect(CAP_PROVENANCE).toContain("scope.window_amount");
    expect(CAP_PROVENANCE).toContain("$2.00");
    expect(CAP_PROVENANCE).toContain("$20.00");
    expect(CAP_PROVENANCE).toContain("24h");
  });
});

describe("a priced tool publishes a complete, labelled price", () => {
  it("carries a price, its unit, USDC on Base, and the pass cap with its window", () => {
    for (const [name, entry] of priced) {
      expect(Number.isFinite(entry.priceUsd), `${name} priceUsd`).toBe(true);
      expect(entry.priceUsd, `${name} priceUsd`).toBeGreaterThan(0);
      expect(entry.priceUsdText, `${name} recorded price text`).toMatch(/^\d+(?:\.\d+)?$/);
      expect(entry.priceUnit, `${name} priceUnit`).toBe("per call");
      expect(entry.currency, `${name} currency`).toBe("USDC");
      expect(entry.chain, `${name} chain`).toBe("Base");
      expect(Number.isFinite(entry.capUsd), `${name} capUsd`).toBe(true);
      expect(entry.capUsd, `${name} capUsd`).toBeGreaterThan(0);
      expect(entry.capWindow, `${name} capWindow`).toBe("24h");
      expect(entry.perPaymentCapUsd, `${name} perPaymentCapUsd`).toBeGreaterThan(0);
      expect(entry.scope, `${name} scope`).toMatch(/x402/);
      expect(pricingLabel(entry)).toMatch(
        new RegExp(`^USDC on Base · \\$${entry.priceUsdText.replace(".", "\\.")} per call · demo pass cap \\$\\d+\\.\\d{2} per 24h$`),
      );
    }
  });

  it("classifies the other tools as free with no price riding along", () => {
    expect(free.length).toBeGreaterThan(0);
    for (const [name, entry] of free) {
      expect(entry, `${name} free entry`).toEqual({ free: true });
    }
  });
});

describe("the validator reddens each failure the row names", () => {
  const clone = () => JSON.parse(JSON.stringify(MCP_PRICING)) as McpPricingDocument;
  const pricedName = priced[0]?.[0];
  const freeName = free[0]?.[0];

  it("fails a priced tool published without its cap", () => {
    const broken = clone();
    delete (broken.tools[pricedName] as PricedToolPricing).capUsd;
    const problems = validatePricingDocument(broken, [...TOOL_NAMES]);
    expect(problems).toContain(`${pricedName} is priced but has no capUsd`);
  });

  it("fails a priced tool published without its unit", () => {
    const broken = clone();
    delete (broken.tools[pricedName] as Partial<PricedToolPricing>).priceUnit;
    expect(validatePricingDocument(broken, [...TOOL_NAMES])).toContain(`${pricedName} has a price without its unit`);
  });

  it("fails a free tool published with a price", () => {
    const broken = clone();
    (broken.tools[freeName] as unknown as Record<string, unknown>).priceUsd = 0.002;
    expect(validatePricingDocument(broken, [...TOOL_NAMES])).toContain(`${freeName} is free but also publishes priceUsd`);
  });

  it("fails a tool with neither a price nor free: true", () => {
    const broken = clone();
    delete broken.tools[pricedName];
    expect(validatePricingDocument(broken, [...TOOL_NAMES])).toContain(`${pricedName} has neither a price nor free: true`);
  });

  it("passes the committed record", () => {
    expect(validatePricingDocument(MCP_PRICING, [...TOOL_NAMES])).toEqual([]);
  });
});

describe("the served manifest carries the metadata without changing the schemas", () => {
  it("attaches the classification to every tool in tools/list", async () => {
    const tools = await toolsList();
    expect(tools).toHaveLength(TOOL_NAMES.length);
    for (const tool of tools) {
      expect(tool._meta, `${tool.name} _meta`).toBeDefined();
      expect(tool._meta!["paystage.pricing"], `${tool.name} pricing`).toEqual(pricingMetaFor(tool.name));
    }
    for (const [name] of priced) {
      const meta = tools.find((tool) => tool.name === name)!._meta!["paystage.pricing"] as Record<string, unknown>;
      expect(meta.capProvenance).toBe(CAP_PROVENANCE);
    }
  });

  it("keeps every input schema byte-identical to the committed baseline", async () => {
    const baseline = readJson("packages/mcp/tests/fixtures/tool-input-schemas.json") as Record<string, unknown>;
    const tools = await toolsList();
    for (const tool of tools) {
      expect(tool.inputSchema, `${tool.name} input schema`).toEqual(baseline[tool.name]);
    }
  });
});
