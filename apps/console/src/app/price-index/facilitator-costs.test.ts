/**
 * The guard for the facilitator-cost block (#1097) — rule 28's two halves in one file.
 *
 *  - **boundary fixtures** for the arithmetic: gas × 1.3, the $0.001 credit, the first 1,000 settlements per
 *    receiving wallet free, and a margin that is zero exactly at break-even;
 *  - **a source assertion** that fails when the provider's quoted sentence changes, exercised both directly
 *    (`assertQuote`) and through the generator's exit-10 path with a doctored fixture.
 *
 * It also runs the row's own check — every constant in the generated file must carry a URL and a read date — and
 * refuses a page sentence that repeats the old “30% of the price” reading.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  FACILITATOR_COSTS,
  MARGIN_PRICES_USD,
  MULTIPLIERS,
  breakEvenUsd,
  feeUsd,
  freeTierUsd,
  marginTable,
  providersBelowBreakEven,
  usdAmount,
} from "@/lib/facilitator-costs";

const requireFromTest = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const PAGE = join(REPO_ROOT, "apps/console/src/app/price-index/page.tsx");
const GENERATOR = join(REPO_ROOT, "scripts/gen-facilitator-costs.mjs");

const {
  EXPECTED_QUOTE,
  QUOTED_SUBSTRING,
  assertEveryConstantSourced,
  assertQuote,
  countBelow,
  feeUsdForSettlement,
  feeUsd: feeUsdFromFormula,
  freeTierUsd: freeTierUsdFromLib,
  isFreeTier,
  marginShare,
  marginUsd,
  percentile,
  provenanceProblems,
} = requireFromTest("../../../../../scripts/lib/facilitator-costs.mjs") as {
  EXPECTED_QUOTE: string;
  QUOTED_SUBSTRING: string;
  assertEveryConstantSourced: (doc: unknown) => unknown;
  assertQuote: (text: string) => string;
  countBelow: (prices: number[], threshold: number) => number;
  feeUsdForSettlement: (input: Record<string, number>, index: number, free?: number) => number;
  feeUsd: (input: Record<string, number>) => number;
  freeTierUsd: (creditUsd?: number, free?: number) => number;
  isFreeTier: (index: number, free?: number) => boolean;
  marginShare: (price: number, fee: number) => number;
  marginUsd: (price: number, fee: number) => number;
  percentile: (values: number[], p: number) => number;
  provenanceProblems: (doc: unknown) => string[];
};

describe("the fee arithmetic, as boundary fixtures", () => {
  /** 1 gwei × 65,000 gas × $2,000 = $0.00013 gas; +30% = $0.000169. */
  const base = { gasPriceWei: 1_000_000, gasPerSettlement: 65_000, ethUsd: 2_000 };

  it("multiplies gas by 1.3, not by 30% of the price", () => {
    expect(feeUsdFromFormula({ ...base, multiplier: 1 })).toBeCloseTo(0.00013, 12);
    expect(feeUsdFromFormula({ ...base, multiplier: 1.3 })).toBeCloseTo(0.000169, 12);
    expect(feeUsdFromFormula({ ...base, multiplier: 1.3 })).toBeCloseTo(feeUsdFromFormula({ ...base, multiplier: 1 }) * 1.3, 12);
  });

  it("scales a scenario by its multiplier without changing the percentile input", () => {
    expect(feeUsdFromFormula({ ...base, multiplier: 10 })).toBeCloseTo(0.0013, 12);
    expect(feeUsdFromFormula({ ...base, multiplier: 100 })).toBeCloseTo(0.013, 12);
  });

  it("charges nothing for the first 1,000 settlements per receiving wallet and the fee at 1,001", () => {
    expect(isFreeTier(1)).toBe(true);
    expect(isFreeTier(1_000)).toBe(true);
    expect(isFreeTier(1_001)).toBe(false);
    expect(feeUsdForSettlement({ ...base, multiplier: 1.3 }, 1)).toBe(0);
    expect(feeUsdForSettlement({ ...base, multiplier: 1.3 }, 1_000)).toBe(0);
    expect(feeUsdForSettlement({ ...base, multiplier: 1.3 }, 1_001)).toBeCloseTo(0.000169, 12);
    expect(() => isFreeTier(0)).toThrow();
  });

  it("prices the free tier at $1 from the $0.001 credit", () => {
    expect(freeTierUsdFromLib()).toBe(1);
    expect(freeTierUsd()).toBeCloseTo(1, 12);
  });

  it("puts margin exactly at zero at the break-even price", () => {
    const fee = feeUsdFromFormula({ ...base, multiplier: 1.3 });
    expect(marginUsd(fee, fee)).toBe(0);
    expect(marginShare(fee, fee)).toBe(0);
    expect(marginUsd(0.01, fee)).toBeCloseTo(0.009831, 12);
    expect(marginUsd(0.0001, fee)).toBeLessThan(0);
    expect(marginShare(0.01, fee)).toBeCloseTo(0.9831, 12);
  });

  it("uses nearest-rank percentiles over a block sample", () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5);
    expect(countBelow([0.001, 0.01, 0.0001], 0.0011)).toBe(2);
  });
});

describe("the committed model", () => {
  it("is the sentence the provider published, and no longer the 30%-of-price reading", () => {
    expect(assertQuote(FACILITATOR_COSTS.quote.text)).toBe(EXPECTED_QUOTE);
    expect(FACILITATOR_COSTS.quote.text).toContain("gas plus 30%");
    expect(FACILITATOR_COSTS.quote.text).toContain(QUOTED_SUBSTRING);
    expect(FACILITATOR_COSTS.quote.text).not.toMatch(/30%\s+of\s+(the\s+)?(call\s+)?price/i);
  });

  it("has a URL and a read date on every constant", () => {
    expect(provenanceProblems(FACILITATOR_COSTS)).toEqual([]);
    expect(() => assertEveryConstantSourced(FACILITATOR_COSTS)).not.toThrow();
  });

  it("fails the constant check when a URL or a date is removed", () => {
    const noDate = structuredClone(FACILITATOR_COSTS) as unknown as Record<string, { readOn?: string }>;
    delete noDate.ethUsd.readOn;
    expect(provenanceProblems(noDate).join("\n")).toMatch(/ethUsd carries value but no YYYY-MM-DD readOn/);

    const noUrl = structuredClone(FACILITATOR_COSTS) as unknown as Record<string, { url?: string }>;
    delete noUrl.gas.url;
    expect(provenanceProblems(noUrl).join("\n")).toMatch(/gas carries .* but no http\(s\) url/);
    expect(() => assertEveryConstantSourced(noUrl)).toThrow(/unsourced constant/);
  });

  it("derives the table and break-evens from the inputs rather than typed numbers", () => {
    const one = feeUsd(FACILITATOR_COSTS, { gasPercentile: 50 });
    expect(breakEvenUsd(FACILITATOR_COSTS, { gasPercentile: 50 })).toBeCloseTo(one, 15);
    expect(usdAmount(one, 6)).toMatch(/^\$0\.0006/);

    const table = marginTable(FACILITATOR_COSTS);
    expect(table).toHaveLength(50);
    expect(table[0]?.priceUsd).toBe(0.001);
    expect(table.at(-1)?.priceUsd).toBe(0.05);
    expect(MARGIN_PRICES_USD[0]).toBe(0.001);
    expect(MARGIN_PRICES_USD.at(-1)).toBe(0.05);
    for (const row of table) {
      expect(row.marginOne).toBeCloseTo(row.priceUsd - row.feeOne, 15);
    }
    expect(table[0]?.marginHundred).toBeLessThan(0);
  });

  it("carries the percentile and the multiplier into every published break-even", () => {
    const below = providersBelowBreakEven(FACILITATOR_COSTS);
    expect(below.rows.map((row) => row.multiplier)).toEqual(MULTIPLIERS);
    for (const row of below.rows) {
      expect(row.threshold).toBeCloseTo(
        breakEvenUsd(FACILITATOR_COSTS, { gasPercentile: 50, multiplier: row.multiplier }),
        15,
      );
    }
    // More expensive scenarios cross more of the price distribution.
    const shares = below.rows.map((row) => row.share ?? 0);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
  });
});

describe("the page copy", () => {
  it("does not repeat the wrong 30%-of-price claim", () => {
    const source = readFileSync(PAGE, "utf8");
    expect(source).not.toMatch(/30%\s+of\s+(the\s+)?(call\s+)?price/i);
    expect(source).toContain("data-facilitator-correction");
    expect(source).toContain("gas &times; 1.3");
  });
});

describe("the generator's source assertion", () => {
  const writeFixture = (dir: string, sentence: string) => {
    writeFileSync(join(dir, "llms.txt"), `${sentence}\n`);
    writeFileSync(
      join(dir, "inputs.json"),
      JSON.stringify({
        gasPrice: "0x5b8d80",
        feeHistory: { oldestBlock: "0x1", baseFeePerGas: ["0x4c4b40", "0x4c4b40", "0x4c4b40"] },
        ethUsd: { amount: "1500" },
        tx: { gasUsed: "0xd238" },
      }),
    );
  };

  it("writes an unverified record from fixtures, then exits 10 when the sentence changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "facilitator-costs-"));
    try {
      const out = join(dir, "out.json");
      writeFixture(dir, EXPECTED_QUOTE);
      execFileSync(process.execPath, [GENERATOR], {
        env: {
          ...process.env,
          PAYSTAGE_FACILITATOR_FIXTURES: dir,
          PAYSTAGE_FACILITATOR_OUT: out,
        },
        encoding: "utf8",
      });
      const written = JSON.parse(readFileSync(out, "utf8")) as typeof FACILITATOR_COSTS;
      expect(written.unverified).toBe(true);
      expect(written.quote.text).toBe(EXPECTED_QUOTE);
      expect(written.gas.blocksSampled).toBe(3);
      expect(() => assertEveryConstantSourced(written)).not.toThrow();

      writeFixture(dir, EXPECTED_QUOTE.replace("gas plus 30%", "gas plus 20%"));
      let status: number | undefined;
      try {
        execFileSync(process.execPath, [GENERATOR], {
          env: {
            ...process.env,
            PAYSTAGE_FACILITATOR_FIXTURES: dir,
            PAYSTAGE_FACILITATOR_OUT: out,
          },
          encoding: "utf8",
          stdio: "pipe",
        });
      } catch (error) {
        status = (error as { status?: number }).status;
      }
      expect(status).toBe(10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
