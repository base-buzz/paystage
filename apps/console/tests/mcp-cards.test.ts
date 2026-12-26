import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import nextConfig from "../next.config";
import parentCard from "../public/.well-known/mcp.json";

/**
 * #1260 — the two cards that were missing.
 *
 * `mint402.xyz` inherited the parent PayStage card because `/.well-known/mcp.json` was one static file for every
 * console host, and a minted endpoint had no card at all. The fix is a host-scoped rewrite to the funnel host's
 * own card plus a per-endpoint card at `/api/hosted/<slug>/.well-known/mcp.json`. These assertions exercise the
 * rewrite rule, both card bodies and the crawler-shaped `remotes` field; the live wire is checked after a deploy.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/mcp-cards.json");

// Route tests run in Node, where `server-only` throws by design; the route handlers are server modules.
vi.mock("server-only", () => ({}));

type CardHandler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;
type Rewrite = {
  source: string;
  destination: string;
  has?: Array<{ type: string; value?: string }>;
};

let mintCardGET: (request: Request) => Response | Promise<Response>;
let endpointCardGET: CardHandler;
let endpointContractGET: CardHandler;

async function beforeFiles(): Promise<Rewrite[]> {
  const rewrites = await nextConfig.rewrites!();
  if (Array.isArray(rewrites)) return rewrites as unknown as Rewrite[];
  return (rewrites.beforeFiles ?? []) as unknown as Rewrite[];
}

async function jsonOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function cardRequest(path: string, slug: string): [Request, { params: Promise<{ slug: string }> }] {
  return [
    new Request(`https://mint402.xyz${path}`),
    { params: Promise.resolve({ slug }) },
  ];
}

beforeAll(async () => {
  process.env.HOSTED_ENDPOINTS_FILE = FIXTURE_PATH;
  process.env.MINT_TAKEDOWNS_FILE = FIXTURE_PATH;
  ({ GET: mintCardGET } = await import("@/app/mint/.well-known/mcp.json/route"));
  ({ GET: endpointCardGET } = await import("@/app/api/hosted/[slug]/.well-known/mcp.json/route"));
  ({ GET: endpointContractGET } = await import("@/app/api/hosted/[slug]/contract/route"));
});

afterAll(() => {
  delete process.env.HOSTED_ENDPOINTS_FILE;
  delete process.env.MINT_TAKEDOWNS_FILE;
});

describe("#1260 mint402.xyz names mint402, not the parent", () => {
  it("routes the mint host's /.well-known/mcp.json to the mint card", async () => {
    const rules = await beforeFiles();
    const mcpRules = rules.filter((rule) => rule.source === "/.well-known/mcp.json");
    expect(mcpRules).toHaveLength(1);
    expect(mcpRules[0]!.destination).toBe("/mint/.well-known/mcp.json");
    expect(mcpRules[0]!.has).toContainEqual({ type: "host", value: "mint402.xyz" });
  });

  it("answers a mint402.xyz request with a card that names mint402 and not the parent", async () => {
    const response = await mintCardGET(new Request("https://mint402.xyz/.well-known/mcp.json"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") ?? "").toMatch(/application\/json/i);
    const card = await jsonOf(response);
    expect(String(card.name)).toContain("mint402");
    expect(String(card.name)).not.toContain("io.github.base-buzz/x402-payment-safety");
    expect(String(card.title)).toContain("mint402");
    expect(card.remotes).toEqual([
      { type: "streamable-http", url: "https://mint402.xyz/api/mint/contract" },
    ]);
  });

  it("keeps the parent hosts on the PayStage card", async () => {
    const card = parentCard as Record<string, unknown>;
    expect(card.name).toBe("io.github.base-buzz/x402-payment-safety");
    expect(String(card.title)).toContain("PayStage");
    // Only the mint host is rewritten; paystage.xyz (and the other parent hosts) keep the static file.
    const rules = await beforeFiles();
    const mcpRules = rules.filter((rule) => rule.source === "/.well-known/mcp.json");
    expect(mcpRules.some((rule) => (rule.has ?? []).some((matcher) => matcher.value === "paystage.xyz"))).toBe(false);
  });
});

describe("#1260 a minted endpoint serves its own card", () => {
  it("names its own hosted URL in remotes and its own slug, not the parent", async () => {
    const [request, context] = cardRequest("/api/hosted/mint-json-gdp/.well-known/mcp.json", "mint-json-gdp");
    const response = await endpointCardGET(request, context);
    expect(response.status).toBe(200);
    const card = await jsonOf(response);
    expect(card.name).toBe("mint-json-gdp");
    expect(String(card.title)).toContain("mint-json-gdp");
    expect(card.remotes).toEqual([
      { type: "streamable-http", url: "https://mint402.xyz/api/hosted/mint-json-gdp" },
    ]);
    expect(String(card.name)).not.toContain("x402-payment-safety");
  });

  it("carries the same remote in the per-endpoint discovery document", async () => {
    const [request, context] = cardRequest("/api/hosted/mint-json-gdp/contract", "mint-json-gdp");
    const response = await endpointContractGET(request, context);
    expect(response.status).toBe(200);
    const document = await jsonOf(response);
    expect(document.remotes).toEqual([
      { type: "streamable-http", url: "https://mint402.xyz/api/hosted/mint-json-gdp" },
    ]);
    expect((document.endpoint as Record<string, unknown>).remotes).toEqual(document.remotes);
    expect((document.endpoint as Record<string, unknown>).mcp_card).toBe(
      "https://mint402.xyz/api/hosted/mint-json-gdp/.well-known/mcp.json",
    );
  });

  it("answers 451 for a suspended endpoint's card and discovery document", async () => {
    const [cardRequest_, cardContext] = cardRequest(
      "/api/hosted/mint-csv-roll/.well-known/mcp.json",
      "mint-csv-roll",
    );
    const cardResponse = await endpointCardGET(cardRequest_, cardContext);
    expect(cardResponse.status).toBe(451);
    expect((await jsonOf(cardResponse)).error).toBe("endpoint_suspended");

    const [contractRequest, contractContext] = cardRequest(
      "/api/hosted/mint-csv-roll/contract",
      "mint-csv-roll",
    );
    const contractResponse = await endpointContractGET(contractRequest, contractContext);
    expect(contractResponse.status).toBe(451);
  });
});

describe("#1260 crawler shape", () => {
  it("gives a non-null remotes entry on the parent, mint and minted cards", async () => {
    const parent = parentCard as { remotes?: Array<{ type?: string; url?: string }> };
    const mintResponse = await mintCardGET(new Request("https://mint402.xyz/.well-known/mcp.json"));
    const mint = (await mintResponse.json()) as { remotes?: Array<{ type?: string; url?: string }> };
    const [request, context] = cardRequest(
      "/api/hosted/mint-json-gdp/.well-known/mcp.json",
      "mint-json-gdp",
    );
    const minted = (await (await endpointCardGET(request, context)).json()) as {
      remotes?: Array<{ type?: string; url?: string }>;
    };

    for (const card of [parent, mint, minted]) {
      expect(Array.isArray(card.remotes)).toBe(true);
      expect(card.remotes!.length).toBeGreaterThan(0);
      expect(card.remotes![0]!.type).toBe("streamable-http");
      expect(card.remotes![0]!.url).toMatch(/^https:\/\//);
    }
  });
});
