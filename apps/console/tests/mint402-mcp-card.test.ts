import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The registry module carries `import "server-only"`, which is a Next.js build-time guard rather
// than a runtime dependency; a route handler test imports it directly in Node.
vi.mock("server-only", () => ({}));

import { GET as mint402CardRoute } from "@/app/mint402-card.json/route";
import { GET as hostedCardRoute } from "@/app/api/hosted/[slug]/mcp-card/route";
import mcpCard from "../public/.well-known/mcp.json";
import {
  hostedCardSlugFromPath,
  MINT402_CARD_NAME,
  MINT402_ORIGIN,
  mint402McpCard,
  mintedEndpointCardUrl,
  mintedEndpointMcpCard,
} from "@/lib/mint/mcp-card";
import { middleware } from "@/middleware";

/**
 * #1260 — the funnel and its minted endpoints carry their own machine-readable identity.
 *
 * The three predicates from the row:
 *   1. `mint402.xyz/.well-known/mcp.json` names mint402, not the parent PayStage card;
 *   2. a minted endpoint serves its own card naming its own hosted URL;
 *   3. an MCP-native crawler reading either gets a `remotes` entry rather than null.
 */

const PARENT_IDENTITY = /io\.github\.base-buzz|PayStage|paystage\.xyz/i;

function request(path: string, host: string): NextRequest {
  return new NextRequest(`https://${host}${path}`, { headers: { host } });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the mint402 funnel card", () => {
  it("names mint402 and never the parent property", () => {
    const card = mint402McpCard();
    expect(card.name).toBe(MINT402_CARD_NAME);
    expect(card.title).toMatch(/mint402/i);
    expect(card.websiteUrl).toBe(MINT402_ORIGIN);
    expect(JSON.stringify(card)).not.toMatch(PARENT_IDENTITY);
    // Guard against silently re-inheriting PayStage's static card.
    expect(mcpCard.name).not.toBe(card.name);
  });

  it("carries a remotes entry an MCP-native crawler can read", () => {
    const card = mint402McpCard();
    expect(Array.isArray(card.remotes)).toBe(true);
    expect(card.remotes.length).toBeGreaterThan(0);
    expect(card.remotes[0]).toMatchObject({ type: "streamable-http" });
    expect(card.remotes[0]?.url).toMatch(/^https:\/\/mint402\.xyz\//);
    expect(card.remotes[0]?.url).not.toMatch(/api\.paystage\.xyz|paystage\.xyz/);
  });

  it("is what mint402.xyz/.well-known/mcp.json serves", async () => {
    const res = await mint402CardRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/i);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.name).toBe(MINT402_CARD_NAME);
    expect(Array.isArray(json.remotes) && (json.remotes as unknown[]).length > 0).toBe(true);
  });

  it("the middleware routes the funnel host to its own card and leaves PayStage's static card alone", async () => {
    const funnel = await middleware(request("/.well-known/mcp.json", "mint402.xyz"));
    expect(funnel.headers.get("x-middleware-rewrite")).toContain("/mint402-card.json");

    const sep = await middleware(request("/.well-known/mcp/server-card.json", "mint402.xyz"));
    expect(sep.headers.get("x-middleware-rewrite")).toContain("/mint402-card.json");

    const parent = await middleware(request("/.well-known/mcp.json", "paystage.xyz"));
    expect(parent.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("a minted endpoint's own card", () => {
  const slug = "mint-abc12345";
  const endpointUrl = `https://mint402.xyz/api/hosted/${slug}`;

  it("names its own hosted URL in remotes and websiteUrl", () => {
    const card = mintedEndpointMcpCard({ slug, endpointUrl });
    expect(card.name).toBe(`xyz.mint402/${slug}`);
    expect(card.websiteUrl).toBe(endpointUrl);
    expect(card.remotes).toEqual([{ type: "streamable-http", url: endpointUrl }]);
    expect(mintedEndpointCardUrl(endpointUrl)).toBe(`${endpointUrl}/.well-known/mcp.json`);
    expect(JSON.stringify(card)).not.toMatch(PARENT_IDENTITY);
  });

  it("maps the well-known path beside the endpoint onto its own route", () => {
    expect(hostedCardSlugFromPath(`/api/hosted/${slug}/.well-known/mcp.json`)).toBe(slug);
    expect(hostedCardSlugFromPath(`/api/hosted/${slug}/.well-known/mcp/server-card.json`)).toBe(slug);
    expect(hostedCardSlugFromPath(`/api/hosted/${slug}/.well-known/mcp.json/extra`)).toBeNull();
  });

  it("the middleware rewrites the endpoint's card path to its per-slug handler", async () => {
    const res = await middleware(request(`/api/hosted/${slug}/.well-known/mcp.json`, "mint402.xyz"));
    expect(res.headers.get("x-middleware-rewrite")).toContain(`/api/hosted/${slug}/mcp-card`);
  });

  it("serves the card from the live registry row and answers 404 for an unknown slug", async () => {
    vi.stubEnv(
      "HOSTED_ENDPOINTS_FILE",
      fileURLToPath(new URL("./fixtures/hosted-endpoints-mcp-card.json", import.meta.url)),
    );
    const res = await hostedCardRoute(
      new Request(`${endpointUrl}/.well-known/mcp.json`),
      { params: Promise.resolve({ slug }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/i);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const card = (await res.json()) as { name: string; remotes: Array<{ type: string; url: string }> };
    expect(card.name).toBe(`xyz.mint402/${slug}`);
    expect(card.remotes).toEqual([{ type: "streamable-http", url: endpointUrl }]);

    const missing = await hostedCardRoute(
      new Request("https://mint402.xyz/api/hosted/not-a-mint/.well-known/mcp.json"),
      { params: Promise.resolve({ slug: "not-a-mint" }) },
    );
    expect(missing.status).toBe(404);
  });
});
