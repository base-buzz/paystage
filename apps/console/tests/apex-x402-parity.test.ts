import { describe, expect, it } from "vitest";
import { GET as apexX402 } from "@/app/x402/discovery/route";
import { buildX402Discovery } from "../../hosted/src/x402-discovery";
import generated from "../../hosted/src/generated/x402-sellers.generated.json";
import generatedToolFacts from "../../hosted/src/generated/x402-tool-facts.generated.json";

/**
 * The apex and the API host must serve one derived document, not two copies (#957).
 *
 * The failure this test exists for already happened: the apex route answered with three hand-typed
 * resources while the API host answered with six plus a derived seller list. A shape check passed on
 * both because both were valid JSON. These assertions compare the *content* — the generated date, the
 * count, the seller hosts and the whole seller array — so a future apex copy that drifts is red here
 * and in `scripts/check-agent-discovery.mjs`.
 *
 * The hosted route is `apps/hosted/src/routes/well-known.ts`, which calls the same
 * `buildX402Discovery` imported below. The only difference the apex is allowed is `ownershipProofs`,
 * which the API host adds from its `PAYSTAGE_PAY_TO` binding.
 */
async function apexDocument(): Promise<Record<string, unknown>> {
  const response = apexX402();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type") ?? "").toMatch(/application\/json/i);
  return (await response.json()) as Record<string, unknown>;
}

describe("apex /.well-known/x402 parity", () => {
  it("serves the same generated date and seller count as the committed document", async () => {
    const body = await apexDocument();
    expect(body.generatedAt).toBe(generated.generatedAt);
    expect(body.count).toBe(generated.count);
    expect(body.count).toBe(generated.sellers.length);
  });

  it("lists exactly the generated seller hosts, in the same order", async () => {
    const body = await apexDocument();
    expect(body.sellers).toEqual(generated.sellers);
    expect((body.sellers as Array<{ host: string }>).map((seller) => seller.host)).toEqual(
      generated.sellers.map((seller) => seller.host),
    );
  });

  it("is the hosted document apart from the API host's ownership proof", async () => {
    const body = await apexDocument();
    const hosted = buildX402Discovery({ payTo: "0x000000000000000000000000000000000000dEaD" });
    const { ownershipProofs: _ownershipProofs, ...hostedWithoutProof } = hosted;

    expect(body).toEqual(hostedWithoutProof);
    expect(body.resources).toEqual(hosted.resources);
    expect(body.version).toBe(hosted.version);
  });

  it("serves the free /mcp listing and the derived tool sentence on the apex too (#1015)", async () => {
    const body = await apexDocument();
    const free = (body.freeResources as Array<Record<string, unknown>>).find(
      (entry) => entry.resource === "https://api.paystage.xyz/mcp",
    );

    expect(free).toMatchObject({ free: true, x402Challenge: false, method: "POST" });
    expect(String(free?.reason)).toMatch(/R71/);
    expect(body.resources).not.toContain("https://api.paystage.xyz/mcp");
    expect(body.instructions).toContain(`exposes ${generatedToolFacts.toolCount} tools`);
    for (const writer of generatedToolFacts.writerTools) {
      expect(String(body.instructions)).toContain(writer);
    }
    expect(body.instructions).not.toMatch(/\bnine\b/);
  });
});
