import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  ADVERTISED_SPONSORS,
  USDC_MINT,
  buildSponsorScan,
  extractUsdcDestinations,
  main,
  sponsorFeeLamports,
  sponsorScanProblems,
  summarizeSponsor,
} from "./sponsor-scan.mjs";

const [BEN, CJ] = ADVERTISED_SPONSORS;
const PAYEE_A = "Bd2xS189uhhnxUeBeVF3JFXrg8zQgrvqZtpqh8hgkCEQ";
const PAYEE_B = "7r4e5dwN8vGmE5Y8b7Rm8Q1uG6Bc2nJk3nH7F4wF9q2X";
const PAYEE_C = "3Wuj6VjJ9z4H8s3h5f6G7j8K9m1N2p3Q4r5S6t7U8v9W";

function usdcTx({ sponsor, payee, fee, blockTime, signature, amount = "1000000" }) {
  return {
    blockTime,
    meta: {
      err: null,
      fee,
      preTokenBalances: [],
      postTokenBalances: [
        {
          accountIndex: 2,
          mint: USDC_MINT,
          owner: payee,
          uiTokenAmount: { amount, decimals: 6 },
        },
      ],
    },
    transaction: {
      signatures: [signature],
      message: { accountKeys: [{ pubkey: sponsor }, { pubkey: payee }, { pubkey: "TokenAcct111" }] },
    },
  };
}

test("summarizeSponsor counts txs, SOL fee and distinct USDC payees per sponsor", () => {
  const signatures = [
    { signature: "sig-a1", blockTime: 1798000000 },
    { signature: "sig-a2", blockTime: 1798000100 },
  ];
  const transactions = [
    usdcTx({ sponsor: BEN.address, payee: PAYEE_A, fee: 5000, blockTime: 1798000000, signature: "sig-a1" }),
    usdcTx({ sponsor: BEN.address, payee: PAYEE_A, fee: 5000, blockTime: 1798000100, signature: "sig-a2" }),
  ];
  const row = summarizeSponsor({
    sponsor: BEN.address,
    label: BEN.label,
    advertisedBy: BEN.hosts,
    source: BEN.source,
    signatures,
    transactions,
  });
  assert.equal(row.observed, true);
  assert.equal(row.status, "observed");
  assert.equal(row.txCount, 2);
  assert.equal(row.feeLamports, 10000);
  assert.equal(row.feeSol, 0.00001);
  assert.equal(row.distinctPayees, 1);
  assert.equal(row.payees.length, 1);
  assert.equal(row.payees[0].address, PAYEE_A);
  assert.equal(row.payees[0].txCount, 2);
  assert.equal(row.window.from, "2026-12-23T04:26:40.000Z");
  assert.equal(row.window.to, "2026-12-23T04:28:20.000Z");
});

test("a sponsor with no signatures is not observed and carries nulls, never 0", () => {
  const row = summarizeSponsor({
    sponsor: CJ.address,
    label: CJ.label,
    sources: CJ.hosts,
    signatures: [],
    transactions: [],
  });
  assert.equal(row.observed, false);
  assert.equal(row.status, "not observed");
  for (const field of ["txCount", "txs", "feeLamports", "feeSol", "distinctPayees"]) {
    assert.equal(row[field], null, `${field} must be null, not 0`);
  }
  assert.deepEqual(row.payees, []);
});

test("only a transaction the sponsor is the fee payer for contributes fee and payees", () => {
  const notPayer = usdcTx({
    sponsor: CJ.address,
    payee: PAYEE_B,
    fee: 9999,
    blockTime: 1798000200,
    signature: "sig-b1",
  });
  assert.equal(sponsorFeeLamports(notPayer, BEN.address), 0);
  assert.equal(extractUsdcDestinations(notPayer).length, 1);
  const row = summarizeSponsor({
    sponsor: BEN.address,
    signatures: [{ signature: "sig-b1", blockTime: 1798000200 }],
    transactions: [notPayer],
  });
  assert.equal(row.txCount, 1);
  assert.equal(row.feePayerTxs, 0);
  assert.equal(row.feeSol, 0);
  assert.equal(row.distinctPayees, 0);
});

test("two sponsors with one USDC payee per tx produce the payee and gas totals", () => {
  const records = [
    {
      sponsor: BEN.address,
      label: BEN.label,
      advertisedBy: BEN.hosts,
      source: BEN.source,
      signatures: [{ signature: "sig-1", blockTime: 1798000000 }],
      transactions: [
        usdcTx({ sponsor: BEN.address, payee: PAYEE_A, fee: 5000, blockTime: 1798000000, signature: "sig-1" }),
      ],
    },
    {
      sponsor: CJ.address,
      label: CJ.label,
      advertisedBy: CJ.hosts,
      source: CJ.source,
      signatures: [{ signature: "sig-2", blockTime: 1798000300 }],
      transactions: [
        usdcTx({ sponsor: CJ.address, payee: PAYEE_B, fee: 6000, blockTime: 1798000300, signature: "sig-2" }),
      ],
    },
  ];
  const scan = buildSponsorScan({
    records,
    scannedAt: "2026-12-25T00:00:00.000Z",
    fixture: true,
  });
  assert.deepEqual(sponsorScanProblems(scan), []);
  assert.equal(scan.window.signatures, 2);
  assert.equal(scan.sponsors.length, 2);
  assert.equal(scan.sponsors[0].distinctPayees, 1);
  assert.equal(scan.sponsors[0].feeSol, 0.000005);
  assert.equal(scan.sponsors[1].distinctPayees, 1);
  assert.equal(scan.sponsors[1].feeSol, 0.000006);
});

test("fixture CLI writes the scan and a missing sponsor reads not observed", async () => {
  const tmpRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "artefacts");
  mkdirSync(tmpRoot, { recursive: true });
  const dir = mkdtempSync(join(tmpRoot, "sponsor-scan-"));
  try {
    const fixture = join(dir, "fixture.json");
    const out = join(dir, "sponsor-scan.json");
    writeFileSync(
      fixture,
      JSON.stringify({
        sponsors: [
          {
            address: BEN.address,
            label: BEN.label,
            signatures: [{ signature: "sig-1", blockTime: 1798000000 }],
            transactions: [
              usdcTx({ sponsor: BEN.address, payee: PAYEE_A, fee: 5000, blockTime: 1798000000, signature: "sig-1" }),
            ],
          },
          {
            address: CJ.address,
            label: CJ.label,
            signatures: [],
            transactions: [],
          },
        ],
      }),
    );
    assert.equal(await main(["--fixture", fixture, "--out", out]), 0);
    const scan = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(scan.sponsors.length, 2);
    assert.equal(scan.sponsors[0].status, "observed");
    assert.equal(scan.sponsors[1].status, "not observed");
    assert.equal(scan.sponsors[1].feeSol, null);
    assert.deepEqual(sponsorScanProblems(scan), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sponsorScanProblems catches an observed sponsor with no window or a zero count for an unobserved sponsor", () => {
  const scan = buildSponsorScan({
    records: [
      {
        sponsor: BEN.address,
        label: BEN.label,
        signatures: [{ signature: "sig-1", blockTime: 1798000000 }],
        transactions: [
          usdcTx({ sponsor: BEN.address, payee: PAYEE_A, fee: 5000, blockTime: 1798000000, signature: "sig-1" }),
        ],
      },
    ],
    scannedAt: "2026-12-25T00:00:00.000Z",
    fixture: true,
  });
  const broken = JSON.parse(JSON.stringify(scan));
  broken.sponsors[0].window.from = null;
  assert.ok(sponsorScanProblems(broken).some((p) => /without a from\/to window/.test(p)));
  const zeroed = JSON.parse(JSON.stringify(scan));
  zeroed.sponsors[0].observed = false;
  zeroed.sponsors[0].status = "not observed";
  zeroed.sponsors[0].payees = [];
  zeroed.sponsors[0].txCount = 0;
  assert.ok(sponsorScanProblems(zeroed).some((p) => /txCount is 0, not null/.test(p)));
});

test("extractUsdcDestinations reads positive balances only and skips failed transactions", () => {
  const tx = usdcTx({ sponsor: BEN.address, payee: PAYEE_C, fee: 5000, blockTime: 1, signature: "s" });
  assert.deepEqual(extractUsdcDestinations(tx), [{ owner: PAYEE_C, atomic: 1000000n }]);
  const failed = JSON.parse(JSON.stringify(tx));
  failed.meta.err = { InstructionError: [0, "Custom"] };
  assert.deepEqual(extractUsdcDestinations(failed), []);
});
