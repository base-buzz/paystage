import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WalletsPage from "@/app/wallets/page";
import {
  PAYEE_STORE_COVERAGE,
  UNKNOWN_LABEL,
  formatCount,
  formatUtcMinute,
  formatUtcTime,
  storeCoverageLine,
} from "@/lib/payee-store-coverage";

function plain(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1553 one real day of the payee store on /wallets", () => {
  it("pins the measured day: 16,020 rows, 2,463 EVM payees of 2,570, 107 non-EVM skipped, 7 sources", () => {
    expect(PAYEE_STORE_COVERAGE.rows).toBe(16020);
    expect(PAYEE_STORE_COVERAGE.distinct_addresses).toBe(2463);
    expect(PAYEE_STORE_COVERAGE.universe.payees).toBe(2570);
    expect(PAYEE_STORE_COVERAGE.universe.evm_payees_covered).toBe(2463);
    expect(PAYEE_STORE_COVERAGE.universe.non_evm_skipped).toBe(107);
    expect(PAYEE_STORE_COVERAGE.sources).toBe(7);
    expect(PAYEE_STORE_COVERAGE.per_source).toHaveLength(7);
    expect(PAYEE_STORE_COVERAGE.per_source.map((entry) => entry.source)).toEqual([
      "base-rpc eth_call balanceOf",
      "base-rpc eth_getCode",
      "base-rpc eth_getTransactionCount",
      "base-rpc eth_getTransactionCount (first outbound tx)",
      "OFAC SDN list (@paystage/preflight)",
      "PayStage known-drainers list",
      "PayStage non-receivable list",
    ]);
    expect(PAYEE_STORE_COVERAGE.per_source.filter((entry) => entry.rows === 2468)).toHaveLength(6);
    expect(PAYEE_STORE_COVERAGE.per_source.find((entry) => entry.fields.includes("first_seen"))).toMatchObject({
      rows: 1212,
      addresses: 1209,
    });
    expect(formatUtcMinute(PAYEE_STORE_COVERAGE.observed_at.to)).toBe("2026-12-17 09:49Z");
    expect(formatUtcTime(PAYEE_STORE_COVERAGE.observed_at.from)).toBe("09:02:29");
    expect(storeCoverageLine()).toBe(
      "observations: 16,020 rows · 2,463 EVM payees (107 non-EVM skipped) · 7 sources · last 2026-12-17 09:49Z",
    );
    expect(formatCount(16020)).toBe("16,020");
  });

  it("explains the five duplicated addresses and the 33 duplicate rows", () => {
    const d = PAYEE_STORE_COVERAGE.duplicates;
    expect(d.address_count).toBe(5);
    expect(d.addresses).toHaveLength(5);
    expect(d.extra_rows).toBe(33);
    expect(d.eth_getCode_extra_rows).toBe(5);
    expect(d.first_seen_extra_rows).toBe(3);
    expect(d.values_agree).toBe(true);
    expect(d.addresses.filter((entry) => entry.rows === 14)).toHaveLength(3);
    expect(d.addresses.filter((entry) => entry.rows === 12)).toHaveLength(2);
    expect(PAYEE_STORE_COVERAGE.rows - d.extra_rows).toBe(PAYEE_STORE_COVERAGE.distinct_observations);
  });

  it("renders the day's counts, the EVM/non-EVM split, the unknown rule and the duplicate explanation", async () => {
    const markup = renderToStaticMarkup(await WalletsPage({ searchParams: Promise.resolve({}) }));
    const text = plain(markup);

    expect(text).toContain(
      "observations: 16,020 rows · 2,463 EVM payees (107 non-EVM skipped) · 7 sources · last 2026-12-17 09:49Z",
    );
    expect(text).toContain("2,463 of 2,570 payees have rows");
    expect(text).toContain("107 non-EVM (Solana) payees are skipped and labelled");
    expect(text).toContain("skipped_non_evm");
    expect(UNKNOWN_LABEL).toBe("unknown = absent from the table, recorded only in the run report");
    expect(text).toContain("unknown = absent from the table, recorded only in the run report");
    expect(text).toContain('status: "unknown"');
    expect(text).toContain("unknowns");
    expect(text).toContain("never shown here as false or 0");
    expect(text).toContain("5 addresses were collected twice in the same run");
    expect(text).toContain("33 duplicate rows");
    expect(text).toContain("5 duplicate eth_getCode rows");
    expect(text).toContain("3 duplicate first_seen rows");
    expect(text).toContain("15,987 distinct (address, source, field) observations");
    for (const entry of PAYEE_STORE_COVERAGE.duplicates.addresses) {
      expect(text).toContain(entry.address);
    }
    expect(markup).toContain("data-store-coverage-line");
    expect(markup).toContain("data-unknown-note");
    expect(markup).toContain("data-duplicates-note");
  });

  it("does not turn the day into a 2,570-coverage or 0-unknown claim", async () => {
    const markup = renderToStaticMarkup(await WalletsPage({ searchParams: Promise.resolve({}) }));
    const text = plain(markup).toLowerCase();
    expect(text).not.toContain("2,570 payees covered");
    expect(text).not.toContain("2,570 covered");
    expect(text).not.toContain("0 unknown sources");
    expect(text).not.toContain("no unknown sources");
    expect(text).not.toContain("all 2,570");
  });
});
