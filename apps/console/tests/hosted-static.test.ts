import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { HOSTED_STATIC_HANDLERS, HOSTED_STATIC_PAYLOAD_PATH, staticPayloadFor } from "@/lib/hosted-static";

/**
 * The static half of a hosted endpoint's answer (#643).
 *
 * The `json` handler's contract is a fixed document, so the route serves the committed asset instead of assembling a
 * new body per request. These assertions keep the three copies of the fact — the file, the module and the route —
 * pointing at the same thing: a renamed file, a handler dropped from the set, or a route that stops sending the
 * challenge header is red here rather than in a paid call.
 */

const ASSET = new URL("../public/hosted/static-payload.json", import.meta.url);

describe("the committed hosted payload", () => {
  it("is valid JSON, with the fields the module exports", () => {
    const parsed = JSON.parse(readFileSync(ASSET, "utf8")) as Record<string, unknown>;
    expect(parsed.format).toBe("the402pump.hosted.static.v1");
    expect(parsed.ok).toBe(true);
    expect(staticPayloadFor("json")).toEqual(parsed);
  });

  it("is served for the fixed-document handler only", () => {
    expect(HOSTED_STATIC_HANDLERS.has("json")).toBe(true);
    expect(staticPayloadFor("json")).not.toBeNull();
    for (const dynamic of ["echo", "sha256", "fetch:https://example.com"]) {
      expect(staticPayloadFor(dynamic), dynamic).toBeNull();
    }
  });

  it("names an asset path under the public hosted directory", () => {
    expect(HOSTED_STATIC_PAYLOAD_PATH).toBe("/hosted/static-payload.json");
    expect(ASSET.pathname.endsWith(HOSTED_STATIC_PAYLOAD_PATH)).toBe(true);
  });

  it("keeps the route's 402 challenge in headers and uses the static branch only after settlement", () => {
    const route = readFileSync(new URL("../src/app/api/hosted/[slug]/route.ts", import.meta.url), "utf8");
    expect(route).toContain('"payment-required": challenge.header');
    expect(route).toContain('"x-hosted-static": HOSTED_STATIC_PAYLOAD_PATH');
    expect(route.indexOf("const staticPayload = staticPayloadFor(endpoint.handler)")).toBeGreaterThan(
      route.indexOf("verifyAndSettleHostedPayment"),
    );
  });
});
