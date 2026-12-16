import { beforeEach, describe, expect, it, vi } from "vitest";

const { inspectSourceDefault, mintPrice, createMint } = vi.hoisted(() => ({
  inspectSourceDefault: vi.fn(),
  mintPrice: vi.fn(),
  createMint: vi.fn(),
}));
vi.mock("@/lib/mint/inspect", () => ({ inspectSourceDefault }));
vi.mock("@/lib/mint/pricing", () => ({ mintPrice }));
vi.mock("@/lib/mint/store", () => ({ createMint }));

import { POST } from "@/app/api/mint/route";

const URL = "https://mint402.xyz/api/mint";
const SELLER = "0x2222222222222222222222222222222222222222";

const INSPECT = {
  ok: true,
  requestedUrl: "https://example.com/data",
  finalUrl: "https://example.com/data",
  status: 200,
  contentType: "application/json",
  title: "Example data",
  bytes: 120,
  bodyKind: "json",
  redirects: [],
  surfaces: [],
  inspectedAt: "2026-12-15T00:00:00.000Z",
};

const PRICE = {
  kind: "current",
  priceMicroUsd: 5000,
  lowUsd: 0.005,
  highUsd: 0.05,
  text: "$0.005–$0.05",
  sample: 19,
  pair: "USDC on Base (eip155:8453)",
  readOn: "2026-12-05",
  basis: "p50–p90 of 19 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
};

function jsonRequest(body: unknown): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  inspectSourceDefault.mockReset();
  mintPrice.mockReset();
  createMint.mockReset();
  inspectSourceDefault.mockResolvedValue(INSPECT);
  mintPrice.mockReturnValue(PRICE);
});

describe("POST /api/mint — seller pay_to", () => {
  it("refuses an invalid pay_to with a reason before inspecting or writing", async () => {
    const res = await POST(jsonRequest({ url: "https://example.com/data", pay_to: "not-an-address" }));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(body.reason).toBe("invalid_pay_to");
    expect(String(body.detail)).toContain("0x-prefixed 20-byte address");
    expect(inspectSourceDefault).not.toHaveBeenCalled();
    expect(createMint).not.toHaveBeenCalled();
  });

  it("refuses a Solana address with the Base-only reason", async () => {
    const res = await POST(
      jsonRequest({ url: "https://example.com/data", pay_to: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }),
    );
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(body.reason).toBe("unsupported_pay_to_chain");
    expect(String(body.detail)).toContain("Base");
    expect(createMint).not.toHaveBeenCalled();
  });

  it("passes the seller pay_to to createMint and returns the named payee", async () => {
    createMint.mockResolvedValueOnce({
      ok: true,
      row: {
        id: "3f2a9c1b-0000-4000-8000-000000000000",
        endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
        listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
        pay_to: SELLER,
        pay_to_source: "seller",
        first_challenge_status: 402,
        first_challenge_at: "2026-12-15T00:00:00.000Z",
      },
    });

    const res = await POST(jsonRequest({ url: "https://example.com/data", pay_to: SELLER }));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(createMint).toHaveBeenCalledWith(expect.objectContaining({ payTo: SELLER }));
    expect(body.payTo).toBe(SELLER);
    expect(body.payToSource).toBe("seller");
  });

  it("mints a dataset mode request with the seller price and pay_to together", async () => {
    inspectSourceDefault.mockResolvedValueOnce({
      ...INSPECT,
      bytes: 300_000,
      rows: 1_200,
      body: new Uint8Array(300_000),
    });
    createMint.mockResolvedValueOnce({
      ok: true,
      row: {
        id: "3f2a9c1b-0000-4000-8000-000000000000",
        endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
        listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
        pay_to: SELLER,
        pay_to_source: "seller",
        price_micro_usd: 250_000,
        first_challenge_status: 402,
        first_challenge_at: "2026-12-15T00:00:00.000Z",
      },
    });

    const res = await POST(
      jsonRequest({ url: "https://example.com/data", mode: "dataset", price: "0.25", pay_to: SELLER }),
    );
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(inspectSourceDefault).toHaveBeenCalledWith("https://example.com/data", {
      maxBytes: 10 * 1024 * 1024,
      captureBody: true,
    });
    expect(createMint).toHaveBeenCalledWith(
      expect.objectContaining({
        payTo: SELLER,
        price: expect.objectContaining({ priceMicroUsd: 250_000 }),
        dataset: expect.objectContaining({ rows: 1_200, sellerSet: true }),
      }),
    );
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("dataset");
    expect(body.priceMicroUsd).toBe(250_000);
    expect(body.payTo).toBe(SELLER);
    expect(body.payToSource).toBe("seller");
  });

  it("leaves the pay_to to the deployment default when omitted", async () => {
    createMint.mockResolvedValueOnce({
      ok: true,
      row: {
        id: "3f2a9c1b-0000-4000-8000-000000000000",
        endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
        listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
        pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
        pay_to_source: "default",
        first_challenge_status: 402,
        first_challenge_at: "2026-12-15T00:00:00.000Z",
      },
    });

    const res = await POST(jsonRequest({ url: "https://example.com/data" }));
    expect(res.status).toBe(201);
    expect(createMint).toHaveBeenCalledWith(expect.objectContaining({ payTo: undefined }));
  });
});
