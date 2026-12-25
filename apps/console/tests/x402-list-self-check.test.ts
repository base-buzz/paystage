import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { X402ListSelfCheck } from "@/components/board-site/X402ListSelfCheck";
import SELF_CHECK from "@/lib/x402-list-self-check.generated.json";

/**
 * #1564 / R547 / #1597: the sellers page shows our own 7 × 14/14 x402-list self-check beside
 * x402-list's directory data, with the 14 labels, the seven amounts and payTo, the read date, the
 * check-14 caveat and the listing line. It is a self-check, never a directory grade.
 */
const html = renderToStaticMarkup(createElement(X402ListSelfCheck));

describe("the x402-list self-check", () => {
  it("shows 7 × 14/14 and the dated read", () => {
    expect(html).toContain("7 × 14/14");
    expect(html).toContain("data-paystage-x402-list-self-check");
    expect(html).toContain("data-paystage-x402-list-read-date");
    expect(html).toContain(SELF_CHECK.at.slice(0, 10));
    expect(SELF_CHECK.routes).toHaveLength(7);
    for (const route of SELF_CHECK.routes) {
      expect(route.passed).toBe(14);
      expect(route.total).toBe(14);
      expect(route.failed).toEqual([]);
    }
  });

  it("lists all 14 published check ids and labels", () => {
    expect(SELF_CHECK.method.labels).toHaveLength(14);
    expect(SELF_CHECK.method.ids[0]).toBe("payload_captured");
    expect(SELF_CHECK.method.ids[13]).toBe("version_channel_coherent");
    for (const id of SELF_CHECK.method.ids) expect(html).toContain(`<code>${id}</code>`);
    for (const label of SELF_CHECK.method.labels) expect(html).toContain(label.replace(/'/g, "&#x27;"));
  });

  it("shows every route's amount and payTo with the asset and scheme", () => {
    expect(html).toContain("data-paystage-x402-list-routes");
    for (const route of SELF_CHECK.routes) {
      expect(html).toContain(route.path);
      expect(html).toContain(`${route.accepts[0].amount} atomic`);
      expect(html).toContain(route.accepts[0].payTo);
      expect(html).toContain(route.accepts[0].asset);
      expect(route.accepts[0].scheme).toBe("exact");
      expect(route.accepts[0].network).toBe("eip155:8453");
    }
    expect(new Set(SELF_CHECK.routes.map((route) => route.accepts[0].amount))).toEqual(
      new Set(["2000", "50000", "20000", "30000", "10000"]),
    );
  });

  it("keeps terms unchanged out of the 14 and states the check-14 caveat", () => {
    expect(SELF_CHECK.method.termsUnchanged.isCheck).toBe(false);
    expect(SELF_CHECK.method.termsUnchanged.countedInChecks).toBe(false);
    expect(html).toContain("data-paystage-x402-list-terms-unchanged");
    expect(html).toContain("not one of x402-list&#x27;s 14 scored checks");
    expect(html).toContain("data-paystage-x402-list-caveat");
    expect(html).toContain("is not one of x402-list&#x27;s 14 scored checks");
    expect(html).toContain("it is not counted in 14/14");
  });

  it("shows the listing line and x402-list's own directory grade as its field, not ours", () => {
    expect(html).toContain("data-paystage-x402-list-listing");
    expect(html).toContain("in x402-list");
    expect(html).toContain("not that grade");
    expect(html).toContain("data-x402-list-directory-grade");
    expect(html).toContain("x402-list&#x27;s field, not our grade");
    expect(html).not.toMatch(/\bgraded us\b/i);
  });

  it("shows the byte-identical envelope sha per route", () => {
    for (const route of SELF_CHECK.routes) {
      expect(route.byteIdentical).toBe(true);
      expect(html).toContain(route.envelopeSha256.slice(0, 12));
    }
  });
});
