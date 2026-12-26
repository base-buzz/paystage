#!/usr/bin/env node
/**
 * #1970's proof: the guard bites on a note/page that discounts a wallet because of its funder (or the owner's
 * K level), and stays silent on the honest page that says the link is a funding trace and the tier is per
 * paying wallet.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { scanPageText, checkMappingDoc, findFunderDiscountClaims } from "./check-ax1-key-attribution.mjs";

const HONEST = `The owner→agent link is readable on chain as a funding trace. Funding does not set the price; the tier is per paying wallet — the paying wallet's own $AX1 balance sets it. The $0.02 control funded 8 of 8 by the same wallet.`;

test("trips on a page that says a discounted wallet is discounted because of its funder", () => {
  const problems = scanPageText("<p>A discounted wallet is discounted because of its funder.</p>", "fixture.tsx");
  assert.ok(problems.some((p) => /funder\/owner/.test(p.problem)));
});

test("trips on a page that still says the owner's K level sets the price", () => {
  const problems = scanPageText("<p>The K level that sets the price is the owner's, not the paying wallet's.</p>", "fixture.tsx");
  assert.ok(problems.some((p) => /funder\/owner/.test(p.problem)));
});

test("trips on a page that lists K0 paying wallets without the funding trace and per-paying-wallet facts", () => {
  const problems = scanPageText("<p>K0 paying wallets paid the discounted price at K1.</p>", "fixture.tsx");
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => /funding trace/.test(p.problem)));
  assert.ok(problems.some((p) => /funding does not set the price/.test(p.problem)));
  assert.ok(problems.some((p) => /per paying wallet/.test(p.problem)));
});

test("passes on a page that states the funding trace, the $0.02 control and the per-paying-wallet tier", () => {
  assert.deepEqual(scanPageText(`<p>${HONEST}</p>`, "fixture.tsx"), []);
});

test("allows an explicit negation of the funder-discount claim", () => {
  assert.deepEqual(findFunderDiscountClaims("A discounted wallet is not discounted because of its funder.", "fixture.md"), []);
  assert.deepEqual(scanPageText(`<p>${HONEST} A discounted wallet is not discounted because of its funder.</p>`, "fixture.tsx"), []);
});

test("does not trip on a page with no K level or no wallet/payer", () => {
  assert.deepEqual(scanPageText("<p>K0 is the base level with a weekly scored-run cap.</p>", "fixture.tsx"), []);
  assert.deepEqual(scanPageText("<p>1,215 payer wallets sent USDC to this payee.</p>", "fixture.tsx"), []);
});

test("ignores a K level inside a comment", () => {
  assert.deepEqual(scanPageText(`// K0 paying wallets discounted because of its funder\n<p>hello</p>`, "fixture.tsx"), []);
});

test("the mapping note must carry the public-surface limits, R885 funding trace and per-paying-wallet tier", () => {
  assert.ok(checkMappingDoc("# empty").length > 0);
  const complete = `## What AX1 publishes publicly
- /wallet/<addr>, /agents/<addr> and /keys/<addr> return 307; no public API exists and /api/* return 404.
- The token page has no wallet, owner or agent field.
## The owner→agent link on chain (R885)
The owner→agent link is readable on chain as a funding trace. 0x3dd6f35c88f3ae22feccbde524caf9874aab1af7 held
186,040 $AX1 at the window start (K3). It funded 29 of 48** wallets paying $0.0185, 12 of 14 sampled at $0.019
and 14 of 14 sampled at $0.0195 — and 8 of 8** sampled at the full $0.02.
## What sets the price
Funding does not set the price. The tier is per paying wallet; the paying wallet's own $AX1 balance sets it.
A discounted wallet is not discounted because of its funder.
## The K0-in-discounted-group case
Never claim a discounted wallet is discounted because of its funder.
Sources: R885, R658 and R864.`;
  assert.deepEqual(checkMappingDoc(complete), []);
});
