/**
 * #782 — the measured block's own negatives, offline.
 *
 * The two claims this row must not lose:
 *
 *  - **a null stays null.** A chain that was not scanned, refused, or has no committed payout address
 *    carries `transfers: null`, `valueAtomic: null`, `valueUsd: null` and a reason. A zero means the
 *    chain was scanned and had no transfer, which is a different, measurable claim.
 *  - **a per-chain number is derived, not typed.** Every measured cell carries the raw transfer values
 *    it was summed from; a `valueUsd` that does not re-derive from `valuesAtomic` fails the guard.
 *
 * The scanner and the static guard run `measuredProblems` over the committed artefact; this file owns
 * the negative cases and calls no network.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  MEASURED_SCHEMA,
  chainCell,
  coverageOf,
  formatMeasuredCell,
  measuredProblems,
  sellerStatus,
  summarizeChainScan,
} from "./lib/market-chain-split-measured.mjs";

const BASE = "eip155:8453";
const ARB = "eip155:42161";

function block(sellers) {
  return {
    schema: MEASURED_SCHEMA,
    generatedAt: "2026-12-05T02:00:00.000Z",
    capture: { at: "2026-12-05", sha256: "041c1ec16198a169", file: "docs/state/market-snapshots/2026-12-05-041c1ec16198a169.json.gz" },
    requestedWindow: { label: "7 days", seconds: 604_800 },
    window: { label: "24 hours", seconds: 86_400, fromIso: "2026-12-04T02:00:00.000Z", toIso: "2026-12-05T02:00:00.000Z", note: "sized down" },
    sizing: [{ chain: BASE, chainName: "Base", rpc: "https://base-rpc.publicnode.com", blocksRequested: 100, maxRangeBlocks: 10, chosenBlocks: 20, chosenWindowSeconds: 86_400, chunks: 2 }],
    coverage: coverageOf(sellers),
    sellers,
  };
}

test("a transfer count and value are summed from the raw atomic values, not typed", () => {
  const scan = summarizeChainScan(["1000000", "2500000"]);
  assert.equal(scan.transfers24h, 2);
  assert.equal(scan.valueAtomic, "3500000");
  assert.equal(scan.valueUsd, 3.5);

  const cell = chainCell({ chain: BASE, chainName: "Base", address: "0xabc", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", valuesAtomic: ["1000000", "2500000"] });
  assert.equal(cell.status, "measured");
  assert.equal(cell.transfers24h, 2);
  assert.equal(cell.valueUsd, 3.5);
  assert.deepEqual(cell.valuesAtomic, ["1000000", "2500000"]);
});

test("a chain that was not measured stays null with its reason — a zero is a different claim", () => {
  const refused = chainCell({ chain: ARB, chainName: "Arbitrum One", address: null, asset: null, reason: "not measured — RPC refused Arbitrum One" });
  assert.equal(refused.status, "not measured");
  assert.equal(refused.transfers24h, null);
  assert.equal(refused.valueAtomic, null);
  assert.equal(refused.valueUsd, null);
  assert.equal(refused.valuesAtomic, null);
  assert.match(refused.reason, /RPC refused/);
  assert.equal(formatMeasuredCell(refused.valueUsd), "not measured");
});

test("measuredProblems rejects a typed value that does not re-derive from valuesAtomic", () => {
  const sellers = [
    {
      host: "multi.example",
      aliasHosts: ["multi.example"],
      income7dUsd: 10,
      status: "measured",
      perChain: [
        chainCell({ chain: BASE, chainName: "Base", address: "0xabc", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", valuesAtomic: ["1000000"] }),
        chainCell({ chain: ARB, chainName: "Arbitrum One", address: null, asset: null, reason: "not measured — RPC refused Arbitrum One" }),
      ],
    },
  ];
  const good = block(sellers);
  assert.deepEqual(measuredProblems(good), []);

  const typed = structuredClone(good);
  typed.sellers[0].perChain[0].valueUsd = 99;
  assert.ok(measuredProblems(typed).some((problem) => /valueUsd does not re-derive/.test(problem)));

  const zeroedNull = structuredClone(good);
  zeroedNull.sellers[0].perChain[1].transfers24h = 0;
  assert.ok(measuredProblems(zeroedNull).some((problem) => /not measured but carries a number/.test(problem)));

  const reasonless = structuredClone(good);
  reasonless.sellers[0].perChain[1].reason = "";
  assert.ok(measuredProblems(reasonless).some((problem) => /not measured without a reason/.test(problem)));
});

test("coverage counts the sellers and chains that actually re-derive", () => {
  const sellers = [
    {
      host: "one.example",
      aliasHosts: ["one.example"],
      income7dUsd: 10,
      status: sellerStatus([
        chainCell({ chain: BASE, chainName: "Base", address: "0xabc", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", valuesAtomic: ["1000000"] }),
      ]),
      perChain: [chainCell({ chain: BASE, chainName: "Base", address: "0xabc", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", valuesAtomic: ["1000000"] })],
    },
    {
      host: "two.example",
      aliasHosts: ["two.example"],
      income7dUsd: 5,
      status: "not measured",
      perChain: [chainCell({ chain: ARB, chainName: "Arbitrum One", address: null, asset: null, reason: "not measured — no payout address in committed source" })],
    },
  ];
  const coverage = coverageOf(sellers);
  assert.equal(coverage.candidateSellers, 2);
  assert.equal(coverage.measuredSellers, 1);
  assert.equal(coverage.notMeasuredSellers, 1);
  assert.deepEqual(coverage.measuredChains, [BASE]);
});
