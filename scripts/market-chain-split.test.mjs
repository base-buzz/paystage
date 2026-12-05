/**
 * #691 — the split's own arithmetic, offline.
 *
 * The negative cases are the point: a multi-chain seller must never carry a per-chain number, a shared payout
 * address must never be counted under one seller, and a `0` in a cell the capture cannot split must fail the
 * row. The guard (`check-market-chain-split.mjs`) runs the same `rowProblems` over the committed series.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { dedupeSellers, deriveWeekSplit, isoWeek, rowProblems, SCHEMA } from "./lib/market-chain-split.mjs";

const BASE = "eip155:8453";
const ARB = "eip155:42161";

test("isoWeek names the Monday-based ISO week in UTC", () => {
  assert.equal(isoWeek("2026-12-05"), "2026-W49");
  assert.equal(isoWeek("2026-11-30"), "2026-W49");
  assert.equal(isoWeek("2027-01-01"), "2026-W53");
  assert.equal(isoWeek("not-a-date"), null);
});

test("dedupeSellers collapses identical payout tuples and keeps every alias host", () => {
  const rows = [
    { host: "b.example", name: "B", income7dUsd: "10.5", payers7d: 2, transfers7d: 3, networks: [BASE], payoutAddressShared: false },
    { host: "a.example", name: "A", income7dUsd: "10.5", payers7d: 2, transfers7d: 3, networks: [ARB], payoutAddressShared: true },
    { host: "c.example", name: "C", income7dUsd: "10.500001", payers7d: 2, transfers7d: 3, networks: [BASE], payoutAddressShared: false },
  ];
  const sellers = dedupeSellers(rows);
  assert.equal(sellers.length, 2);
  const group = sellers.find((seller) => seller.host === "a.example");
  assert.deepEqual(group.aliasHosts, ["a.example", "b.example"]);
  // Conservative union: the alias that advertises Arbitrum makes the seller multi-chain.
  assert.deepEqual(group.networks, [ARB, BASE].sort());
  assert.equal(group.payoutAddressShared, true);
  assert.equal(group.income7dUsd, 10.5);
});

function fixture() {
  const capture = [];
  // The named outlier: excluded before ranking, exactly as the market series excludes it.
  capture.push({ host: "outlier.example", name: "Outlier", income7dUsd: "1000000000", payers7d: 1, transfers7d: 1, networks: [BASE], payoutAddressShared: false });
  // One multi-chain seller, one shared-address seller, one no-chain seller.
  capture.push({ host: "multi.example", name: "Multi", income7dUsd: "900", payers7d: 9, transfers7d: 9, networks: [BASE, ARB], payoutAddressShared: false });
  capture.push({ host: "shared.example", name: "Shared", income7dUsd: "800", payers7d: 8, transfers7d: 8, networks: [BASE], payoutAddressShared: true });
  capture.push({ host: "nochain.example", name: "No chain", income7dUsd: "700", payers7d: 7, transfers7d: 7, networks: [], payoutAddressShared: false });
  // Two alias hosts for one Base-only seller.
  capture.push({ host: "alias-b.example", name: "Alias", income7dUsd: "600", payers7d: 6, transfers7d: 6, networks: [BASE], payoutAddressShared: false });
  capture.push({ host: "alias-a.example", name: "Alias", income7dUsd: "600", payers7d: 6, transfers7d: 6, networks: [BASE], payoutAddressShared: false });
  // Enough distinct Base-only sellers to fill the top 50 after exclusion and alias collapse.
  for (let i = 0; i < 60; i += 1) {
    capture.push({
      host: `seller-${String(i).padStart(2, "0")}.example`,
      name: null,
      income7dUsd: String(500 - i),
      payers7d: 1,
      transfers7d: 1,
      networks: [BASE],
      payoutAddressShared: false,
    });
  }
  const marketRow = {
    at: "2026-12-05",
    window: "7 days",
    income7dCounted: 1_000_000,
    providers: capture.length,
    withTransfer: capture.length,
    excludedProviders: [{ host: "outlier.example", income7dUsd: 1_000_000_000 }],
  };
  const captureMeta = {
    at: "2026-12-05",
    file: "docs/state/market-snapshots/2026-12-05-041c1ec16198a169.json.gz",
    sha256: "041c1ec16198a169",
    candidatesInWeek: [],
  };
  return { capture, marketRow, captureMeta };
}

test("deriveWeekSplit counts only single-chain, non-shared sellers and labels the rest not measured", () => {
  const { capture, marketRow, captureMeta } = fixture();
  const row = deriveWeekSplit({ capture, marketRow, captureMeta });
  assert.equal(row.schema, SCHEMA);
  assert.equal(row.week, "2026-W49");
  assert.equal(row.sellers.length, 50);
  assert.equal(row.population.excluded.length, 1);
  assert.equal(row.population.excluded[0].host, "outlier.example");

  const multi = row.sellers.find((seller) => seller.host === "multi.example");
  assert.equal(multi.status, "multi-chain");
  assert.ok(multi.perChain.every((cell) => cell.incomeUsd === null && cell.status === "not measured"));
  assert.equal(multi.incomeCountedUsd, null);

  const shared = row.sellers.find((seller) => seller.host === "shared.example");
  assert.equal(shared.status, "shared payout address");
  assert.equal(shared.incomeCountedUsd, null);

  const noChain = row.sellers.find((seller) => seller.host === "nochain.example");
  assert.equal(noChain.status, "no chain stated");
  assert.deepEqual(noChain.perChain, []);

  // The alias pair is one seller, and both hosts are visible.
  const alias = row.sellers.filter((seller) => seller.aliasHosts.includes("alias-a.example"));
  assert.equal(alias.length, 1);
  assert.equal(alias[0].aliasCount, 2);

  assert.deepEqual(rowProblems(row), []);

  // Base is the only chain with counted money; Arbitrum is present but not measured.
  const base = row.chains.find((chain) => chain.chain === BASE);
  const arb = row.chains.find((chain) => chain.chain === ARB);
  assert.equal(base.status, "counted");
  assert.ok(base.countedIncomeUsd > 0);
  assert.equal(arb.countedSellers, 0);
  assert.equal(arb.countedIncomeUsd, null);
  assert.equal(arb.status, "not measured");
  assert.equal(arb.notMeasuredSellers, 1);
});

test("a zero in a per-chain cell the capture cannot split fails the row", () => {
  const { capture, marketRow, captureMeta } = fixture();
  const row = deriveWeekSplit({ capture, marketRow, captureMeta });
  const multi = row.sellers.find((seller) => seller.host === "multi.example");
  multi.perChain[0] = { ...multi.perChain[0], incomeUsd: 0 };
  const problems = rowProblems(row);
  assert.ok(problems.some((problem) => /non-counted cell carries a number/.test(problem)), problems.join("\n"));
});

test("a counted seller that secretly advertises two chains fails the row", () => {
  const { capture, marketRow, captureMeta } = fixture();
  const row = deriveWeekSplit({ capture, marketRow, captureMeta });
  const counted = row.sellers.find((seller) => seller.status === "counted");
  counted.networks.push(ARB);
  assert.ok(rowProblems(row).length > 0);
});

test("an exclusion cannot be dropped: the outlier would otherwise take a top-50 slot", () => {
  const { capture, marketRow, captureMeta } = fixture();
  marketRow.excludedProviders = [];
  const row = deriveWeekSplit({ capture, marketRow, captureMeta });
  assert.ok(row.sellers.some((seller) => seller.host === "outlier.example"));
});

test("deriveWeekSplit refuses a capture with no provenance", () => {
  const { capture, marketRow } = fixture();
  assert.throws(() => deriveWeekSplit({ capture, marketRow, captureMeta: { at: "2026-12-05" } }), /provenance/);
});
