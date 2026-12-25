import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
const ROOT = resolve(import.meta.dirname, "../../..");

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

function baseBody(extra: Record<string, unknown> = {}) {
  return {
    url: "https://example.com/data",
    wallet: WALLET,
    termsAccepted: true,
    termsHash: MINT_TERMS_HASH,
    ...extra,
  };
}

function createdRow(extra: Record<string, unknown> = {}) {
  return {
    id: "3f2a9c1b-0000-4000-8000-000000000000",
    source_url: "https://example.com/data",
    endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
    pay_to: WALLET.toLowerCase(),
    pay_to_source: "seller",
    first_challenge_at: null,
    first_challenge_status: null,
    first_challenge_header: null,
    wallet_address: WALLET.toLowerCase(),
    terms_hash: MINT_TERMS_HASH,
    terms_version: MINT_TERMS_VERSION,
    terms_accepted_at: "2026-12-15T00:00:00.000Z",
    ...extra,
  };
}

describe("POST /api/mint carries the seller's rail selection", () => {
  beforeEach(() => {
    mocks.inspectSourceDefault.mockReset();
    mocks.mintPrice.mockReset();
    mocks.createMint.mockReset();
    mocks.inspectSourceDefault.mockResolvedValue(INSPECT);
    mocks.mintPrice.mockReturnValue(PRICE);
  });

  it("forwards privateRail = blind-pack and echoes it on the mint response", async () => {
    mocks.createMint.mockResolvedValue({
      ok: true,
      row: createdRow({ private_rail: "blind-pack" }),
    });
    const res = await POST(post(baseBody({ privateRail: "blind-pack" })));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean; privateRail: string | null };
    expect(body.ok).toBe(true);
    expect(body.privateRail).toBe("blind-pack");
    expect(mocks.createMint).toHaveBeenCalledWith(
      expect.objectContaining({ privateRail: "blind-pack" }),
    );
  });

  it("keeps the standard rail by omission and never sends a privateRail key", async () => {
    mocks.createMint.mockResolvedValue({ ok: true, row: createdRow({ private_rail: null }) });
    const res = await POST(post(baseBody()));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { privateRail: string | null };
    expect(body.privateRail).toBeNull();
    const input = mocks.createMint.mock.calls[0]?.[0] as Record<string, unknown>;
    expect("privateRail" in input).toBe(false);
  });

  it("refuses a rail it does not serve before inspecting the source", async () => {
    const res = await POST(post(baseBody({ privateRail: "cashu" })));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; reason: string };
    expect(body).toMatchObject({ ok: false, reason: "bad_rail" });
    expect(mocks.inspectSourceDefault).not.toHaveBeenCalled();
    expect(mocks.createMint).not.toHaveBeenCalled();
  });

  it("surfaces an unapplied private-rail DDL as a refusal, not a private listing", async () => {
    mocks.createMint.mockResolvedValue({
      ok: false,
      reason: "private_rail_unavailable",
      detail: "apply the DDL before minting a private-rail endpoint",
    });
    const res = await POST(post(baseBody({ privateRail: "blind-pack" })));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; reason: string };
    expect(body).toMatchObject({ ok: false, reason: "private_rail_unavailable" });
  });
});

describe("#1287 seller-facing surfaces", () => {
  it("the wizard offers the private rail and sends the selection", () => {
    const wizard = readFileSync(resolve(ROOT, "apps/console/src/app/mint/MintWizard.tsx"), "utf8");
    expect(wizard).toContain('name="private_rail"');
    expect(wizard).toContain('value="blind-pack"');
    expect(wizard).toContain("Private rail — blind tokens");
    expect(wizard).toContain("(privateRail ? { privateRail }");
    expect(wizard).toContain("100 Privacy Pass tokens");
  });

  it("the receipt names the rail that is on", () => {
    const receipt = readFileSync(resolve(ROOT, "apps/console/src/app/mint/[id]/ReceiptView.tsx"), "utf8");
    expect(receipt).toContain('row.private_rail === "blind-pack"');
    expect(receipt).toContain("Private rail — blind-pack");
    expect(receipt).toContain("/api/hosted/");
    expect(receipt).toContain("/pack");
  });

  it("the privacy page states the property and the residual observables", () => {
    const page = readFileSync(resolve(ROOT, "apps/console/src/app/privacy/page.tsx"), "utf8").replace(/\s+/g, " ");
    for (const line of [
      "Private payment rail for minted endpoints (blind tokens)",
      "the on-chain payment from the call",
      "no payer address, pack id, receipt id or deposit reference",
      "the token&rsquo;s own SHA-256",
      "token-paid call is not written to the <code>events</code> paid-call log",
      "the connection (including the IP address) and the timestamp",
      "both the issuer and the verifier",
      "no refund for unspent tokens",
      "Replay refusal is per isolate in this deployment",
      "Cashu",
      "not built",
    ]) {
      expect(page).toContain(line);
    }
  });

  it("the position note names Privacy Pass, the RFCs, Cashu and the x402 gap", () => {
    const note = readFileSync(resolve(ROOT, "docs/positions/2026-12-25-x402-privacy.md"), "utf8");
    for (const term of [
      "RFC 9474",
      "RFC 9576",
      "RFC 9577",
      "RFC 9578",
      "Cashu",
      "x402 v2 lacks today",
      "No private payment option",
      "not built",
    ]) {
      expect(note).toContain(term);
    }
    expect(note).toContain("2026-12-25");
  });
});
