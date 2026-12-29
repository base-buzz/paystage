/**
 * #1951 / R808 — the Solana-leg guard's negative cases.
 *
 * A record that loses the lower-bound label, the two-host marking or the payoutAddressShared
 * disagreement fails; an EVM-only market claim that leaves out the Solana shared wallet fails;
 * a panel that drops the wallet, its 7-day figure, the bound or a host record fails.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  deriveSolanaLeg,
  marketClaimProblems,
  solanaLegProblems,
  solanaLegSurfaceProblems,
} from "./lib/market-solana-leg.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const research = JSON.parse(readFileSync(join(ROOT, RESEARCH_FILE), "utf8"));
const record = deriveSolanaLeg(research);

const validSurface = `
  <section data-solana-shared-leg data-solana-shared-leg-wallet={wallet.address} data-solana-shared-leg-usdc={sevenDay.usdc}>
    <p>Solan(a) shared wallet 5yASLjtN…</p>
    <p>The bounded read is a lower bound</p>
    <li data-solana-shared-leg-host={row.host}>{row.host}</li>
  </section>
`;

test("the committed record derives cleanly from R808", () => {
  assert.deepEqual(solanaLegProblems(record), []);
  assert.equal(record.wallet.address, "5yASLjtNssGXDv6bR9e71WXKxRymDiUzbgkGPqkQNgRn");
  assert.equal(record.sevenDay.usdc, 448638.39);
  assert.equal(record.sevenDay.transfers7d, 3274);
  assert.equal(record.sevenDay.senders, 1059);
  assert.equal(record.boundedRead.usdc, 384685.82);
  assert.equal(record.boundedRead.overBoundPct, 16.6);
  assert.equal(record.comparison.evmThreeChainTotalUsd, 401153.84);
  assert.equal(record.comparison.solanaVsEvmRatio, 1.12);
  assert.equal(record.comparison.sharedSetTotalUsd, 806483.66);
  assert.equal(record.comparison.solanaShareOfSharedSetPct, 55.6);
  assert.equal(record.sharedSet.namedByBothHosts, true);
  assert.equal(record.sharedSet.payoutAddressSharedDisagrees, true);
  assert.deepEqual(record.sharedSet.hostRecords.map((row) => [row.host, row.payoutAddressShared]), [
    ["api.bitrefill.com", false],
    ["next.moonbeam.network", true],
  ]);
});

test("a record that drops the lower-bound label fails", () => {
  const broken = structuredClone(record);
  broken.boundedRead.isLowerBound = false;
  assert.ok(solanaLegProblems(broken).some((problem) => /lower bound/.test(problem)), solanaLegProblems(broken).join("\n"));
});

test("a record that drops one host record or the flag disagreement fails", () => {
  const oneHost = structuredClone(record);
  oneHost.sharedSet.hostRecords = oneHost.sharedSet.hostRecords.slice(0, 1);
  oneHost.sharedSet.namedByBothHosts = false;
  assert.ok(solanaLegProblems(oneHost).some((problem) => /named by both|two host records|two host records/.test(problem)), solanaLegProblems(oneHost).join("\n"));

  const sameFlag = structuredClone(record);
  sameFlag.sharedSet.hostRecords[0].payoutAddressShared = true;
  assert.ok(solanaLegProblems(sameFlag).some((problem) => /disagree/.test(problem)), solanaLegProblems(sameFlag).join("\n"));
});

test("a tampered 7-day figure or share fails", () => {
  const broken = structuredClone(record);
  broken.sevenDay.usdc = 384685.82;
  assert.ok(solanaLegProblems(broken).some((problem) => /sevenDay\.usdc/.test(problem)), solanaLegProblems(broken).join("\n"));
  const share = structuredClone(record);
  share.comparison.solanaShareOfSharedSetPct = 12.3;
  assert.ok(solanaLegProblems(share).some((problem) => /share/.test(problem)), solanaLegProblems(share).join("\n"));
});

test("an EVM-only market claim that omits the Solana shared wallet fails", () => {
  const claim = "EVM-only: Base, Polygon and Arbitrum took $401,153.84 in 7 days, which is the whole shared set.";
  assert.ok(
    marketClaimProblems(claim, "fixture").some((problem) => /EVM-only claim omits the Solana shared wallet/.test(problem)),
    marketClaimProblems(claim, "fixture").join("\n"),
  );
  const withSolana =
    "EVM-only would omit Solana: the Solana shared wallet 5yASLjtN… took $448,638.39, 1.12x the EVM 3-chain total of $401,153.84.";
  assert.deepEqual(marketClaimProblems(withSolana, "fixture"), []);
  const threeChain = "The EVM three-chain total was $401,153.84.";
  assert.ok(marketClaimProblems(threeChain, "fixture").length > 0);
});

test("the surface guard accepts a wired panel and rejects one losing a marker", () => {
  assert.deepEqual(solanaLegSurfaceProblems(validSurface), []);
  for (const [name, broken] of [
    ["panel marker", validSurface.replace("data-solana-shared-leg data-", "data-x-")],
    ["7-day figure", validSurface.replace(/ data-solana-shared-leg-usdc=\{sevenDay\.usdc\}/, "")],
    ["bounded read", validSurface.replace("The bounded read is a lower bound", "read note")],
    ["host record", validSurface.replace(/<li data-solana-shared-leg-host[\s\S]*?<\/li>/, "")],
  ]) {
    assert.ok(solanaLegSurfaceProblems(broken).length > 0, `${name} should fail`);
  }
});
