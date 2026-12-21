import test from "node:test";
import assert from "node:assert/strict";
import { deriveSharedPayeeSplit, sharedPayeeSplitProblems } from "./lib/shared-payee-split.mjs";

const BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const OWN = "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b";
const SHARED = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";

const fixture = () => ({
  providers: [
    { host: "moon.example", name: "Moon", income7dUsd: "131445.04", transfers7d: 1646, payers7d: 1063, payoutAddressShared: true },
    { host: "own.example", name: "Own", income7dUsd: "10", transfers7d: 2, payers7d: 1, payoutAddressShared: false },
  ],
  sweepRows: [
    {
      host: "moon.example",
      accepts: [
        { network: "eip155:8453", asset: BASE, payTo: OWN },
        { network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", asset: "USDC", payTo: "GQcEn5pLcweo7qaiy3rDdsiUPiygygmFBaixNtNqhQVD" },
      ],
    },
  ],
  reportRows: [
    {
      host: "moon.example",
      payoutAddresses: [
        { address: OWN, network: "eip155:8453" },
        { address: SHARED, network: "eip155:8453" },
        { address: "GQcEn5pLcweo7qaiy3rDdsiUPiygygmFBaixNtNqhQVD", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" },
      ],
    },
  ],
  inflow: {
    window: { fromBlock: 1, toBlock: 2, seconds: 604800, chain: "base" },
    rows: [
      { address: OWN, incomingTransfers: 131, incomingUsdc: 0.204087, distinctPayers: 27 },
      { address: SHARED, incomingTransfers: 1480, incomingUsdc: 127666.000562, distinctPayers: 1027 },
    ],
  },
});

test("splits a shared provider's credited set total from its own challenge payee inflow", () => {
  const artefact = deriveSharedPayeeSplit(fixture());
  assert.equal(artefact.rows.length, 1);
  const row = artefact.rows[0];
  assert.equal(row.host, "moon.example");
  assert.equal(row.payeeSetBasis, "provider-report");
  assert.deepEqual(row.ownBasePayees, [OWN]);
  assert.deepEqual(row.reportOnlyPayees, [SHARED]);
  assert.equal(row.ownBaseInflow.usd, 0.204087);
  assert.equal(row.sharedSetBaseInflow.usd, 127666.000562);
  assert.equal(row.deltaUsd, Math.round((131445.04 - 0.204087) * 1e6) / 1e6);
  assert.equal(row.ownInflowShareOfCredited, 0.000002);
  assert.deepEqual(sharedPayeeSplitProblems(artefact), []);
});

test("a row without a report carries the challenge payee set and never invents a shared set", () => {
  const input = fixture();
  input.reportRows = [];
  const artefact = deriveSharedPayeeSplit(input);
  const row = artefact.rows[0];
  assert.equal(row.reportPayees, null);
  assert.equal(row.payeeSetBasis, "challenge-probe");
  assert.deepEqual(row.payeeSet, [OWN, "GQcEn5pLcweo7qaiy3rDdsiUPiygygmFBaixNtNqhQVD"].sort());
  assert.equal(row.sharedSetBaseInflow, null);
  assert.deepEqual(sharedPayeeSplitProblems(artefact), []);
});

test("the guard refuses a row whose payee set or delta stops re-deriving", () => {
  const artefact = deriveSharedPayeeSplit(fixture());
  artefact.rows[0].deltaUsd = 1;
  assert.ok(sharedPayeeSplitProblems(artefact).some((problem) => problem.includes("deltaUsd")));
  const broken = deriveSharedPayeeSplit(fixture());
  broken.rows[0].payeeSet = [];
  assert.ok(sharedPayeeSplitProblems(broken).some((problem) => problem.includes("payeeSet")));
});
