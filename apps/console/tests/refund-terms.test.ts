import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RefundTermInline, RefundTermSection } from "@/components/board-site/RefundTerm";
import {
  REFUND_TERMS,
  REFUND_TERM_NOT_PUBLISHED,
  refundProbeSentence,
  refundRemedyLabel,
  refundTermForHost,
  refundTermForPayee,
  refundTermSummary,
  type RefundTerm,
  type RefundTermsSnapshot,
} from "@/lib/refund-terms";

/**
 * The refund convention on 402board (#1163).
 *
 * Two properties matter here: a host with no verified signed promise renders the exact literal
 * `not published` (never a blank and never "no refunds"), and a host with a published signed promise
 * renders its term labelled as a seller-published, unsecured promise — not as backing or a held
 * balance. Fixtures drive the published branch; the committed snapshot proves the counts agree.
 */

function term(overrides: Partial<RefundTerm> = {}): RefundTerm {
  return {
    host: "api.example.com",
    documentUrl: "https://api.example.com/.well-known/x402-refund",
    checkedAt: "2026-12-14T21:50:00.000Z",
    digest: "a".repeat(64),
    keySource: "published",
    promiseId: "example-api-refund-2026-12-14",
    issuedAt: "2026-12-14T00:00:00.000Z",
    validUntil: null,
    hosts: ["api.example.com"],
    payees: ["0x1111111111111111111111111111111111111111"],
    networks: ["eip155:8453"],
    assets: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
    seller: { name: "Example API", contact: "https://example.com/refunds" },
    terms: {
      basis: "non-delivery",
      window_days: 14,
      window_from: "payment",
      days_type: "calendar",
      remedy: { type: "refund", percent: 100 },
      network_fee: "seller",
      proof_required: ["tx_hash", "request_url"],
    },
    obligations: {
      acknowledge_within_days: 3,
      resolve_within_days: 14,
      no_extra_payment: true,
      transfer_from_named_payee: true,
      honour_prior_terms: true,
      credit_is_unsecured: true,
      proof_limited_to_listed: true,
      refund_only_to_original_payer: true,
      single_use_claims: true,
    },
    ...overrides,
  };
}

function snapshotWith(published: Record<string, RefundTerm>): RefundTermsSnapshot {
  return {
    ...REFUND_TERMS,
    terms: published,
    published: Object.keys(published).length,
  };
}

describe("the refund-term snapshot", () => {
  it("matches its directory population and counts", () => {
    expect(REFUND_TERMS.schema).toBe("paystage.refund-terms.v1");
    expect(REFUND_TERMS.documentPath).toBe("/.well-known/x402-refund");
    expect(REFUND_TERMS.probed).toBe(REFUND_TERMS.population);
    expect(Object.keys(REFUND_TERMS.probes)).toHaveLength(REFUND_TERMS.population);
    expect(REFUND_TERMS.published).toBe(Object.keys(REFUND_TERMS.terms).length);
    expect(REFUND_TERMS.published + REFUND_TERMS.notPublished + REFUND_TERMS.invalid + REFUND_TERMS.unreadable).toBe(
      REFUND_TERMS.probed,
    );
    expect(Number.isNaN(Date.parse(REFUND_TERMS.generatedAt))).toBe(false);
    for (const [host, value] of Object.entries(REFUND_TERMS.terms)) {
      expect(value.host).toBe(host);
      expect(value.digest).toMatch(/^[0-9a-f]{64}$/);
      expect(value.documentUrl).toMatch(/^https:\/\//);
    }
  });

  it("returns null for a host with no verified promise, including a probe that failed", () => {
    expect(refundTermForHost("no-promise.example")).toBeNull();
    const failed = Object.entries(REFUND_TERMS.probes).find(([, probe]) => probe.status !== "valid");
    if (failed) expect(refundTermForHost(failed[0])).toBeNull();
  });

  it("states the population and what silence means", () => {
    const sentence = refundProbeSentence();
    expect(sentence).toContain(`${REFUND_TERMS.probed} seller hosts`);
    expect(sentence).toContain("/.well-known/x402-refund");
    expect(sentence).toContain(`"${REFUND_TERM_NOT_PUBLISHED}"`);
    expect(sentence).toContain("unsecured");
    expect(sentence).not.toContain("promisees");
    expect(sentence).not.toMatch(/0 published/);
    expect(sentence).not.toMatch(/promise\s+and/);
  });
});

describe("the not-published branch", () => {
  it("renders the literal not published for a seller without a promise", () => {
    const html = renderToStaticMarkup(createElement(RefundTermInline, { term: null, host: "alpha.test" }));
    expect(html).toContain("not published");
    expect(html).toContain('data-refund-term="not-published"');

    const section = renderToStaticMarkup(
      createElement(RefundTermSection, { term: null, host: "alpha.test", checkedOn: "2026-12-14" }),
    );
    expect(section).toContain("not published");
    expect(section).toContain("not a refusal to refund");
    expect(section).toContain("https://alpha.test");
    expect(section).toContain("/.well-known/x402-refund");
  });
});

describe("the published branch", () => {
  it("renders a seller's refund term with the unsecured label and the signed document link", () => {
    const published = term();
    const snapshot = snapshotWith({ [published.host]: published });
    expect(refundTermForHost(published.host, snapshot)).toEqual(published);
    expect(refundTermForPayee(published.payees[0], snapshot)).toEqual(published);

    const inline = renderToStaticMarkup(createElement(RefundTermInline, { term: published, host: published.host }));
    expect(inline).toContain('data-refund-term="published"');
    expect(inline).toContain("unsecured");
    expect(inline).toContain("refund 100%");
    expect(inline).not.toContain("not published");

    const section = renderToStaticMarkup(
      createElement(RefundTermSection, { term: published, host: published.host, checkedOn: "2026-12-14" }),
    );
    expect(section).toContain("Seller-published promise — unsecured, no funds held");
    expect(section).toContain("14 calendar days from the payment");
    expect(section).toContain("Acknowledge within 3 days");
    expect(section).toContain("https://example.com/refunds");
    expect(section).toContain(published.documentUrl);
    expect(section).toContain(published.promiseId);
    expect(section).not.toContain("not published");
  });

  it("explains what credit means when a credit remedy is published", () => {
    const credit = term({
      terms: {
        ...term().terms,
        remedy: { type: "credit", percent: 100, credit_expires_after_days: 90 },
      },
    });
    expect(refundRemedyLabel(credit.terms)).toContain("redeemable for 90 days");
    expect(refundTermSummary(credit)).toContain("unsecured");
    const html = renderToStaticMarkup(
      createElement(RefundTermSection, { term: credit, host: credit.host, checkedOn: "2026-12-14" }),
    );
    expect(html).toContain("What credit means here");
    expect(html).toContain("No one holds it");
    expect(html).toContain("single-use obligation");
  });

  it("keeps an unrelated seller on not published when only one seller has a promise", () => {
    const published = term();
    const snapshot = snapshotWith({ [published.host]: published });
    expect(refundTermForHost("other.test", snapshot)).toBeNull();
    const html = renderToStaticMarkup(createElement(RefundTermInline, { term: refundTermForHost("other.test", snapshot), host: "other.test" }));
    expect(html).toContain("not published");
  });
});
