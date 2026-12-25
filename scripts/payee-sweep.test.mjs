/**
 * #803/R144 — distinct payees is the seller count, and the no-address line is not a seller.
 *
 * R144 found that the snapshot only ever carried a `payoutAddressShared` boolean, so every "sellers"
 * figure was a host count. These fixtures pin the rules the sweep and the page now depend on:
 *
 *   - a payee is a non-empty, non-zero address; the zero address is `no address`, not a seller (R146);
 *   - a host with no readable `payTo` lands in the `no address` count and is never added to payees;
 *   - `hostsWithPayTo + noAddress` closes to `hostsSwept`, so no host can be counted twice or vanish;
 *   - a partial sweep is refused unless `populated.sampled` and a written reason are both present.
 *   - #943: the per-row `payeeCount`, the raw-string count and the case-only duplicate count all
 *     re-derive from the rows, so a published payee total cannot stop being derived.
 *   - #1749 / R694: a 402 row with `accepts: []` and a top-level `payTo` is a payee. The old
 *     accepts-only helper misses it; the union summary counts it and reports it in `payToOnly`.
 *
 * Offline: no socket, fixtures and the committed artefact only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  PAYEE_CHAINS,
  ZERO_ADDRESS,
  assertPayeeArtefact,
  chainOfPayee,
  decodeBase58,
  derivePayeeSummary,
  isUnsupportedPayeeChain,
  noAddressCauseOf,
  nonPayeeCauseOf,
  normalisePayee,
  payeeCountOf,
  payeesOfAccepts,
  rowPayees,
} from "./lib/payee-sweep.mjs";
import { chainOfPayee as sharedChainOfPayee } from "./lib/payee-chains.mjs";

const baseRow = (overrides) => ({
  host: "a.example",
  url: "https://a.example/v1/thing",
  status: 402,
  outcome: "ok",
  challengeClass: "readable",
  x402Version: 2,
  payees: [],
  payTo: null,
  payToAll: [],
  noAddressCause: null,
  accepts: [],
  ...overrides,
});

/** A fixture row carries the derived column, exactly as the generator writes it. */
const row = (overrides = {}) => {
  const merged = baseRow(overrides);
  return { ...merged, payeeCount: overrides.payeeCount ?? payeeCountOf(merged) };
};

test("a payee is an address: normalised, never a boolean, never the zero address", () => {
  assert.equal(normalisePayee("0xAbC0000000000000000000000000000000000001"), "0xabc0000000000000000000000000000000000001");
  assert.equal(normalisePayee("   "), null);
  assert.equal(normalisePayee(null), null);
  assert.equal(normalisePayee("0x0000000000000000000000000000000000000000"), null);
  assert.match("0x0000000000000000000000000000000000000000", ZERO_ADDRESS);
  assert.equal(normalisePayee("0x0000000000000000000000000000000000000001"), "0x0000000000000000000000000000000000000001");
});

test("the zero address is zero on both chains: EVM 0x000…0000 and Solana 111…111", () => {
  const solanaZero = "11111111111111111111111111111111";
  assert.match(solanaZero, ZERO_ADDRESS, "the Solana all-ones address is the zero address");
  assert.match("0x0000000000000000000000000000000000000000", ZERO_ADDRESS);
  assert.equal(normalisePayee(solanaZero), null, "the Solana zero address is never a payee");
  assert.equal(normalisePayee(`  ${solanaZero}  `), null, "trimmed before the test");
  assert.equal(normalisePayee("11111111111111111111111111111112"), "11111111111111111111111111111112", "one character different is a real address");
  assert.deepEqual(payeesOfAccepts([{ payTo: solanaZero }, { payTo: "11111111111111111111111111111112" }]), [
    "11111111111111111111111111111112",
  ]);
});

test("a known Solana program or mint ID is a program_or_mint, not a seller", () => {
  const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const usdcMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  for (const id of [tokenProgram, usdcMint, "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"]) {
    assert.equal(normalisePayee(id), null, `${id} is not a payee`);
    assert.equal(nonPayeeCauseOf(id), "program_or_mint", `${id} is named as a program/mint`);
    assert.equal(nonPayeeCauseOf(id.toLowerCase()), "program_or_mint", "the lower-case form classifies the same");
  }
  // The all-ones address is both the system program and the zero address; one string, one cause.
  assert.equal(nonPayeeCauseOf("11111111111111111111111111111111"), "zero_address");
  // A real Solana wallet is untouched.
  assert.equal(nonPayeeCauseOf("11111111111111111111111111111112"), null);
  assert.equal(nonPayeeCauseOf("0xabc0000000000000000000000000000000000001"), null);

  const rows = [
    row({ host: "program.example", payees: [], payToAll: [tokenProgram], noAddressCause: "program_or_mint", challengeClass: "readable" }),
    row({ host: "mint.example", payees: [], payToAll: [usdcMint], noAddressCause: "program_or_mint", challengeClass: "readable" }),
    row({ host: "wallet.example", payees: ["11111111111111111111111111111112"] }),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.hostsSwept, 3);
  assert.equal(summary.hostsWithPayTo, 1);
  assert.equal(summary.noAddress, 2);
  assert.equal(summary.distinctPayees, 1, "a program and a mint must not become sellers");
  assert.equal(summary.noAddressCause.program_or_mint, 2);
  assert.equal(summary.programOrMintStrings, 2);
  assert.equal(summary.rawCloses, true);

  // The cause is derived from the row, not only read from its stored column.
  assert.equal(noAddressCauseOf({ payToAll: [tokenProgram], challengeClass: "readable" }), "program_or_mint");
  assert.equal(noAddressCauseOf({ payToAll: ["0x0000000000000000000000000000000000000000"], challengeClass: "readable" }), "zero_address");
});

test("a fixture row whose only payee is 111…111 is a no-address zero_address row with zero payees", () => {
  const fixture = row({
    host: "solana-zero.example",
    status: 402,
    challengeClass: "readable",
    payees: [],
    payToAll: ["11111111111111111111111111111111"],
    noAddressCause: null,
    accepts: [{ payTo: "11111111111111111111111111111111" }],
  });
  assert.equal(fixture.payeeCount, 0);
  assert.equal(noAddressCauseOf(fixture), "zero_address");
  const summary = derivePayeeSummary([fixture]);
  assert.equal(summary.distinctPayees, 0);
  assert.equal(summary.hostsWithPayTo, 0);
  assert.equal(summary.noAddress, 1);
  assert.equal(summary.noAddressCause.zero_address, 1);
  assert.equal(summary.zeroAddressStrings, 1);
  assert.equal(summary.programOrMintStrings, 0);
  assert.equal(summary.closes, true);
});

test("two hosts on one address are one payee; one host on two addresses is two", () => {
  const rows = [
    row({ host: "one.halowerk.com", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "two.halowerk.com", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "multi.example", payees: ["0xabc0000000000000000000000000000000000002", "0xabc0000000000000000000000000000000000003"] }),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.hostsSwept, 3);
  assert.equal(summary.hostsWithPayTo, 3);
  assert.equal(summary.distinctPayees, 3, "two addresses on one host are two payees, not one host");
  assert.equal(summary.noAddress, 0);
  assert.equal(summary.closes, true);
  assert.deepEqual(summary.largestPayee, { address: "0xabc0000000000000000000000000000000000001", hosts: 2 });
});

test("a host with no readable payTo is in the no-address line and never in the payee count", () => {
  const rows = [
    row({ host: "answered.example", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "unreachable.example", status: null, outcome: "timeout", challengeClass: "unreachable", payToAll: [] }),
    row({ host: "zero.example", status: 402, payees: [], payToAll: ["0x0000000000000000000000000000000000000000"], noAddressCause: "zero_address" }),
    row({ host: "nopayee.example", status: 402, challengeClass: "readable", payees: [], payToAll: [], noAddressCause: "missing_payee" }),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.hostsSwept, 4);
  assert.equal(summary.distinctPayees, 1, "three hosts without an address must not become sellers");
  assert.equal(summary.hostsWithPayTo, 1);
  assert.equal(summary.noAddress, 3);
  assert.equal(summary.hostsWithPayTo + summary.noAddress, summary.hostsSwept);
  assert.equal(summary.noAddressCause.no_answer, 1);
  assert.equal(summary.noAddressCause.zero_address, 1);
  assert.equal(summary.noAddressCause.missing_payee, 1);

  // The zero address survives in `payToAll` (it is what the seller wrote) but never in the payee list.
  assert.deepEqual(payeesOfAccepts([{ payTo: "0x0000000000000000000000000000000000000000" }]), []);
  assert.equal(normalisePayee("0x0000000000000000000000000000000000000000"), null);
  assert.equal(noAddressCauseOf({ challengeClass: "unreachable" }), "no_answer");
});

test("#1749 a 402 row with accepts: [] and a top-level payTo is a payee; the accepts-only helper misses it", () => {
  /**
   * The exact row shape R694 found in the 12-19 sweep: a 402 answer whose `accepts` is empty but
   * whose challenge still publishes the payee at the top level. The old helper reads `accepts` only
   * and returns nothing; the union must include it in the payee set and in `distinctPayees`.
   */
  const payee = "0x1111111111111111111111111111111111111111";
  const fixture = row({
    host: "payto-only.example",
    status: 402,
    challengeClass: "parse_failure",
    accepts: [],
    payTo: payee,
    payees: [],
    payToAll: [payee],
  });

  assert.deepEqual(payeesOfAccepts(fixture.accepts), [], "the old accepts-only helper must miss the top-level payee");
  assert.deepEqual(rowPayees(fixture), [payee], "the union helper must include the top-level payTo");
  assert.equal(payeeCountOf(fixture), 1, "the row's payeeCount must include a top-level payTo");

  const summary = derivePayeeSummary([fixture]);
  assert.equal(summary.hostsSwept, 1);
  assert.equal(summary.hostsWithPayTo, 1, "a top-level-payTo host is a payee host, not a no-address host");
  assert.equal(summary.distinctPayees, 1, "the top-level payTo is included in distinctPayees");
  assert.equal(summary.noAddress, 0);
  assert.equal(summary.payToOnly, 1, "the union addition is reported beside distinctPayees");
  assert.equal(summary.payToOnlyEvm, 1);
  assert.equal(summary.payToOnlyNonEvm, 0);
  assert.deepEqual(summary.payees.map((entry) => entry.address), [payee]);
  assert.equal(summary.distinctPayeeStrings, 1);
  assert.equal(summary.caseOnlyDuplicates, 0);
  assert.equal(summary.zeroAddressStrings, 0);
  assert.equal(summary.rawCloses, true);
});

test("#1749 payToOnly counts only the union addition, and a payee in accepts anywhere is not double-counted", () => {
  const shared = "0x2222222222222222222222222222222222222222";
  const only = "0x3333333333333333333333333333333333333333";
  const rows = [
    /** The same address is in accepts here, so its top-level appearance elsewhere adds nothing. */
    row({ host: "shared.example", accepts: [{ payTo: shared, amount: "1", amountField: "amount" }], payTo: shared }),
    row({ host: "only.example", status: 402, accepts: [], payTo: only }),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.distinctPayees, 2);
  assert.equal(summary.evmPayees, 2);
  assert.equal(summary.payToOnly, 1, "only the address absent from every accepts[] is a union addition");
  assert.equal(summary.payToOnlyEvm, 1);
  assert.equal(summary.payToOnlyNonEvm, 0);
  assert.deepEqual(rowPayees(rows[0]), [shared]);
});

test("#1749 payToOnly re-derives from a probe row's stored acceptsPayees", () => {
  const accepted = "0x4444444444444444444444444444444444444444";
  const top = "0x5555555555555555555555555555555555555555";
  const fixture = row({
    host: "probe-row.example",
    status: 402,
    accepts: [],
    payees: [accepted, top],
    acceptsPayees: [accepted],
    payTo: top,
  });
  const summary = derivePayeeSummary([fixture]);
  assert.equal(summary.distinctPayees, 2, "both the accepted and the top-level payee count");
  assert.equal(summary.payToOnly, 1, "only the payee absent from accepts[] is a union addition");
  assert.equal(summary.payToOnlyEvm, 1);
  assert.equal(summary.rawCloses, true);
});

test("#1749 non-EVM payees keep their published case while EVM-40 case is normalised", () => {
  const solana = "razjTyzT6gBVH86iduU8HuEiZ2YUorNQj8";
  assert.equal(normalisePayee(solana), solana);
  assert.equal(normalisePayee(solana.toLowerCase()), solana.toLowerCase(), "non-EVM case is identity, not presentation");
  assert.equal(normalisePayee("0xAbC0000000000000000000000000000000000001"), "0xabc0000000000000000000000000000000000001");
  const summary = derivePayeeSummary([
    row({ host: "solana.example", status: 402, accepts: [], payTo: solana }),
  ]);
  assert.equal(summary.distinctPayees, 1);
  assert.equal(summary.evmPayees, 0);
  assert.equal(summary.nonEvmPayees, 1);
  assert.equal(summary.payToOnlyNonEvm, 1);
});

test("an artefact that merges a no-address host into the payee count is refused", () => {
  const rows = [
    row({ host: "answered.example", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "unreachable.example", status: null, challengeClass: "unreachable", noAddressCause: "no_answer" }),
  ];
  const good = {
    rows,
    population: { withListedPath: 2, swept: 2, sampled: false },
    complete: true,
    summary: derivePayeeSummary(rows),
  };
  assert.equal(assertPayeeArtefact(good).distinctPayees, 1);

  const merged = structuredClone(good);
  merged.summary.distinctPayees = 2;
  assert.throws(() => assertPayeeArtefact(merged), /a host is not a seller/);

  const noAddressMerged = structuredClone(good);
  noAddressMerged.summary.noAddress = 0;
  assert.throws(() => assertPayeeArtefact(noAddressMerged), /no-address hosts published/);

  const noSample = structuredClone(good);
  noSample.summary.hostsSwept = 1;
  assert.throws(() => assertPayeeArtefact(noSample), /sample size must re-derive/);

  // A partial sweep is allowed only when it says so and writes the reason.
  const partial = {
    rows,
    population: { withListedPath: 10, swept: 2, sampled: true },
    complete: false,
    summary: derivePayeeSummary(rows),
  };
  assert.throws(() => assertPayeeArtefact({ ...partial, reason: "" }), /partial sweep must be labelled/);
  assert.doesNotThrow(() => assertPayeeArtefact({ ...partial, reason: "stated sample: 2 of 10 hosts swept" }));
});

test("the distinct-payee count is case-normalised, and the raw-string gap is measured", () => {
  const lower = "0xabc0000000000000000000000000000000000001";
  const checksum = "0xAbC0000000000000000000000000000000000001";
  const rows = [
    row({ host: "one.example", payees: [lower], payToAll: [checksum, lower] }),
    row({ host: "two.example", payees: ["0xabc0000000000000000000000000000000000002"], payToAll: ["0xabc0000000000000000000000000000000000002"] }),
    row({ host: "zero.example", payees: [], payToAll: ["0x0000000000000000000000000000000000000000"], noAddressCause: "zero_address", challengeClass: "readable" }),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.distinctPayees, 2, "the checksum casing is one address, not a second payee");
  assert.equal(summary.distinctPayeeStrings, 4, "checksum + lower + second address + zero address");
  assert.equal(summary.caseOnlyDuplicates, 1);
  assert.equal(summary.zeroAddressStrings, 1);
  assert.equal(summary.rawCloses, true);
  assert.equal(summary.distinctPayees + summary.caseOnlyDuplicates + summary.zeroAddressStrings, summary.distinctPayeeStrings);
  assert.equal(rows[0].payeeCount, 1);
  assert.equal(rows[2].payeeCount, 0);

  const artefact = {
    rows,
    population: { withListedPath: 3, swept: 3, sampled: false },
    complete: true,
    summary,
  };
  assert.equal(assertPayeeArtefact(artefact).distinctPayees, 2);

  for (const mutate of [
    (summary) => (summary.distinctPayeeStrings += 1),
    (summary) => (summary.caseOnlyDuplicates += 1),
    (summary) => (summary.zeroAddressStrings += 1),
  ]) {
    const tampered = structuredClone(artefact);
    mutate(tampered.summary);
    assert.throws(() => assertPayeeArtefact(tampered), /re-derived from the rows/);
  }

  const tamperedRow = structuredClone(artefact);
  tamperedRow.rows[0].payeeCount = 2;
  assert.throws(() => assertPayeeArtefact(tamperedRow), /payeeCount 2, 1 re-derived from the row/);
});

test("the committed sweep's published payee count is derived from its own rows", () => {
  const committed = JSON.parse(readFileSync(new URL("../apps/console/src/lib/payee-sweep.generated.json", import.meta.url), "utf8"));
  const derived = assertPayeeArtefact(committed);
  assert.equal(committed.summary.distinctPayees, derived.distinctPayees);
  assert.equal(committed.summary.distinctPayeeStrings, derived.distinctPayeeStrings);
  assert.equal(committed.summary.caseOnlyDuplicates, derived.caseOnlyDuplicates);
  assert.equal(committed.summary.zeroAddressStrings, derived.zeroAddressStrings);
  assert.ok(committed.rows.every((candidate) => candidate.payeeCount === payeeCountOf(candidate)));
  /** #1357: the no-answer count is dated and carries its re-probe answer rate, never bare `unreachable`. */
  assert.equal(Object.hasOwn(committed.summary.noAddressCause, "unreachable"), false);
  assert.match(String(committed.summary.noAnswerOn), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(committed.summary.noAnswerOn, committed.reprobe.on);
  assert.ok(committed.reprobe.rowsProbed > 0);
  assert.equal(committed.reprobe.answered + committed.reprobe.noAnswer, committed.reprobe.rowsProbed);
  assert.equal(committed.reprobe.answerRate, committed.reprobe.answered / committed.reprobe.rowsProbed);

  const retyped = structuredClone(committed);
  retyped.summary.distinctPayees += 1;
  assert.throws(() => assertPayeeArtefact(retyped), /published payees/);

  const retypedPayToOnly = structuredClone(committed);
  retypedPayToOnly.summary.payToOnly += 1;
  assert.throws(() => assertPayeeArtefact(retypedPayToOnly), /payToOnly published/);

  const retypedRow = structuredClone(committed);
  retypedRow.rows[0].payeeCount += 1;
  assert.throws(() => assertPayeeArtefact(retypedRow), /payeeCount/);
});

/**
 * #1739: the sweep and `GET /wallets/:address` share one shape classifier. Every sample below is a
 * real census payee from the 12-19 sweep (raw, case-preserved), so the sweep labels the same chains
 * the route answers `unsupported_chain` for. BSV is base58 too, and must not be read as Solana.
 */
test("the sweep's chain classifier is the shared /wallets classifier (#1739)", () => {
  assert.equal(chainOfPayee, sharedChainOfPayee);

  const cases = [
    ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C", "evm"],
    ["13TR2nE8wUB5QEV5p4fdpa5UNatwyATfzoKJeZ3FSyM6", "solana"],
    ["GAROVY3KM7MSM44NXTWXQPHBGJAVX3JXT3Q3M43NGMJNSS2DPAYWMOIV", "stellar"],
    ["C7IIHG7SPLPZ5H7ZT6HW3UV2OQMQQE6Y2HBNGZXSLRJULE42BEE2OY2XIE", "algorand"],
    ["rDxNZCDfLxUzeMWGGwsY3sjQT8eoZCf8UJ", "xrp"],
    ["raTbdVWE3VHZFod848Y5DWh9fJh3LHq6b", "xrp"],
    ["0.0.10911827", "hedera"],
    ["nodetrail.near", "near"],
    ["addr1qx20n6qqgczkdyvv0w7j7fq7dm5qjqwjast458j8z3jdlwwz6l8rwv5q9fjyu8hzu2xvfdmgw4se9g6w654t3rzuwdwss852z6", "cardano"],
    ["3h5FxEBUs4x14GbB7MJDyQ1An12Lr7d74EkqAGsnUmpkh2vcaG", "concordium"],
    ["03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80", "lightning"],
    ["c5r7d-3yu7p-te3eh-zbs7b-degry-ah6n6-s7fb2-zdz6b-sulml-nmpwq-6ae", "icp"],
    ["SP23XKWSEQ9D4CVPT0H39N2TYVEE5AJECPKW6CZ3C", "stacks"],
    ["erd1wz6yvu3yqe7fsvw6mryuq5zx8k52ql2yk4j3v75e36dyylkm4r8qpzhx2y", "multiversx"],
    ["nano_31pdfnays5z7gu1tfpjpqdyfzm1ncm8h4q73g5q5w9i1u6x1kx3d3znf5rdy", "nano"],
    ["1N9HGAJiSs22uFLkcvbwVhARec6r8DZSt2", "bsv"],
    ["u12aqzh5mc270u33zhz6xjah4cl4zmc6g2rfzxxv8ywaxzxt50j975v38x3dsakw7e7wfkg657s2p8rv6ne4p6njlw68tlwws2aunumuc5", "zcash"],
    ["k:bad65546c7a8217b3506f7e2a1fc60e557b4a1e1a1c3c13b2fcd2e4519d9ef70", "kadena"],
    ["urn:x402:agentic-commerce:see-quote", "aws"],
    ["0x06c179fef0e4e4f779613d8b6372361cc71b5bba7a8bd931b9069d4d2dcfa35d", "other"],
    ["not-an-address", "other"],
    ["", "other"],
  ];
  for (const [address, chain] of cases) {
    assert.equal(chainOfPayee(address), chain, `${address} should label ${chain}`);
    assert.ok(PAYEE_CHAINS.includes(chain), `${chain} is in the published vocabulary`);
  }

  assert.equal(decodeBase58("1N9HGAJiSs22uFLkcvbwVhARec6r8DZSt2")?.length, 25);
  assert.equal(decodeBase58("13TR2nE8wUB5QEV5p4fdpa5UNatwyATfzoKJeZ3FSyM6")?.length, 32);
  assert.equal(decodeBase58("not base58"), null);

  for (const chain of ["xrp", "algorand", "hedera", "near", "cardano", "concordium", "lightning", "icp", "stacks", "multiversx", "nano", "bsv", "zcash", "kadena", "aws"]) {
    assert.equal(isUnsupportedPayeeChain(chain), true, `${chain} is unsupported by the collectors`);
  }
  for (const chain of ["evm", "solana", "stellar", "other"]) {
    assert.equal(isUnsupportedPayeeChain(chain), false, `${chain} is not an unsupported-chain document`);
  }
});
