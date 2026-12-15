import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GET as llms } from "@/app/llms.txt/route";
import { GET as sitemap } from "@/app/sitemap.xml/route";
import { GET as x402 } from "@/app/x402/discovery/route";
import { GET as openapi } from "@/app/openapi.json/route";

/**
 * The four R344 discovery surfaces on the apex and on intel402.xyz (#1149).
 *
 * R344's predicate is "not the HTML homepage and structurally valid": a urlset sitemap, JSON
 * with x402 version/resources, an openapi field, and non-HTML text/plain of at least 50 bytes.
 * The apex handlers are called in-process (the middleware rewrite is asserted by
 * `scripts/check-agent-discovery.mjs`); intel402.xyz is the static site in `apps/intel402` and
 * is asserted from the same files Pages deploys.
 */
const APEX = {
  "/llms.txt": llms,
  "/sitemap.xml": sitemap,
  "/openapi.json": openapi,
  "/.well-known/x402": x402,
} as const;

const isReal = async (path: string, response: Response) => {
  expect(response.status, `${path} status`).toBe(200);
  const contentType = response.headers.get("content-type") ?? "";
  expect(contentType, `${path} content-type`).not.toMatch(/text\/html/i);
  const text = await response.text();
  expect(text.length, `${path} is too short to be a real document`).toBeGreaterThanOrEqual(50);
  if (path.endsWith(".txt")) {
    expect(contentType).toMatch(/^text\/plain/i);
    expect(text).not.toMatch(/<html|<!doctype/i);
  } else if (path.endsWith(".xml")) {
    expect(contentType).toMatch(/^(application|text)\/xml/i);
    expect(text).toMatch(/<urlset\b[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
    const locs = [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs.length).toBeGreaterThan(0);
    for (const loc of locs) expect(loc).toMatch(/^https:\/\//);
  } else {
    expect(contentType).toMatch(/^application\/json/i);
    const json = JSON.parse(text) as Record<string, unknown>;
    if (path === "/openapi.json") {
      expect(typeof json.openapi).toBe("string");
      expect(Object.keys((json.paths as object) ?? {}).length).toBeGreaterThan(0);
    } else {
      expect(typeof json.version).toBe("number");
      expect(Array.isArray(json.resources) && (json.resources as unknown[]).length > 0).toBe(true);
      expect(typeof json.links).toBe("object");
    }
    return json;
  }
  return undefined;
};

describe("apex (paystage.xyz) discovery surfaces", () => {
  for (const [path, get] of Object.entries(APEX)) {
    it(`serves ${path} as real by the R344 predicate`, async () => {
      await isReal(path, await get());
    });
  }

  it("links the other three surfaces from /.well-known/x402 and resolves them locally", async () => {
    const body = (await (await x402()).json()) as { links?: Record<string, string> };
    expect(body.links).toMatchObject({
      llms: "https://api.paystage.xyz/llms.txt",
      sitemap: "https://api.paystage.xyz/sitemap.xml",
      openapi: "https://api.paystage.xyz/openapi.json",
    });
    for (const url of Object.values(body.links ?? {})) {
      const path = new URL(url).pathname as keyof typeof APEX;
      expect(APEX[path], `the x402 document links ${path}, which the apex does not serve`).toBeDefined();
      await isReal(path, await APEX[path]());
    }
  });

  it("serves the full API OpenAPI contract, including every x402-advertised resource", async () => {
    const document = (await (await openapi()).json()) as { paths: Record<string, unknown> };
    const body = (await (await x402()).json()) as { resources: string[] };
    for (const resource of body.resources) {
      const path = new URL(resource).pathname;
      expect(document.paths[path], `apex /openapi.json does not declare ${path}`).toBeDefined();
    }
  });
});

describe("intel402.xyz discovery surfaces", () => {
  const SITE = join(import.meta.dirname, "../../intel402");
  const read = (relative: string) => readFileSync(join(SITE, relative), "utf8");

  it("publishes all four real surfaces and x402 links the other three", () => {
    const llmsText = read("llms.txt");
    expect(llmsText.length).toBeGreaterThanOrEqual(50);
    expect(llmsText).not.toMatch(/<html|<!doctype/i);

    const sitemapXml = read("sitemap.xml");
    expect(sitemapXml).toMatch(/<urlset\b[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
    expect([...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].length).toBeGreaterThan(0);

    const document = JSON.parse(read("openapi.json")) as { openapi?: string; paths?: Record<string, unknown> };
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(document.paths ?? {})).toEqual(
      expect.arrayContaining(["/v1/intel402/seller", "/v1/intel402/category", "/v1/intel402/cost"]),
    );

    const body = JSON.parse(read(".well-known/x402")) as { version?: number; resources?: string[]; links?: Record<string, string> };
    expect(body.version).toBe(1);
    expect(body.resources?.length).toBeGreaterThan(0);
    expect(body.links).toMatchObject({
      llms: "https://intel402.xyz/llms.txt",
      sitemap: "https://intel402.xyz/sitemap.xml",
      openapi: "https://intel402.xyz/openapi.json",
    });
    for (const url of Object.values(body.links ?? {})) {
      const path = new URL(url).pathname;
      expect(() => read(path.slice(1))).not.toThrow();
    }
  });

  it("states the read order and that the 402 challenge is the only universal surface on the method page", () => {
    const text = read("method.html").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toMatch(/402 challenge is the only universal discovery surface/i);
    expect(text.replace(/\s*→\s*/g, " → ")).toContain(
      "402 challenge → /.well-known/x402 → /openapi.json → /llms.txt → /sitemap.xml",
    );
  });
});
