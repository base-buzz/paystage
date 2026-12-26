import assert from "node:assert/strict";
import { test } from "node:test";

import { OPERATOR_ENVELOPE, operatorIssueDefaults } from "../src/lib/operator-envelope.ts";
import { passLimits } from "../src/lib/pass-limits.ts";
import { storedPassToRecord, type OwnedPass } from "../src/lib/passes.ts";
import { passFaceFromRecord } from "@paystage/pass";

/**
 * #1079: the envelope's numbers, and the one conversion the card and the dashboard share.
 *
 * The row's done-when says the card and the dashboard "cannot disagree". That is only true if both read
 * one function, so these tests compare the two surfaces against `passLimits()` and pin the operator's
 * numbers so a refactor cannot silently widen the envelope.
 */

const PASS: OwnedPass = {
  id: "4c9f7d99-d5a6-4dce-a828-cc8834a69ae7",
  maxPerCallUsdc: "5.00",
  maxPerDayUsdc: "10.00",
  maxTotalUsdc: "50.00",
  expiresAt: "2027-01-12T23:59:59.999Z",
  payees: [
    "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
    "0x209693bc6afc0c5328ba36faf03c514ef312287c",
  ],
  allowedNetworks: ["eip155:8453"],
  createdAt: "2026-12-13T00:00:00.000Z",
  revokedAt: null,
  status: "active",
};

test("the operator envelope is the decided one, unchanged", () => {
  assert.equal(OPERATOR_ENVELOPE.totalCapUsdc, "50.00");
  assert.equal(OPERATOR_ENVELOPE.totalWindowDays, 30);
  assert.equal(OPERATOR_ENVELOPE.perCallUsdc, "5.00");
  assert.equal(OPERATOR_ENVELOPE.per24hUsdc, "10.00");
  assert.equal(OPERATOR_ENVELOPE.expiresAt, "2027-01-12T23:59:59.999Z");
  assert.equal(OPERATOR_ENVELOPE.revocable, true);
  assert.deepEqual(OPERATOR_ENVELOPE.payees, [
    "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
    "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
  ]);
  assert.deepEqual(OPERATOR_ENVELOPE.allowedNetworks, ["eip155:8453"]);
});

test("the form defaults are the envelope, and the expiry is the operator's date", () => {
  const defaults = operatorIssueDefaults();
  assert.equal(defaults.maxPerCallUsdc, "5.00");
  assert.equal(defaults.maxPer24hUsdc, "10.00");
  assert.equal(defaults.maxTotalUsdc, "50.00");
  assert.equal(defaults.expiresAt, "2027-01-12");
  assert.deepEqual(defaults.allowedNetworks, ["eip155:8453"]);
});

test("one reading serves the card and the dashboard", () => {
  const limits = passLimits(PASS);
  const card = passFaceFromRecord(storedPassToRecord(PASS));

  assert.equal(limits.perCallLabel, "$5.00");
  assert.equal(limits.per24hLabel, "$10.00 per 24h");
  assert.equal(limits.totalCapLabel, "$50.00 per 30d");
  assert.equal(limits.expiryLabel, "12 Jan 2027");
  assert.equal(limits.networkLine, "Base");

  // The face gets its raw values from the same limits object; formatted labels must match exactly.
  assert.equal(card.perPayment, limits.perCallLabel);
  assert.equal(card.windowAmount, "$10.00");
  assert.equal(card.totalCap, "$50.00");
  assert.equal(card.totalCapLabel, limits.totalCapLabel);
  assert.equal(card.expiryLabel, limits.expiryLabel);
  assert.equal(card.networkLine, limits.networkLine);
  assert.deepEqual(card.payees, limits.payees);
});

test("the native fields carry the lifetime cap, the two windows and the named payees", () => {
  const card = passFaceFromRecord(storedPassToRecord(PASS));
  assert.equal(card.totalCapLabel, "$50.00 per 30d");
  assert.equal(card.windowLabel, "per 24h");
  assert.equal(card.payees.length, 2);
  assert.equal(card.networkLine, "Base");
});

test("a legacy row without a total cap prints no cap rather than inventing one", () => {
  const legacy = { ...PASS, maxTotalUsdc: null };
  const limits = passLimits(legacy);
  assert.equal(limits.totalCapUsdc, null);
  assert.equal(limits.totalCapLabel, null);
  const card = passFaceFromRecord(storedPassToRecord(legacy));
  assert.equal(card.totalCap, null);
  assert.equal(card.totalCapLabel, null);
});

test("a network id without a known label is printed as itself", () => {
  const limits = passLimits({ ...PASS, allowedNetworks: ["eip155:999999"] });
  assert.equal(limits.networkLine, "eip155:999999");
});

test("the pass face prints no network line for an empty list and Base for eip155:8453 (#1037)", () => {
  const emptyLimits = passLimits({ ...PASS, allowedNetworks: [] });
  const emptyCard = passFaceFromRecord(storedPassToRecord({ ...PASS, allowedNetworks: [] }));
  assert.equal(emptyLimits.networkLine, null);
  assert.equal(emptyCard.networkLine, null);

  const baseLimits = passLimits({ ...PASS, allowedNetworks: ["eip155:8453"] });
  const baseCard = passFaceFromRecord(storedPassToRecord({ ...PASS, allowedNetworks: ["eip155:8453"] }));
  assert.equal(baseLimits.networkLine, "Base");
  assert.equal(baseCard.networkLine, "Base");
});

test("an absent network list prints nothing rather than a default (#1037)", () => {
  const limits = passLimits({ ...PASS, allowedNetworks: undefined });
  assert.equal(limits.networkLine, null);
  assert.deepEqual(limits.allowedNetworks, []);
});
