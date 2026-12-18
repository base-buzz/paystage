import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsertRow: vi.fn(),
  insertRow: vi.fn(),
  selectRowsStrict: vi.fn(),
  buildHostedChallenge: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  upsertRow: mocks.upsertRow,
  insertRow: mocks.insertRow,
  selectRowsStrict: mocks.selectRowsStrict,
}));
vi.mock("@/lib/hosted-challenge", () => ({
  buildHostedChallenge: mocks.buildHostedChallenge,
}));

import { createMint } from "@/lib/mint/store";
import { MINT_TERMS_HASH, MINT_TERMS_VERSION } from "@/lib/mint/terms";

const INSPECT = {
  ok: true as const,
  requestedUrl: "https://example.com/data",
  finalUrl: "https://example.com/final",
  status: 200,
  contentType: "application/json",
  title: null,
  bytes: 120,
  rows: null,
  bodyKind: "json" as const,
  redirects: [],
  surfaces: [],
  inspectedAt: "2026-12-15T00:00:00.000Z",
};

const PRICE = {
  kind: "current" as const,
  priceMicroUsd: 5000,
  lowUsd: 0.005,
  highUsd: 0.05,
  text: "$0.005",
  sample: 19,
  pair: "Base USDC",
  readOn: "2026-12-05",
  basis: "p50–p90 of 19 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
};

describe("createMint records acceptance and provenance", () => {
  beforeEach(() => {
    mocks.upsertRow.mockReset();
    mocks.insertRow.mockReset();
    mocks.buildHostedChallenge.mockReset();
    mocks.upsertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => row);
    mocks.insertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ ok: true, row }));
    // A challenge-capture failure is recorded as absence by the store; this test is about the persisted row.
    mocks.buildHostedChallenge.mockRejectedValue(new Error("offline"));
  });

  it("writes the wallet, terms hash, version, acceptance time and declared source onto the mint row", async () => {
    const result = await createMint({
      inspect: INSPECT,
      price: PRICE,
      origin: "https://mint402.xyz",
      acceptance: {
        wallet: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
        termsHash: MINT_TERMS_HASH,
        termsVersion: MINT_TERMS_VERSION,
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(mocks.upsertRow).toHaveBeenCalledTimes(1);
    const [endpointTable, endpointRow] = mocks.upsertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect(endpointTable).toBe("hosted_endpoints");
    expect(endpointRow).toMatchObject({
      handler: "fetch:https://example.com/final",
      source_url: "https://example.com/data",
      source_provenance: "seller-declared",
    });

    expect(mocks.insertRow).toHaveBeenCalledTimes(1);
    const [mintTable, mintRow] = mocks.insertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect(mintTable).toBe("mint_requests");
    expect(mintRow).toMatchObject({
      source_url: "https://example.com/data",
      final_url: "https://example.com/final",
      wallet_address: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
      terms_hash: MINT_TERMS_HASH,
      terms_version: MINT_TERMS_VERSION,
      terms_accepted_at: mintRow.created_at,
    });
    expect(result.row.terms_hash).toBe(MINT_TERMS_HASH);
    expect(result.row.wallet_address).toBe("0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae");
  });
});
