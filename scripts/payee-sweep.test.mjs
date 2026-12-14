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
  assertNoUnresolvedRedirects,
  assertPayeeArtefact,
  derivePayeeSummary,
  isRedirectStatus,
  noAddressCauseOf,
  normalisePayee,
  payeeCountOf,
  payeesOfAccepts,
} from "./lib/payee-sweep.mjs";

const baseRow = (overrides) => ({
  host: "a.example",
  url: "https://a.example/v1/thing",
  resolvedUrl: "https://a.example/v1/thing",
  redirected: false,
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
  assert.equal(summary.noAddressCause.unreachable, 1);
  assert.equal(summary.noAddressCause.zero_address, 1);
  assert.equal(summary.noAddressCause.missing_payee, 1);

  // The zero address survives in `payToAll` (it is what the seller wrote) but never in the payee list.
  assert.deepEqual(payeesOfAccepts([{ payTo: "0x0000000000000000000000000000000000000000" }]), []);
  assert.equal(normalisePayee("0x0000000000000000000000000000000000000000"), null);
  assert.equal(noAddressCauseOf({ challengeClass: "unreachable" }), "unreachable");
});

test("an artefact that merges a no-address host into the payee count is refused", () => {
  const rows = [
    row({ host: "answered.example", payees: ["0xabc0000000000000000000000000000000000001"] }),
    row({ host: "unreachable.example", status: null, challengeClass: "unreachable", noAddressCause: "unreachable" }),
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

  const retyped = structuredClone(committed);
  retyped.summary.distinctPayees += 1;
  assert.throws(() => assertPayeeArtefact(retyped), /published payees/);

  const retypedRow = structuredClone(committed);
  retypedRow.rows[0].payeeCount += 1;
  assert.throws(() => assertPayeeArtefact(retypedRow), /payeeCount/);
});

test("#1144 a 3xx probe with a null payee is refused, and a followed redirect records where it landed", () => {
  assert.equal(isRedirectStatus(301), true);
  assert.equal(isRedirectStatus(308), true);
  assert.equal(isRedirectStatus(402), false);

  const unresolved = row({ host: "moved.example", status: 308, challengeClass: "wrong_state", payees: [], payTo: null, resolvedUrl: "https://moved.example/v1/thing", redirected: false });
  assert.equal(noAddressCauseOf(unresolved), "redirect_not_followed");
  assert.throws(() => assertNoUnresolvedRedirects([unresolved], "fixture"), /3xx with a null payee/);

  const artefact = {
    rows: [unresolved],
    population: { withListedPath: 1, swept: 1, sampled: false },
    complete: true,
    summary: derivePayeeSummary([unresolved]),
  };
  assert.throws(() => assertPayeeArtefact(artefact), /3xx with a null payee/);

  // Followed to the current path, the same host answers 402 with an address and records the
  // resolved URL; the redirect row is no longer a "no payee" classification.
  const resolved = row({
    host: "moved.example",
    status: 402,
    challengeClass: "readable",
    payees: ["0xabc0000000000000000000000000000000000009"],
    payTo: "0xabc0000000000000000000000000000000000009",
    resolvedUrl: "https://new.moved.example/v1/thing",
    redirected: true,
  });
  assert.doesNotThrow(() => assertNoUnresolvedRedirects([resolved], "fixture"));
  assert.doesNotThrow(() => assertPayeeArtefact({
    rows: [resolved],
    population: { withListedPath: 1, swept: 1, sampled: false },
    complete: true,
    summary: derivePayeeSummary([resolved]),
  }));

  // A row without the resolved URL is refused even when its status is not 3xx: every sweep records it.
  const noResolved = structuredClone(resolved);
  delete noResolved.resolvedUrl;
  assert.throws(() => assertPayeeArtefact({
    rows: [noResolved],
    population: { withListedPath: 1, swept: 1, sampled: false },
    complete: true,
    summary: derivePayeeSummary([noResolved]),
  }), /does not record the resolved URL/);
});
