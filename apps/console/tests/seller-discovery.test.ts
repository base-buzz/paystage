import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import { DIRECTORY } from "@/lib/directory";
import {
  CHALLENGE_SOURCE_LABEL,
  DISCOVERY_FILE_IDS,
  NOT_PUBLISHED_LABEL,
  discoveryFileStatusLabel,
  discoverySnapshot,
  payeeSources,
  sellerDiscovery,
} from "@/lib/seller-discovery";

const requireFromTest = createRequire(import.meta.url);
const {
  extractDiscoveryFacts,
  factsForResponse,
  isKnownTokenContract,
  isPublishedFile,
} = requireFromTest("../../../scripts/lib/seller-discovery.mjs") as {
  extractDiscoveryFacts: (
    fileId: "openapi" | "x402" | "llms",
    text: string,
  ) => { numericPrice: boolean; payee: boolean; payees: string[] };
  factsForResponse: (
    fileId: "openapi" | "x402" | "llms",
    response: { status: number; contentType?: string; text?: string },
  ) => { status: number; published: boolean; numericPrice: boolean; payee: boolean; payees: string[] };
  isKnownTokenContract: (address: string) => boolean;
  isPublishedFile: (
    fileId: "openapi" | "x402" | "llms",
    response: { status: number; contentType?: string; text?: string },
  ) => boolean;
};

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const WETH = "0x4200000000000000000000000000000000000006";
const ZERO = "0x0000000000000000000000000000000000000000";
const PAYEE = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";

describe("the token-contract trap (R345)", () => {
  it("excludes USDC, WETH and the zero address from payee extraction", () => {
    expect(isKnownTokenContract(USDC)).toBe(true);
    expect(isKnownTokenContract(USDC.toLowerCase())).toBe(true);
    expect(isKnownTokenContract(WETH)).toBe(true);
    expect(isKnownTokenContract(ZERO)).toBe(true);

    const openapi = JSON.stringify({
      openapi: "3.0.0",
      info: { title: "seller" },
      paths: {
        "/x": {
          get: {
            responses: {
              "402": {
                content: {
                  "application/json": {
                    example: {
                      accepts: [
                        {
                          scheme: "exact",
                          network: "eip155:8453",
                          amount: "1000",
                          asset: USDC,
                          payTo: USDC,
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const facts = extractDiscoveryFacts("openapi", openapi);
    expect(facts.payee).toBe(false);
    expect(facts.payees).toEqual([]);
    expect(facts.numericPrice).toBe(true);
  });

  it("counts a non-token payee beside the token asset, and never reports the token itself", () => {
    const x402 = JSON.stringify({
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:8453",
          asset: USDC,
          amount: "5000",
          payTo: PAYEE,
        },
      ],
    });
    const facts = extractDiscoveryFacts("x402", x402);
    expect(facts.payee).toBe(true);
    expect(facts.payees).toEqual([PAYEE]);
    expect(facts.numericPrice).toBe(true);
  });

  it("finds a payee in a payTo array and a treasury field while ignoring ownership proofs", () => {
    const x402 = JSON.stringify({
      version: 1,
      resources: ["https://seller.test/a"],
      payTo: [{ network: "eip155:8453", address: PAYEE }],
      ownershipProofs: [`0x${"ab".repeat(32)}${OTHER.slice(2)}`],
      addresses: { treasury: OTHER },
    });
    const facts = extractDiscoveryFacts("x402", x402);
    expect(facts.payees.sort()).toEqual([PAYEE, OTHER].sort());
  });
});

describe("numeric price and published predicates", () => {
  it("matches a positive numeric price beside a price-ish key or a positive $ figure", () => {
    expect(extractDiscoveryFacts("openapi", JSON.stringify({ paths: { "/x": { price: 0.01 } } })).numericPrice).toBe(true);
    expect(extractDiscoveryFacts("openapi", JSON.stringify({ paths: { "/x": { amount: "0.002" } } })).numericPrice).toBe(true);
    expect(extractDiscoveryFacts("llms", "# Seller\n\nEvery call costs $0.005 on Base.").numericPrice).toBe(true);
    expect(extractDiscoveryFacts("llms", "# Seller\n\nPrices: $0.00 and free.").numericPrice).toBe(false);
  });

  it("treats an HTML homepage served with 200 as not published, and 404 as not published", () => {
    expect(isPublishedFile("openapi", { status: 404, contentType: "application/json", text: "{}" })).toBe(false);
    expect(
      isPublishedFile("llms", { status: 200, contentType: "text/html", text: "<!doctype html><html><body>home</body></html>" }),
    ).toBe(false);
    expect(
      factsForResponse("llms", { status: 200, contentType: "text/html", text: "<html>hi</html>" }),
    ).toEqual({ status: 200, published: false, numericPrice: false, payee: false, payees: [] });
  });

  it("accepts each structurally valid file", () => {
    expect(isPublishedFile("openapi", { status: 200, contentType: "application/json", text: JSON.stringify({ openapi: "3.1.0", paths: {} }) })).toBe(true);
    expect(isPublishedFile("x402", { status: 200, contentType: "application/json", text: JSON.stringify({ x402Version: 2, resources: [] }) })).toBe(true);
    expect(isPublishedFile("llms", { status: 200, contentType: "text/plain", text: "# A seller\n\nThis is an llms.txt file with enough text to be real." })).toBe(true);
    // A JSON error body under a 200 is not llms.txt.
    expect(isPublishedFile("llms", { status: 200, contentType: "text/plain", text: '{"error":"not found"}' })).toBe(false);
  });
});

describe("seller rows and payee sources", () => {
  it("covers every seller in the directory, with three separate facts per file and no blank state", () => {
    const snapshot = discoverySnapshot();
    const hosts = [...new Set(DIRECTORY.rows.map((row) => row.host))];
    expect(Object.keys(snapshot.hosts).sort()).toEqual([...hosts].sort());
    expect(snapshot.files.map((file) => file.id)).toEqual([...DISCOVERY_FILE_IDS]);

    for (const host of hosts) {
      const challengePayees = DIRECTORY.rows.filter((row) => row.host === host).map((row) => row.payTo);
      const view = sellerDiscovery(host, challengePayees);
      expect(view.probed).toBe(true);
      expect(view.files.map((file) => file.id)).toEqual([...DISCOVERY_FILE_IDS]);
      for (const file of view.files) {
        expect(typeof file.published).toBe("boolean");
        expect(typeof file.numericPrice).toBe("boolean");
        expect(typeof file.payee).toBe("boolean");
        if (file.published) {
          expect(discoveryFileStatusLabel(file)).toMatch(/^published · price (yes|no) · payee (yes|no)$/);
        } else {
          expect(discoveryFileStatusLabel(file)).toBe("not published");
          expect(file.numericPrice).toBe(false);
          expect(file.payee).toBe(false);
        }
      }
      expect(view.payees.length).toBeGreaterThan(0);
      expect(view.payees[0].sources).toContain(CHALLENGE_SOURCE_LABEL);
    }
    expect(NOT_PUBLISHED_LABEL).toBe("not published");
  });

  it("names the source of each payee and keeps a differing metadata payee separate from the challenge payee", () => {
    const data = discoverySnapshot();
    const host = Object.keys(data.hosts)[0];
    const synthetic = {
      ...data,
      hosts: {
        [host]: {
          openapi: { status: 200, published: true, numericPrice: true, payee: true, payees: [PAYEE.toLowerCase()] },
          x402: { status: 200, published: true, numericPrice: false, payee: true, payees: [OTHER.toLowerCase()] },
          llms: { status: 404, published: false, numericPrice: false, payee: false, payees: [] },
        },
      },
    };
    const sources = payeeSources(host, [PAYEE.toUpperCase()], synthetic);
    expect(sources).toEqual([
      { address: PAYEE.toLowerCase(), sources: [CHALLENGE_SOURCE_LABEL, "openapi.json"] },
      { address: OTHER.toLowerCase(), sources: [".well-known/x402"] },
    ]);
  });

  it("shows a host with no snapshot entry as not probed, never as not published", () => {
    const view = sellerDiscovery("not-in-snapshot.test", [PAYEE]);
    expect(view.probed).toBe(false);
    expect(view.files.every((file) => file.published === false)).toBe(true);
    expect(payeeSources("not-in-snapshot.test", [PAYEE]).map((entry) => entry.sources)).toEqual([[CHALLENGE_SOURCE_LABEL]]);
  });
});
