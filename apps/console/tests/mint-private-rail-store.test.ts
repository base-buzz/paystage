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
vi.mock("@/lib/hosted-challenge", () => ({ buildHostedChallenge: mocks.buildHostedChallenge }));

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
  basis: "basis",
};

const ACCEPTANCE = {
  wallet: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
  termsHash: MINT_TERMS_HASH,
  termsVersion: MINT_TERMS_VERSION,
};

describe("createMint persists the private rail", () => {
  beforeEach(() => {
    mocks.upsertRow.mockReset();
    mocks.insertRow.mockReset();
    mocks.selectRowsStrict.mockReset();
    mocks.buildHostedChallenge.mockReset();
    mocks.upsertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => row);
    mocks.insertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ ok: true, row }));
    mocks.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
    mocks.buildHostedChallenge.mockRejectedValue(new Error("offline"));
  });

  it("writes private_rail = blind-pack to both the hosted endpoint and the mint row", async () => {
    const result = await createMint({
      inspect: INSPECT,
      price: PRICE,
      origin: "https://mint402.xyz",
      acceptance: ACCEPTANCE,
      privateRail: "blind-pack",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(mocks.selectRowsStrict).toHaveBeenCalledTimes(2);
    const [, endpointRow] = mocks.upsertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect(endpointRow).toMatchObject({ private_rail: "blind-pack" });
    const [, mintRow] = mocks.insertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect(mintRow).toMatchObject({ private_rail: "blind-pack" });
    expect(result.row.private_rail).toBe("blind-pack");
  });

  it("refuses a private-rail mint when the additive column is not applied, writing nothing", async () => {
    mocks.selectRowsStrict.mockImplementation(async (table: string) =>
      table === "mint_requests"
        ? { ok: false, reason: "unreachable", status: 400 }
        : { ok: true, rows: [] },
    );

    const result = await createMint({
      inspect: INSPECT,
      price: PRICE,
      origin: "https://mint402.xyz",
      acceptance: ACCEPTANCE,
      privateRail: "blind-pack",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("private_rail_unavailable");
    expect(result.detail).toContain("private_rail");
    expect(mocks.upsertRow).not.toHaveBeenCalled();
    expect(mocks.insertRow).not.toHaveBeenCalled();
  });

  it("leaves the standard rail untouched: no probe, no private_rail key, even with the column absent", async () => {
    mocks.selectRowsStrict.mockRejectedValue(new Error("the probe must not run for the standard rail"));
    const result = await createMint({
      inspect: INSPECT,
      price: PRICE,
      origin: "https://mint402.xyz",
      acceptance: ACCEPTANCE,
    });
    expect(result.ok).toBe(true);
    expect(mocks.selectRowsStrict).not.toHaveBeenCalled();
    const [, endpointRow] = mocks.upsertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect("private_rail" in endpointRow).toBe(false);
    const [, mintRow] = mocks.insertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect("private_rail" in mintRow).toBe(false);
  });
});
