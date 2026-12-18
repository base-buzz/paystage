import { describe, expect, it } from "vitest";
import { parsePolicy, type Policy } from "@paystage/policy";
import {
  CategoryManifestError,
  categoryFromDirectoryRecord,
  parseSellerManifest,
  resolveCategoryAttestation,
  validateCategoryAttestation,
} from "../src/category.js";
import {
  evaluatePayment,
  type AcceptOption,
  type CategoryAttestation,
  type PaymentRequest,
} from "../src/evaluate.js";

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const ALLOWED_PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const RESOURCE = "https://seller.example/api/dataset";

function accept(overrides: Partial<AcceptOption> = {}): AcceptOption {
  return {
    scheme: "exact",
    network: "eip155:84532",
    amount: "10000",
    payTo: ALLOWED_PAYEE,
    maxTimeoutSeconds: 60,
    asset: USDC,
    ...overrides,
  };
}

function request(url = RESOURCE): PaymentRequest {
  return {
    x402Version: 2,
    accepts: [accept()],
    resource: { url, description: "A dataset" },
  };
}

function policy(overrides: Record<string, unknown> = {}): Policy {
  return parsePolicy({
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [ALLOWED_PAYEE],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
    allowed_networks: ["eip155:84532"],
    max_timeout_seconds: 300,
    unknown_payee: "review",
    ...overrides,
  });
}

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

const ATTESTATION: CategoryAttestation = {
  category: "data",
  attested_by: "seller",
  source: "seller-declared",
  at: "2026-12-15",
};

describe("#1325 seller manifest and directory record provenance", () => {
  it("records a route's declared category as attested_by seller with the date", () => {
    const manifest = parseSellerManifest(MANIFEST);
    expect(manifest.routes[0]).toEqual({
      resource: RESOURCE,
      category: "data",
      attested_by: "seller",
      attested_at: "2026-12-15",
    });
  });

  it("refuses a manifest entry that claims verification or names no seller attester", () => {
    expect(() =>
      parseSellerManifest({
        ...MANIFEST,
        routes: [{ ...MANIFEST.routes[0], source: "verified" }],
      }),
    ).toThrow(CategoryManifestError);
    expect(() =>
      parseSellerManifest({
        ...MANIFEST,
        routes: [{ ...MANIFEST.routes[0], attested_by: "registry" }],
      }),
    ).toThrow(/attested_by must be "seller"/);
    expect(() =>
      parseSellerManifest({
        ...MANIFEST,
        routes: [{ ...MANIFEST.routes[0], attested_at: undefined }],
      }),
    ).toThrow(/attested_at/);
  });

  it("resolves a route's seller-declared category from a manifest and a discovery document", () => {
    expect(resolveCategoryAttestation(MANIFEST, `${RESOURCE}/`)).toEqual(ATTESTATION);
    expect(resolveCategoryAttestation({ seller_manifest: { ...MANIFEST, source: "seller-declared" } }, RESOURCE)).toEqual(
      ATTESTATION,
    );
    expect(resolveCategoryAttestation(MANIFEST, "https://seller.example/api/other")).toBeUndefined();
  });

  it("reads a directory record only when it carries an explicit seller declaration", () => {
    expect(
      categoryFromDirectoryRecord({
        resource: RESOURCE,
        category: "data",
        attested_by: "seller",
        attested_at: "2026-12-15",
        source: "seller-declared",
      }),
    ).toEqual(ATTESTATION);

    // The existing directory's inferred category must not be relabelled as the seller's claim.
    expect(
      categoryFromDirectoryRecord({
        resource: RESOURCE,
        category: "data",
        categoryBasis: "path",
      }),
    ).toBeUndefined();

    // A record claiming verification is refused, not upgraded.
    expect(
      categoryFromDirectoryRecord({
        resource: RESOURCE,
        category: "data",
        attested_by: "seller",
        attested_at: "2026-12-15",
        source: "verified",
      }),
    ).toBeUndefined();
  });

  it("resolves from an array of directory records by the route's resource URL", () => {
    const records = [
      { resource: "https://other.example/x", category: "gift-cards", attested_by: "seller", attested_at: "2026-12-15" },
      { resource: RESOURCE, category: "data", attested_by: "seller", attested_at: "2026-12-15" },
    ];
    expect(resolveCategoryAttestation(records, RESOURCE)).toEqual(ATTESTATION);
  });
});

describe("#1325 evaluator: allowed_categories matches with a reason", () => {
  const p = policy({ allowed_categories: ["data", "verification"] });

  it("pays a matching seller-declared category, shows provenance and never labels it verified", () => {
    const result = evaluatePayment(request(), p, { category: ATTESTATION });
    expect(result.decision).toBe("pay");
    expect(result.category).toEqual(ATTESTATION);
    const step = result.steps.find((s) => s.rule === "request.category");
    expect(step?.outcome).toBe("pass");
    expect(step?.detail).toContain("seller-declared");
    expect(step?.detail).toContain("not a verification");
    expect(step?.detail).not.toMatch(/\bverified\b/i);
    expect(result.reasons.join(" ")).not.toMatch(/\bverified\b/i);
  });

  it("matches from a manifest lookup (seller-declared) and denies an undeclared category by default", () => {
    const resolved = resolveCategoryAttestation(MANIFEST, RESOURCE)!;
    expect(evaluatePayment(request(), p, { category: resolved }).decision).toBe("pay");

    const undeclared = evaluatePayment(request(), p);
    expect(undeclared.decision).toBe("do_not_pay");
    expect(undeclared.reasons.join(" ")).toMatch(/category unattested/);
    expect(undeclared.steps.find((s) => s.rule === "request.category")?.outcome).toBe("fail");
  });

  it("denies a disallowed category with the category and provenance in the reason", () => {
    const result = evaluatePayment(request(), p, {
      category: { category: "gift-cards", attested_by: "seller", source: "seller-declared", at: "2026-12-15" },
    });
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/category "gift-cards".*seller-declared.*not in allowed_categories/);
    expect(result.reasons.join(" ")).not.toMatch(/\bverified\b/i);
  });

  it("sends an undeclared or disallowed category to review when category_action is review", () => {
    const reviewPolicy = policy({ allowed_categories: ["data"], category_action: "review" });

    const undeclared = evaluatePayment(request(), reviewPolicy);
    expect(undeclared.decision).toBe("review");
    expect(undeclared.acceptResults[0].status).toBe("pay");
    expect(undeclared.reasons.join(" ")).toMatch(/category unattested/);
    expect(undeclared.steps.find((s) => s.rule === "request.category")?.outcome).toBe("review");

    const disallowed = evaluatePayment(request(), reviewPolicy, {
      category: { category: "gift-cards", attested_by: "seller", source: "seller-declared", at: "2026-12-15" },
    });
    expect(disallowed.decision).toBe("review");
    expect(disallowed.reasons.join(" ")).toMatch(/not in allowed_categories/);
  });

  it("does not weaken a hard accept refusal into review", () => {
    const reviewPolicy = policy({ allowed_categories: ["data"], category_action: "review" });
    const hardDeny = evaluatePayment(request("https://seller.example/paid"), reviewPolicy, {
      category: { category: "gift-cards", attested_by: "seller", source: "seller-declared" },
      // Wrong payee is allowed under unknown_payee review; make it a hard deny via a sanction-free
      // over-cap amount instead.
    });
    expect(hardDeny.decision).toBe("review");

    const overCap = evaluatePayment(
      { ...request(), accepts: [accept({ amount: "2000000" })] },
      reviewPolicy,
      { category: { category: "gift-cards", attested_by: "seller", source: "seller-declared" } },
    );
    expect(overCap.decision).toBe("do_not_pay");
  });

  it("refuses an attestation whose source claims verification or whose seller attester is absent", () => {
    const p = policy({ allowed_categories: ["data"] });
    expect(
      validateCategoryAttestation({ category: "data", attested_by: "seller", source: "verified" }).ok,
    ).toBe(false);
    const result = evaluatePayment(request(), p, {
      category: { category: "data", attested_by: "someone", source: "seller-declared" },
    });
    expect(result.decision).toBe("do_not_pay");
    expect(result.reasons.join(" ")).toMatch(/attested_by seller/);
  });
});
