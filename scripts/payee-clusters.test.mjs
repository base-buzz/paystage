/**
 * #1789 / R725 / R726 — income by payee cluster with the host count, and the anti-correlation.
 *
 * The promises this pins:
 *
 *   1. **the cluster rule is R724's**: payees named on one host are one seller, transitively; one
 *      payee on many hosts is still one seller;
 *   2. **income is de-duplicated**: the same `income7dUsd` repeated on every host of a payee counts
 *      once, and a fixture that sums hosts fails while the deduped sum passes;
 *   3. **a 1-host seller can rank above a 124-host fleet**: the fixture's biggest host-count cluster
 *      earns less than the single-host one, and the ranking follows income, not hosts;
 *   4. **the committed artefact passes its own guard** offline.
 *
 * Fixtures only, plus the committed artefact; no socket.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLUSTER_INCOME_RULE,
  LARGE_VALUE_SPLITS,
  NON_RECEIVABLE_ADDRESSES,
  PAYEE_CLUSTERS_SCHEMA,
  RECEIPTS_CLASSIFICATION_RULE,
  SELLER_CLUSTER_RULE,
  assertPayeeClusters,
  derivePayeeClusters,
  hostFamily,
  normalisePayee,
  receiptsLabel,
} from "./lib/payee-clusters.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COMMITTED = join(ROOT, "apps/console/src/lib/payee-clusters.generated.json");

const ZERO = NON_RECEIVABLE_ADDRESSES[0];
const DEAD = NON_RECEIVABLE_ADDRESSES[1];
const EVM = "0xaaa0000000000000000000000000000000000001";
const SOLANA = "SoLanaAddresS111111111111111111111111111111";
const FLEET = "0xbbb0000000000000000000000000000000000002";

const sweepRow = (host, payees, primary = payees[0]) => ({
  host,
  payTo: primary,
  accepts: payees.map((payTo) => ({ payTo })),
});
const volumeRow = (host, income7dUsd, transfers7d = 10, extra = {}) => ({
  host,
  income7dUsd: String(income7dUsd),
  transfers7d,
  payers7d: 1,
  ...extra,
});

/** A 1-host seller at $500 and a 124-host fleet whose payee reports $2 on every host. */
function fixture() {
  const sweep = [sweepRow("ethos.example", [EVM])];
  const volume = [volumeRow("ethos.example", 500)];
  for (let index = 0; index < 124; index += 1) {
    sweep.push(sweepRow(`fleet-${index}.kopachelli.workers.dev`, [FLEET]));
    volume.push(volumeRow(`fleet-${index}.kopachelli.workers.dev`, 2));
  }
  return { sweep, volume };
}

test("the non-receivable sinks are no payee, and a cluster counts two addresses on one host as one seller", () => {
  assert.equal(normalisePayee(ZERO), null);
  assert.equal(normalisePayee(DEAD), null);
  assert.equal(normalisePayee(EVM.toUpperCase().replace("0X", "0x")), EVM);

  const record = derivePayeeClusters(
    [sweepRow("multi.example", [EVM, SOLANA])],
    [volumeRow("multi.example", 42)],
  );
  assert.equal(record.population.payees, 2);
  assert.equal(record.population.clusters, 1);
  assert.equal(record.topClusters[0].payees.length, 2);
  assert.equal(record.rule, SELLER_CLUSTER_RULE);
  assert.equal(record.incomeRule, CLUSTER_INCOME_RULE);
});

test("one payee on many hosts is one cluster, and its repeated income counts once", () => {
  const { sweep, volume } = fixture();
  const record = derivePayeeClusters(sweep, volume);
  assert.equal(record.population.hostsWithReceivablePayee, 125);
  const fleet = record.hostFleets[0];
  assert.equal(fleet.hosts, 124);
  assert.equal(fleet.incomeUsd, 2, "124 hosts × $2 is $2, not $248");
  // The naive host sum would be 124 × 2 = 248; the deduped total is 502.
  assert.equal(record.income7dUsd.totalUsd, 502);
});

test("two hosts sharing one payee's income fail the host sum and pass the de-duplicated sum", () => {
  // The row's smallest fixture: two hostnames, one payee, the same income on both. The naive host
  // sum is $40; the payee's income is $20, counted once.
  const sweep = [sweepRow("one.shared.example", [EVM]), sweepRow("two.shared.example", [EVM])];
  const volume = [volumeRow("one.shared.example", 20), volumeRow("two.shared.example", 20)];
  const record = derivePayeeClusters(sweep, volume);
  const hostSum = volume.reduce((sum, row) => sum + Number(row.income7dUsd), 0);
  assert.equal(hostSum, 40);
  assert.equal(record.income7dUsd.totalUsd, 20);
  assert.notEqual(record.income7dUsd.totalUsd, hostSum);
  assert.equal(record.topClusters[0].hosts, 2);
  assert.equal(record.topClusters[0].incomeUsd, 20);
  assert.equal(record.population.clusters, 1);
});

test("a 1-host seller ranks above the 124-host fleet, and both lists are ordered by their own column", () => {
  const { sweep, volume } = fixture();
  const record = derivePayeeClusters(sweep, volume);
  assert.equal(record.topClusters[0].label, "ethos.example");
  assert.equal(record.topClusters[0].hosts, 1);
  assert.equal(record.topClusters[0].incomeUsd, 500);
  assert.equal(record.hostFleets[0].hosts, 124);
  assert.ok(record.topClusters[0].incomeUsd > record.hostFleets[0].incomeUsd);
  for (let index = 1; index < record.topClusters.length; index += 1) {
    assert.ok(record.topClusters[index - 1].incomeUsd >= record.topClusters[index].incomeUsd);
  }
});

test("a host naming a non-receivable address is excluded whole and never becomes a cluster", () => {
  const record = derivePayeeClusters(
    [sweepRow("seller.example", [EVM]), sweepRow("burn.example", [ZERO])],
    [volumeRow("seller.example", 10), volumeRow("burn.example", 999_999)],
  );
  assert.equal(record.population.excludedNonReceivableHosts, 1);
  assert.equal(record.income7dUsd.totalUsd, 10);
  assert.ok(record.topClusters.every((row) => !row.payees.includes(ZERO)));
});

test("a tampered record fails the guard: a wrong share, an unsorted list, and a fleet that out-earns the top seller", () => {
  const { sweep, volume } = fixture();
  const record = derivePayeeClusters(sweep, volume);
  assert.doesNotThrow(() => assertPayeeClusters(record));

  const wrongShare = structuredClone(record);
  wrongShare.topClusters[0].share = 0.1;
  assert.throws(() => assertPayeeClusters(wrongShare), /share does not re-derive/);

  const unsorted = structuredClone(record);
  unsorted.topClusters.reverse();
  assert.throws(() => assertPayeeClusters(unsorted), /not ranked by income|rank/);

  const fleetWins = structuredClone(record);
  fleetWins.hostFleets[0].incomeUsd = 10_000;
  fleetWins.hostFleets[0].share = 0.9;
  assert.throws(() => assertPayeeClusters(fleetWins), /anti-correlation|out-earn/);

  const noRule = structuredClone(record);
  noRule.rule = "";
  assert.throws(() => assertPayeeClusters(noRule), /cluster rule/);
});

test("the host family is a label from the hosts, preferring the longest suffix every host shares", () => {
  assert.equal(hostFamily(["a.kopachelli.workers.dev", "b.kopachelli.workers.dev"]), "kopachelli.workers.dev");
  assert.equal(hostFamily(["loonie-toll.onrender.com", "address-formats.x402tookit.com", "agent-ready.x402tookit.com"]), "x402tookit.com");
  assert.equal(hostFamily([]), "no host");
});

test("the committed artefact is the schema, carries both rules and passes its own guard offline", () => {
  const record = JSON.parse(readFileSync(COMMITTED, "utf8"));
  assert.equal(record.schema, PAYEE_CLUSTERS_SCHEMA);
  assert.doesNotThrow(() => assertPayeeClusters(record));
  assert.match(record.source.sweep.path, /host-sweep-2026-12-20\.json$/);
  assert.match(record.source.volume.path, /2026-12-20-[0-9a-f]+\.json\.gz$/);
});

/**
 * #1696 / R638: a treasury-Safe host and a seller host in one fixture. The treasury's receipts are
 * labelled and split; the seller's are not. The observatory's income total is unchanged by the label.
 */
test("a treasury-Safe host is a labelled receipt with its measured split, and a seller host is not", () => {
  const TREASURY = "0xtre000000000000000000000000000000000001";
  const SELLER = "0x5e11000000000000000000000000000000000002";
  // The seller is a three-host fleet so the anti-correlation guard has a fleet to compare against.
  const sellerHosts = ["a.seller.example", "b.seller.example", "c.seller.example"];
  const sweep = [sweepRow("developers.ethos.network", [TREASURY]), ...sellerHosts.map((host) => sweepRow(host, [SELLER]))];
  const volume = [
    // The observatory's own row: the flag, and the treasury's inflow.
    volumeRow("developers.ethos.network", 391432.94, 48, { largeValueAddress: true }),
    ...sellerHosts.map((host) => volumeRow(host, 12.5, 25)),
  ];
  const record = derivePayeeClusters(sweep, volume);
  assert.equal(record.receipts.rule, RECEIPTS_CLASSIFICATION_RULE);
  const treasuryRow = record.topClusters.find((row) => row.label === "developers.ethos.network");
  const sellerRow = record.topClusters.find((row) => row.label === "seller.example");
  assert.equal(treasuryRow.largeValueAddress, true);
  assert.equal(sellerRow.largeValueAddress, false);
  assert.equal(sellerRow.measuredSplit, null);
  assert.ok(treasuryRow.measuredSplit, "the measured treasury host carries its split");
  assert.equal(treasuryRow.measuredSplit.research, "R638");
  assert.ok(Math.abs(treasuryRow.measuredSplit.treasuryUsd + treasuryRow.measuredSplit.apiSalesUsd - treasuryRow.incomeUsd) <= 0.01);
  // The sales are a fraction of a dollar against a six-figure receipt: the split is not cosmetic.
  assert.ok(treasuryRow.measuredSplit.apiSalesUsd < 1);
  assert.ok(treasuryRow.measuredSplit.treasuryUsd > 391000);
  // The label does not change the total the observatory published.
  assert.equal(record.income7dUsd.totalUsd, 391445.44);
  assert.equal(record.receipts.largeValueClusters, 1);
  assert.equal(record.receipts.largeValueUsd, 391432.94);
  assert.doesNotThrow(() => assertPayeeClusters(record));

  // An unmeasured large-value host is still a treasury receipt, never a silent "sales".
  const unmeasured = derivePayeeClusters(
    [sweepRow("mystery-treasury.example", [TREASURY]), sweepRow("seller.example", [SELLER])],
    [volumeRow("mystery-treasury.example", 50_000, 3, { largeValueAddress: true }), volumeRow("seller.example", 12.5, 25)],
  );
  const mystery = unmeasured.topClusters.find((row) => row.label === "mystery-treasury.example");
  assert.equal(mystery.largeValueAddress, true);
  assert.equal(mystery.measuredSplit, null);
  assert.equal(receiptsLabel({ host: "mystery-treasury.example", largeValueAddress: true }).kind, "treasury-receipt");
  assert.equal(receiptsLabel({ host: "seller.example" }).kind, "payee-receipt");
  // The one measured split belongs to the host it was measured on, not to every large-value host.
  assert.ok(LARGE_VALUE_SPLITS["developers.ethos.network"]);
  assert.equal(LARGE_VALUE_SPLITS["mystery-treasury.example"], undefined);
});

test("the guard refuses a measured split on a cluster with no large-value host, or one that does not re-add", () => {
  const sellerHosts = ["a.seller.example", "b.seller.example", "c.seller.example"];
  const record = derivePayeeClusters(
    [sweepRow("developers.ethos.network", [EVM]), ...sellerHosts.map((host) => sweepRow(host, [FLEET]))],
    [
      volumeRow("developers.ethos.network", 391432.94, 48, { largeValueAddress: true }),
      ...sellerHosts.map((host) => volumeRow(host, 12.5, 25)),
    ],
  );
  assert.doesNotThrow(() => assertPayeeClusters(record));

  const misattributed = structuredClone(record);
  const seller = misattributed.topClusters.find((row) => row.label === "seller.example");
  seller.measuredSplit = { treasuryUsd: 10, apiSalesUsd: 2.5, research: "R638" };
  assert.throws(() => assertPayeeClusters(misattributed), /measured split but no large-value host/);

  const wrongSum = structuredClone(record);
  const treasury = wrongSum.topClusters.find((row) => row.label === "developers.ethos.network");
  treasury.measuredSplit.apiSalesUsd = 1000;
  assert.throws(() => assertPayeeClusters(wrongSum), /does not re-add/);

  const noRule = structuredClone(record);
  noRule.receipts.rule = "";
  assert.throws(() => assertPayeeClusters(noRule), /receipts classification rule/);
});
