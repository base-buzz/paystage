import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AdvertisedPricesPage from "@/app/price-index/advertised/page";
import {
  ADVERTISED_LIMITS,
  ADVERTISED_PRICES,
  advertisedPriceRows,
  advertisedSummary,
  coverageSentence,
  readDateOf,
  versionSplitSentence,
} from "@/lib/advertised-prices";

/**
 * #773 — the advertised page is the committed artefact, row for row.
 *
 * The expected row count is re-derived from `advertised-prices.generated.json` here, not from the
 * page's own module. A filter added to the page, or a parse that drops a probe, fails against the
 * artefact rather than shrinking the table silently. Every row must carry a read date, and a 402
 * that published no readable accepts[] must still appear as its own row.
 */
const expectedRows = ADVERTISED_PRICES.probes.reduce((total, probe) => total + Math.max(1, probe.accepts.length), 0);

describe("the advertised-price page", () => {
  it("renders exactly the artefact's rows", () => {
    const rows = advertisedPriceRows();
    expect(rows).toHaveLength(expectedRows);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    const rendered = (markup.match(/data-advertised-price-row=/g) ?? []).length;
    expect(rendered).toBe(expectedRows);
  });

  it("carries a read date on every row, and every captured entry has the five advertised fields", () => {
    const rows = advertisedPriceRows();
    for (const row of rows) {
      expect(row.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(readDateOf(row)).toBe(row.readDate);
      expect(row.url).toMatch(/^https?:\/\//);
    }

    const parsed = ADVERTISED_PRICES.probes.filter((probe) => probe.accepts.length > 0);
    expect(parsed.length).toBeGreaterThan(0);
    for (const probe of parsed) {
      for (const accept of probe.accepts) {
        expect(accept.scheme).toBeTruthy();
        expect(accept.network).toBeTruthy();
        expect(accept.asset).toBeTruthy();
        expect(accept.payTo).toBeTruthy();
        expect(accept.maxAmountRequired).toBeTruthy();
        // v1 and v2 name the amount differently; the page must not silently relabel one as the other.
        expect(["maxAmountRequired", "amount"]).toContain(accept.amountField);
      }
      // #790/R132: the version is recorded on the parsed challenge, not assumed from the page.
      expect([1, 2]).toContain(probe.x402Version);
      expect(probe.challengeClass).toBe("readable");
    }
  });

  it("counts a 402 with no readable accepts[] instead of dropping it", () => {
    const unparsed402 = ADVERTISED_PRICES.probes.filter((probe) => probe.status === 402 && probe.accepts.length === 0);
    expect(unparsed402.length).toBeGreaterThan(0);

    const rows = advertisedPriceRows();
    for (const probe of unparsed402) {
      const row = rows.find((candidate) => candidate.url === probe.url);
      expect(row, `no row for unparsed 402 ${probe.url}`).toBeDefined();
      expect(row?.maxAmountRequired).toBeNull();
      expect(row?.failure).toContain("readable accepts");
      expect(row?.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("derives the host and challenge counts from the capture, and states the window", () => {
    const summary = advertisedSummary();
    expect(summary.hostsProbed).toBe(new Set(ADVERTISED_PRICES.probes.map((probe) => probe.host)).size);
    expect(summary.probes).toBe(ADVERTISED_PRICES.probes.length);
    expect(summary.entries).toBe(ADVERTISED_PRICES.probes.reduce((total, probe) => total + probe.accepts.length, 0));
    expect(summary.readableChallenges + summary.unreadable).toBe(summary.probes);
    expect(summary.v1 + summary.v2).toBe(summary.readableChallenges);
    expect(summary.windowFrom).toBe(ADVERTISED_PRICES.capture.window.from);
    expect(summary.windowTo).toBe(ADVERTISED_PRICES.capture.window.to);

    const sentence = coverageSentence(summary);
    expect(sentence).toContain(String(summary.hostsProbed));
    // #803/R144: the host count is a diagnostic; the sentence says so and never calls it a seller count.
    expect(sentence).toContain("That is a host count, not a seller count");
    expect(sentence).toContain(summary.windowFrom ?? "an unrecorded date");
    expect(sentence).toContain(`${summary.unreadable} probe`);
    expect(sentence).not.toMatch(/\bfailed\b/);
  });

  it("#790: states the version split on the page, so the reader's coverage is not assumed", () => {
    const summary = advertisedSummary();
    expect(summary.v1).toBeGreaterThan(0);
    expect(summary.v2).toBeGreaterThan(0);
    const sentence = versionSplitSentence(summary);
    expect(sentence).toContain(`${summary.v2} readable x402 v2`);
    expect(sentence).toContain(`${summary.v1} readable x402 v1`);
    expect(sentence).toContain(`${summary.unreadable} unreadable`);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    expect(markup).toContain("data-challenge-version-split");
    expect(markup).toContain(`${summary.v2} readable x402 v2`);
    expect(markup).toContain(`${summary.v1} readable x402 v1`);
    expect(markup).toContain("x402 v1");
  });

  it("#790: records a version and a named class on every captured probe", () => {
    const allowed = new Set(["readable", "stale_path", "parse_failure", "unreachable", "wrong_state"]);
    for (const probe of ADVERTISED_PRICES.probes) {
      expect(allowed.has(String(probe.challengeClass)), `${probe.host} has class ${probe.challengeClass}`).toBe(true);
      expect(probe.challengeClass).not.toBe("failed");
      if (probe.challengeClass === "readable") {
        expect([1, 2]).toContain(probe.x402Version);
      } else {
        expect(probe.x402Version).toBeNull();
      }
    }
  });

  it("#790: keeps the three findings apart and has no bucket called failed", () => {
    const summary = advertisedSummary();
    expect(summary.stalePath).toBeGreaterThan(0);
    expect(summary.parseFailure).toBeGreaterThan(0);
    expect(summary.unreachable).toBeGreaterThan(0);
    expect(summary.wrongState).toBeGreaterThan(0);
    expect(summary.unreadable).toBe(
      summary.stalePath + summary.parseFailure + summary.unreachable + summary.wrongState,
    );
    expect(Object.keys(summary)).not.toContain("failedProbes");
    expect(Object.keys(summary)).not.toContain("failed");

    const stale = ADVERTISED_PRICES.probes.find((probe) => probe.status === 404);
    expect(stale?.challengeClass).toBe("stale_path");
    expect(stale?.failure).toMatch(/stale path, not a price failure/);

    const unparseable = ADVERTISED_PRICES.probes.find(
      (probe) => probe.status === 402 && probe.accepts.length === 0,
    );
    expect(unparseable?.challengeClass).toBe("parse_failure");
  });

  it("#803: does not expose a host-derived seller count at all", () => {
    const summary = advertisedSummary();
    expect(Object.keys(summary)).not.toContain("sellers");
    expect(Object.keys(summary)).toContain("hostsProbed");
  });

  it("prints the three limits: advertised is not charged, the maximum may exceed settlement, and an unparsed challenge is counted", () => {
    expect(ADVERTISED_LIMITS).toHaveLength(3);
    const text = ADVERTISED_LIMITS.join(" ");
    expect(text).toMatch(/advertise.*not what they charge/i);
    expect(text).toMatch(/may exceed the settled price/i);
    expect(text).toMatch(/does not parse is counted/i);
    expect(text).toMatch(/never folded into a bucket called failed/i);

    const markup = renderToStaticMarkup(createElement(AdvertisedPricesPage));
    expect(markup).toMatch(/advertise.*not what they charge/i);
    expect(markup).toMatch(/may exceed the settled price/i);
    expect(markup).toMatch(/does not parse is counted/i);
    expect(markup).toContain("The honest limits");
  });
});
