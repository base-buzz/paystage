/**
 * `/.well-known/x402` must stay a valid compatibility document while carrying a usable seller list (#956).
 *
 * The existing consumers read `version`, `resources`, `ownershipProofs` and `instructions`; those keys
 * must not move. The addition is a `sellers` array where every entry has a name/host, a price, a chain,
 * an asset and the cap that applies — the fields an agent needs to decide whether to call at all.
 */
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { buildX402Discovery } from "../src/x402-discovery.js";

const BASE_ENV = { PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD" };

interface Seller {
  name: string;
  host: string;
  priceUsd: number;
  chain: string;
  asset: string;
  capUsd: number;
}

interface DiscoveryDocument {
  version?: number;
  resources?: string[];
  freeResources?: Array<{ resource: string; method: string; free: boolean; x402Challenge: boolean; reason: string }>;
  instructions?: string;
  sellersSchema?: string;
  generatedAt?: string;
  count?: number;
  cap?: { usd?: number };
  sellers?: Seller[];
}

async function document(): Promise<DiscoveryDocument> {
  const app = createApp(BASE_ENV, { protect: false });
  const res = await app.request("/.well-known/x402");
  expect(res.status).toBe(200);
  return (await res.json()) as DiscoveryDocument;
}

describe("GET /.well-known/x402", () => {
  it("keeps the compatibility keys its current consumers read", async () => {
    const body = await document();
    expect(body.version).toBe(1);
    expect(body.resources).toEqual(
      expect.arrayContaining([
        "https://api.paystage.xyz/v1/evaluate_mcp_payment",
        "https://api.paystage.xyz/v1/evaluate_outstanding_auths",
        "https://api.paystage.xyz/v1/intel402/seller",
        "https://api.paystage.xyz/v1/intel402/category",
        "https://api.paystage.xyz/v1/intel402/cost",
      ]),
    );
    // `/mcp` is free (#1015): it is advertised under freeResources with its reason, never as payable.
    expect(body.resources).not.toContain("https://api.paystage.xyz/mcp");
    expect(body.freeResources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          resource: "https://api.paystage.xyz/mcp",
          free: true,
          x402Challenge: false,
        }),
      ]),
    );
    expect(body.instructions).toMatch(/Payment-Required/);
  });

  it("carries a dated, counted, machine-readable seller list", async () => {
    const body = await document();
    expect(body.sellersSchema).toBe("paystage-x402-sellers/v1");
    expect(body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(body.sellers?.length ?? 0).toBeGreaterThan(0);
    expect(body.count).toBe(body.sellers?.length);
    expect(body.cap?.usd).toBeGreaterThan(0);
  });

  it("renders every seller with a name/host, price, chain, asset and cap", async () => {
    const body = await document();
    for (const seller of body.sellers ?? []) {
      expect(seller.host).toBeTypeOf("string");
      expect(seller.host.length).toBeGreaterThan(0);
      expect(seller.name.length).toBeGreaterThan(0);
      expect(seller.priceUsd).toBeTypeOf("number");
      expect(seller.chain).toBeTypeOf("string");
      expect(seller.chain.length).toBeGreaterThan(0);
      expect(seller.asset).toBeTypeOf("string");
      expect(seller.asset.length).toBeGreaterThan(0);
      expect(seller.capUsd).toBe(body.cap?.usd);
    }
  });

  it("is assembled by the shared builder the apex also calls (#957)", async () => {
    // If the route went back to an inline copy, this fails before the apex can drift from it: both
    // hosts are the same function plus one optional ownership proof.
    const body = await document();
    expect(body).toEqual(buildX402Discovery());
  });
});
