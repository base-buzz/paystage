import { describe, expect, it, vi } from "vitest";
import { guardFetch, type GuardVerdict } from "../src/index.js";
import { evaluateBeforeCreation } from "../src/client-hook.js";
import { evaluateVerification } from "../src/verifier-hook.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const RESOURCE = "https://seller.example/api/dataset";

const basePolicy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const categoryPolicy = { ...basePolicy, allowed_categories: ["data", "verification"] };
const reviewCategoryPolicy = { ...categoryPolicy, category_action: "review" };

const MANIFEST = {
  schema: "paystage.seller-manifest.v1",
  seller: "seller.example",
  updated_at: "2026-12-15",
  routes: [
    {
      resource: RESOURCE,
      category: "data",
      attested_by: "seller",
      attested_at: "2026-12-15",
    },
  ],
};

function challenge(): Response {
  const body = {
    x402Version: 2,
    resource: { url: RESOURCE, description: "A dataset" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "2000",
        asset: USDC,
        payTo: PAY_TO,
        maxTimeoutSeconds: 300,
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

const paidOk = () => new Response("paid", { status: 200 });

describe("#1325 guardFetch shows the seller-declared provenance", () => {
  it("pays a matching seller-declared category and stamps the provenance, not verified", async () => {
    const verdicts: GuardVerdict[] = [];
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge() as never, {
      policy: categoryPolicy,
      categorySource: MANIFEST,
      wrap: wrap as never,
      onVerdict: (verdict) => verdicts.push(verdict),
    });
    const res = await guarded(RESOURCE);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(res.headers.get("x-paystage-category")).toBe("data");
    expect(res.headers.get("x-paystage-category-provenance")).toContain("seller-declared");
    expect(res.headers.get("x-paystage-category-provenance")).toContain("attested_by=seller");
    expect(res.headers.get("x-paystage-category-provenance")).not.toMatch(/\bverified\b/i);
    expect(verdicts[0]?.category).toEqual({
      category: "data",
      attested_by: "seller",
      source: "seller-declared",
      at: "2026-12-15",
    });
    expect(JSON.stringify(verdicts[0])).not.toMatch(/\bverified\b/i);
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("refuses an undeclared category under the default deny", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge() as never, {
      policy: categoryPolicy,
      wrap: wrap as never,
    });
    const res = await guarded(RESOURCE);
    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("category unattested");
    expect(res.headers.get("x-paystage-category")).toBeNull();
    expect(wrap).not.toHaveBeenCalled();
  });

  it("reviews an undeclared category when category_action is review", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge() as never, {
      policy: reviewCategoryPolicy,
      wrap: wrap as never,
      onReview: "refuse",
    });
    const res = await guarded(RESOURCE);
    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses a disallowed category with its provenance in the reason", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge() as never, {
      policy: categoryPolicy,
      category: { category: "gift-cards", attested_by: "seller", source: "seller-declared", at: "2026-12-15" },
      wrap: wrap as never,
    });
    const res = await guarded(RESOURCE);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("gift-cards");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("seller-declared");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("treats a manifest entry that claims verification as unattested rather than accepting it", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const badManifest = {
      ...MANIFEST,
      routes: [{ ...MANIFEST.routes[0], source: "verified" }],
    };
    const guarded = guardFetch(async () => challenge() as never, {
      policy: categoryPolicy,
      categorySource: badManifest,
      wrap: wrap as never,
    });
    const res = await guarded(RESOURCE);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("category unattested");
    expect(wrap).not.toHaveBeenCalled();
  });
});

describe("#1325 client hook carries the same provenance", () => {
  it("resolves the manifest category for the route and reports seller-declared", async () => {
    const seen: Array<{ verdict: string; category?: unknown }> = [];
    const outcome = await evaluateBeforeCreation(
      {
        paymentRequired: {
          x402Version: 2,
          resource: { url: RESOURCE },
          accepts: [
            {
              scheme: "exact",
              network: "eip155:8453",
              amount: "2000",
              asset: USDC,
              payTo: PAY_TO,
              maxTimeoutSeconds: 300,
            },
          ],
        },
        selectedRequirements: {
          scheme: "exact",
          network: "eip155:8453",
          amount: "2000",
          asset: USDC,
          payTo: PAY_TO,
          maxTimeoutSeconds: 300,
        },
      },
      {
        policy: categoryPolicy,
        categorySource: MANIFEST,
        onVerdict: (verdict) => seen.push({ verdict: verdict.verdict, category: verdict.category }),
      },
    );
    expect(outcome).toBeUndefined();
    expect(seen[0]?.verdict).toBe("pay");
    expect(JSON.stringify(seen[0])).toContain("seller-declared");
    expect(JSON.stringify(seen[0])).not.toMatch(/\bverified\b/i);
  });
});

describe("#1325 verifier hook carries the same provenance", () => {
  it("refuses an undeclared category and passes a seller-declared match", async () => {
    const requirements = {
      scheme: "exact",
      network: "eip155:8453",
      amount: "2000",
      asset: USDC,
      payTo: PAY_TO,
      maxTimeoutSeconds: 300,
      resource: RESOURCE,
      description: "A dataset",
    };
    const denied = await evaluateVerification(
      { paymentPayload: {}, requirements },
      { policy: categoryPolicy },
    );
    expect(denied).toMatchObject({ abort: true });
    expect((denied as { reason: string }).reason).toContain("category unattested");

    const seen: Array<{ verdict: string; category?: unknown }> = [];
    const allowed = await evaluateVerification(
      { paymentPayload: {}, requirements },
      {
        policy: categoryPolicy,
        categorySource: MANIFEST,
        onDecision: (decision) => seen.push({ verdict: decision.verdict, category: decision.category }),
      },
    );
    expect(allowed).toBeUndefined();
    expect(seen[0]?.verdict).toBe("pay");
    expect(JSON.stringify(seen[0])).toContain("seller-declared");
    expect(JSON.stringify(seen[0])).not.toMatch(/\bverified\b/i);
  });
});
