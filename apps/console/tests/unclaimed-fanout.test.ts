import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage from "@/app/unclaimed/page";
import {
  BREAK_EVEN_SECONDS_PER_STATE,
  PER_STATE,
  TOTAL,
  TOTAL_AT_R68_RATE,
  TRANCHE,
  USD_PER_BROWSER_MINUTE,
  browserMinutesFor,
  costUsdFor,
  fanOutEstimate,
  usdPerBrowserMinute,
} from "@/lib/unclaimed-fanout";
import inputs from "@/lib/unclaimed-fanout.json";
import pricing from "@/lib/unclaimed-pricing.json";

/**
 * `/unclaimed` — the fan-out cost model (#714).
 *
 * Two failures are possible while the page renders perfectly:
 *
 *  1. **the arithmetic drifts** — a provider price is typed as a per-minute rate, a total is stored instead of derived,
 *     or a multiplier stops equalling its own two inputs;
 *  2. **an unmeasured quantity becomes a number** — per-state variance and the blocked-state rate are unknown, and a
 *     `null` coerced to 0 produces a confident total for something nobody measured.
 *
 * The test re-derives the arithmetic from the committed JSON, independently of the module under test, and asserts the
 * rendered page carries the derived figures, the `extrapolated` label on the 47-state total, and `unverified` where the
 * variance is unknown. It also asserts the null path returns null, not zero.
 */

const html = renderToStaticMarkup(createElement(UnclaimedPricingPage));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&ldquo;|&rdquo;/g, '"')
  .replace(/&rsquo;|&#x27;|&apos;/g, "'")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, " ")
  .trim();

const usd = (value: number | null, digits = 5) => (value === null ? "unverified" : `$${value.toFixed(digits)}`);
const cents = (value: number) => `${(value * 100).toFixed(3)}¢`;
const minutes = (value: number) => value.toFixed(2);

/** Independent re-derivation: the JSON values only, not the module under test. */
const usdPerMinute =
  inputs.hosting.usdPerHour / 60 / inputs.hosting.concurrentBrowserSessions;
const minutesFor = (states: number) => (states * inputs.measurement.secondsPerStatePerName) / 60;
const costFor = (states: number) => minutesFor(states) * usdPerMinute;

describe("/unclaimed — the fan-out arithmetic re-derives", () => {
  it("derives the per-browser-minute rate from the hourly quote, not from a typed minute rate", () => {
    expect(inputs.hosting.usdPerHour).toBe(0.01786);
    expect(inputs.hosting.concurrentBrowserSessions).toBe(1);
    expect(usdPerBrowserMinute()).toBeCloseTo(usdPerMinute, 12);
    expect(USD_PER_BROWSER_MINUTE).toBeCloseTo(usdPerMinute, 12);
  });

  it("re-derives the one-state, twelve-state and forty-seven-state browser-minutes and dollars", () => {
    expect(PER_STATE.browserMinutes).toBeCloseTo(minutesFor(1), 12);
    expect(TRANCHE.browserMinutes).toBeCloseTo(minutesFor(12), 12);
    expect(TOTAL.browserMinutes).toBeCloseTo(minutesFor(47), 12);
    expect(PER_STATE.costUsd).toBeCloseTo(costFor(1), 12);
    expect(TRANCHE.costUsd).toBeCloseTo(costFor(12), 12);
    expect(TOTAL.costUsd).toBeCloseTo(costFor(47), 12);
  });

  it("renders every derived figure, so a stale number cannot survive an input change", () => {
    for (const value of [costFor(1), costFor(12), costFor(47)]) {
      expect(text).toContain(usd(value));
      expect(text).toContain(cents(value));
    }
    expect(text).toContain(minutes(minutesFor(1)));
    expect(text).toContain(minutes(minutesFor(12)));
    expect(text).toContain(minutes(minutesFor(47)));
    expect(text).toContain(usd(usdPerMinute));
    expect(text).toContain(usd(inputs.hosting.usdPerHour));
  });

  it("states the break-even per-state time rather than implying hosting is the only cost", () => {
    const breakEven = (pricing.price.highCents / 100) / ((47 * usdPerMinute) / 60);
    expect(BREAK_EVEN_SECONDS_PER_STATE).toBeCloseTo(breakEven, 9);
    expect(text).toContain(`${Math.round(breakEven).toLocaleString("en-US")} seconds`);
  });

  it("places the named quote against R68's planning rate instead of restating it as fact", () => {
    expect(TOTAL_AT_R68_RATE).toBeCloseTo(minutesFor(47) * 0.01, 12);
    expect(text).toContain(usd(TOTAL_AT_R68_RATE));
    expect(text).toContain("one cent per browser-minute");
  });
});

describe("/unclaimed — an unmeasured quantity stays unverified", () => {
  it("keeps the variance unknown in the committed inputs, as null and never 0", () => {
    expect(inputs.variance.status).toBe("unverified");
    expect(inputs.variance.extraSecondsPerState).toBeNull();
    expect(inputs.variance.blockedStateRate).toBeNull();
  });

  it("returns unverified and null when the per-state duration is unknown", () => {
    const unknown = fanOutEstimate({
      stateCount: inputs.states.total,
      secondsPerState: inputs.variance.extraSecondsPerState,
      extrapolated: true,
    });
    expect(unknown.status).toBe("unverified");
    expect(unknown.browserMinutes).toBeNull();
    expect(unknown.costUsd).toBeNull();
    expect(unknown.costUsd).not.toBe(0);
    expect(browserMinutesFor(47, null)).toBeNull();
    expect(costUsdFor(null, usdPerMinute)).toBeNull();
  });

  it("treats a zero duration as unknown, not as a free fan-out", () => {
    const zero = fanOutEstimate({ stateCount: 47, secondsPerState: 0, extrapolated: true });
    expect(zero.status).toBe("unverified");
    expect(zero.costUsd).toBeNull();
    expect(zero.costUsd).not.toBe(0);
  });

  it("labels the 47-state total an extrapolation and says variance is unverified on the page", () => {
    expect(text).toContain("extrapolation, not a measurement");
    expect(text).toContain("forty-seven-state fig");
    expect(text).toContain(inputs.variance.status);
    expect(text).toContain("R701");
  });

  it("never presents the 47-state total as measured", () => {
    expect(text).not.toMatch(/47[^.]{0,80}(?:is|was) measured/i);
    expect(text).not.toMatch(/measured (?:47|forty-seven)-state/i);
  });
});

describe("/unclaimed — the twelve-state tranche and its rule", () => {
  it("is exactly twelve states, ordered by resident population", () => {
    expect(inputs.states.tranche).toBe(12);
    expect(inputs.states.chosen).toHaveLength(12);
    expect(new Set(inputs.states.chosen.map((state) => state.name)).size).toBe(12);
    const ordered = [...inputs.states.chosen].sort((a, b) => b.population - a.population);
    expect(ordered.map((state) => state.name)).toEqual(inputs.states.chosen.map((state) => state.name));
  });

  it("names population as the rule and rejects the two ratios that cannot rank states", () => {
    expect(inputs.states.rule).toBe("population");
    expect(text).toContain("The rule is population");
    expect(text).toContain("category-level ratio");
    expect(text).toContain("per-state search volume is unmeasured");
  });

  it("renders all twelve names and the population citation with its read date", () => {
    for (const state of inputs.states.chosen) {
      expect(text).toContain(state.name);
    }
    expect(html).toContain(inputs.states.populationSource.url);
    expect(text).toContain(inputs.states.populationSource.readOn);
    expect(text).toContain(inputs.states.populationSource.column);
  });

  it("prices the tranche at the same rate as the full fan-out", () => {
    expect(TRANCHE.costUsd).toBeCloseTo(PER_STATE.costUsd! * 12, 12);
    expect(text).toContain(`${usd(TRANCHE.costUsd)} per name`);
  });
});

describe("/unclaimed — the hosting citation", () => {
  it("quotes the provider's billing rule verbatim, with its URL and read date", () => {
    expect(text).toContain(inputs.hosting.quote);
    expect(html).toContain(inputs.hosting.url);
    expect(text).toContain(inputs.hosting.readOn);
    expect(inputs.hosting.quote).toContain("minimum charge of 60 seconds or $0.01");
  });

  it("does not hide the per-start minimum behind the per-minute model", () => {
    expect(text).toContain(usd(inputs.hosting.minimumChargeUsd));
    expect(text).toContain(cents(inputs.hosting.minimumChargeUsd));
    expect(text.toLowerCase()).toContain("started and destroyed per name");
  });
});
