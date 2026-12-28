import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MARKET, MARKET_NOTE, marketSellers } from "@/lib/listings";
import { CARD_COUNT_UNIT } from "@/lib/arena";
import {
  TRANSFERS_INDEX_LABEL,
  TRANSFERS_INDEX_NOTE,
  TRANSFERS_INDEX_RANGE,
  TRANSFERS_INDEX_UNIT,
  transfersIndexCount,
} from "@/lib/transfers-index";

/**
 * #940 / R169 — every published surface names `transfers7d` for what it is.
 *
 * `transfers7d` is the x402 Observatory's **reported** 7-day USDC-transfer count. It is not a transaction
 * count a reader may check against a chain (an on-chain sample of the top payees runs about 5.8× lower),
 * not a 0–1 score, and not settled value. The field is kept because the ranking is a consistent measure
 * applied to everyone; it is published as a relative index, with its unit and range stated.
 *
 * These assertions fail if a surface prints the bare value again: any `.tsx` under `src/app` or
 * `src/components` that names `transfers7d` must import the shared label module, and every surface that
 * prints the count must carry the label. The ranking assertion is here so a labelling change cannot
 * quietly become a re-ranking.
 */

const SRC = new URL("../src/", import.meta.url).pathname;
const read = (file: string) => readFileSync(path.join(SRC, file), "utf8");

/** Every published React file under the two rendered trees. */
function renderedFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(SRC, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...renderedFiles(rel));
    else if (entry.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

const PRINTED_SURFACES = [
  "app/market/payees/page.tsx",
  "app/market/chain-split/page.tsx",
  "app/price-index/page.tsx",
  "app/(admin)/sellers/page.tsx",
  "components/MarketObservatoryPanel.tsx",
] as const;

describe("the shared transfers label", () => {
  it("names the measure, its unit and its range without calling it a count of calls or a score", () => {
    expect(TRANSFERS_INDEX_LABEL).toBe("reported transfers · relative index");
    expect(TRANSFERS_INDEX_UNIT).toContain("7-day window");
    expect(TRANSFERS_INDEX_RANGE).toContain("0 or more");
    expect(TRANSFERS_INDEX_RANGE).toContain("no upper bound");
    expect(TRANSFERS_INDEX_NOTE).toContain(TRANSFERS_INDEX_LABEL);
    expect(TRANSFERS_INDEX_NOTE).toContain("not settled value");
    expect(TRANSFERS_INDEX_NOTE).not.toMatch(/0–1 percentile/i);
    expect(TRANSFERS_INDEX_NOTE).not.toMatch(/\bcalls?\b/i);
  });

  it("formats a value with its label and never turns a missing value into zero", () => {
    expect(transfersIndexCount(1234)).toBe("1,234 reported transfers · relative index");
    expect(transfersIndexCount(1)).toContain("reported transfers");
    expect(transfersIndexCount(null)).toContain("unknown");
    expect(transfersIndexCount(undefined)).not.toContain("0 ");
  });

  it("keeps the arena card unit on the same label", () => {
    expect(CARD_COUNT_UNIT).toBe(`${TRANSFERS_INDEX_LABEL} · 7d`);
  });
});

/**
 * Chain-measured artifacts also carry a 7-day transfer count named `transfers7d`
 * (directory-income's Base USDC transfers, shared-payee attribution's matched transfers, and
 * the Solana shared leg's R808 wallet inflow — address inflow, not x402 revenue). They are not
 * the observatory's reported index and carry their own source labels, so the observatory label
 * import does not apply to these components.
 */
const CHAIN_TRANSFERS_7D_SURFACES = new Set([
  "components/SharedPayeeAttributionPanel.tsx",
  "components/board-site/DirectoryIncomeTable.tsx",
  "components/SolanaSharedLegPanel.tsx",
]);

describe("no published surface prints the bare observatory transfer value", () => {
  it("makes every rendered file that names transfers7d import the shared label module", () => {
    const offenders: string[] = [];
    for (const file of renderedFiles("app").concat(renderedFiles("components"))) {
      if (CHAIN_TRANSFERS_7D_SURFACES.has(file)) continue;
      const source = read(file);
      if (!source.includes("transfers7d")) continue;
      if (!source.includes("@/lib/transfers-index")) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("has no raw `{value} transfers` render of the observatory count in a named surface", () => {
    const raw = [
      /\{[^}]*transfers7d[^}]*\}\s*transfers?\b/, // {row.transfers7d} transfers
      /transfers7d\.toLocaleString/,
      /\$\{[^}]*transfers7d[^}]*\}\s*transfers/,
    ];
    const offenders: string[] = [];
    for (const file of PRINTED_SURFACES) {
      const source = read(file);
      for (const pattern of raw) if (pattern.test(source)) offenders.push(`${file} matches ${pattern}`);
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the label in each surface that prints the count or the MARKET_NOTE", () => {
    for (const file of PRINTED_SURFACES) {
      expect(read(file), file).toMatch(/transfers-index|TRANSFERS_INDEX|transfersIndexCount/);
    }
    const marketNote = read("lib/listings.ts");
    expect(marketNote).toContain("TRANSFERS_INDEX_LABEL");
    expect(MARKET_NOTE).toContain(TRANSFERS_INDEX_LABEL);
  });
});

describe("labelling did not change the ranking", () => {
  it("orders the committed market exactly as transfers7d descending, ties by host", () => {
    const independent = [...MARKET.listings]
      .filter((listing) => listing.settled && typeof listing.transfers7d === "number")
      .sort(
        (a, b) =>
          (b.transfers7d as number) - (a.transfers7d as number) ||
          a.host.trim().toLowerCase().localeCompare(b.host.trim().toLowerCase()),
      )
      .map((listing) => listing.host.trim().toLowerCase());

    expect(marketSellers().map((seller) => seller.host)).toEqual(independent);
    // A fixture whose order the labels must not move.
    expect(marketSellers().slice(0, 3).map((seller) => seller.settlements7d)).toEqual(
      independent.slice(0, 3).map((host) => MARKET.listings.find((l) => l.host.trim().toLowerCase() === host)!.transfers7d),
    );
  });
});
