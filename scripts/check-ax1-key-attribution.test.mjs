#!/usr/bin/env node
/**
 * #1924's proof: the attribution guard bites on a page listing a paying wallet with a K level but no owner/agent
 * statement, and stays silent on the honest page and on a page with no K level.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { scanPageText, checkMappingDoc } from "./check-ax1-key-attribution.mjs";

const HONEST = `The K level is the owner's, not the paying wallet's. The owner wallet holds the $AX1 Key; the paying wallet is the agent's wallet. K0 paying wallets appear in a discounted group because the owner's K level sets the price.`;

test("trips on a page that lists K0 paying wallets without saying whose K level it is", () => {
  const problems = scanPageText("<p>K0 paying wallets paid the discounted price at K1.</p>", "fixture.tsx");
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => /owner/.test(p.problem)));
  assert.ok(problems.some((p) => /agent/.test(p.problem)));
  assert.ok(problems.some((p) => /not the paying wallet/.test(p.problem)));
});

test("passes on a page that states the K level is the owner's, not the paying wallet's", () => {
  assert.deepEqual(scanPageText(`<p>${HONEST}</p>`, "fixture.tsx"), []);
});

test("does not trip on a page with no K level or no wallet/payer", () => {
  assert.deepEqual(scanPageText("<p>K0 is the base level with a weekly scored-run cap.</p>", "fixture.tsx"), []);
  assert.deepEqual(scanPageText("<p>1,215 payer wallets sent USDC to this payee.</p>", "fixture.tsx"), []);
});

test("ignores a K level inside a comment", () => {
  assert.deepEqual(scanPageText(`// K0 paying wallets with no owner statement\n<p>hello</p>`, "fixture.tsx"), []);
});

test("the mapping doc must carry the public-surface limits, mapping and K0 case", () => {
  assert.ok(checkMappingDoc("# empty").length > 0);
  const complete = `## What AX1 publishes publicly
- /wallet/<addr>, /agents/<addr> and /keys/<addr> return 307; no public API exists and /api/* return 404.
- The token page has no wallet, owner or agent field.
## The mapping
The owner holds the Key; the agent wallet pays.
The K level that sets the price is the owner's, not the paying wallet's.
## The K0-in-discounted-group case
The paying wallet is the agent's wallet, while the owner's K level sets the price.
Sources: R658 and R864.`;
  assert.deepEqual(checkMappingDoc(complete), []);
});
