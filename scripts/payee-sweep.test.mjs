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
  ACCEPT_PAYABILITY_12_19,
  ZERO_ADDRESS,
  assertPayeeArtefact,
  classifyAcceptPayability,
  derivePayeeSummary,
  noAddressCauseOf,
  nonPayeeCauseOf,
  normalisePayee,
  payeeCountOf,
  payeesOfAccepts,
  payToAddressShape,
  payToKind,
  rowPayees,
  summariseAcceptKinds,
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

/** #1742 / R691: every accept carries network_kind (caip2 / legacy-name / unknown) and pay_to_kind. */
const EVM = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";

test("networkKind separates CAIP-2, legacy names and unknown strings", () => {
  assert.equal(classifyAcceptPayability({ network: "eip155:8453", payTo: EVM }).network_kind, "caip2");
  assert.equal(classifyAcceptPayability({ network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", payTo: EVM }).network_kind, "caip2");
  assert.equal(classifyAcceptPayability({ network: "starknet:SN_MAIN", payTo: EVM }).network_kind, "caip2");
  for (const legacy of ["base", "base-sepolia", "polygon", "arbitrum", "stripe"]) {
    const kind = classifyAcceptPayability({ network: legacy, payTo: EVM });
    assert.equal(kind.network_kind, "legacy-name", legacy);
    assert.equal(kind.flagged, true, `${legacy} must be flagged`);
  }
  assert.equal(classifyAcceptPayability({ network: "", payTo: EVM }).network_kind, "unknown");
  assert.equal(classifyAcceptPayability({ network: "not a network!", payTo: EVM }).network_kind, "unknown");
});

test("payToKind separates address, urn, name and none", () => {
  assert.equal(payToKind(EVM), "address");
  assert.equal(payToKind("urn:x402:agentic-commerce:see-quote"), "urn");
  assert.equal(payToKind("nodetrail.near"), "name");
  assert.equal(payToKind(""), "none");
  assert.equal(payToKind(null), "none");
  // a 0x-prefixed 64-hex Starknet/Sui payee is an address, but never an EVM (20-byte) address
  const starknet = `0x${"a".repeat(64)}`;
  assert.equal(payToKind(starknet), "address");
  assert.equal(payToAddressShape(starknet), "hex32");
  assert.notEqual(payToAddressShape(starknet), "evm20");
  assert.equal(payToAddressShape(EVM), "evm20");
  const sui = classifyAcceptPayability({ network: "sui:mainnet", payTo: starknet });
  assert.equal(sui.pay_to_kind, "address");
  assert.equal(sui.address_shape, "hex32");
  assert.notEqual(sui.address_shape, "evm20");
  const starknetAccept = classifyAcceptPayability({ network: "starknet:SN_MAIN", payTo: starknet });
  assert.equal(starknetAccept.address_shape, "hex32");
  assert.equal(starknetAccept.flagged, false);
});

test("a fixture with aws:base + urn and one with legacy base fails the old accept filter and passes the new one", () => {
  // The old rule: an accept is countable only when its network is CAIP-2 and its payee is an address.
  const oldFilter = (accept) =>
    /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/.test(String(accept.network)) && /^0x[0-9a-fA-F]{40}$/.test(String(accept.payTo));
  const awsUrn = { network: "aws:base", payTo: "urn:x402:agentic-commerce:see-quote" };
  const legacyBase = { network: "base", payTo: EVM };
  assert.equal(oldFilter(awsUrn), false, "the old filter would drop the aws urn accept");
  assert.equal(oldFilter(legacyBase), false, "the old filter would drop the legacy base accept");
  const awsKind = classifyAcceptPayability(awsUrn);
  assert.deepEqual(awsKind, { network_kind: "caip2", pay_to_kind: "urn", address_shape: null, flagged: true });
  const baseKind = classifyAcceptPayability(legacyBase);
  assert.deepEqual(baseKind, { network_kind: "legacy-name", pay_to_kind: "address", address_shape: "evm20", flagged: true });
  // The new classifier counts both accepts and flags them — never silently drops them.
  const summary = summariseAcceptKinds([
    { host: "a.example", accepts: [awsKind, baseKind] },
    { host: "b.example", accepts: [classifyAcceptPayability({ network: "eip155:8453", payTo: EVM })] },
  ]);
  assert.equal(summary.accepts, 3);
  assert.equal(summary.flagged, 2);
  assert.equal(summary.payToKinds.urn, 1);
  assert.equal(summary.networkKinds["legacy-name"], 1);
  assert.equal(summary.addressShapes.evm20, 2);
});

test("the recorded 12-19 payability counts are 22 unlisted, 12 spec-only and 101 legacy-named", () => {
  const r = ACCEPT_PAYABILITY_12_19;
  assert.equal(r.unlistedNamespace, 22);
  assert.equal(r.unlistedNamespace, Object.values(r.unlistedNamespaces).reduce((a, b) => a + b, 0));
  assert.equal(r.specOnly, 12);
  assert.equal(r.specOnly, Object.values(r.specOnlyChains).reduce((a, b) => a + b, 0));
  assert.equal(r.legacyNamed, 101);
  assert.equal(r.legacyNamed, Object.values(r.legacyNames).reduce((a, b) => a + b, 0));
  assert.equal(r.legacyNames.base, 97);
  assert.equal(r.legacyNames["base-sepolia"], 2);
  assert.equal(r.legacyNamedOther.solana, 13);
  // legacy-named (101) is base, base-sepolia, polygon, arbitrum; stripe (1) and bare solana (13) are named apart.
  assert.equal(Object.hasOwn(r.legacyNames, "stripe"), false);
});

test("the committed sweep's summary carries the recorded 12-19 payability block and re-derives its accepts", () => {
  const committed = JSON.parse(readFileSync(new URL("../apps/console/src/lib/payee-sweep.generated.json", import.meta.url), "utf8"));
  assert.deepEqual(committed.summary.acceptPayability12_19, ACCEPT_PAYABILITY_12_19);
  // The committed rows predate accept storage, so no per-accept kinds exist yet; they must be absent, not faked.
  const withAccepts = committed.rows.filter((row) => Array.isArray(row.accepts) && row.accepts.length > 0);
  assert.equal(withAccepts.length, 0);
  assert.equal("acceptKinds" in committed.summary, false);
  assert.doesNotThrow(() => assertPayeeArtefact(committed));

  const tampered = structuredClone(committed);
  tampered.summary.acceptPayability12_19.legacyNamed = 100;
  assert.throws(() => assertPayeeArtefact(tampered), /acceptPayability12_19 does not match/);

  const withBadAccept = structuredClone(committed);
  // Add the accept to a row whose published payee it repeats, so the union payee count stays closed
  // and the accept classification itself is the first check that fails.
  const badRow = withBadAccept.rows.find((candidate) => (candidate.payees ?? []).some((payee) => /^0x[0-9a-f]{40}$/i.test(payee)));
  const badPayee = badRow.payees.find((payee) => /^0x[0-9a-f]{40}$/i.test(payee));
  badRow.accepts = [{ network: "base", payTo: badPayee, network_kind: "caip2", pay_to_kind: "address", address_shape: "evm20", flagged: false }];
  withBadAccept.summary.acceptKinds = { accepts: 1, flagged: 0, networkKinds: { caip2: 1 }, payToKinds: { address: 1 }, addressShapes: { evm20: 1 } };
  assert.throws(() => assertPayeeArtefact(withBadAccept), /network_kind caip2, re-derived legacy-name/);
});
