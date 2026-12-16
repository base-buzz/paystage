import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { OPENAPI_DOCUMENT } from "../src/routes/openapi.js";
import { X402_DISCOVERY_LINKS } from "../src/x402-discovery.js";

/**
 * The four R344 discovery surfaces, on the local app (#1149).
 *
 * R344 measured the top 20 x402 sellers on 2026-12-13: /openapi.json real on 12, /llms.txt on 9,
 * /.well-known/x402 on 7, /sitemap.xml on 7, and 7 published none. "Real" is the predicate this
 * test applies: not the HTML homepage, structurally valid (a urlset sitemap, JSON with
 * version/resources, an openapi field, or non-HTML text/plain >= 50 B).
 *
 * This builds the app in-process and asserts all four answer 200 with the right content type and
 * parse, that /.well-known/x402 links the other three and those links resolve, and that the
 * resources it advertises are exactly the paid operations in the OpenAPI document, which
 * `scripts/check-openapi-parity.mjs` keeps equal to the routes the app serves.
 */
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

const mockFacilitatorClient = () => ({
  getSupported: vi.fn().mockResolvedValue({
    kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
  }),
  verify: vi.fn(),
  settle: vi.fn(),
});

const app = createApp(baseEnv, { protect: false, facilitatorClient: mockFacilitatorClient() });

const SURFACES = [
  {
    path: "/llms.txt",
    type: /^text\/plain/i,
    real: (text: string) =>
      !/<html|<!doctype/i.test(text) && Buffer.byteLength(text) >= 50 && text.startsWith("# PayStage"),
  },
  {
    path: "/sitemap.xml",
    type: /^(application|text)\/xml/i,
    real: (text: string) => {
      if (!/<urlset\b[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/.test(text)) return false;
      return [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].every((match) => /^https:\/\/[^/]+\//.test(match[1] ?? ""));
    },
  },
  {
    path: "/openapi.json",
    type: /^application\/json/i,
    real: (text: string) => {
      const json = JSON.parse(text) as { openapi?: string; paths?: Record<string, unknown> };
      return typeof json.openapi === "string" && typeof json.paths === "object" && json.paths !== null && Object.keys(json.paths).length > 0;
    },
  },
  {
    path: "/.well-known/x402",
    type: /^application\/json/i,
    real: (text: string) => {
      const json = JSON.parse(text) as { version?: number; resources?: unknown[]; links?: Record<string, string> };
      return typeof json.version === "number" && Array.isArray(json.resources) && json.resources.length > 0 && typeof json.links === "object";
    },
  },
] as const;

describe("the four R344 discovery surfaces on the API host", () => {
  for (const surface of SURFACES) {
    it(`serves ${surface.path} 200 with the right content type and a real, structurally valid body`, async () => {
      const res = await app.request(surface.path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toMatch(surface.type);
      const text = await res.text();
      expect(surface.real(text), `${surface.path} is not real by the R344 predicate`).toBe(true);
    });
  }

  it("links the other three surfaces from /.well-known/x402 and resolves every link", async () => {
    const res = await app.request("/.well-known/x402");
    const body = (await res.json()) as { links?: Record<string, string> };
    expect(body.links).toBeDefined();
    expect(body.links).toMatchObject(X402_DISCOVERY_LINKS);
    expect(body.links).toMatchObject({
      llms: expect.stringMatching(/\/llms\.txt$/),
      sitemap: expect.stringMatching(/\/sitemap\.xml$/),
      openapi: expect.stringMatching(/\/openapi\.json$/),
    });

    for (const url of Object.values(body.links ?? {})) {
      const path = new URL(url).pathname;
      const linked = await app.request(path);
      expect(linked.status, `${url} did not resolve locally`).toBe(200);
      const contentType = linked.headers.get("content-type") ?? "";
      expect(contentType).not.toMatch(/text\/html/i);
      expect((await linked.text()).length).toBeGreaterThan(50);
    }
  });

  it("advertises exactly the paid operations in the OpenAPI document, which parity keeps equal to the served routes", async () => {
    const res = await app.request("/.well-known/x402");
    const body = (await res.json()) as { resources: string[] };
    const advertised = body.resources.map((url) => new URL(url).pathname).sort();

    const paid = Object.entries(OPENAPI_DOCUMENT.paths)
      .flatMap(([path, item]) =>
        Object.entries(item as Record<string, { "x-payment-info"?: unknown }>)
          .filter(([, operation]) => operation && typeof operation === "object" && "x-payment-info" in operation)
          .map(() => path),
      )
      .sort();

    expect(advertised).toEqual(paid);

    // The OpenAPI document is the operated contract; check-openapi-parity proves it equals the routes app.ts serves.
    const output = execFileSync(process.execPath, [join(REPO_ROOT, "scripts/check-openapi-parity.mjs")], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(output).toMatch(/match the document's/);
  });
});
