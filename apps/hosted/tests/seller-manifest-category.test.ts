import { describe, expect, it } from "vitest";
import {
  parseSellerManifest,
  resolveCategoryAttestation,
} from "@paystage/preflight";
import { buildX402Discovery } from "../src/x402-discovery.js";

/**
 * #1325: a route's declared category is recorded in the seller manifest with
 * `attested_by: seller` and the declaration date, and shown as `seller-declared`.
 */
describe("#1325 seller manifest category attestation", () => {
  it("serves a seller manifest in /.well-known/x402 with attested_by seller and the date", () => {
    const document = buildX402Discovery() as unknown as {
      seller_manifest?: {
        schema?: string;
        source?: string;
        note?: string;
        routes?: Array<{
          resource?: string;
          category?: string;
          attested_by?: string;
          attested_at?: string;
          source?: string;
        }>;
      };
    };
    const manifest = document.seller_manifest;
    expect(manifest).toBeDefined();
    expect(manifest?.schema).toBe("paystage.seller-manifest.v1");
    expect(manifest?.source).toBe("seller-declared");
    expect(manifest?.note).toMatch(/not a verification/);
    expect(manifest?.routes?.length ?? 0).toBeGreaterThan(0);
    for (const route of manifest?.routes ?? []) {
      expect(route.resource).toMatch(/^https:\/\//);
      expect(route.category).toBeTruthy();
      expect(route.attested_by).toBe("seller");
      expect(route.attested_at).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(route.source).toBe("seller-declared");
    }
    expect(JSON.stringify(manifest)).not.toMatch(/\bverified\b/i);
  });

  it("parses with the same manifest contract the guard uses and resolves a route's category", () => {
    const document = buildX402Discovery() as unknown as { seller_manifest: unknown };
    const manifest = parseSellerManifest(document.seller_manifest);
    expect(manifest.routes.length).toBeGreaterThan(0);
    const route = manifest.routes[0]!;
    expect(resolveCategoryAttestation(document, route.resource)).toEqual({
      category: route.category,
      attested_by: "seller",
      source: "seller-declared",
      at: route.attested_at,
    });
  });
});
