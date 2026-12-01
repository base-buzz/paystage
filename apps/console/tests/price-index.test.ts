import { describe, expect, it } from "vitest";
import observatory from "../src/lib/market-observatory.generated.json";

/**
 * The price index's own honesty (#640).
 *
 * The row asks for median and p90 per category, and the data does not carry them over time — the snapshot says so in `median.reason`. The test that matters is therefore
 * that the page's source **admits which figures are captured and which are not**, so nobody can publish a percentile under a date it was not measured on.
 */
describe("the price index publishes what is captured", () => {
  it("has a series with a capture count and a stated window", () => {
    const history = (observatory as { history?: { at: string }[] }).history ?? [];
    expect(history.length).toBeGreaterThanOrEqual(2);
    for (const capture of history) expect(capture.at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("records that the series has no percentile, rather than leaving it to inference", () => {
    const median = (observatory as { median?: { value?: unknown; reason?: string } }).median;
    expect(median?.value).toBeNull();
    expect(typeof median?.reason).toBe("string");
    expect(median?.reason).toMatch(/percentile/i);
  });

  it("keeps the excluded provider visible instead of dropping it from the totals", () => {
    const history = (observatory as { history?: { excluded?: { host: string }[] }[] }).history ?? [];
    const withExclusion = history.filter((capture) => (capture.excluded ?? []).length > 0);
    expect(withExclusion.length).toBeGreaterThan(0);
  });
});
