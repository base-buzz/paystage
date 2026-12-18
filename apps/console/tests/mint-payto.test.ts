import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(),
  upsertRow: vi.fn(),
  insertRow: vi.fn(),
  selectRowsStrict: vi.fn(),
}));
vi.mock("@/lib/supabase", () => supa);

import { ReceiptView } from "@/app/mint/[id]/ReceiptView";
import { parseChallenge } from "@/lib/mint/challenge";
import { DEFAULT_MINT_PAY_TO, mintPayTo, resolveMintPayTo } from "@/lib/mint/config";
import type { InspectResult } from "@/lib/mint/inspect";
import type { MintPrice } from "@/lib/mint/pricing";
import type { MintRequestRow, ReceiptOutcome } from "@/lib/mint/receipt";
import { createMint } from "@/lib/mint/store";
import { MINT_TERMS_HASH, MINT_TERMS_VERSION } from "@/lib/mint/terms";

const SELLER = "0x2222222222222222222222222222222222222222";
const ACCEPTANCE = { wallet: SELLER, termsHash: MINT_TERMS_HASH, termsVersion: MINT_TERMS_VERSION };
const SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const INSPECT: InspectResult = {
  ok: true,
  requestedUrl: "https://example.com/data",
  finalUrl: "https://example.com/data",
  status: 200,
  contentType: "application/json",
  title: "Example data",
  bytes: 120,
  rows: null,
  bodyKind: "json",
  redirects: [],
  surfaces: [],
  inspectedAt: "2026-12-15T00:00:00.000Z",
};

const PRICE: MintPrice = {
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

beforeEach(() => {
  vi.unstubAllEnvs();
  supa.isSupabaseConfigured.mockReturnValue(true);
  supa.upsertRow.mockReset();
  supa.insertRow.mockReset();
  supa.selectRowsStrict.mockReset();
  supa.upsertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => row);
  supa.insertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ ok: true, row }));
});

describe("resolveMintPayTo", () => {
  it("keeps the deployment default when no seller address is supplied", () => {
    expect(resolveMintPayTo(undefined)).toEqual({
      ok: true,
      payTo: DEFAULT_MINT_PAY_TO,
      source: "default",
    });
    expect(resolveMintPayTo("   ")).toEqual({
      ok: true,
      payTo: mintPayTo(),
      source: "default",
    });
  });

  it("accepts a seller EVM address and keeps it as supplied", () => {
    expect(resolveMintPayTo("0xABCDEF0123456789abcdef0123456789ABCDEF01")).toEqual({
      ok: true,
      payTo: "0xABCDEF0123456789abcdef0123456789ABCDEF01",
      source: "seller",
    });
  });

  it("honours MINT402_PAY_TO as the default for internal mints", () => {
    vi.stubEnv("MINT402_PAY_TO", "0x3333333333333333333333333333333333333333");
    expect(resolveMintPayTo(undefined)).toEqual({
      ok: true,
      payTo: "0x3333333333333333333333333333333333333333",
      source: "default",
    });
  });

  it.each([
    "not-an-address",
    "0x1234",
    "0xZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ",
    "0x11111111111111111111111111111111111111111",
  ])("refuses an invalid EVM address with a reason (%s)", (bad) => {
    const result = resolveMintPayTo(bad);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid_pay_to");
    expect(result.detail).toContain("0x-prefixed 20-byte address");
  });

  it("refuses a Solana address with the Base-only reason instead of writing it into an EVM challenge", () => {
    const result = resolveMintPayTo(SOLANA);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("unsupported_pay_to_chain");
    expect(result.detail).toContain("Solana");
    expect(result.detail).toContain("Base");
  });

  it("refuses a non-string pay_to with a reason", () => {
    const result = resolveMintPayTo(42);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("invalid_pay_to");
  });
});

describe("createMint — per-mint pay_to", () => {
  it("stores the seller pay_to on the rows and in the first 402 challenge", async () => {
    const created = await createMint({ inspect: INSPECT, price: PRICE, origin: "https://mint402.xyz", payTo: SELLER, acceptance: ACCEPTANCE });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const endpointRow = supa.upsertRow.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(endpointRow.pay_to).toBe(SELLER);

    const mintRow = supa.insertRow.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(mintRow.pay_to).toBe(SELLER);
    expect(mintRow.pay_to_source).toBe("seller");

    const first = parseChallenge(
      created.row.first_challenge_status ?? 402,
      new Headers({ "payment-required": created.row.first_challenge_header ?? "" }),
      "",
    );
    expect(first.challenged).toBe(true);
    expect(first.accepts[0]?.payTo).toBe(SELLER);
    expect(first.network).toBe("eip155:8453");
  });

  it("keeps the deployment default for a mint with no seller pay_to", async () => {
    const created = await createMint({ inspect: INSPECT, price: PRICE, origin: "https://mint402.xyz", acceptance: ACCEPTANCE });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const mintRow = supa.insertRow.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(mintRow.pay_to).toBe(DEFAULT_MINT_PAY_TO);
    expect(mintRow.pay_to_source).toBe("default");

    const first = parseChallenge(
      created.row.first_challenge_status ?? 402,
      new Headers({ "payment-required": created.row.first_challenge_header ?? "" }),
      "",
    );
    expect(first.payTo).toBe(DEFAULT_MINT_PAY_TO);
  });

  it("refuses an invalid pay_to before writing any row", async () => {
    const created = await createMint({ inspect: INSPECT, price: PRICE, origin: "https://mint402.xyz", payTo: "bad", acceptance: ACCEPTANCE });
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.reason).toBe("invalid_pay_to");
    expect(created.detail).toContain("0x-prefixed 20-byte address");
    expect(supa.upsertRow).not.toHaveBeenCalled();
    expect(supa.insertRow).not.toHaveBeenCalled();
  });
});

describe("ReceiptView — the receipt names the payee", () => {
  const CHALLENGE = {
    x402Version: 2,
    resource: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: SELLER,
        amount: "5000",
        maxTimeoutSeconds: 300,
      },
    ],
  };
  const HEADER = Buffer.from(JSON.stringify(CHALLENGE)).toString("base64");

  function row(source: "seller" | "default"): MintRequestRow {
    return {
      id: "3f2a9c1b-0000-4000-8000-000000000000",
      created_at: "2026-12-15T00:00:00.000Z",
      source_url: "https://example.com/data",
      final_url: "https://example.com/data",
      status_code: 200,
      content_type: "application/json",
      title: "Example data",
      bytes: 120,
      endpoint_slug: "mint-3f2a9c1b",
      endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
      listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
      price_micro_usd: 5000,
      price_basis: PRICE.basis,
      data_kind: "current",
      pay_to: source === "seller" ? SELLER : DEFAULT_MINT_PAY_TO.toLowerCase(),
      pay_to_source: source,
      network: "eip155:8453",
      first_challenge_status: 402,
      first_challenge_header: HEADER,
      first_challenge_at: "2026-12-15T00:00:00.000Z",
    };
  }

  function outcome(payTo: string): ReceiptOutcome {
    const challenge = {
      ...CHALLENGE,
      accepts: [{ ...CHALLENGE.accepts[0]!, payTo }],
    };
    const header = Buffer.from(JSON.stringify(challenge)).toString("base64");
    return {
      ok: true,
      live: parseChallenge(402, new Headers({ "payment-required": header }), JSON.stringify(challenge)),
      via: "registry",
      first: null,
      checkedAt: "2026-12-15T00:00:00.000Z",
    };
  }

  it("names the seller's address as the payee and says it is seller-supplied", () => {
    const markup = renderToStaticMarkup(
      createElement(ReceiptView, { row: row("seller"), outcome: outcome(SELLER) }),
    );
    expect(markup).toContain("Payee");
    expect(markup).toContain(SELLER);
    expect(markup).toContain("Seller-supplied payout address");
    expect(markup).toContain("does not collect through its own address or take custody");
  });

  it("names the deployment default for an internal mint", () => {
    const markup = renderToStaticMarkup(
      createElement(ReceiptView, { row: row("default"), outcome: outcome(DEFAULT_MINT_PAY_TO.toLowerCase()) }),
    );
    expect(markup).toContain("Payee");
    expect(markup).toContain(DEFAULT_MINT_PAY_TO.toLowerCase());
    expect(markup).toContain("Deployment default");
  });
});
