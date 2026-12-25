import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import snapshot from "@/lib/market-observatory.generated.json";
import { MARKET_CONCENTRATION } from "@/lib/market-concentration";
import { organicForCommittedCapture } from "@/lib/market-organic";

const html = renderToStaticMarkup(createElement(MarketObservatoryPanel));

/**
 * #579/#581: the block publishes four figures and two refusals.
 *
 * The figures are derived from the committed row, so these assertions pin the derivation (74.7%, 68.0%) and the
 * exclusion identity, including the $1 residual the row leaves. The refusals matter more: the median must render as
 * `unknown` with its reason, never as a borrowed number, and the page must state the residual rather than print a sum
 * that silently does not add up.
 */
describe("market observatory block", () => {
  /**
   * Derived from the row, not pinned to a day.
   *
   * The first version asserted 3,791 of 5,073 (74.7%) and 68.0% — the values in the row on the day it was written. The daily collector moved them to
   * 3,882 (76.5%) and 67.9%, and four tests went red for a reason that had nothing to do with the block. What matters is the derivation and that the page
   * shows what the row says, so the expected strings are computed from the snapshot the page renders.
   */
  it("derives the with-transfer share from the counts in the row", () => {
    const share = (snapshot.withTransfer / snapshot.providers) * 100;
    expect((snapshot.withTransferShare * 100).toFixed(1)).toBe(share.toFixed(1));
    expect(html).toContain(snapshot.providers.toLocaleString("en-US"));
    expect(html).toContain(snapshot.withTransfer.toLocaleString("en-US"));
    expect(html).toContain(`${share.toFixed(1)}%`);
  });

  it("renders the latest top-10 share with its own window and population", () => {
    expect(html).toContain(`${(MARKET_CONCENTRATION.top10Share * 100).toFixed(1)}%`);
    expect(html).toContain("5,801 providers");
    expect(html).toContain(MARKET_CONCENTRATION.at);
  });

  it("names the excluded host and both totals", () => {
    expect(html).toContain("api.cleave.fi");
    for (const usd of [snapshot.income7dUsd.excludedUsd, snapshot.income7dUsd.countedUsd, snapshot.income7dUsd.naiveUsd]) {
      expect(html).toContain(`$${usd.toLocaleString("en-US")}`);
    }
    expect(html).toContain("100× the median of the top 20");
  });

  it("renders the median as a reason, not as a number", () => {
    /*
     * #1066: the tile used to print a bare "unknown". It now goes through the shared Figure, so the
     * cell is the reason the series cannot publish a median, and there is no number between the
     * label and it.
     */
    const start = html.indexOf(">Median<") + 1;
    const reason = html.indexOf("not published", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(reason).toBeGreaterThan(start);
    // Between the label and the reason there is only markup and the word "Median" — no digit, no dollar sign.
    // The slice ends inside the reason span's opening tag, so the trailing partial tag is cut before reading text.
    const stripped = html.slice(start, reason).replace(/<[^>]*>/g, "");
    const between = stripped.slice(0, stripped.lastIndexOf("<"));
    expect(between).toBe("Median");
    expect(html.slice(reason, reason + 200)).toContain("not a percentile");
  });

  it("states the residual and the identity rather than printing a sum that does not add up", () => {
    const money = (n: number) => `$${n.toLocaleString("en-US")}`;
    expect(html).toContain(
      `${money(snapshot.income7dUsd.countedUsd)} counted + ${money(snapshot.income7dUsd.excludedUsd)} excluded + ${money(snapshot.income7dUsd.unattributedUsd)} unattributed = ${money(snapshot.income7dUsd.naiveUsd)} naive`,
    );
    // A zero residual carries no reason, so the assertion follows the data rather than a sentence that was true on one day.
    if (snapshot.income7dUsd.unattributedUsd !== 0) expect(html).toMatch(/unknown|rounding|excluded/i);
    /**
     * **The identity holds to the cent once the recorded rounding is included (2026-12-04).** The capture publishes whole dollars and `countedUsd` is a
     * sum of per-provider values each rounded on its own, so `naive - counted - excluded` can land a dollar off. That dollar is not a gap in the market,
     * it is arithmetic — so it is carried in `roundingUsd`, never silently dropped, and the residual itself must still be a real number or zero.
     */
    expect(
      snapshot.income7dUsd.countedUsd + snapshot.income7dUsd.excludedUsd + snapshot.income7dUsd.unattributedUsd + snapshot.income7dUsd.roundingUsd,
    ).toBe(snapshot.income7dUsd.naiveUsd);
    expect(Math.abs(snapshot.income7dUsd.roundingUsd)).toBeLessThanOrEqual(1);
    expect(snapshot.income7dUsd.unattributedUsd).toBeGreaterThanOrEqual(0);
  });


  it("labels the 7-day field source-reported, chain undocumented and states the Base sentence and unread chains", () => {
    expect(html).toContain("source-reported, chain undocumented");
    expect(html).toContain("income is all USDC received by its payout address on Base, whatever the source");
    for (const chain of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) expect(html).toContain(chain);
    expect(html).not.toMatch(/all[- ]networks/i);
  });

  it("carries its source and read date", () => {
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    // The read date moves with the daily collector; pinning it to a day made this test fail on the calendar.
    expect(html).toContain(snapshot.at);
  });
});

describe("the series, not just today (#618)", () => {
  /**
   * Two captures is not a trend, but it is a series — and the panel must say both things: what the window is, and that every row excludes the same host under
   * the same rule. A table of totals without the exclusion would be a chart of a number we published as wrong.
   */
  it("renders every committed capture", () => {
    const days = (snapshot as { history?: { at: string }[] }).history ?? [];
    expect(days.length).toBeGreaterThanOrEqual(2);
    for (const day of days) expect(html).toContain(day.at);
  });

  it("names the window and the excluded host in the caption", () => {
    const firstWindow = (snapshot as { history?: { window?: string | null }[] }).history?.[0]?.window ?? "window unknown";
    expect(html).toContain(`${firstWindow}</strong> window`);
    expect(html).toContain("api.cleave.fi");
  });
});

describe("unreproducible lines are labelled, not silently trusted (#726)", () => {
  const days =
    (snapshot as { history?: { at: string; unreproducible?: { reason: string; row: string | null } | null }[] }).history ?? [];
  const marked = days.filter((day) => day.unreproducible);

  it("labels exactly the pre-input captures in the committed series", () => {
    expect(marked.map((day) => day.at)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    for (const day of marked) {
      expect(day.unreproducible!.reason.length).toBeGreaterThan(0);
      // The badge is attached to the row and names its date, so a reader can see which line is unverified.
      expect(html).toContain(`data-unreproducible="${day.at}"`);
    }
    expect(html).toContain("Unreproducible lines, kept and labelled");
  });

  it("renders the reason beside the date, including R77's measured 1.7% on the 12-01 line", () => {
    const reason = marked.find((day) => day.at === "2026-12-01")!.unreproducible!.reason;
    expect(reason).toContain("1.7%");
    expect(reason).toContain("5,073 providers against 4,948");
    // The visible sentence, not only a `title` attribute.
    expect(html).toContain(reason.slice(0, 40));
  });

  it("does not label a line that re-derives from its stored input", () => {
    expect(html).not.toContain('data-unreproducible="2026-12-05"');
    expect(html).not.toContain('data-unreproducible="2026-12-04"');
  });

  it("labels a synthetic unverified row with its own reason", () => {
    const fixture = structuredClone(snapshot) as unknown as {
      history: { at: string; unreproducible?: { reason: string; row: string | null } | null }[];
    };
    fixture.history = [
      {
        ...fixture.history[0],
        at: "2026-01-01",
        unreproducible: { reason: "fixture: the input was never stored", row: "#726" },
      },
    ];
    const markup = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: fixture as never }));
    expect(markup).toContain('data-unreproducible="2026-01-01"');
    expect(markup).toContain("fixture: the input was never stored");
  });
});

describe("the last hour is answerable in three seconds (#605)", () => {
  /**
   * The failure this prevents is a strip that renders nothing and means "quiet" — so the test asserts the *word* is there on both branches, and that the
   * count is a number rather than a spinner.
   */
  it("names the sellers and their times when something did settle", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { LastHourStrip } = await import("../src/components/board-site/MarketSections");
    const market = {
      now: Date.UTC(2026, 11, 1, 12),
      source: { windowDays: 7 },
      rows: [],
      summary: {
        marketSellers: 1,
        ranked: 1,
        withKnownPayee: 1,
        withoutPayee: 0,
        indexSettlements7d: 1,
        indexAttributed7d: 1,
        indexDropped7d: 0,
        truncated: false,
        settledLastHour: 1,
        hot: [{ host: "seller.example", rank: 1, settlements7d: 10, lastAt: Date.UTC(2026, 11, 1, 11, 42), lastTx: "0xabc" }],
      },
    };
    const html = renderToStaticMarkup(LastHourStrip({ market: market as never }));
    expect(html).toContain("1 host settled in the last hour");
    expect(html).toContain("seller.example");
    expect(html).toContain("11:42 UTC");
  });

  it("says 'Nothing settled in the last hour' when the count is zero, rather than rendering nothing", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { LastHourStrip } = await import("../src/components/board-site/MarketSections");
    const quiet = {
      now: Date.UTC(2026, 11, 1, 12),
      source: { windowDays: 7 },
      rows: [],
      summary: { marketSellers: 0, ranked: 0, withKnownPayee: 0, withoutPayee: 0, indexSettlements7d: 0, indexAttributed7d: 0, indexDropped7d: 0, truncated: false, settledLastHour: 0, hot: [] },
    };
    const htmlQuiet = renderToStaticMarkup(LastHourStrip({ market: quiet as never }));
    expect(htmlQuiet).toContain("Nothing settled in the last hour");
    expect(htmlQuiet).toContain("we cannot attribute");
  });
});

describe("an unknown window is not a 7-day one (#1066 / R283)", () => {
  /**
   * The defect this pins: the panel defaulted a missing window to `?? 7` and printed a 7-day
   * definition the capture never stated. With no window the organic figure has no definition, so
   * the block renders the reason and no number, and a window-dependent count is suppressed.
   */
  it("renders the reason, not a 7-day organic figure, when the capture states no window", () => {
    const noWindow = {
      ...snapshot,
      window: undefined,
      window_seconds: undefined,
      history: (snapshot as { history?: { window?: string | null }[] }).history?.map((day) => ({ ...day, window: null })),
    };
    const markup = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: noWindow as never }));
    expect(markup).toContain("window unknown");
    expect(markup).not.toContain("7 days to the observatory");
    expect(markup).toContain('data-reported-organic="unknown-window"');
    /* Rule 2: a window-dependent count is suppressed, not printed under a window the capture never stated. */
    expect(markup).not.toContain('data-figure="observatory.income"');
    expect(markup).toContain('data-income-window="unknown"');
  });

  it("keeps the 7-day definition when the capture does state it", () => {
    expect(html).toContain("7 days to the observatory");
    expect(html).toContain('data-reported-organic="true"');
  });
});

describe("the window is the typed number, never parsed from the label (#1059)", () => {
  const fixture = () => {
    const copy = structuredClone(snapshot) as unknown as {
      window?: string;
      window_seconds?: number;
    };
    copy.window = "6 hours";
    return copy;
  };

  it("renders window unknown and no derived organic cut when window_seconds is absent", () => {
    const copy = fixture();
    delete copy.window_seconds;
    const markup = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: copy as never }));
    expect(markup).toContain("window unknown");
    expect(markup).not.toContain('data-figure="observatory.organic"');
    expect(markup).not.toContain('data-figure="observatory.reported"');
    expect(markup).not.toContain("Organic ·");
    expect(markup).not.toContain("Reported ·");
    /* #1066 rule 2: the window-dependent income count is suppressed too. */
    expect(markup).not.toContain('data-figure="observatory.income"');
    expect(markup).toContain('data-income-window="unknown"');
  });

  it("uses window_seconds 21600 for the six-hour cut and labels it 6 hours, not 6 days", () => {
    const copy = fixture();
    copy.window_seconds = 21600;
    const markup = renderToStaticMarkup(createElement(MarketObservatoryPanel, { snapshot: copy as never }));
    expect(markup).toContain("Reported · 6 hours");
    expect(markup).toContain("Organic · 6 hours");
    expect(markup).not.toContain("Organic · 6 days");
    expect(markup).not.toContain("Reported · 6 days");
    const expected = organicForCommittedCapture(snapshot.income7dUsd.countedUsd, 21600);
    expect(markup).toContain(`$${expected.organicUsd.toLocaleString("en-US")}`);
  });
});
