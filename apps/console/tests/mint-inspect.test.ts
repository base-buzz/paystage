import { describe, expect, it } from "vitest";

import { inspectSource, SURFACE_CANDIDATES } from "@/lib/mint/inspect";

/**
 * The happy path against a fixture: what the inspector reports when the source is a normal HTML page that advertises
 * an OpenAPI description and an `llms.txt`, and nothing else.
 *
 * The fixture is routed by URL rather than by call order, so adding a surface probe cannot silently shift what the
 * earlier assertions were reading.
 */

const PAGE = [
  "<!doctype html>",
  "<html><head><title>Example data &amp; more</title></head>",
  "<body><h1>Example</h1><p>One page about a thing.</p></body></html>",
].join("");

function routedFetch(calls: string[]) {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.href);
    if (url.pathname === "/data" || url.pathname === "/start" || url.pathname === "/") {
      if (url.pathname === "/start") {
        return new Response(null, { status: 302, headers: { location: "/data" } });
      }
      return new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/openapi.json") {
      return new Response(JSON.stringify({ openapi: "3.0.0", paths: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/llms.txt") {
      return new Response("# Example\n\nA fixture.\n", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  }) as typeof fetch;
}

describe("inspectSource — the happy path", () => {
  it("reports the facts it actually saw", async () => {
    const calls: string[] = [];
    const result = await inspectSource("https://example.com/data", {
      fetch: routedFetch(calls),
      resolve: async () => ["93.184.216.34"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.requestedUrl).toBe("https://example.com/data");
    expect(result.finalUrl).toBe("https://example.com/data");
    expect(result.status).toBe(200);
    expect(result.contentType).toBe("text/html; charset=utf-8");
    expect(result.title).toBe("Example data & more");
    expect(result.bodyKind).toBe("html");
    expect(result.bytes).toBe(Buffer.byteLength(PAGE));
    expect(result.redirects).toEqual([]);
    expect(Number.isNaN(Date.parse(result.inspectedAt))).toBe(false);

    const byPath = Object.fromEntries(result.surfaces.map((surface) => [surface.path, surface]));
    expect(byPath["/openapi.json"]).toMatchObject({ found: true, status: 200 });
    expect(byPath["/llms.txt"]).toMatchObject({ found: true, status: 200 });
    expect(byPath["/.well-known/x402"]).toMatchObject({ found: false, status: 404 });
    expect(byPath["/.well-known/agent-registration.json"]).toMatchObject({ found: false, status: 404 });

    // Every candidate is checked; a missing surface is an answer, not a gap in the report.
    expect(result.surfaces).toHaveLength(SURFACE_CANDIDATES.length);
  });

  it("follows a public redirect and reports both URLs", async () => {
    const calls: string[] = [];
    const result = await inspectSource("https://example.com/start", {
      fetch: routedFetch(calls),
      resolve: async () => ["93.184.216.34"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.finalUrl).toBe("https://example.com/data");
    expect(result.redirects).toEqual(["https://example.com/start"]);
    expect(result.status).toBe(200);
    expect(result.title).toBe("Example data & more");
  });

  it("reports a JSON source without inventing a title", async () => {
    const result = await inspectSource("https://api.example.com/v1/items", {
      fetch: (async () =>
        new Response(JSON.stringify({ items: [1, 2, 3] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
      resolve: async () => ["93.184.216.34"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBeNull();
    expect(result.bodyKind).toBe("json");
  });

  it("reports an error status as a fact, not as a failed inspection", async () => {
    const result = await inspectSource("https://example.com/gone", {
      fetch: (async () => new Response("gone", { status: 410, headers: { "content-type": "text/plain" } })) as typeof fetch,
      resolve: async () => ["93.184.216.34"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe(410);
    expect(result.surfaces).toEqual([]);
  });
});
