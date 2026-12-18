import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  inspectSourceDefault: vi.fn(),
  mintPrice: vi.fn(),
  createMint: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/mint/inspect", () => ({ inspectSourceDefault: mocks.inspectSourceDefault }));
vi.mock("@/lib/mint/pricing", () => ({ mintPrice: mocks.mintPrice }));
vi.mock("@/lib/mint/store", () => ({ createMint: mocks.createMint }));

import { POST } from "@/app/api/mint/route";
import { MINT_TERMS_HASH, MINT_TERMS_VERSION } from "@/lib/mint/terms";

const WALLET = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

const INSPECT = {
  ok: true as const,
  requestedUrl: "https://example.com/data",
  finalUrl: "https://example.com/data",
  status: 200,
  contentType: "application/json",
  title: null,
  bytes: 10,
  bodyKind: "json" as const,
  redirects: [],
  surfaces: [],
  inspectedAt: "2026-12-15T00:00:00.000Z",
};

const PRICE = {
  priceMicroUsd: 5000,
  lowUsd: 0.005,
  highUsd: 0.05,
  text: "$0.005",
  sample: 19,
  pair: "Base USDC",
  readOn: "2026-12-05",
  basis: "basis",
};

function post(body: unknown): Request {
  return new Request("https://mint402.xyz/api/mint", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/mint requires recorded terms acceptance", () => {
  beforeEach(() => {
    mocks.inspectSourceDefault.mockReset();
    mocks.mintPrice.mockReset();
    mocks.createMint.mockReset();
    mocks.inspectSourceDefault.mockResolvedValue(INSPECT);
    mocks.mintPrice.mockReturnValue(PRICE);
  });

  it("refuses a mint with no acceptance before fetching the source", async () => {
    const res = await POST(post({ url: "https://example.com/data", wallet: WALLET }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; reason: string };
    expect(body).toMatchObject({ ok: false, reason: "terms_not_accepted" });
    expect(mocks.inspectSourceDefault).not.toHaveBeenCalled();
    expect(mocks.createMint).not.toHaveBeenCalled();
  });

  it("refuses a mint with an invalid wallet", async () => {
    const res = await POST(
      post({ url: "https://example.com/data", wallet: "nope", termsAccepted: true, termsHash: MINT_TERMS_HASH }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { reason: string };
    expect(body.reason).toBe("invalid_wallet");
  });

  it("refuses a stale terms hash with 409 instead of recording today's acceptance", async () => {
    const res = await POST(
      post({ url: "https://example.com/data", wallet: WALLET, termsAccepted: true, termsHash: "0".repeat(64) }),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { reason: string; detail: string };
    expect(body.reason).toBe("terms_changed");
    expect(body.detail).toContain(MINT_TERMS_HASH);
    expect(mocks.createMint).not.toHaveBeenCalled();
  });

  it("passes the acceptance contract to the store and returns the recorded fields", async () => {
    mocks.createMint.mockImplementation(async (input: { inspect: unknown; acceptance: { wallet: string; termsHash: string; termsVersion: string } }) => ({
      ok: true,
      row: {
        id: "3f2a9c1b-0000-4000-8000-000000000000",
        source_url: "https://example.com/data",
        endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
        listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
        first_challenge_at: null,
        first_challenge_status: null,
        first_challenge_header: null,
        wallet_address: input.acceptance.wallet,
        terms_hash: input.acceptance.termsHash,
        terms_version: input.acceptance.termsVersion,
        terms_accepted_at: "2026-12-15T00:00:00.000Z",
      },
    }));

    const res = await POST(
      post({ url: "https://example.com/data", wallet: WALLET, termsAccepted: true, termsHash: MINT_TERMS_HASH }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      accepted: { wallet: string; termsHash: string; termsVersion: string; sourceUrl: string };
    };
    expect(body.ok).toBe(true);
    expect(body.accepted).toEqual({
      wallet: WALLET.toLowerCase(),
      termsHash: MINT_TERMS_HASH,
      termsVersion: MINT_TERMS_VERSION,
      sourceUrl: "https://example.com/data",
      termsAcceptedAt: "2026-12-15T00:00:00.000Z",
    });
    expect(mocks.createMint).toHaveBeenCalledWith({
      inspect: INSPECT,
      price: PRICE,
      origin: "https://mint402.xyz",
      acceptance: {
        wallet: WALLET.toLowerCase(),
        termsHash: MINT_TERMS_HASH,
        termsVersion: MINT_TERMS_VERSION,
      },
    });
  });
});
