import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GET as getChainSplit } from "@/app/api/market/chain-split/route";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import {
  PAYEE_CAPTURE_DATE,
  PAYEE_MAP,
  assertExclusionsAgree,
  assertSellerDisclosure,
  formatCount,
  sellerCountDisclosure,
  sellerExclusionSentence,
  sellerExclusions,
  type SellerExclusion,
} from "@/lib/payee-map";

/**
 * #976 — the published seller count carries its population, its capture date and its exclusion rules,
 * in the page copy and in the JSON the market route serves, and a test fails when either half disagrees
 * or loses one.
 *
 * The count is **not retyped here**: `sellerCountDisclosure()` reads `census.generated.json`, the page reads
 * the same function, and `/api/market/chain-split` serves the same object. What this test adds is the four
 * checks the row asks for:
 *
 *   1. a count without a population, a date or exclusions is refused (`assertSellerDisclosure`);
 *   2. every exclusion count re-derives from a committed artefact — the census copy and the raw capture;
 *   3. the rendered copy names every rule and its count;
 *   4. the JSON's exclusion list equals the copy's, compared by rule id + count.
 */

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const RENDERED = textOf(renderToStaticMarkup(createElement(SellerCountCatalogue)));

/** `/api/market/chain-split` serves the market's distinct-payee seller count as `sellerCount`. */
async function sellerCountPayload(): Promise<{
  count: number;
  countPopulation: string;
  captureDate: string;
  exclusions: SellerExclusion[];
}> {
  const response = await getChainSplit();
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    sellerCount: {
      count: number;
      countPopulation: string;
      captureDate: string;
      exclusions: SellerExclusion[];
    };
    /** The weekly split's own count is a host-listing figure, and it must still be there and labelled. */
    split?: unknown;
    latest: { split: { sellersTotal?: number; countPopulation?: string; captureDate?: string } } | null;
    weeks: unknown[];
  };
  expect(body.sellerCount, "/api/market/chain-split lost `sellerCount`").toBeDefined();
  // #962's labelled week counts stay: the new block is additive.
  expect(body.latest?.split.countPopulation).toContain("host listings");
  return body.sellerCount;
}

/** A supply capture row as the committed gzipped fixture stores it. */
interface CaptureRow {
  payee?: unknown;
  network?: string;
}

/** The committed raw capture, read directly so the exclusion counts do not trust the census copy. */
function captureRows(): CaptureRow[] {
  const fixture = new URL("../../../scripts/fixtures/supply/2026-12-05.json.gz", import.meta.url);
  const snapshot = JSON.parse(gunzipSync(readFileSync(fixture)).toString("utf8")) as { items?: CaptureRow[] };
  if (!Array.isArray(snapshot.items)) throw new Error("the committed supply capture has no items[]");
  return snapshot.items;
}

/**
 * The exclusion list as the page renders it, parsed out of the copy itself: the count is the literal
 * numeral a reader sees and the rule is matched by its printed label. A rule the copy dropped or
 * re-counted therefore differs from the disclosure, which is what makes the JSON comparison fail
 * instead of passing on two copies of the same object.
 */
function copyExclusions(disclosure = sellerCountDisclosure()): SellerExclusion[] {
  const clause = RENDERED.match(/Excluded from the count: (.*?)\. (?:The \d|Testnet)/);
  if (!clause) return [];
  const byLabel = new Map(disclosure.exclusions.map((exclusion) => [exclusion.label, exclusion]));
  return clause[1]
    .split("; ")
    .map((part) => {
      const match = part.match(/^([\d,]+) (.+)$/);
      const base = match ? byLabel.get(match[2]) : undefined;
      if (!match || !base) return null;
      return { ...base, count: Number(match[1].replace(/,/g, "")) } satisfies SellerExclusion;
    })
    .filter((exclusion): exclusion is SellerExclusion => exclusion !== null);
}

describe("#976 the seller count states its population, capture date and exclusions", () => {
  it("publishes all four facts, with the numbers unchanged", () => {
    const disclosure = sellerCountDisclosure();
    expect(disclosure.count).toBe(1573);
    expect(disclosure.captureDate).toBe("2026-12-05");
    expect(disclosure.countPopulation).toContain("distinct payee addresses");
    expect(disclosure.countPopulation).toContain("29,085 items");
    expect(disclosure.countPopulation).toContain("2,101 distinct hosts");
    expect(disclosure.countPopulation).toContain("mainnet, testnet and unclassified alike");

    expect(PAYEE_MAP.distinctPayeeStrings).toBe(1579);
    expect(PAYEE_CAPTURE_DATE).toBe("2026-12-05");
    expect(disclosure.exclusions.map((exclusion) => exclusion.rule)).toEqual([
      "casing-duplicate-payee-strings",
      "blank-payee-rows",
      "zero-address-rows",
    ]);
    expect(disclosure.exclusions.map((exclusion) => exclusion.count)).toEqual([6, 0, 0]);
    assertSellerDisclosure(disclosure);
  });

  it("re-derives every exclusion count from a committed artefact, not from the sentence", () => {
    // 1. the census copy: 1,579 raw strings − 1,573 addresses = 6 casing duplicates.
    const casing = sellerExclusions().find((exclusion) => exclusion.rule === "casing-duplicate-payee-strings")!;
    expect(casing.count).toBe(PAYEE_MAP.distinctPayeeStrings - PAYEE_MAP.distinctPayees);

    // 2. the raw capture: the same 1,579/1,573 gap, and the blank/zero-address rows, recounted here.
    const rows = captureRows();
    const raw = new Set(rows.map((row) => String(row.payee ?? "").trim()).filter(Boolean));
    const addresses = new Set(rows.map((row) => String(row.payee ?? "").trim().toLowerCase()).filter(Boolean));
    expect(raw.size).toBe(PAYEE_MAP.distinctPayeeStrings);
    expect(addresses.size).toBe(PAYEE_MAP.distinctPayees);
    expect(raw.size - addresses.size).toBe(casing.count);

    const blank = rows.filter((row) => String(row.payee ?? "").trim() === "").length;
    const zero = rows.filter((row) => /^0x0{40}$/.test(String(row.payee ?? "").trim().toLowerCase())).length;
    expect(sellerExclusions().find((exclusion) => exclusion.rule === "blank-payee-rows")!.count).toBe(blank);
    expect(sellerExclusions().find((exclusion) => exclusion.rule === "zero-address-rows")!.count).toBe(zero);
  });

  it("renders the population, the date and every exclusion rule in the page copy", () => {
    const disclosure = sellerCountDisclosure();
    expect(RENDERED).toContain("1,573 distinct payees");
    expect(RENDERED).toContain(disclosure.countPopulation);
    expect(RENDERED).toContain("2026-12-05");
    for (const exclusion of disclosure.exclusions) {
      expect(RENDERED).toContain(`${formatCount(exclusion.count)} ${exclusion.label}`);
    }
    expect(RENDERED).toContain("6 casing-duplicate payee strings");
    expect(RENDERED).toContain("Testnet and unclassified accepts are not excluded from this count");
    expect(RENDERED).toContain("3 testnet and 66 unclassified accepts");
    // The rendered sentence is the helper's sentence, so there is no second copy to drift.
    expect(RENDERED).toContain(sellerExclusionSentence(disclosure));
  });
});

describe("#976 the JSON payload carries the same population and exclusion list as the copy", () => {
  it("serves countPopulation, captureDate and exclusions beside the count", async () => {
    const payload = await sellerCountPayload();
    expect(payload.count).toBe(1573);
    expect(payload.countPopulation).toContain("distinct payee addresses");
    expect(payload.countPopulation).toContain("29,085 items");
    expect(payload.captureDate).toBe("2026-12-05");
    expect(payload.exclusions.map((exclusion) => [exclusion.rule, exclusion.count])).toEqual([
      ["casing-duplicate-payee-strings", 6],
      ["blank-payee-rows", 0],
      ["zero-address-rows", 0],
    ]);
    expect(payload.exclusions.every((exclusion) => exclusion.basis.trim().length > 0)).toBe(true);
    assertSellerDisclosure(payload);
  });

  it("agrees with the rendered copy by rule id and count", async () => {
    const payload = await sellerCountPayload();
    const copy = copyExclusions();
    expect(copy.length).toBe(payload.exclusions.length);
    // The comparison the row asks for: same rule ids, same counts. A rule dropped from either side throws.
    assertExclusionsAgree(copy, payload.exclusions);
  });
});

describe("#976 a count cannot publish without population or exclusions, and the two lists cannot drift", () => {
  it("refuses a disclosure with no population", () => {
    const disclosure = sellerCountDisclosure();
    expect(() => assertSellerDisclosure({ ...disclosure, countPopulation: "" })).toThrow(/countPopulation is missing/);
  });

  it("refuses a disclosure with no capture date", () => {
    const disclosure = sellerCountDisclosure();
    expect(() => assertSellerDisclosure({ ...disclosure, captureDate: "an unstated date" })).toThrow(/not a dated capture/);
  });

  it("refuses a disclosure with no exclusions, and an exclusion with no basis", () => {
    const disclosure = sellerCountDisclosure();
    expect(() => assertSellerDisclosure({ ...disclosure, exclusions: [] })).toThrow(/exclusions are missing/);
    expect(() =>
      assertSellerDisclosure({ ...disclosure, exclusions: [{ ...disclosure.exclusions[0], basis: "" }] }),
    ).toThrow(/has no basis/);
  });

  it("goes red when the JSON drops an exclusion the copy still prints", () => {
    const copy = copyExclusions();
    const payload = copy.filter((exclusion) => exclusion.rule !== "blank-payee-rows");
    expect(() => assertExclusionsAgree(copy, payload)).toThrow(/the copy and the JSON disagree/);
  });

  it("goes red when the JSON re-counts an exclusion the copy prints", () => {
    const copy = copyExclusions();
    const payload = copy.map((exclusion) =>
      exclusion.rule === "casing-duplicate-payee-strings" ? { ...exclusion, count: exclusion.count + 1 } : exclusion,
    );
    expect(() => assertExclusionsAgree(copy, payload)).toThrow(/the copy and the JSON disagree/);
  });
});
