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
  SWEEP_NON_EVM_12_19,
  assertPayeeArtefact,
  chainOfPayee,
  decodeBase58,
  derivePayeeSummary,
  distinctPayeesOfRows,
  isNonWalletSolanaClass,
  noAddressCauseOf,
  nonPayeeCauseOf,
  normalisePayee,
  payeeCountOf,
  payeeTypeOf,
  payeesOfAccepts,
  solanaAddressClassFromAccount,
  solanaPayeeInactive,
  summarisePayeeTypes,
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

  const retypedRow = structuredClone(committed);
  retypedRow.rows[0].payeeCount += 1;
  assert.throws(() => assertPayeeArtefact(retypedRow), /payeeCount/);
});

/** #1737 / R684: a non-EVM payee carries its chain; a Solana payee carries its address class. */
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_WALLET = "AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKA";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const mintAccount = {
  owner: SPL_TOKEN_PROGRAM,
  executable: false,
  data: { parsed: { type: "mint", info: { decimals: 6 } } },
};
const programAccount = {
  owner: "NativeLoader1111111111111111111111111111111",
  executable: true,
  data: ["c29sYW5hX3N5c3RlbV9wcm9ncmFt", "base64"],
};
const walletAccount = { owner: SYSTEM_PROGRAM, executable: false, data: ["", "base64"] };
const tokenAccount = { owner: SPL_TOKEN_PROGRAM, executable: false, data: { parsed: { type: "account", info: {} } } };
const pdaAccount = { owner: SPL_TOKEN_PROGRAM, executable: false, data: ["", "base64"] };

test("chainOfPayee labels an address by its shape", () => {
  assert.equal(chainOfPayee("0x209693Bc6afc0C5328bA36FaF03C514EF312287C"), "evm");
  assert.equal(chainOfPayee(SYSTEM_PROGRAM), "solana");
  assert.equal(chainOfPayee(USDC_MINT), "solana");
  assert.equal(chainOfPayee(SOL_WALLET), "solana");
  assert.equal(chainOfPayee("GB3T4WJQK2BHQ7LZ2XKNS4LLBK2XNJKWUQJ7DHSK5Q3HSPS4U4Y7K5R5"), "stellar");
  // A 58-char base32-shaped string is Algorand by shape; one with lowercase or 0/1/8/9 digits is not.
  assert.equal(chainOfPayee("5BNIDMJ6YSMZNFXX3EYRPHFZYCV6HWWI2L2CC5A6HXMHHDQERGVFRL3LK4"), "algorand");
  assert.equal(chainOfPayee("5BNIDMJ6YSMZNFXX3EYRPHFZYCV6HWWI2L2CC5A6HXMHHDQERGVFRL3LKz"), "other");
  assert.equal(chainOfPayee("r36sbDCAsaCj44ZUXWY2jjGE1jBpsCoRQ4"), "xrp");
  assert.equal(chainOfPayee("0.0.10911827"), "hedera");
  assert.equal(chainOfPayee("nodetrail.near"), "near");
  assert.equal(chainOfPayee("urn:x402:agentic-commerce:see-quote"), "other");
  assert.equal(chainOfPayee("addr1qx20n6qqgczkdyvv0w7j7fq7dm5qjqwjast458j8z3jdlwwz6l8rwv5"), "other");
  assert.equal(chainOfPayee("nano_31pdfnays5z7gu1tfpjpqdyfzm1ncm8h4q73g5q5w9i1u6x1kx3d3zn"), "other");
  assert.equal(chainOfPayee(""), "other");
});

test("decodeBase58 returns the 32 bytes a Solana address carries and nothing for a bad string", () => {
  assert.equal(decodeBase58(SYSTEM_PROGRAM).length, 32);
  assert.equal(decodeBase58("0OIl"), null); // 0, O, I, l are not in the base58 alphabet
  assert.equal(decodeBase58("0x209693Bc6afc0C5328bA36FaF03C514EF312287C"), null);
});

test("solanaAddressClassFromAccount classifies wallet, no-account, mint, program, token-account and pda", () => {
  assert.equal(solanaAddressClassFromAccount(walletAccount), "wallet");
  assert.equal(solanaAddressClassFromAccount(null), "no-account");
  assert.equal(solanaAddressClassFromAccount(mintAccount), "mint");
  assert.equal(solanaAddressClassFromAccount(programAccount), "program");
  assert.equal(solanaAddressClassFromAccount(tokenAccount), "token-account");
  assert.equal(solanaAddressClassFromAccount(pdaAccount), "pda");
});

test("a mint or a program payee is flagged non_wallet; a wallet is not", () => {
  for (const account of [mintAccount, programAccount, tokenAccount, pdaAccount]) {
    const type = payeeTypeOf(USDC_MINT, account);
    assert.equal(type.chain, "solana");
    assert.equal(type.nonWallet, true);
    assert.equal(type.non_wallet, true);
    assert.equal(isNonWalletSolanaClass(type.addressClass), true);
  }
  for (const address of [USDC_MINT, SYSTEM_PROGRAM, SPL_TOKEN_PROGRAM]) {
    // The USDC mint and the System/SPL programs are the canonical non-wallet payees (R684).
    const classed = { [USDC_MINT]: mintAccount, [SYSTEM_PROGRAM]: programAccount, [SPL_TOKEN_PROGRAM]: programAccount }[address];
    assert.equal(payeeTypeOf(address, classed).nonWallet, true);
  }
  const wallet = payeeTypeOf(SOL_WALLET, walletAccount);
  assert.equal(wallet.addressClass, "wallet");
  assert.equal(wallet.nonWallet, false);
  assert.equal(wallet.non_wallet, false);
  // A non-Solana chain carries no address class.
  const other = payeeTypeOf("0.0.10911827", null);
  assert.deepEqual(other, { address: "0.0.10911827", chain: "hedera" });
});

test("a no-account Solana payee with signature history is not reported inactive", () => {
  const withHistory = { chain: "solana", addressClass: "no-account", hasSignatureHistory: true, inactive: false };
  assert.equal(solanaPayeeInactive(withHistory), false);
  assert.equal(solanaPayeeInactive({ chain: "solana", addressClass: "no-account", hasSignatureHistory: false }), true);
  assert.equal(solanaPayeeInactive({ chain: "solana", addressClass: "no-account", hasSignatureHistory: null }), false);
  assert.equal(solanaPayeeInactive({ chain: "solana", addressClass: "wallet", hasSignatureHistory: true }), false);
  assert.equal(solanaPayeeInactive({ chain: "solana", addressClass: "mint" }), false);
});

test("summarisePayeeTypes reports the per-chain and per-class breakdown", () => {
  const types = [
    { address: SYSTEM_PROGRAM, chain: "solana", addressClass: "program", nonWallet: true },
    { address: USDC_MINT, chain: "solana", addressClass: "mint", nonWallet: true },
    { address: SOL_WALLET, chain: "solana", addressClass: "wallet", nonWallet: false },
    { address: "AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKB", chain: "solana", addressClass: "no-account", nonWallet: false, hasSignatureHistory: true, inactive: false },
    { address: "nodetrail.near", chain: "near" },
    { address: "0.0.10911827", chain: "hedera" },
  ];
  const summary = summarisePayeeTypes(types);
  assert.equal(summary.total, 6);
  assert.equal(summary.solana.total, 4);
  assert.equal(summary.solana.byClass.program, 1);
  assert.equal(summary.solana.byClass.mint, 1);
  assert.equal(summary.solana.byClass.wallet, 1);
  assert.equal(summary.solana.byClass["no-account"], 1);
  assert.equal(summary.solana.nonWallet, 2);
  assert.equal(summary.solana.noAccountWithSignatureHistory, 1);
  assert.deepEqual(summary.byChain, { solana: 4, near: 1, hedera: 1 });
});

test("the recorded 12-19 breakdown sums to 610: 536 Solana (282 wallet, 254 no-account, 0 non-wallet) and 74 other-chain payees", () => {
  const recorded = SWEEP_NON_EVM_12_19;
  assert.equal(recorded.distinctNonEvm, 610);
  assert.equal(recorded.solana.valid32Byte, 536);
  assert.equal(recorded.solana.wallet + recorded.solana.noAccount + recorded.solana.nonWallet, recorded.solana.valid32Byte);
  assert.equal(recorded.solana.wallet, 282);
  assert.equal(recorded.solana.noAccount, 254);
  assert.equal(recorded.solana.nonWallet, 0);
  const otherTotal = Object.values(recorded.otherChains).reduce((sum, value) => sum + value, 0);
  assert.equal(otherTotal, 74);
  assert.equal(recorded.solana.valid32Byte + otherTotal, recorded.distinctNonEvm);
  assert.equal(recorded.otherChains.stellar, 11);
  assert.equal(recorded.otherChains.algorand, 21);
  assert.equal(recorded.otherChains.xrp, 25);
  assert.equal(recorded.otherChains.hedera, 3);
  assert.equal(recorded.otherChains.near, 2);
});

test("the 2026-12-19 host sweep's non-EVM payees re-derive the recorded chain breakdown by shape", () => {
  const hostSweep = JSON.parse(readFileSync(new URL("../docs/state/host-sweep-2026-12-19.json", import.meta.url), "utf8"));
  const addresses = new Set();
  for (const row of hostSweep.rows) {
    for (const accept of row.accepts ?? []) {
      if (typeof accept?.payTo === "string" && !accept.payTo.startsWith("0x")) addresses.add(accept.payTo);
    }
  }
  const byChain = {};
  for (const address of addresses) {
    const chain = chainOfPayee(address);
    byChain[chain] = (byChain[chain] ?? 0) + 1;
  }
  assert.equal(addresses.size, 610);
  assert.equal(byChain.solana, 536);
  assert.equal(byChain.stellar, 11);
  assert.equal(byChain.algorand, 21);
  assert.equal(byChain.xrp, 25);
  assert.equal(byChain.hedera, 3);
  assert.equal(byChain.near, 2);
  assert.equal(byChain.other, 12);
  assert.equal(byChain.solana + byChain.stellar + byChain.algorand + byChain.xrp + byChain.hedera + byChain.near + byChain.other, 610);
});

test("the committed sweep's payeeTypes cover every non-EVM payee and re-derive its summary", () => {
  const committed = JSON.parse(readFileSync(new URL("../apps/console/src/lib/payee-sweep.generated.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(committed.payeeTypes), "the sweep must carry payeeTypes (#1737)");
  const nonEvm = distinctPayeesOfRows(committed.rows).filter((address) => chainOfPayee(address) !== "evm");
  assert.deepEqual(committed.payeeTypes.map((entry) => entry.address), nonEvm);
  for (const entry of committed.payeeTypes) {
    assert.equal(entry.chain, chainOfPayee(entry.rawAddress ?? entry.address));
    if (entry.chain === "solana") {
      assert.ok(["wallet", "no-account", "mint", "program", "token-account", "pda"].includes(entry.addressClass));
      assert.equal(entry.nonWallet, isNonWalletSolanaClass(entry.addressClass));
      assert.equal(entry.non_wallet, isNonWalletSolanaClass(entry.addressClass));
      if (entry.addressClass === "no-account" && entry.hasSignatureHistory === true) assert.notEqual(entry.inactive, true);
    } else {
      assert.equal("addressClass" in entry, false);
    }
  }
  assert.deepEqual(committed.summary.payeeTypes, summarisePayeeTypes(committed.payeeTypes));
  assert.deepEqual(committed.summary.nonEvmAddressTypes12_19, SWEEP_NON_EVM_12_19);

  const mislabelled = structuredClone(committed);
  const solana = mislabelled.payeeTypes.find((entry) => entry.chain === "solana");
  solana.chain = "stellar";
  assert.throws(() => assertPayeeArtefact(mislabelled), /labelled stellar/);

  const missing = structuredClone(committed);
  missing.payeeTypes = missing.payeeTypes.slice(1);
  assert.throws(() => assertPayeeArtefact(missing), /payeeTypes covers/);

  const wrongFlag = structuredClone(committed);
  const mint = wrongFlag.payeeTypes.find((entry) => entry.addressClass === "mint");
  if (mint) {
    mint.non_wallet = false;
    mint.nonWallet = false;
    assert.throws(() => assertPayeeArtefact(wrongFlag), /non_wallet flag does not match/);
  }

  const inactiveWithHistory = structuredClone(committed);
  const noAccount = inactiveWithHistory.payeeTypes.find((entry) => entry.addressClass === "no-account");
  noAccount.hasSignatureHistory = true;
  noAccount.inactive = true;
  noAccount.non_wallet = false;
  noAccount.nonWallet = false;
  // Only the no-account payee is touched, and the summary does not match — either refusal names the rule.
  assert.throws(() => assertPayeeArtefact(inactiveWithHistory), /signature history|does not re-derive/);
});
