/**
 * #1798 / R728 — payoutAddressShared is derived from the actual payout address set, and shared-payee income is
 * counted once by that set (not by the single payTo).
 *
 * Offline: fixture rows only; no socket.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalAddress,
  dedupeIncome,
  deriveProviderPayouts,
  payoutAddressSet,
  providerPayoutsProblems,
  reportedIncome,
} from "./lib/provider-payouts.mjs";

const SHARED_EVM = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";
const SHARED_SOL = "5yASLjtNssGXDv6bR9e71WXKxRymDiUzbgkGPqkQNgRn";
const SHARED_LN = "03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80";
const MOON_EVM = "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b";

const days = (base) => ({
  days: [
    { day: "2026-12-19", transfers: 227, usdc: String(base) },
    { day: "2026-12-20", transfers: 157, usdc: "19283.60" },
  ],
});

/** bitrefill's set is the shared core; moonbeam's adds its own address (the R728 shape, different primary payTo). */
function r728Capture() {
  return {
    schema: "paystage-provider-reports/v1",
    capturedAt: "2026-12-20T22:16:32Z",
    source: { operation: "POST https://logicnodes.io/v1/tools/x402_provider_report" },
    requested: 2,
    captured: 2,
    errors: [],
    rows: [
      {
        host: "api.bitrefill.com",
        payoutAddresses: [
          { address: SHARED_EVM, network: "eip155:8453" },
          { address: SHARED_SOL, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" },
          { address: SHARED_LN, network: "lnbtc:000000000019d6689c085ae165831e93" },
        ],
        incomeOnBase: days("19793.51"),
        provider: { income7dUsd: "146430.61", transfers7d: 1644, payers7d: 1155, payoutAddressShared: false },
      },
      {
        host: "next.moonbeam.network",
        payoutAddresses: [
          { address: SHARED_EVM, network: "eip155:8453" },
          { address: SHARED_SOL, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" },
          { address: SHARED_LN, network: "lnbtc:000000000019d6689c085ae165831e93" },
          { address: MOON_EVM, network: "eip155:8453" },
        ],
        incomeOnBase: days("19793.51"),
        provider: { income7dUsd: "146430.98", transfers7d: 1895, payers7d: 1176, payoutAddressShared: true },
      },
    ],
  };
}

test("payoutAddressShared is derived from overlapping payout sets, not the source flag", () => {
  const artefact = deriveProviderPayouts(r728Capture());
  const byHost = new Map(artefact.hosts.map((row) => [row.host, row]));
  assert.equal(byHost.get("api.bitrefill.com").payoutAddressShared, true, "bitrefill shares the payout set");
  assert.equal(byHost.get("next.moonbeam.network").payoutAddressShared, true);
  assert.equal(byHost.get("api.bitrefill.com").upstreamPayoutAddressShared, false);
  assert.equal(byHost.get("api.bitrefill.com").flagMismatch, true, "the source false flag is recorded as a correction");
  assert.equal(artefact.payoutAddressShared.derivedHosts, 2);
  assert.equal(artefact.payoutAddressShared.mismatchCount, 1);
  assert.equal(artefact.sharedGroups.length, 1);
  assert.deepEqual(artefact.sharedGroups[0].hosts, ["api.bitrefill.com", "next.moonbeam.network"]);
});

test("income is counted once per overlapping payout set, not once per host or per single payTo", () => {
  const capture = r728Capture();
  const artefact = deriveProviderPayouts(capture);
  const group = artefact.sharedGroups[0];
  assert.equal(group.incomeHostSumUsd, 292861.59, "the host sum double counts the shared payee");
  assert.equal(group.incomeOnceUsd, 146430.98, "the shared payee set is counted once");
  assert.equal(group.duplicateUsd, 146430.61);
  assert.equal(artefact.incomeTotals.rawHostIncomeUsd, 292861.59);
  assert.equal(artefact.incomeTotals.dedupedIncomeUsd, 146430.98);
  assert.equal(artefact.incomeTotals.duplicateIncomeUsd, 146430.61);
  assert.notEqual(artefact.incomeTotals.dedupedIncomeUsd, artefact.incomeTotals.rawHostIncomeUsd);
  assert.equal(group.payoutSetKey, [SHARED_LN, SHARED_EVM, SHARED_SOL].sort().join("|"));
});

test("the fixture passes the dedupe and fails the double-count", () => {
  const capture = r728Capture();
  const artefact = deriveProviderPayouts(capture);
  assert.deepEqual(providerPayoutsProblems(capture, artefact), []);

  const doubleCounted = structuredClone(artefact);
  doubleCounted.incomeTotals.dedupedIncomeUsd = doubleCounted.incomeTotals.rawHostIncomeUsd;
  doubleCounted.incomeTotals.duplicateIncomeUsd = 0;
  doubleCounted.sharedGroups[0].incomeOnceUsd = doubleCounted.sharedGroups[0].incomeHostSumUsd;
  doubleCounted.sharedGroups[0].duplicateUsd = 0;
  const problems = providerPayoutsProblems(capture, doubleCounted);
  assert.ok(
    problems.some((problem) => /counts the shared payee set twice|counts each shared payout set once|shared payee set is counted twice/i.test(problem)),
    `expected a double-count failure, got: ${problems.join(" | ")}`,
  );

  const unflagged = structuredClone(artefact);
  unflagged.hosts.find((row) => row.host === "api.bitrefill.com").payoutAddressShared = false;
  assert.ok(
    providerPayoutsProblems(capture, unflagged).some((problem) => /bitrefill.com/.test(problem)),
    "a shared host left unflagged must fail",
  );
});

test("disjoint payout sets stay unshared and their incomes both count", () => {
  const capture = {
    schema: "paystage-provider-reports/v1",
    capturedAt: "2026-12-20T00:00:00Z",
    requested: 2,
    captured: 2,
    errors: [],
    rows: [
      {
        host: "a.example",
        payoutAddresses: [{ address: "0xaaa0000000000000000000000000000000000001", network: "eip155:8453" }],
        incomeOnBase: days("10"),
        provider: { income7dUsd: "20", payoutAddressShared: true },
      },
      {
        host: "b.example",
        payoutAddresses: [{ address: "0xbbb0000000000000000000000000000000000002", network: "eip155:8453" }],
        incomeOnBase: days("5"),
        provider: { income7dUsd: "10", payoutAddressShared: false },
      },
    ],
  };
  const derived = deriveProviderPayouts(capture);
  assert.equal(derived.payoutAddressShared.derivedHosts, 0, "no overlap means the upstream true flag is corrected to false");
  assert.equal(derived.sharedGroups.length, 0);
  assert.equal(derived.incomeTotals.dedupedIncomeUsd, 30, "disjoint payees both count");
  assert.equal(derived.incomeTotals.duplicateIncomeUsd, 0);
  assert.deepEqual(providerPayoutsProblems(capture, derived), []);
  assert.equal(dedupeIncome(capture.rows).totals.dedupedIncomeUsd, 30);
});

test("incomeOnBase.days is carried beside income and address sets normalise EVM case", () => {
  const capture = r728Capture();
  capture.rows[1].payoutAddresses[0].address = SHARED_EVM.toUpperCase().replace("0X", "0x");
  assert.equal(canonicalAddress(SHARED_EVM.toUpperCase().replace("0X", "0x")), SHARED_EVM);
  const set = payoutAddressSet(capture.rows[1]);
  assert.ok(set.includes(SHARED_EVM));
  const artefact = deriveProviderPayouts(capture);
  const group = artefact.sharedGroups[0];
  assert.equal(group.incomeOnBase.days.length, 2);
  assert.deepEqual(group.incomeOnBase.days[0], { day: "2026-12-19", transfers: 227, usdc: 19793.51 });
  assert.equal(artefact.hosts.find((row) => row.host === "api.bitrefill.com").incomeOnBase.days.length, 2);
  assert.equal(reportedIncome(capture.rows[0]), 146430.61);
});
