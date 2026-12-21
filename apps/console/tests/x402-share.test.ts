import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SHARE_JSON from "@/lib/x402-share.generated.json";
import { X402ShareFigure } from "@/components/X402ShareFigure";
import {
  BOOTSTRAP_SEED,
  FLOOR_LABEL,
  X402_SHARE_SCHEMA,
  bootstrapShareInterval,
  createShareAccumulator,
  FRACTION_LABELS,
  formatCount,
  formatReadDate,
  formatSharePercent,
  formatUsd,
  formatUtcWindow,
  knownAddressSet,
  concentrationClause,
  excludingStatement,
  readX402Share,
  reproductionCheck,
  shareFraction,
  shareProvenance,
  shareStatement,
  topSellerLabel,
  wilsonInterval,
  type ShareFractionKind,
  type ShareMeasurement,
  type X402ShareMeasurement,
} from "@/lib/x402-share";
import { TRANSFER_TOPIC, USDC_ADDRESS, decodeTransferLogs, type RawLog, type Watchlist } from "@/lib/settlements-feed";

/**
 * #683's classification, on literals. **No network**: the logs below are hand-built, and the join,
 * the sums and both intervals are the same functions the generator and the page use.
 *
 * The failure this file prevents is a share that treats the 805-address map as a census: a transfer to
 * a real seller outside the map must stay on the `other` side, and a large non-x402 transfer must not
 * leak into the known value total.
 */
const KNOWN_A = "0x1111111111111111111111111111111111111111";
const KNOWN_B = "0x2222222222222222222222222222222222222222";
const BUYER = "0x3333333333333333333333333333333333333333";
const OUTSIDE = "0x5555555555555555555555555555555555555555";

const pad = (address: string) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
const data = (atomic: bigint) => `0x${atomic.toString(16).padStart(64, "0")}`;
const tx = (seed: number) => `0x${seed.toString(16).padStart(64, "0")}`;

function log(
  seed: number,
  options: { to?: string; from?: string; amountAtomic?: bigint; block?: number; logIndex?: number } = {},
): RawLog {
  return {
    address: USDC_ADDRESS,
    topics: [TRANSFER_TOPIC, pad(options.from ?? BUYER), pad(options.to ?? KNOWN_A)],
    data: data(options.amountAtomic ?? 1_000_000n),
    blockNumber: `0x${(options.block ?? 100).toString(16)}`,
    transactionHash: tx(seed),
    logIndex: `0x${(options.logIndex ?? seed).toString(16)}`,
  };
}

const WATCHLIST: Watchlist = {
  schema: "paystage-payto-watchlist/v1",
  generatedAt: "2026-12-02T00:00:00.000Z",
  network: "eip155:8453",
  asset: USDC_ADDRESS,
  addresses: [
    {
      payTo: KNOWN_A.toUpperCase().replace("0X", "0x"),
      host: "alpha.test",
      name: "Alpha",
      hostCount: 1,
      hosts: ["alpha.test"],
      transfers7d: 1000,
      cheapestUsd: 0.001,
    },
    {
      payTo: KNOWN_B,
      host: "beta.test",
      name: null,
      hostCount: 2,
      hosts: ["beta.test", "beta.example"],
      transfers7d: 10,
      cheapestUsd: 0.01,
    },
  ],
};

function measure(logs: RawLog[]): ShareMeasurement {
  const accumulator = createShareAccumulator(knownAddressSet(WATCHLIST));
  accumulator.add(decodeTransferLogs(logs));
  return accumulator.finish().measurement;
}

describe("classification", () => {
  it("splits by known payTo, sums counts and value, and lower-cases the join", () => {
    const measurement = measure([
      log(1, { to: KNOWN_A, amountAtomic: 50_000n }), // 0.05 USDC
      log(2, { to: KNOWN_B, amountAtomic: 100_000n }), // 0.10 USDC
      log(3, { to: OUTSIDE, amountAtomic: 5_000_000n }), // 5.00 USDC, not a known x402 payee
    ]);
    expect(measurement.transfers).toBe(3);
    expect(measurement.distinctRecipients).toBe(3);
    expect(measurement.known).toMatchObject({ count: 2, distinctRecipients: 2, atomic: "150000" });
    expect(measurement.known.usd).toBeCloseTo(0.15, 9);
    expect(measurement.other).toMatchObject({ count: 1, distinctRecipients: 1, atomic: "5000000" });
    expect(measurement.total.atomic).toBe("5150000");
    expect(measurement.shareByCount).toBeCloseTo(2 / 3, 12);
    expect(measurement.shareByValue).toBeCloseTo(0.15 / 5.15, 12);
    /** #1261: the same pass names the largest known payee and the share left without it. */
    expect(measurement.concentration.topSeller?.payTo).toBe(KNOWN_B.toLowerCase());
    expect(measurement.concentration.topSeller?.count).toBe(1);
    expect(measurement.concentration.topSellerShareByCount).toBeCloseTo(0.5, 12);
    expect(measurement.concentration.topSellerShareByValue).toBeCloseTo(0.1 / 0.15, 12);
    expect(measurement.concentration.excludingTopSellerCount).toBe(1);
    expect(measurement.concentration.excludingTopSellerShareByCount).toBeCloseTo(1 / 3, 12);
  });

  it("measures the top seller by count and the x402 share excluding it", () => {
    const measurement = measure([
      log(1, { to: KNOWN_A, amountAtomic: 1_000n }),
      log(2, { to: KNOWN_A, amountAtomic: 2_000n }),
      log(3, { to: KNOWN_A, amountAtomic: 3_000n }),
      log(4, { to: KNOWN_B, amountAtomic: 10_000n }),
      log(5, { to: OUTSIDE, amountAtomic: 9_000_000n }),
    ]);
    expect(measurement.concentration.topSeller).toMatchObject({ payTo: KNOWN_A.toLowerCase(), count: 3, atomic: "6000" });
    expect(measurement.concentration.topSellerShareByCount).toBeCloseTo(3 / 4, 12);
    expect(measurement.concentration.topSellerShareByValue).toBeCloseTo(6_000 / 16_000, 12);
    expect(measurement.concentration.excludingTopSellerCount).toBe(1);
    expect(measurement.concentration.excludingTopSellerShareByCount).toBeCloseTo(1 / 5, 12);
    expect(measurement.concentration.excludingTopSellerShareByValue).toBeCloseTo(10_000 / 9_016_000, 12);
  });

  it("keeps a large transfer to an unknown address on the other side of the value share", () => {
    const measurement = measure([
      log(1, { to: KNOWN_A, amountAtomic: 1_000n }),
      log(2, { to: OUTSIDE, amountAtomic: 10_000_000_000n }), // $10,000
    ]);
    expect(measurement.known.usd).toBeCloseTo(0.001, 9);
    expect(measurement.other.usd).toBeCloseTo(10_000, 9);
    expect(measurement.shareByValue).toBeLessThan(1e-7);
    /** A tiny value share is not a zero count share: the transfer-count denominator still counts it. */
    expect(measurement.shareByCount).toBe(0.5);
  });

  it("reports a true zero when no known payee appears, and a non-zero upper bound by count", () => {
    const measurement = measure([log(1, { to: OUTSIDE }), log(2, { to: OUTSIDE })]);
    expect(measurement.known.count).toBe(0);
    expect(measurement.shareByCount).toBe(0);
    expect(measurement.shareByValue).toBe(0);
    expect(measurement.concentration.topSeller).toBeNull();
    expect(measurement.concentration.topSellerShareByCount).toBe(0);
    const [, upper] = wilsonInterval(0, 2);
    expect(upper).toBeGreaterThan(0);
    expect(upper).toBeCloseTo((1.96 * 1.96) / (2 + 1.96 * 1.96), 12);
  });
});

describe("the transfer-size split (#1837)", () => {
  it("partitions the same transfers into the four bands and sums back to the window", () => {
    const measurement = measure([
      log(1, { to: KNOWN_A, amountAtomic: 10_000n }), // 0.01 USDC, penny band
      log(2, { to: OUTSIDE, amountAtomic: 40_000n }), // 0.04 USDC, penny band
      log(3, { to: KNOWN_B, amountAtomic: 500_000n }), // 0.50 USDC, small band
      log(4, { to: OUTSIDE, amountAtomic: 50_000_000n }), // 50 USDC, dollar band
      log(5, { to: KNOWN_A, amountAtomic: 200_000_000n }), // 200 USDC, large band
    ]);
    expect(measurement.sizeBands.map((band) => band.id)).toEqual(["penny", "small", "dollar", "large"]);
    const sum = measurement.sizeBands.reduce((total, band) => total + band.transfers, 0);
    expect(sum).toBe(measurement.transfers);
    expect(measurement.sizeBands.reduce((total, band) => total + band.knownCount, 0)).toBe(measurement.known.count);
    const penny = measurement.sizeBands[0]!;
    expect(penny).toMatchObject({ transfers: 2, knownCount: 1 });
    expect(penny.knownShareOfBand).toBeCloseTo(0.5, 12);
    expect(penny.knownUsd).toBeCloseTo(0.01, 9);
    expect(penny.usd).toBeCloseTo(0.05, 9);
    expect(measurement.sizeBands[3]!.knownShareOfBand).toBe(1);
  });

  it("puts a transfer exactly on a boundary in the higher band", () => {
    const measurement = measure([log(1, { to: KNOWN_A, amountAtomic: 50_000n })]); // exactly $0.05
    expect(measurement.sizeBands[0]!.transfers).toBe(0);
    expect(measurement.sizeBands[1]!.transfers).toBe(1);
  });
});

describe("intervals", () => {
  it("puts the Wilson interval around the observed count share", () => {
    const [low, high] = wilsonInterval(50, 100);
    expect(low).toBeCloseTo(0.4038, 3);
    expect(high).toBeCloseTo(0.5962, 3);
    const [zeroLow, zeroHigh] = wilsonInterval(0, 100);
    expect(zeroLow).toBe(0);
    expect(zeroHigh).toBeGreaterThan(0);
    expect(zeroHigh).toBeLessThan(0.04);
  });

  it("returns [0, 0] for the value share when no known transfer exists", () => {
    const accumulator = createShareAccumulator(knownAddressSet(WATCHLIST));
    accumulator.add(decodeTransferLogs([log(1, { to: OUTSIDE })]));
    const { samples } = accumulator.finish();
    expect(bootstrapShareInterval(samples)).toEqual([0, 0]);
  });

  it("is deterministic and inside [0, 1] for a mixed sample", () => {
    const accumulator = createShareAccumulator(knownAddressSet(WATCHLIST));
    accumulator.add(
      decodeTransferLogs([
        log(1, { to: KNOWN_A, amountAtomic: 1_000n }),
        log(2, { to: OUTSIDE, amountAtomic: 2_000_000n }),
        log(3, { to: KNOWN_B, amountAtomic: 500n }),
        log(4, { to: OUTSIDE, amountAtomic: 3_000_000n }),
      ]),
    );
    const { samples } = accumulator.finish();
    const first = bootstrapShareInterval(samples, 200, BOOTSTRAP_SEED);
    const second = bootstrapShareInterval(samples, 200, BOOTSTRAP_SEED);
    expect(first).toEqual(second);
    expect(first[0]).toBeGreaterThanOrEqual(0);
    expect(first[1]).toBeLessThanOrEqual(1);
    expect(first[0]).toBeLessThanOrEqual(first[1]);
  });

  it("checks a second window against the first window's interval", () => {
    const check = reproductionCheck("count", 0.01, [0.005, 0.02], 0.012);
    expect(check.reproduced).toBe(true);
    expect(reproductionCheck("count", 0.01, [0.005, 0.02], 0.03).reproduced).toBe(false);
  });
});

describe("labels and formatting", () => {
  it("states that a partial map makes the share a floor", () => {
    expect(FLOOR_LABEL).toMatch(/floor/);
    expect(FLOOR_LABEL).toMatch(/coverage/);
  });

  it("prints a tiny value share with enough digits to keep it from reading as zero", () => {
    expect(formatSharePercent(0)).toBe("0%");
    expect(formatSharePercent(0.00167)).toBe("0.167%");
    expect(formatSharePercent(7.2e-8)).toBe("0.0000072%");
    expect(formatUsd(1.177269)).toBe("$1.18");
    expect(formatCount(11994)).toBe("11,994");
  });
});

describe("committed JSON reader", () => {
  const valid: X402ShareMeasurement = {
    schema: X402_SHARE_SCHEMA,
    generatedAt: "2026-12-03T16:00:00.000Z",
    method: "literal fixture",
    asset: { address: USDC_ADDRESS, symbol: "USDC", network: "eip155:8453", decimals: 6, usdPeg: "1 USDC = $1" },
    coverage: {
      knownPayees: 2,
      providersListed: 5073,
      watchlistGeneratedAt: "2026-12-02T00:00:00.000Z",
      floor: true,
      statement: "two known payees; a floor",
      distinctRecipients: 3,
    },
    windows: [
      {
        id: "A",
        from: "2026-12-03T14:00:00.000Z",
        to: "2026-12-03T15:00:00.000Z",
        fromBlock: 100,
        toBlock: 199,
        fromBlockTime: "2026-12-03T14:00:00.000Z",
        toBlockTime: "2026-12-03T14:59:59.800Z",
        blockSeconds: 0.2,
        transfers1h: 3,
        distinctRecipients: 3,
        known: { count: 2, usd: 0.15, atomic: "150000", distinctRecipients: 2 },
        other: { count: 1, usd: 5, atomic: "5000000", distinctRecipients: 1 },
        total: { count: 3, usd: 5.15, atomic: "5150000", distinctRecipients: 3 },
        shareByCount: 2 / 3,
        shareByValue: 0.15 / 5.15,
        concentration: {
          distinctKnownPayees: 2,
          topSeller: {
            payTo: KNOWN_A.toLowerCase(),
            hosts: ["alpha.test"],
            count: 1,
            usd: 0.05,
            atomic: "50000",
            shareOfKnownByCount: 0.5,
            shareOfKnownByValue: 1 / 3,
          },
          topSellerShareByCount: 0.5,
          topSellerShareByValue: 1 / 3,
          excludingTopSellerCount: 1,
          excludingTopSellerUsd: 0.1,
          excludingTopSellerShareByCount: 1 / 3,
          excludingTopSellerShareByValue: 0.1 / 5.15,
        },
        sizeBands: [
          { id: "penny", label: "<= $0.05", minUsd: 0, maxUsd: 0.05, transfers: 2, knownCount: 2, knownShareOfBand: 1, usd: 0.15, knownUsd: 0.15 },
          { id: "small", label: "$0.05–$1", minUsd: 0.05, maxUsd: 1, transfers: 0, knownCount: 0, knownShareOfBand: 0, usd: 0, knownUsd: 0 },
          { id: "dollar", label: "$1–$100", minUsd: 1, maxUsd: 100, transfers: 1, knownCount: 0, knownShareOfBand: 0, usd: 5, knownUsd: 0 },
          { id: "large", label: "> $100", minUsd: 100, maxUsd: null, transfers: 0, knownCount: 0, knownShareOfBand: 0, usd: 0, knownUsd: 0 },
        ],
        countInterval: [0.2, 0.9],
        valueInterval: [0.02, 0.04],
        partial: false,
        chunks: 1,
        failedChunks: 0,
        endpoints: ["https://example.test"],
      },
      {
        id: "B",
        from: "2026-12-03T13:00:00.000Z",
        to: "2026-12-03T14:00:00.000Z",
        fromBlock: 1,
        toBlock: 99,
        fromBlockTime: "2026-12-03T13:00:00.000Z",
        toBlockTime: "2026-12-03T13:59:59.800Z",
        blockSeconds: 0.2,
        transfers1h: 3,
        distinctRecipients: 3,
        known: { count: 2, usd: 0.15, atomic: "150000", distinctRecipients: 2 },
        other: { count: 1, usd: 5, atomic: "5000000", distinctRecipients: 1 },
        total: { count: 3, usd: 5.15, atomic: "5150000", distinctRecipients: 3 },
        shareByCount: 2 / 3,
        shareByValue: 0.15 / 5.15,
        concentration: {
          distinctKnownPayees: 2,
          topSeller: {
            payTo: KNOWN_A.toLowerCase(),
            hosts: ["alpha.test"],
            count: 1,
            usd: 0.05,
            atomic: "50000",
            shareOfKnownByCount: 0.5,
            shareOfKnownByValue: 1 / 3,
          },
          topSellerShareByCount: 0.5,
          topSellerShareByValue: 1 / 3,
          excludingTopSellerCount: 1,
          excludingTopSellerUsd: 0.1,
          excludingTopSellerShareByCount: 1 / 3,
          excludingTopSellerShareByValue: 0.1 / 5.15,
        },
        sizeBands: [
          { id: "penny", label: "<= $0.05", minUsd: 0, maxUsd: 0.05, transfers: 2, knownCount: 2, knownShareOfBand: 1, usd: 0.15, knownUsd: 0.15 },
          { id: "small", label: "$0.05–$1", minUsd: 0.05, maxUsd: 1, transfers: 0, knownCount: 0, knownShareOfBand: 0, usd: 0, knownUsd: 0 },
          { id: "dollar", label: "$1–$100", minUsd: 1, maxUsd: 100, transfers: 1, knownCount: 0, knownShareOfBand: 0, usd: 5, knownUsd: 0 },
          { id: "large", label: "> $100", minUsd: 100, maxUsd: null, transfers: 0, knownCount: 0, knownShareOfBand: 0, usd: 0, knownUsd: 0 },
        ],
        countInterval: [0.2, 0.9],
        valueInterval: [0.02, 0.04],
        partial: false,
        chunks: 1,
        failedChunks: 0,
        endpoints: ["https://example.test"],
      },
    ],
    reproduction: {
      intervalConfidence: 0.95,
      count: reproductionCheck("count", 2 / 3, [0.2, 0.9], 2 / 3),
      value: reproductionCheck("value", 0.15 / 5.15, [0.02, 0.04], 0.15 / 5.15),
      summary: "reproduced",
    },
  };

  it("accepts a self-consistent measurement", () => {
    expect(readX402Share(valid).windows).toHaveLength(2);
  });

  it("rejects a window whose counts do not add up", () => {
    const broken = structuredClone(valid);
    broken.windows[0].known.count = 1;
    expect(() => readX402Share(broken)).toThrow(/counts do not add up/);
  });

  it("rejects a window that publishes an x402 share without its top-seller concentration", () => {
    const broken = structuredClone(valid);
    delete (broken.windows[0] as Partial<typeof broken.windows[0]>).concentration;
    expect(() => readX402Share(broken)).toThrow(/no top-seller concentration/);
  });

  it("rejects a top-seller share that does not re-derive from the counts", () => {
    const broken = structuredClone(valid);
    broken.windows[0].concentration.topSellerShareByCount = 0.9;
    expect(() => readX402Share(broken)).toThrow(/does not re-derive/);
  });
});

/**
 * #974 — the number is published **with its window, its source and its read date beside it**, and the
 * share is never allowed to read as exact: the word *floor* is part of the render, not a footnote.
 *
 * The negative proofs below drop one property at a time from a fixture and expect the render to throw,
 * which is what makes "renders without window/source/date" a failing test rather than a style note.
 */
describe("published block (#974)", () => {
  const committed = () => readX402Share(structuredClone(SHARE_JSON));

  it("renders the number with its window, source, read date and floor label in the same block", () => {
    const share = readX402Share(SHARE_JSON);
    const windowA = share.windows.find((window) => window.id === "A");
    if (!windowA) throw new Error("fixture has no window A");
    const markup = renderToStaticMarkup(createElement(X402ShareFigure));

    expect(markup).toContain('data-x402-share="true"');
    expect(markup).toContain("data-x402-share-provenance");
    expect(markup).toContain(formatUtcWindow(windowA.from, windowA.to));
    expect(markup).toContain("eth_getLogs");
    expect(markup).toContain("USDC on Base");
    expect(markup).toContain(`${formatCount(share.coverage.knownPayees)} known payees`);
    expect(markup).toContain(formatReadDate(share.generatedAt));
    expect(markup).toContain(formatSharePercent(windowA.shareByCount));
    expect(markup).toContain(shareStatement(windowA));
    expect(plainText(markup)).toContain(topSellerLabel(windowA.concentration).replace(/\u00a0/g, " "));
    expect(markup).toMatch(/floor/i);
  });

  it("derives the read date from the artefact rather than the page", () => {
    const share = committed();
    share.generatedAt = "2026-12-04T00:00:00.000Z";
    expect(shareProvenance(share, share.windows[0]).readDate).toBe("2026-12-04 00:00:00 UTC");
  });

  it("fails when the floor label is dropped from the fixture", () => {
    const share = committed();
    share.coverage.floor = false;
    expect(() => shareProvenance(share, share.windows[0])).toThrow(/floor/i);
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { share }))).toThrow(/floor/i);
  });

  it("fails when the read date is dropped from the fixture", () => {
    const share = committed();
    share.generatedAt = "";
    expect(() => shareProvenance(share, share.windows[0])).toThrow(/read date/i);
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { share }))).toThrow(/read date/i);
  });

  it("fails when the window is dropped from the fixture", () => {
    const share = committed();
    share.windows[0].from = "not-a-timestamp";
    expect(() => shareProvenance(share, share.windows[0])).toThrow(/window/i);
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { share }))).toThrow(/window/i);
  });

  it("fails when the method stops naming its source", () => {
    const share = committed();
    share.method = "a paid indexer";
    expect(() => shareProvenance(share, share.windows[0])).toThrow(/eth_getLogs/i);
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { share }))).toThrow(/eth_getLogs/i);
  });
});

/**
 * #975 — **the figure is a labelled fraction, not a bare percentage.**
 *
 * `0.175%` on its own reads as "the market is empty" and hides both numbers it came from. The block
 * now prints `515 of 294,168` — x402-known payTo transfers out of all USDC transfers on Base — with
 * the percentage demoted to a parenthetical beside it. The guard below is the reason the copy cannot
 * drift back: it reads the **rendered markup**, and fails when a `%` appears without an adjacent
 * `N of M`, when either side is unnamed, or when the rendered fraction disagrees with the committed
 * JSON (recomputed here from `known` and `other`, never copied from the page).
 */
function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** The markup of the element carrying `marker`, found by scanning balanced tags rather than by regex nesting. */
function elementMarkup(markup: string, marker: string): string {
  const at = markup.indexOf(marker);
  if (at < 0) throw new Error(`the rendered block carries no ${marker}`);
  const open = markup.lastIndexOf("<", at);
  const tag = /^<([a-z]+)/i.exec(markup.slice(open))?.[1]?.toLowerCase();
  if (!tag) throw new Error(`the ${marker} marker is not on an element`);
  let depth = 0;
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "gi");
  re.lastIndex = open;
  for (let match = re.exec(markup); match; match = re.exec(markup)) {
    depth += match[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return markup.slice(open, match.index + match[0].length);
  }
  throw new Error(`the element carrying ${marker} is not closed`);
}

interface RenderedFraction {
  start: number;
  end: number;
  text: string;
}

/** Every `N of M` in a text, with its span — the fraction a percentage must sit beside. */
function renderedFractions(text: string): RenderedFraction[] {
  const re = /(?:\$)?\d[\d,]*(?:\.\d+)?\s+of\s+(?:\$)?\d[\d,]*(?:\.\d+)?/g;
  return Array.from(text.matchAll(re), (match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    text: match[0].replace(/\s+/g, " "),
  }));
}

/**
 * A confidence level is not a share — it may not stand in for one, but it may stand alone. The two
 * shapes are `95% CI` / `95% interval` beside a figure, and `Wilson 95%.` in the method detail.
 */
function isConfidenceLevel(text: string, at: number): boolean {
  if (/^\d{2}%\s*(?:CI|intervals?)/.test(text.slice(at))) return true;
  return /Wilson\s+$/.test(text.slice(Math.max(0, at - 12), at)) && /^95%/.test(text.slice(at));
}

/** The guard: fail if a `%` renders without a fraction within an adjacent clause, or the fraction is unlabelled. */
function assertPercentBesideFraction(text: string, where: string): void {
  const fractions = renderedFractions(text);
  for (const percent of text.matchAll(/\d+(?:\.\d+)?%/g)) {
    const at = percent.index ?? 0;
    if (isConfidenceLevel(text, at)) continue;
    const before = fractions.filter((fraction) => fraction.end <= at).pop();
    const gap = before ? at - before.end : Number.POSITIVE_INFINITY;
    if (gap > 200) {
      throw new Error(
        `${where}: "${percent[0]}" renders with no adjacent "N of M" fraction${before ? ` (nearest ends ${gap} characters earlier)` : ""}`,
      );
    }
  }
}

/**
 * The whole invariant, on rendered markup: both fractions present, both sides named, every rendered
 * fraction equal to the artefact's own numbers, and no percentage escaping a fraction.
 */
function assertFractionFirst(markup: string, share: X402ShareMeasurement): void {
  const window = share.windows[0];
  const outer = elementMarkup(markup, 'data-x402-share="true"');
  const blocks: Record<string, string> = {};
  for (const kind of ["count", "value"] as const satisfies readonly ShareFractionKind[]) {
    const block = elementMarkup(outer, `data-x402-share-fraction="${kind}"`);
    blocks[kind] = block;
    const text = plainText(block);
    const expected = shareFraction(window, kind);
    const rendered = renderedFractions(text);
    if (rendered.length === 0) {
      throw new Error(`the ${kind} block prints no "N of M" fraction — a percentage cannot stand alone`);
    }
    if (rendered[0].text !== expected.text) {
      throw new Error(`the rendered ${kind} fraction "${rendered[0].text}" does not equal the artefact's "${expected.text}"`);
    }
    for (const side of ["numerator", "denominator"] as const) {
      const label = kind === "count" ? FRACTION_LABELS.count[side] : FRACTION_LABELS.value[side];
      if (!text.includes(label)) throw new Error(`the ${kind} fraction does not name its ${side} ("${label}")`);
    }
    assertPercentBesideFraction(text, `the ${kind} block`);
  }
  /**
   * Outside the two figure blocks, every percentage must still sit beside a fraction (the second
   * window is printed as `111 of 255,009 (0.044%)`), or be a confidence level.
   */
  const rest = plainText(outer.replace(blocks.count, " ").replace(blocks.value, " "));
  assertPercentBesideFraction(rest, "the published block outside the two figures");
}

describe("published block as a fraction (#975)", () => {
  const committed = () => readX402Share(structuredClone(SHARE_JSON));

  it("renders the committed count and value fractions, both sides named", () => {
    const share = committed();
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    expect(() => assertFractionFirst(html, share)).not.toThrow();
    expect(plainText(elementMarkup(html, 'data-x402-share-fraction="count"'))).toContain(
      shareFraction(share.windows[0], "count").text,
    );
    expect(plainText(elementMarkup(html, 'data-x402-share-fraction="value"'))).toContain(
      shareFraction(share.windows[0], "value").text,
    );
  });

  it("recomputes the fraction from the artefact's counts and sums, with thousands separators", () => {
    const share = committed();
    const window = share.windows[0];
    const count = shareFraction(window, "count");
    expect(count.numeratorText).toBe(formatCount(window.known.count));
    expect(count.denominatorText).toBe(formatCount(window.known.count + window.other.count));
    expect(count.text).toBe(`${formatCount(window.known.count)} of ${formatCount(window.known.count + window.other.count)}`);
    const value = shareFraction(window, "value");
    expect(value.numeratorText).toBe(formatUsd(window.known.usd));
    expect(value.denominatorText).toBe(formatUsd(window.known.usd + window.other.usd));
    expect(value.text).toBe(`${formatUsd(window.known.usd)} of ${formatUsd(window.known.usd + window.other.usd)}`);
    /** The figure is not reduced to a smaller pair: `1 in 570` would hide the denominator. */
    expect(count.text).not.toMatch(/\bin\b/);
  });

  it("keeps the provenance line and the floor label above the fraction", () => {
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    const text = plainText(html);
    const fractionAt = text.indexOf(shareFraction(committed().windows[0], "count").text);
    expect(fractionAt).toBeGreaterThan(0);
    expect(text.indexOf(`Window ${formatUtcWindow(committed().windows[0].from, committed().windows[0].to)}`)).toBeLessThan(fractionAt);
    expect(text.toLowerCase().indexOf("floor")).toBeLessThan(fractionAt);
    expect(text).toContain(FLOOR_LABEL);
  });

  it("refuses a fraction that cannot be expressed exactly from the artefact", () => {
    const share = committed();
    share.windows[0].known.count -= 1; // known + other no longer equals the window's transfers
    expect(() => shareFraction(share.windows[0], "count")).toThrow(/does not add up/);
  });

  /** Negative proof 1: a bare percentage renders — and the guard turns red. */
  it("fails when a fixture renders a bare percentage with no fraction", () => {
    const html = renderToStaticMarkup(
      createElement(
        "div",
        { "data-x402-share": "true" },
        createElement("div", { "data-x402-share-fraction": "count" }, "By count 0.175% (95% CI 0.161%–0.191%)"),
        createElement("div", { "data-x402-share-fraction": "value" }, "By value 0.00000358%"),
      ),
    );
    expect(() => assertFractionFirst(html, committed())).toThrow(/prints no "N of M" fraction/);
  });

  /** Negative proof 2: a fraction with no names for its two sides. */
  it("fails when the numerator and denominator labels are missing", () => {
    const share = committed();
    const window = share.windows[0];
    const count = shareFraction(window, "count");
    const value = shareFraction(window, "value");
    const html = renderToStaticMarkup(
      createElement(
        "div",
        { "data-x402-share": "true" },
        createElement("div", { "data-x402-share-fraction": "count" }, `${count.text} (${count.percent}%)`),
        createElement("div", { "data-x402-share-fraction": "value" }, `${value.text} (${value.percent})`),
      ),
    );
    expect(() => assertFractionFirst(html, share)).toThrow(/does not name its numerator/);
  });

  /** Negative proof 3: a rendered fraction that disagrees with the committed JSON. */
  it("fails when the rendered fraction does not equal the artefact's numbers", () => {
    const html = renderToStaticMarkup(
      createElement(
        "div",
        { "data-x402-share": "true" },
        createElement(
          "div",
          { "data-x402-share-fraction": "count" },
          `1 of 570 (0.175%) ${FRACTION_LABELS.count.numerator} out of ${FRACTION_LABELS.count.denominator}`,
        ),
        createElement(
          "div",
          { "data-x402-share-fraction": "value" },
          `$130.63 of $3,645,345,307.28 (0.00000358%) ${FRACTION_LABELS.value.numerator} out of ${FRACTION_LABELS.value.denominator}`,
        ),
      ),
    );
    expect(() => assertFractionFirst(html, committed())).toThrow(/does not equal the artefact/);
  });

  /** Negative proof 4: the percentage escapes the fraction, even though the fraction is present elsewhere. */
  it("fails when a percentage renders outside the fraction blocks", () => {
    const share = committed();
    const window = share.windows[0];
    const count = shareFraction(window, "count");
    const value = shareFraction(window, "value");
    const html = renderToStaticMarkup(
      createElement(
        "div",
        { "data-x402-share": "true" },
        createElement("p", null, "0.175% of Base USDC was x402"),
        createElement(
          "div",
          { "data-x402-share-fraction": "count" },
          `${count.text} (${count.percent}) ${FRACTION_LABELS.count.numerator} out of ${FRACTION_LABELS.count.denominator}`,
        ),
        createElement(
          "div",
          { "data-x402-share-fraction": "value" },
          `${value.text} (${value.percent}) ${FRACTION_LABELS.value.numerator} out of ${FRACTION_LABELS.value.denominator}`,
        ),
      ),
    );
    expect(() => assertFractionFirst(html, share)).toThrow(/no adjacent "N of M" fraction/);
  });
});

/**
 * #1261 — **every published x402 share names its concentration in the same sentence.**
 *
 * A bare `10.4%` reads as a category when 83.5% of it is one seller. The figure now prints
 * `count X% · top-seller Y% · value Z%` from the same committed artefact, and this guard walks
 * every rendered sentence: any percentage that is a share (not a confidence level) must sit in a
 * sentence that names the top seller.
 */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function assertConcentrationEverywhere(markup: string, share: X402ShareMeasurement): void {
  const outer = elementMarkup(markup, 'data-x402-share="true"');
  const text = plainText(outer);
  for (const sentence of sentences(text)) {
    for (const percent of sentence.matchAll(/\d+(?:\.\d+)?%/g)) {
      const at = percent.index ?? 0;
      if (isConfidenceLevel(sentence, at)) continue;
      if (!/top[- ]seller/i.test(sentence)) {
        throw new Error(`a published x402 share sentence omits its concentration: "${sentence}"`);
      }
    }
  }
  const statement = plainText(elementMarkup(outer, 'data-x402-share-statement="true"'));
  const expected = shareStatement(share.windows[0]);
  if (!statement.includes(expected)) {
    throw new Error(`the statement "${statement}" does not carry "${expected}"`);
  }
  if (!/count \d+(?:\.\d+)?% · top-seller \d+(?:\.\d+)?% · value \d+(?:\.\d+)?%/.test(statement)) {
    throw new Error(`the statement "${statement}" is not \`count X% · top-seller Y% · value Z%\``);
  }
}

describe("published concentration (#1261)", () => {
  const committed = () => readX402Share(structuredClone(SHARE_JSON));

  it("states the x402 share as `count X% · top-seller Y% · value Z%` from the artefact", () => {
    const share = committed();
    const window = share.windows[0];
    const statement = shareStatement(window);
    expect(statement).toBe(
      `count ${formatSharePercent(window.shareByCount)} · top-seller ${formatSharePercent(
        window.concentration.topSellerShareByCount,
      )} · value ${formatSharePercent(window.shareByValue)}`,
    );
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    expect(plainText(elementMarkup(html, 'data-x402-share-statement="true"'))).toContain(statement);
    expect(plainText(html)).toContain(topSellerLabel(window.concentration).replace(/\u00a0/g, " "));
  });

  it("names the top seller's count and value share and the share left without it", () => {
    const share = committed();
    const window = share.windows[0];
    const top = window.concentration.topSeller;
    expect(top).not.toBeNull();
    expect(top?.payTo).toMatch(/^0x[0-9a-f]{40}$/);
    expect((top?.hosts ?? []).length).toBeGreaterThan(0);
    expect(window.concentration.topSellerShareByCount).toBeCloseTo((top?.count ?? 0) / window.known.count, 12);
    expect(window.concentration.topSellerShareByValue).toBeCloseTo((top?.usd ?? 0) / window.known.usd, 12);
    expect(window.concentration.excludingTopSellerCount).toBe(window.known.count - (top?.count ?? 0));
    expect(window.concentration.excludingTopSellerShareByCount).toBeLessThan(window.shareByCount);
    const countClause = concentrationClause(window, "count");
    expect(countClause).toContain(formatSharePercent(window.concentration.topSellerShareByCount));
    expect(countClause).not.toContain(topSellerLabel(window.concentration));
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    expect(plainText(html)).toContain(topSellerLabel(window.concentration).replace(/\u00a0/g, " "));
    const excluding = excludingStatement(window);
    expect(excluding).toContain(formatCount(window.concentration.excludingTopSellerCount));
    expect(excluding).toContain(formatSharePercent(window.concentration.excludingTopSellerShareByCount));
    expect(excluding).toContain(formatSharePercent(window.concentration.excludingTopSellerShareByValue));
    expect(plainText(html)).toContain(excluding);
  });

  it("puts the concentration in the same sentence as every share in the rendered block", () => {
    const share = committed();
    const html = renderToStaticMarkup(createElement(X402ShareFigure));
    expect(() => assertConcentrationEverywhere(html, share)).not.toThrow();
    /** The second window carries its own concentration rather than reusing the first's. */
    expect(plainText(html)).toContain(shareStatement(share.windows[1]));
  });

  it("fails when a fixture publishes a share sentence with no concentration", () => {
    const html = renderToStaticMarkup(
      createElement("div", { "data-x402-share": "true" }, createElement("p", null, "The x402 share is 10.4% of Base USDC.")),
    );
    expect(() => assertConcentrationEverywhere(html, committed())).toThrow(/omits its concentration/);
  });

  it("fails when the top-seller concentration is dropped from the fixture", () => {
    const share = committed();
    delete (share.windows[0] as Partial<typeof share.windows[0]>).concentration;
    expect(() => shareStatement(share.windows[0])).toThrow(/concentration/i);
    expect(() => renderToStaticMarkup(createElement(X402ShareFigure, { share }))).toThrow(/concentration/i);
  });

  it("fails when the statement loses its top-seller figure", () => {
    const share = committed();
    const html = renderToStaticMarkup(
      createElement(
        "div",
        { "data-x402-share": "true" },
        createElement("p", { "data-x402-share-statement": "true" }, `count ${formatSharePercent(share.windows[0].shareByCount)} · value ${formatSharePercent(share.windows[0].shareByValue)}`),
      ),
    );
    expect(() => assertConcentrationEverywhere(html, share)).toThrow(/omits its concentration|top-seller/);
  });
});
