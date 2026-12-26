import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  RECEIPT_ARTIFACT_DOC_URL,
  RECEIPT_ARTIFACT_SCHEMA_URL,
  paidDataHandoffLinks,
} from "@/lib/hosted-endpoints";

/**
 * mint402's paid-data handoff links the self-contained receipt artifact schema beside
 * `@paystage/receipt-verify` (#1276). The schema/doc live in the repo, the helper builds the
 * header + body link, and the hosted route uses it on both paid-response branches.
 */
describe("mint402 paid-data handoff links the receipt artifact schema", () => {
  it("points at the documented schema and the file actually exists beside the package", () => {
    const doc = new URL("../../../packages/receipt-verify/RECEIPT-V1.md", import.meta.url);
    const schema = new URL("../../../packages/receipt-verify/receipt.v1.schema.json", import.meta.url);
    expect(existsSync(doc)).toBe(true);
    expect(existsSync(schema)).toBe(true);
    expect(RECEIPT_ARTIFACT_DOC_URL.endsWith("/packages/receipt-verify/RECEIPT-V1.md")).toBe(true);
    expect(RECEIPT_ARTIFACT_SCHEMA_URL.endsWith("/packages/receipt-verify/receipt.v1.schema.json")).toBe(true);
    const parsed = JSON.parse(readFileSync(schema, "utf8")) as { properties: { schema: { const: string } } };
    expect(parsed.properties.schema.const).toBe("paystage.receipt.v1");
  });

  it("returns an RFC 8288 describedby link and the machine-readable schema link", () => {
    const headers = paidDataHandoffLinks();
    expect(headers.link).toBe(`<${RECEIPT_ARTIFACT_DOC_URL}>; rel="describedby"`);
    expect(headers["x-paystage-receipt-schema"]).toBe(RECEIPT_ARTIFACT_SCHEMA_URL);
  });

  it("is wired into the paid-data response headers, not only the 402 challenge", () => {
    const route = readFileSync(new URL("../src/app/api/hosted/[slug]/route.ts", import.meta.url), "utf8");
    expect(route).toContain("paidDataHandoffLinks()");
    // All three paid branches carry the link header: the x402 static JSON, the x402 dynamic handler, and the
    // private-rail (blind-token) answer added in #1287.
    expect(route.match(/\.\.\.HANDOFF_HEADERS/g)?.length).toBe(3);
    // The paid-data envelope body keeps its exact shape: the link is a header, not an extra body key.
    expect(route).not.toContain("receipt_schema");
    // The unpaid 402 challenge does not carry the paid-data link.
    const challengeStart = route.indexOf("const paymentSignature = request.headers.get(\"payment-signature\")");
    const staticStart = route.indexOf(
      "const staticPayload = staticPayloadFor(endpoint.handler)",
      challengeStart,
    );
    expect(challengeStart).toBeGreaterThan(-1);
    expect(staticStart).toBeGreaterThan(challengeStart);
    expect(route.slice(challengeStart, staticStart)).not.toContain("HANDOFF_HEADERS");
  });
});
