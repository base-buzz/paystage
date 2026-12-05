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
 *
 * Offline: no socket, fixtures only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ZERO_ADDRESS,
  assertPayeeArtefact,
  derivePayeeSummary,
  noAddressCauseOf,
  normalisePayee,
  payeesOfAccepts,
} from "./lib/payee-sweep.mjs";

const row = (overrides) => ({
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
