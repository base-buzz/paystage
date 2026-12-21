import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { SolanaFirstEvmCohortPanel, SolanaFirstEvmPayeeLine } from "@/components/SolanaFirstEvmCohortPanel";
import {
  SOLANA_FIRST_EVM_COHORT,
  assertNotX402Volume,
  assertSolanaFirstEvmCohort,
  cohortPayeeAttribution,
  cohortPayeeRow,
} from "@/lib/solana-first-evm-cohort";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const readJson = (relative: string) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));
const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x2F;/g, "/");

const sum = (rows: Array<{ count: number; totalUsdc: number }>) =>
  rows.reduce((acc, row) => ({ transfers: acc.transfers + row.count, usdc: acc.usdc + row.totalUsdc }), {
    transfers: 0,
    usdc: 0,
  });

describe("#1643 the Solana-first EVM cohort re-derives from R604/R588/R631", () => {
  const r604 = readJson("docs/research/r604-base-usdc-incoming-2026-12-18.json");
  const sharedArtifact = readJson("apps/console/src/lib/shared-payee-attribution.generated.json");
  const r631 = readJson("docs/research/r631-dedicated-match-2026-12-19.json");
  const r652 = readJson("docs/state/r652-outliers-2026-12-19.json");

  it("derives 35/55 active, 2,358 transfers / 167.22 USDC and the dedicated/shared split", () => {
    const sharedSet = new Set(sharedArtifact.payees.map((payee: { payee: string }) => payee.payee.toLowerCase()));
    const shared = r604.payees.filter((payee: { payee: string }) => sharedSet.has(payee.payee.toLowerCase()));
    const dedicated = r604.payees.filter((payee: { payee: string }) => !sharedSet.has(payee.payee.toLowerCase()));
    const all = sum(r604.payees);
    const sharedTotals = sum(shared);
    const dedicatedTotals = sum(dedicated);

    expect(r604.payees).toHaveLength(55);
    expect(r604.payees.filter((payee: { count: number }) => payee.count > 0)).toHaveLength(35);
    expect(all.transfers).toBe(2358);
    expect(all.usdc).toBeCloseTo(167.222864, 6);
    expect(shared).toHaveLength(10);
    expect(sharedTotals.transfers).toBe(2006);
    expect(sharedTotals.usdc).toBeCloseTo(110.041674, 6);
    expect(dedicated).toHaveLength(45);
    expect(dedicatedTotals.transfers).toBe(352);
    expect(dedicatedTotals.usdc).toBeCloseTo(57.18119, 6);
    expect(SOLANA_FIRST_EVM_COHORT.payees).toMatchObject({ total: 55, active: 35, transfers: 2358 });
    expect(SOLANA_FIRST_EVM_COHORT.dedicated).toMatchObject({ payees: 45, active: 27, transfers: 352 });
    expect(SOLANA_FIRST_EVM_COHORT.shared).toMatchObject({ payees: 10, active: 8, transfers: 2006 });
  });

  it("keeps the 70/126 EVM-accept host coverage and the 49 payees added to the collection", () => {
    const r588 = readJson("docs/research/r588-solana-hosts-full-accepts-2026-12-18.json");
    expect(r588.hosts).toHaveLength(126);
    expect(r588.hosts.filter((host: { evm: unknown[] }) => host.evm.length > 0)).toHaveLength(70);
    expect(SOLANA_FIRST_EVM_COHORT.hosts).toMatchObject({ solana_first: 126, with_evm_payee: 70, solana_only: 56 });
    expect(SOLANA_FIRST_EVM_COHORT.collection).toMatchObject({
      before: 2997,
      added: 49,
      after: 3046,
      already_in_before: 6,
      by_census_1626: 1,
    });
    const collection = readJson("docs/state/payee-collection.json");
    expect(collection.payees).toHaveLength(3046);
    expect(collection.counts).toMatchObject({ total: 3046, evm: 2893, non_evm: 153 });
    const present = new Set(collection.payees.map((address: string) => address.toLowerCase()));
    for (const row of r604.payees) expect(present.has(row.payee.toLowerCase())).toBe(true);
    expect(collection.solana_first_evm.payee_list).toHaveLength(55);
    for (const row of collection.solana_first_evm.payee_list) {
      expect(row).toHaveProperty("last_seen");
      expect(typeof row.transfers).toBe("number");
      expect(typeof row.usdc).toBe("number");
    }
  });

  it("shows the dedicated price-matched/unmatched split, not 57.18 as x402 volume", () => {
    expect(r631.totals.matchedRecorded).toMatchObject({ n: 142 });
    expect(r631.totals.matchedAll).toMatchObject({ n: 248 });
    expect(r631.totals.unmatchedAll).toMatchObject({ n: 104 });
    expect(r652.outliers).toHaveLength(3);
    expect(r652.outliers.reduce((total: number, row: { usdc: number }) => total + row.usdc, 0)).toBe(53);
    const match = SOLANA_FIRST_EVM_COHORT.dedicated.price_match;
    expect(match.recorded_path).toEqual({ transfers: 142, usdc: 1.544 });
    expect(match.any_advertised).toEqual({ transfers: 248, usdc: 3.089 });
    expect(match.unmatched.transfers).toBe(104);
    expect(match.unmatched.usdc).toBeCloseTo(54.09219, 6);
    expect(match.outliers).toMatchObject({ transfers: 3, usdc: 53 });
  });
});

describe("#1643 the payee/wallet view renders the cohort with its caveats", () => {
  const html = decode(renderToStaticMarkup(createElement(SolanaFirstEvmCohortPanel)));

  it("prints the headline, the dedicated/shared split and the matched/unmatched caveat", () => {
    expect(html).toContain("35 of 55 EVM payees active");
    expect(html).toContain("2,358 transfers");
    expect(html).toContain("167.22 USDC");
    expect(html).toContain("Dedicated 45 payees: 27 active, 352 transfers / 57.18 USDC");
    expect(html).toContain("Shared 10 payees: 8 active, 2,006 transfers / 110.04 USDC");
    expect(html).toContain("shared payees are not attributed to any single Solana-first host");
    expect(html).toContain("142 transfers / 1.544 USDC match the recorded-path price");
    expect(html).toContain("248 / 3.089 USDC match any advertised Base USDC price");
    expect(html).toContain("104 / 54.092 USDC match none");
    expect(html).toContain("53 USDC is three one-off transfers");
    expect(html).toContain("57.18 USDC is not published as x402 volume");
    expect(html).not.toContain("57.18 USDC x402 volume");
  });

  it("never attributes a shared payee to one host", () => {
    const glim = SOLANA_FIRST_EVM_COHORT.payees_list.find((row) => row.payee === "0xc751344ee09b5159160173f77d4a1169bcd386a1");
    expect(glim?.shared).toBe(true);
    expect(glim?.candidate_hosts.length).toBeGreaterThanOrEqual(2);
    expect(cohortPayeeAttribution(glim!)).toContain("shared payee — not attributable to one host");
    expect(cohortPayeeAttribution(glim!)).not.toContain("dedicated payee");
    expect(html).toContain("glim.sh");
    expect(html).toContain("twitter.surf.cascade.fyi");
    expect(html).toContain("shared payee — not attributable to one host");
    expect(html).not.toContain("dedicated payee — glim.sh");
    expect(html).not.toContain("dedicated payee — api.agentfuel.eu");

    const agentfuel = SOLANA_FIRST_EVM_COHORT.payees_list.find((row) => row.payee === "0x6b0f4651ed42893ab58139938175e4a69f175f25");
    expect(agentfuel?.shared).toBe(true);
    const line = decode(renderToStaticMarkup(createElement(SolanaFirstEvmPayeeLine, { address: agentfuel!.payee })));
    expect(line).toContain("shared payee — not attributable to one host");
    expect(line).toContain("never attributed to a single Solana-first host");
    expect(line).not.toContain("dedicated payee");
    expect(line).not.toContain("Dedicated to this host");
  });

  it("refuses a shared payee with one candidate host and a bare 57.18 x402 claim", () => {
    const broken = structuredClone(SOLANA_FIRST_EVM_COHORT);
    const shared = broken.payees_list.find((row) => row.shared)!;
    shared.candidate_hosts = ["api.agentfuel.eu"];
    expect(() => assertSolanaFirstEvmCohort(broken)).toThrow(/fewer than two candidate hosts/);
    expect(() => assertNotX402Volume("The dedicated 57.18 USDC is x402 volume.")).toThrow(/may not be called x402 volume/);
    expect(assertNotX402Volume("57.18 USDC is not published as x402 volume.")).toContain("not published as x402 volume");
  });

  it("renders the cohort inside the payee market page", () => {
    const page = decode(renderToStaticMarkup(createElement(PayeeMarketPage)));
    expect(page).toContain("data-solana-first-evm-cohort");
    expect(page).toContain("35 of 55 EVM payees active");
    expect(page).toContain("57.18 USDC is not published as x402 volume");
  });

  it("renders a dedicated payee's line without the shared caveat", () => {
    const dedicated = SOLANA_FIRST_EVM_COHORT.payees_list.find((row) => !row.shared && row.active)!;
    const line = decode(renderToStaticMarkup(createElement(SolanaFirstEvmPayeeLine, { address: dedicated.payee })));
    expect(line).toContain("dedicated payee —");
    expect(line).not.toContain("shared payee — not attributable");
    expect(cohortPayeeRow(dedicated.payee)?.shared).toBe(false);
    expect(renderToStaticMarkup(createElement(SolanaFirstEvmPayeeLine, { address: `0x${"1".repeat(40)}` }))).toBe("");
  });
});
