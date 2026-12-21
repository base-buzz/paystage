/**
 * #1800: the transfer-size histogram, and the two shares it must keep apart.
 *
 * The fixture is the row's own: 27 sub-cent transfers and 94 in $5–$500. A single average would
 * report ~$44; the histogram must report the 27 x402-scale calls and the 94 tickets separately,
 * with a value share for each.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { assertHistogram, bandOf, buildTicketSizes, histogram, SIZE_BANDS } from "./lib/income-ticket-sizes.mjs";

const atomic = (usd) => BigInt(Math.round(usd * 1e6)).toString();

/** 27 sub-cent calls (0.0005 USDC), 44 × $10 and 50 × $100 tickets = 94 in $5–$500. */
const FIXTURE = [
  ...Array.from({ length: 27 }, () => atomic(0.0005)),
  ...Array.from({ length: 44 }, () => atomic(10)),
  ...Array.from({ length: 50 }, () => atomic(100)),
];

test("27 sub-cent and 94 $5–$500 transfers report both shares, not one average", () => {
  const read = histogram(FIXTURE, { advertisedPriceUsd: 0.001 });
  assert.equal(read.transfers, 121);
  assert.equal(read.x402ScaleTransfers, 27);
  assert.equal(read.ticketTransfers, 94);
  assert.ok(read.x402ScaleShare > 0 && read.x402ScaleShare < 0.001, "x402-scale value share is tiny but non-zero");
  assert.ok(read.ticketShare > 0.99, "ticket value is almost all of it");
  assert.ok(read.x402ScaleShare + read.ticketShare < 1.0001);
  const avg = read.averageUsd;
  assert.ok(avg > 40 && avg < 50, `the average ${avg} hides both modes`);
  assert.deepEqual(
    read.bands.filter((band) => band.transfers > 0).map((band) => band.key),
    ["sub-cent", "five-to-fifty", "fifty-to-five-hundred"],
  );
});

test("an unknown advertised price is not measured, never 0%", () => {
  const read = histogram(FIXTURE, { advertisedPriceUsd: null });
  assert.equal(read.x402ScaleShare, null);
  assert.equal(read.x402ScaleUsd, null);
  assert.equal(read.x402ScaleTransfers, null);
  assert.ok(read.ticketShare > 0.99);
});

test("every amount falls in exactly one band, and the last band is open-ended", () => {
  assert.equal(bandOf(0).key, "sub-cent");
  assert.equal(bandOf(0.01).key, "cent-to-half");
  assert.equal(bandOf(500).key, "five-hundred-to-five-k");
  assert.equal(bandOf(5000).key, "over-five-k");
  assert.equal(SIZE_BANDS.at(-1).max, Infinity);
});

test("an empty scan is a measured zero, not a crash", () => {
  const read = histogram([], { advertisedPriceUsd: 0.001 });
  assert.equal(read.transfers, 0);
  assert.equal(read.averageUsd, null);
  assert.equal(read.ticketShare, null);
  assert.equal(read.x402ScaleShare, null);
});

test("the guard refuses a histogram whose shares do not add to 1", () => {
  const read = histogram(FIXTURE, { advertisedPriceUsd: 0.001 });
  assert.doesNotThrow(() => assertHistogram(read));
  assert.throws(() => assertHistogram({ ...read, ticketShare: 0.5 }), /shares sum to/);
  assert.throws(() => assertHistogram({ ...read, bands: read.bands.slice(1) }), /bands hold/);
});

test("the built record keeps the shared payee and moonbeam's own payee apart", () => {
  const raw = {
    measuredAt: "2026-12-21",
    chain: { id: 8453, name: "Base", asset: "USDC", assetAddress: "0x8335" },
    window: { days: 7, fromBlock: 1, toBlock: 2, fromTs: "a", toTs: "b" },
    method: "m",
    rpc: { logs: "l", blocks: "b" },
    payees: [
      { address: "0x480cd46e6fade651a0437deadda53d5c8e7d846a", label: "shared", hosts: ["a", "b"], advertisedPriceUsd: 0.001, amountsAtomic: FIXTURE },
      { address: "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b", label: "own", hosts: ["a"], advertisedPriceUsd: 0.0008, amountsAtomic: [atomic(0.0008)] },
    ],
  };
  const research = {
    at: "2026-12-20T23:16:12Z",
    bitrefill_0x480cd46e: { transfers: 138, usdc: 16988.42, avg: 123.1, sizes: { "<0.01": 27 }, ticket_5_to_500: 94 },
    moonbeam_0x3574999d_base: { transfers: 0, usdc: 0 },
  };
  const record = buildTicketSizes(raw, research);
  assert.equal(record.payees.length, 2);
  assert.equal(record.research.sharedPayee.ticket5To500, 94);
  assert.equal(record.research.moonbeamOwnBase.transfers, 0);
});
