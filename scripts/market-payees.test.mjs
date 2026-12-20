/**
 * #809/R146 — the payee-level market, and the zero address is no address.
 *
 * These tests pin the four promises the published market makes:
 *
 *   1. the zero address can never appear as a payee; its hosts, transfers and income are in the
 *      no-address block and in no total (R146 found it carrying $1.25B of the sample's income);
 *   2. the totals are the sum of one row per distinct payee — a host contributes once, to its primary
 *      payTo, and an alias is not extra volume (R143);
 *   3. the top-two and largest shares re-derive from the payee rows, not from the summary;
 *   4. the committed artefact re-derives from the committed sweep and volume capture.
 *
 * Offline: fixtures and the two committed inputs; no socket.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ZERO_ADDRESS, assertPayeeMarket, derivePayeeMarket, normaliseAddress, observationKey } from "./lib/market-payees.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));

const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS_A = "0xaaa0000000000000000000000000000000000001";
const ADDRESS_B = "0xbbb0000000000000000000000000000000000002";
const ADDRESS_C = "0xccc0000000000000000000000000000000000003";

const sweepRow = (overrides = {}) => ({
  host: "a.example",
  payees: [ADDRESS_A],
  payTo: ADDRESS_A,
  payToAll: [ADDRESS_A],
  noAddressCause: null,
  ...overrides,
});

const volumeRow = (host, transfers7d, income7dUsd, payers7d = 1) => ({ host, transfers7d, income7dUsd, payers7d });

test("the zero address normalises to no address and never becomes a payee", () => {
  assert.equal(normaliseAddress(ZERO), null);
  assert.match(ZERO, ZERO_ADDRESS);
  assert.equal(normaliseAddress("0xAAA0000000000000000000000000000000000001"), ADDRESS_A);
  assert.equal(normaliseAddress(""), null);
});

test("a zero-address host is in the no-address block, its income is excluded, and the totals close", () => {
  const sweep = {
    rows: [
      sweepRow({ host: "seller.example" }),
      sweepRow({ host: "zero.example", payees: [], payTo: null, payToAll: [ZERO], noAddressCause: "zero_address" }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [volumeRow("seller.example", 100, 12.5), volumeRow("zero.example", 43_544, 1_248_845_810.72)],
  };
  const market = derivePayeeMarket(sweep, volume);

  assert.deepEqual(
    market.payees.map((row) => row.address),
    [ADDRESS_A],
    "the zero address must not appear in the payee list",
  );
  assert.equal(market.totals.transfers7d, 100);
  assert.equal(market.totals.incomeUsd, 12.5);
  assert.equal(market.noAddress.zeroAddress.hosts, 1);
  assert.equal(market.noAddress.zeroAddress.incomeUsd, 1_248_845_810.72);
  assert.equal(market.join.closed, true);
  assert.equal(market.noAddress.incomeUsd, 1_248_845_810.72);
  assert.doesNotThrow(() => assertPayeeMarket(market));
});

test("one host contributes once to its primary payTo, and an alias is not extra volume", () => {
  // Two hostnames, the same observation, one payee: one observation, two hosts.
  const sweep = {
    rows: [sweepRow({ host: "one.alias.example" }), sweepRow({ host: "two.alias.example" })],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [volumeRow("one.alias.example", 500, 20), volumeRow("two.alias.example", 500, 20)],
  };
  const market = derivePayeeMarket(sweep, volume);
  assert.equal(market.payees.length, 1);
  assert.equal(market.payees[0].hosts, 2, "the host count keeps both hostnames");
  assert.equal(market.payees[0].transfers7d, 500, "identical observations collapse to one");
  assert.equal(market.payees[0].incomeUsd, 20);
  assert.equal(observationKey({ transfers7d: 500, income7dUsd: 20, payers7d: 1 }), "500|20|1");

  // A multi-payee host is attributed once, to its primary payTo, not to every accept.
  const multi = derivePayeeMarket(
    { rows: [sweepRow({ host: "multi.example", payees: [ADDRESS_A, ADDRESS_B], payTo: ADDRESS_A, payToAll: [ADDRESS_A, ADDRESS_B] })] },
    { schema: "paystage-market-payees-volume/v1", rows: [volumeRow("multi.example", 90, 9)] },
  );
  assert.deepEqual(
    multi.payees.map((row) => row.address),
    [ADDRESS_A],
  );
  assert.equal(multi.join.multiPayeeHosts, 1);
  assert.equal(multi.totals.transfers7d, 90, "the same host volume must not be counted twice");
});

test("the top-two and largest shares re-derive from the payee rows", () => {
  const sweep = {
    rows: [
      sweepRow({ host: "a1.example", payees: [ADDRESS_A], payTo: ADDRESS_A, payToAll: [ADDRESS_A] }),
      sweepRow({ host: "a2.example", payees: [ADDRESS_A], payTo: ADDRESS_A, payToAll: [ADDRESS_A] }),
      sweepRow({ host: "bb.example", payees: [ADDRESS_B], payTo: ADDRESS_B, payToAll: [ADDRESS_B] }),
      sweepRow({ host: "cc.example", payees: [ADDRESS_C], payTo: ADDRESS_C, payToAll: [ADDRESS_C] }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [
      volumeRow("a1.example", 600, 6),
      volumeRow("a2.example", 600, 6),
      volumeRow("bb.example", 300, 3),
      volumeRow("cc.example", 100, 1),
    ],
  };
  const market = derivePayeeMarket(sweep, volume);
  // A is one observation of 600 on two hosts; B 300; C 100. Total 1,000.
  assert.equal(market.totals.transfers7d, 1000);
  assert.equal(market.concentration.largest.address, ADDRESS_A);
  assert.equal(market.concentration.largest.share, 0.6);
  assert.equal(market.concentration.topTwo.share, 0.9);
  assert.doesNotThrow(() => assertPayeeMarket(market));

  const tampered = structuredClone(market);
  tampered.concentration.topTwo.share = 0.77;
  assert.throws(() => assertPayeeMarket(tampered), /top-two share does not re-derive/);
});

test("the guard refuses a zero address in the payee list and a total that is not per distinct payee", () => {
  const market = derivePayeeMarket(
    { rows: [sweepRow({ host: "seller.example" })] },
    { schema: "paystage-market-payees-volume/v1", rows: [volumeRow("seller.example", 100, 10)] },
  );
  assert.doesNotThrow(() => assertPayeeMarket(market));

  const zeroAsPayee = structuredClone(market);
  zeroAsPayee.payees.push({ address: ZERO, hosts: 1, transfers: 1, incomeUsd: 1 });
  zeroAsPayee.totals.payees += 1;
  assert.throws(() => assertPayeeMarket(zeroAsPayee), /zero address is a payee/);

  const duplicate = structuredClone(market);
  duplicate.payees.push({ ...duplicate.payees[0] });
  duplicate.totals.payees += 1;
  assert.throws(() => assertPayeeMarket(duplicate), /appears twice/);

  const wrongTotal = structuredClone(market);
  wrongTotal.totals.transfers7d += 1;
  assert.throws(() => assertPayeeMarket(wrongTotal), /rows sum to/);

  const unclosed = structuredClone(market);
  unclosed.join.closed = false;
  assert.throws(() => assertPayeeMarket(unclosed), /do not close/);
});

test("the committed artefact re-derives from the #803 sweep and the volume capture", () => {
  const sweep = read("apps/console/src/lib/payee-sweep.generated.json");
  const volume = read("apps/console/src/lib/market-payees.volume.json");
  const published = read("apps/console/src/lib/market-payees.generated.json");
  const derived = derivePayeeMarket(sweep, volume);

  assert.equal(derived.totals.payees, published.totals.payees);
  assert.equal(derived.totals.transfers7d, published.totals.transfers7d);
  assert.equal(derived.totals.incomeUsd, published.totals.incomeUsd);
  assert.equal(derived.concentration.topTwo.share, published.concentration.topTwo.share);
  assert.equal(derived.concentration.largest.share, published.concentration.largest.share);
  assert.equal(derived.noAddress.zeroAddress.incomeUsd, published.noAddress.zeroAddress.incomeUsd);
  assert.equal(published.payees.some((row) => ZERO_ADDRESS.test(row.address)), false);
  assert.equal(published.noAddress.zeroAddress.hosts, 3);
  assert.ok(published.noAddress.zeroAddress.incomeUsd > 1_000_000_000, "the excluded zero-address income is recorded");
  assert.ok(published.concentration.topTwo.share > 0.75, "the top two hold more than three quarters of transfers");
  assert.equal(published.schema, "paystage-market-payees/v3");
  assert.equal(published.incomeRanking.top.length, 10);
  assert.ok(published.incomeRanking.top.some((row) => row.rankChange > 0), "the committed ranking has a rank change to report");
  assert.doesNotThrow(() => assertPayeeMarket(published));
});

test("#813 income is the payee's total repeated per host — a multi-host payee contributes once", () => {
  // Payee A owns three hostnames and reports the SAME $90 on each; payee B reports $10 on one host.
  const sweep = {
    rows: [
      sweepRow({ host: "a-one.example", payTo: ADDRESS_A }),
      sweepRow({ host: "a-two.example", payTo: ADDRESS_A }),
      sweepRow({ host: "a-three.example", payTo: ADDRESS_A }),
      sweepRow({ host: "b-one.example", payTo: ADDRESS_B, payees: [ADDRESS_B], payToAll: [ADDRESS_B] }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [
      volumeRow("a-one.example", 10, 90),
      volumeRow("a-two.example", 20, 90),
      volumeRow("a-three.example", 30, 90),
      volumeRow("b-one.example", 5, 10),
    ],
  };
  const market = derivePayeeMarket(sweep, volume);
  const a = market.payees.find((row) => row.address === ADDRESS_A);
  assert.equal(a.hosts, 3, "every hostname is still listed");
  assert.equal(a.incomeUsd, 90, "the same income on three hosts is one figure, not 3 × $90");
  assert.equal(market.totals.incomeUsd, 100, "a multi-host payee contributes once to the total");
  assert.notEqual(market.totals.incomeUsd, 280, "summing the hosts would be the double count");

  // Two DIFFERENT incomes behind one payee are two products of one seller, and they sum (R148's moonbeam/bitrefill).
  const split = derivePayeeMarket(
    {
      rows: [sweepRow({ host: "split-one.example", payTo: ADDRESS_A }), sweepRow({ host: "split-two.example", payTo: ADDRESS_A })],
    },
    {
      schema: "paystage-market-payees-volume/v1",
      rows: [volumeRow("split-one.example", 100, 153_898), volumeRow("split-two.example", 50, 149_430)],
    },
  );
  assert.equal(split.payees[0].incomeUsd, 303_328, "two distinct incomes are two products of one seller and sum");
  assert.equal(split.incomeRanking.top[0].address, ADDRESS_A);
  assert.doesNotThrow(() => assertPayeeMarket(split));

  // The guard refuses a total that was multiplied by the host count.
  const multiplied = structuredClone(market);
  multiplied.payees.find((row) => row.address === ADDRESS_A).incomeUsd = 270;
  multiplied.totals.incomeUsd = 280;
  assert.throws(() => assertPayeeMarket(multiplied), /rows sum to|does not re-derive/);
});

test("#813 the income ranking is per payee and its rank change re-derives", () => {
  // One payee owns two of the three hostnames; ranking hosts by income would repeat it.
  const sweep = {
    rows: [
      sweepRow({ host: "b-one.example", payTo: ADDRESS_B, payees: [ADDRESS_B], payToAll: [ADDRESS_B] }),
      sweepRow({ host: "a-one.example", payTo: ADDRESS_A }),
      sweepRow({ host: "a-two.example", payTo: ADDRESS_A }),
      sweepRow({ host: "c-one.example", payTo: ADDRESS_C, payees: [ADDRESS_C], payToAll: [ADDRESS_C] }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [
      volumeRow("b-one.example", 4, 500),
      volumeRow("a-one.example", 3, 300),
      volumeRow("a-two.example", 2, 300),
      volumeRow("c-one.example", 1, 100),
    ],
  };
  const market = derivePayeeMarket(sweep, volume);
  const top = market.incomeRanking.top;
  assert.deepEqual(
    top.map((row) => row.address),
    [ADDRESS_B, ADDRESS_A, ADDRESS_C],
    "one row per payee, never one per host",
  );
  // Host income order is B(500), A(300), A(300), C(100): A's best host is rank 2, so it moves to payee rank 2.
  // C's best host is rank 4 and its payee rank is 3: the repeated A host above it is the rank change.
  assert.equal(top[2].hostOrderRank, 4);
  assert.equal(top[2].rankChange, 1);
  assert.equal(top[2].rank, 3);
  assert.ok(top.some((row) => row.rankChange > 0), "a repeated host produces a rank change");

  const reordered = structuredClone(market);
  reordered.incomeRanking.top[0].address = ADDRESS_C;
  assert.throws(() => assertPayeeMarket(reordered), /does not follow the payee income order|re-derive/);

  const duplicated = structuredClone(market);
  duplicated.incomeRanking.top[1].address = ADDRESS_B;
  assert.throws(() => assertPayeeMarket(duplicated), /does not follow the payee income order|re-derive/);
});

test("#1133 the two payee leaderboards name their own unit, shares and the other leader", () => {
  const sweep = {
    rows: [
      sweepRow({ host: "revenue.example", payTo: ADDRESS_A, payees: [ADDRESS_A], payToAll: [ADDRESS_A] }),
      sweepRow({ host: "volume.example", payTo: ADDRESS_B, payees: [ADDRESS_B], payToAll: [ADDRESS_B] }),
      sweepRow({ host: "small.example", payTo: ADDRESS_C, payees: [ADDRESS_C], payToAll: [ADDRESS_C] }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees-volume/v1",
    rows: [volumeRow("revenue.example", 10, 100), volumeRow("volume.example", 1000, 1), volumeRow("small.example", 5, 5)],
  };
  const market = derivePayeeMarket(sweep, volume);
  assert.equal(market.leaderboards.revenue.unit, "USD income");
  assert.equal(market.leaderboards.volume.unit, "reported transfers · relative index");
  assert.equal(market.leaderboards.revenue.top1Share, 0.9434);
  assert.equal(market.leaderboards.revenue.top10Share, 1);
  assert.equal(market.leaderboards.volume.top1Share, 0.9852);
  assert.equal(market.leaderboards.volume.top10Share, 1);
  // Revenue's leader is ADDRESS_A; on the volume board it sits rank 2. Volume's leader is ADDRESS_B; on the revenue board it sits rank 3.
  assert.equal(market.leaderboards.revenue.otherLeader.address, ADDRESS_B);
  assert.equal(market.leaderboards.revenue.otherLeader.rank, 3);
  assert.equal(market.leaderboards.volume.otherLeader.address, ADDRESS_A);
  assert.equal(market.leaderboards.volume.otherLeader.rank, 2);
  assert.doesNotThrow(() => assertPayeeMarket(market));

  const wrongUnit = structuredClone(market);
  wrongUnit.leaderboards.revenue.unit = "USDC transferred";
  assert.throws(() => assertPayeeMarket(wrongUnit), /must print its unit/);

  const wrongShare = structuredClone(market);
  wrongShare.leaderboards.revenue.top1Share = 0.5;
  assert.throws(() => assertPayeeMarket(wrongShare), /top-1 or top-10 share does not re-derive/);

  const wrongCrossRef = structuredClone(market);
  wrongCrossRef.leaderboards.revenue.otherLeader.rank = 1;
  assert.throws(() => assertPayeeMarket(wrongCrossRef), /cross-reference rank does not re-derive/);
});
