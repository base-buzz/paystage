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
 *
 * Offline: no socket, fixtures and the committed artefact only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ZERO_ADDRESS,
  assertPayeeArtefact,
  derivePayeeSummary,
  noAddressCauseOf,
  nonPayeeCauseOf,
  SELLER_CLUSTER_RULE,
  normalisePayee,
  payeeCountOf,
  payeesOfAccepts,
} from "./lib/payee-sweep.mjs";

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

test("an artefact that merges a no-address host into the payee count is refused", () => {
  const rows = [
    row({ host: "answered.example", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "unreachable.example", status: null, challengeClass: "unreachable", noAddressCause: "no_answer" }),
  ];
  const good = {
    rows,
    population: { withListedPath: 2, swept: 2, sampled: false },
    complete: true,
    sellerClusterRule: SELLER_CLUSTER_RULE,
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
    sellerClusterRule: SELLER_CLUSTER_RULE,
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
    sellerClusterRule: SELLER_CLUSTER_RULE,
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

test("#1786 a two-payee host (EVM+Solana) is one seller, and a payee on 132 hosts is one seller", () => {
  const evm = "0xb531320000000000000000000000000000000001";
  const solana = "DUPiupX000000000000000000000000000000000002";
  const fleet = "0xceb6cf000000000000000000000000000000000003";
  const rows = [
    row({ host: "operator.example", payees: [evm, solana] }),
    ...Array.from({ length: 132 }, (_, index) => row({ host: `fleet-${index}.example`, payees: [fleet] })),
  ];
  const summary = derivePayeeSummary(rows);
  assert.equal(summary.hostsSwept, 133);
  assert.equal(summary.distinctPayees, 3, "three addresses are three distinct payees");
  assert.equal(summary.sellers, 2, "the EVM+Solana host is one operator and the 132-host payee is one seller");
  assert.deepEqual(summary.largestPayee, { address: fleet, hosts: 132 });
  assert.equal(summary.closes, true);

  // Co-occurrence is transitive: A shares a host with B, B shares another host with C → one seller.
  const transitive = derivePayeeSummary([
    row({ host: "one.example", payees: ["0xaaa0000000000000000000000000000000000001", "0xbbb0000000000000000000000000000000000002"] }),
    row({ host: "two.example", payees: ["0xbbb0000000000000000000000000000000000002", "0xccc0000000000000000000000000000000000003"] }),
  ]);
  assert.equal(transitive.distinctPayees, 3);
  assert.equal(transitive.sellers, 1);

  // An artefact that retypes the seller count, or drops the cluster rule, is refused.
  const artefact = {
    rows,
    population: { withListedPath: rows.length, swept: rows.length, sampled: false },
    complete: true,
    sellerClusterRule: SELLER_CLUSTER_RULE,
    summary,
  };
  assert.equal(assertPayeeArtefact(artefact).sellers, 2);
  const wrongSellers = structuredClone(artefact);
  wrongSellers.summary.sellers = 3;
  assert.throws(() => assertPayeeArtefact(wrongSellers), /published sellers/);
  const noRule = structuredClone(artefact);
  delete noRule.sellerClusterRule;
  assert.throws(() => assertPayeeArtefact(noRule), /seller cluster rule/);
});

test("the committed sweep's published payee count is derived from its own rows", () => {
  const committed = JSON.parse(readFileSync(new URL("../apps/console/src/lib/payee-sweep.generated.json", import.meta.url), "utf8"));
  const derived = assertPayeeArtefact(committed);
  assert.equal(committed.summary.distinctPayees, derived.distinctPayees);
  assert.equal(committed.summary.sellers, derived.sellers);
  assert.equal(committed.summary.sellers, 2374);
  assert.equal(committed.summary.distinctPayees, 2936);
  assert.equal(committed.sellerClusterRule, SELLER_CLUSTER_RULE);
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

  const retypedRow = structuredClone(committed);
  retypedRow.rows[0].payeeCount += 1;
  assert.throws(() => assertPayeeArtefact(retypedRow), /payeeCount/);
});
