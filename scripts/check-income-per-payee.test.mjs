/**
 * #813/R148 — the guard itself is tested, not just run.
 *
 * Three properties are fixtures here because the committed data cannot demonstrate a failure:
 *
 *   1. a payee with N hosts reporting one income figure contributes that figure **once** to a total;
 *   2. two different incomes behind one payee are two products of one seller and **sum** (R148's
 *      moonbeam/bitrefill pair, $153,898 + $149,430);
 *   3. a source that prints an earnings figure without the repeat wording is **caught**, and the same
 *      source with the shared constant is not — the wording, not the presence of the word "income", is
 *      what the guard requires.
 *
 * Plus a pass over the real committed bytes, so CI fails if the artefact stops re-deriving or a
 * published surface loses its warning.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkIncomePerPayee, earningsSurfaces, reDerivePayeeIncome, warningMissing } from "./check-income-per-payee.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));

const sweepRow = (host, payTo) => ({ host, payTo, payees: [payTo], payToAll: [payTo] });
const volumeRow = (host, income7dUsd) => ({ host, transfers7d: 1, income7dUsd, payers7d: 1 });

const ADDRESS_A = "0xaaa0000000000000000000000000000000000001";
const ADDRESS_B = "0xbbb0000000000000000000000000000000000002";

test("#813 a payee with several hosts contributes once to a total", () => {
  const derived = reDerivePayeeIncome(
    {
      rows: [
        sweepRow("a-one.example", ADDRESS_A),
        sweepRow("a-two.example", ADDRESS_A),
        sweepRow("a-three.example", ADDRESS_A),
        sweepRow("b-one.example", ADDRESS_B),
      ],
    },
    {
      rows: [
        volumeRow("a-one.example", 90),
        volumeRow("a-two.example", 90),
        volumeRow("a-three.example", 90),
        volumeRow("b-one.example", 10),
      ],
    },
  );
  const a = derived.rows.find((row) => row.address === ADDRESS_A);
  assert.equal(a.hosts, 3);
  assert.equal(a.distinctIncomes, 1);
  assert.equal(a.incomeUsd, 90, "the repeated figure is one income, not 3 × 90");
  assert.equal(
    derived.rows.reduce((sum, row) => sum + row.incomeUsd, 0),
    100,
    "the payee total counts three hosts once, and two payees once each",
  );

  // Two distinct incomes are two separately-accounted products of one seller, and they sum.
  const split = reDerivePayeeIncome(
    { rows: [sweepRow("s-one.example", ADDRESS_A), sweepRow("s-two.example", ADDRESS_A)] },
    { rows: [volumeRow("s-one.example", 153_898), volumeRow("s-two.example", 149_430)] },
  );
  assert.equal(split.rows[0].incomeUsd, 303_328);
});

test("#813 the repeat warning is required on every earnings surface, and the wording is what is checked", () => {
  const unwarned = '<td className="num">{money(row.income7dUsd)}</td>';
  const missing = warningMissing(unwarned);
  assert.deepEqual(missing, [
    "repeated on each of its",
    "it is not one figure per host",
    "Summing a payee's hosts would count the same income again",
  ]);

  const sharedConstant = '<p data-income-repeat-sentence><strong>Income is per payee.</strong> {INCOME_REPEAT_WARNING}</p>';
  assert.deepEqual(warningMissing(sharedConstant), []);

  const numeric = "Income is the payee's total, repeated on each of its 2 hosts — it is not 2 times that figure";
  // The numeric sentence carries the first clause; it is only accepted when the surface also imports the constant.
  assert.equal(warningMissing(numeric).length, 2);

  // And the real pages: each surface that prints a per-payee or per-host figure carries the warning.
  const surfaces = earningsSurfaces();
  assert.ok(surfaces.length >= 5, `expected the market surfaces to be covered, found ${surfaces.length}`);
  for (const file of surfaces) {
    assert.deepEqual(warningMissing(readFileSync(file, "utf8")), [], `${file} publishes income without the repeat warning`);
  }
});

test("#813 the committed artefact passes the whole guard", () => {
  const summary = checkIncomePerPayee();
  assert.ok(summary.incomeUsd > 0);
  assert.ok(summary.payees > 1_000);
  assert.ok(summary.multiHostPayees > 0, "the data still has multi-host payees to count once");
  assert.ok(summary.multiHostRepeated > 0, "the data still repeats one income figure across hosts (R148)");
  assert.ok(summary.topShare > 0.5, "one payee holds most of the measured income");
  assert.ok(summary.surfaces >= 5);

  const artefact = read("apps/console/src/lib/market-payees.generated.json");
  assert.equal(artefact.totals.incomeUsd, summary.incomeUsd, "the total is the artefact's own row sum");
  const rowSum = Math.round(artefact.payees.reduce((sum, row) => sum + row.incomeUsd, 0) * 100) / 100;
  assert.equal(rowSum, artefact.totals.incomeUsd, "the payee income total re-derives from the artefact");
});
