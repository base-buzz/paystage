import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage from "@/app/unclaimed/page";
import {
  BLOCKED_STATES,
  BREAK_EVEN_SECONDS_PER_STATE,
  FAN_OUT_ROWS,
  GET_STATES,
  JS_APP_STATES,
  PER_STATE,
  POST_STATES,
  SESSION_STATES,
  TOTAL,
  TOTAL_AT_R68_RATE,
  TRANCHE,
  USD_PER_BROWSER_MINUTE,
  browserMinutesFor,
  costUsdFor,
  fanOutEstimate,
  usdPerBrowserMinute,
} from "@/lib/unclaimed-fanout";
import {
  CLASS_FAN_OUT,
  CLASS_ORDER,
  COUNTS,
  MEASURED_INFERRED,
  MISSOURI,
  MISSOURI_GET_URL,
  READ_DATE,
  STATES,
} from "@/lib/unclaimed-query-class";
import inputs from "@/lib/unclaimed-fanout.json";
import pricing from "@/lib/unclaimed-pricing.json";

/**
 * `/unclaimed` — the fan-out cost model (#714, #1560).
 *
 * Two failures are possible while the page renders perfectly:
 *
 *  1. **the arithmetic drifts** — a provider price is typed as a per-minute rate, a total is stored instead of derived,
 *     or a multiplier stops equalling its own two inputs;
 *  2. **an unmeasured quantity becomes a number** — per-state variance and the blocked/session costs are unknown, and a
 *     `null` coerced to 0 produces a confident total for something nobody measured.
 *
 * #1560 adds the third: **one flat per-state cost**. The page must price the fan-out per query class (1 GET, 3 POST,
 * 33 JS shells, 7 site-search-only, 9 blocked), show every state's class with the read date, and show Missouri's GET
 * URL that returns results. The test re-derives the arithmetic from the committed JSON independently of the module
 * under test and asserts the rendered page carries the per-class figures, the `extrapolated` label on the 33-state
 * js-app total, and `unverified` where the session class is unknown. It also asserts the null path returns null, not
 * zero.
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

  it("prices the 33 js-app states and the 5 js-app tranche states by class, not a flat 50 or 12 per state", () => {
    expect(inputs.states.total).toBe(50);
    expect(JS_APP_STATES).toBe(33);
    expect(GET_STATES).toBe(1);
    expect(POST_STATES).toBe(0);
    expect(SESSION_STATES).toBe(7);
    expect(BLOCKED_STATES).toBe(9);
    expect(TOTAL.browserMinutes).toBeCloseTo(minutesFor(33), 12);
    expect(TOTAL.costUsd).toBeCloseTo(costFor(33), 12);
    expect(TRANCHE.browserStates).toBe(5);
    expect(TRANCHE.counts["js-app"]).toBe(5);
    expect(TRANCHE.counts.post).toBe(0);
    expect(TRANCHE.counts.session).toBe(3);
    expect(TRANCHE.counts.blocked).toBe(4);
    expect(TRANCHE.browserMinutes).toBeCloseTo(minutesFor(5), 12);
    expect(TRANCHE.costUsd).toBeCloseTo(costFor(5), 12);
    expect(PER_STATE.browserMinutes).toBeCloseTo(minutesFor(1), 12);
  });

  it("renders every derived per-class figure, so a stale number cannot survive an input change", () => {
    for (const value of [costFor(33), costFor(5)]) {
      expect(text).toContain(usd(value));
      expect(text).toContain(cents(value));
    }
    expect(text).toContain(minutes(minutesFor(33)));
    expect(text).toContain(minutes(minutesFor(5)));
    expect(text).toContain(usd(usdPerMinute));
    expect(text).toContain(usd(inputs.hosting.usdPerHour));
  });

  it("states the break-even per browser-rendered state rather than implying hosting is the only cost", () => {
    const breakEven = (pricing.price.highCents / 100) / ((33 * usdPerMinute) / 60);
    expect(BREAK_EVEN_SECONDS_PER_STATE).toBeCloseTo(breakEven, 9);
    expect(text).toContain(`${Math.round(breakEven).toLocaleString("en-US")} seconds`);
  });

  it("places the named quote against R68's planning rate instead of restating it as fact", () => {
    expect(TOTAL_AT_R68_RATE).toBeCloseTo(minutesFor(33) * 0.01, 12);
    expect(text).toContain(usd(TOTAL_AT_R68_RATE));
    expect(text).toContain("one cent per browser-minute");
  });
});

describe("/unclaimed — the 50-state query class is priced per class", () => {
  it("carries the five classes in order with the measured counts", () => {
    expect(CLASS_ORDER).toEqual(["get", "post", "session", "js-app", "blocked"]);
    expect(COUNTS).toEqual({ get: 1, post: 0, session: 7, "js-app": 33, blocked: 9 });
    expect(STATES).toHaveLength(50);
    expect(FAN_OUT_ROWS.map((row) => row.id)).toEqual(CLASS_ORDER);
    expect(FAN_OUT_ROWS.find((row) => row.id === "get")?.estimate.costUsd).toBe(0);
    expect(FAN_OUT_ROWS.find((row) => row.id === "post")?.estimate.costUsd).toBe(0);
    expect(STATES.filter((state) => state.query_class === "post")).toHaveLength(0);
    expect(FAN_OUT_ROWS.find((row) => row.id === "session")?.estimate.browserMinutes).toBeNull();
    expect(FAN_OUT_ROWS.find((row) => row.id === "blocked")?.estimate.costUsd).toBeNull();
    expect(FAN_OUT_ROWS.find((row) => row.id === "js-app")?.estimate.status).toBe("extrapolated");
  });

  it("names Wisconsin beside Missouri as browser-addressable and AR/GA as needing a human", () => {
    const wi = STATES.find((state) => state.state === "WI");
    const ar = STATES.find((state) => state.state === "AR");
    const ga = STATES.find((state) => state.state === "GA");
    expect(wi?.query_class).toBe("js-app");
    expect(wi?.browser_r552?.result).toBe("owner-level results");
    expect(ar?.browser_r552?.result).toBe("blocked by challenge");
    expect(ga?.browser_r552?.result).toBe("blocked by challenge");
    expect(text).toContain("Wisconsin");
    expect(text).toContain("Arkansas");
    expect(text).toContain("Georgia");
    expect(text).toContain("need a human, not a browser");
    expect(text).toContain("250-match cap");
  });

  it("names Missouri as the one GET state and renders the GET URL that returns results", () => {
    expect(MISSOURI?.query_class).toBe("get");
    expect(MISSOURI?.seed_result?.status).toBe(200);
    expect(MISSOURI?.seed_result?.matches_case_insensitive).toBeGreaterThanOrEqual(5);
    // React escapes the query-string ampersands in rendered text.
    expect(html).toContain(MISSOURI_GET_URL.replace(/&/g, "&amp;"));
    expect(text).toContain("plain GET");
    expect(text).toContain("state (MO) answers a plain GET");
  });

  it("shows every state's class with the read date and its measured/inferred basis", () => {
    for (const state of STATES) {
      expect(html).toContain(`data-state="${state.state}"`);
      expect(html).toContain(`data-query-class="${state.query_class}"`);
      expect(html).toContain(`data-read-date="${state.read_date}"`);
      expect(text).toContain(state.name);
    }
    expect(READ_DATE).toBe("2026-12-17");
    expect(MEASURED_INFERRED.inferred_classes).toEqual(["session"]);
    expect(MEASURED_INFERRED.measured_classes).toEqual(["get", "post", "js-app", "blocked"]);
    expect(text).toContain("Measured:");
    expect(text).toContain("Inferred:");
    expect(text).toContain("site-search-only");
  });

  it("prices per class on the page and never one flat per-state number", () => {
    expect(html).toContain("data-fanout-per-class");
    expect(html).toContain("data-class-row=\"js-app\"");
    expect(html).toContain("data-class-row=\"get\"");
    expect(html).toContain("data-class-row=\"post\"");
    expect(html).toContain("data-class-row=\"session\"");
    expect(html).toContain("data-class-row=\"blocked\"");
    expect(text).toContain("priced per class, not one flat per-state number");
    expect(text).not.toContain("47-state");
    expect(text).not.toContain("forty-seven-state");
    expect(text).not.toContain("in every portal measured the lookup is a JavaScript app");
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

  it("labels the 33-state js-app total an extrapolation and leaves session/blocked unpriced", () => {
    expect(text).toContain("extrapolation, not a measurement");
    expect(text).toContain("site-search-only states stay unverified");
    expect(text).toContain("blocked states are not priced");
    expect(text).toContain(inputs.variance.status);
    expect(text).toContain("R701");
    expect(CLASS_FAN_OUT.session.status).toBe("unverified");
    expect(CLASS_FAN_OUT.blocked.status).toBe("not-priced");
  });

  it("never presents the 33-state total as measured", () => {
    expect(text).not.toMatch(/33-state[^.]{0,80}(?:is|was) measured/i);
    expect(text).not.toMatch(/measured (?:33|thirty-three)-state/i);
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

  it("prices the tranche by the classes its states actually fall in", () => {
    expect(text).toContain(`${usd(TRANCHE.costUsd)} per name`);
    expect(text).toContain("5 browser-rendered states, not twelve");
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
