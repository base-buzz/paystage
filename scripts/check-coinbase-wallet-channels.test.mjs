#!/usr/bin/env node
/**
 * #1589's proof: the Coinbase Wallet placement guard bites on "Base App mini app" as an x402 seller and stays
 * silent on the honest sentence, the record re-derives, and the committed surfaces pass.
 *
 *   node --test scripts/check-coinbase-wallet-channels.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkRecord, scanText } from "./check-coinbase-wallet-channels.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = JSON.parse(readFileSync(resolve(ROOT, "apps/console/src/lib/coinbase-wallet-channels.generated.json"), "utf8"));

test("trips on 'Base App mini app' used as an x402 seller", () => {
  const violations = scanText("sport.fun is a Base App mini app that sells x402 data.", "fixture.tsx");
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "base-app-mini-app-seller");
});

test("trips on a claimed mini-app x402 rail", () => {
  const violations = scanText("The Base App mini app x402 rail pays sellers inside the wallet.", "fixture.tsx");
  assert.ok(violations.some((v) => v.rule === "mini-app-x402-rail"), JSON.stringify(violations));
});

test("trips on 'Coinbase Wallet has no x402'", () => {
  const violations = scanText("Coinbase Wallet has no x402 support for agents.", "fixture.tsx");
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "coinbase-wallet-has-no-x402");
});

test("trips on in-wallet demand claimed missing from the on-chain counts", () => {
  const violations = scanText("In-wallet demand is missing from the on-chain counts.", "fixture.tsx");
  assert.equal(violations.length, 1);
  assert.equal(violations[0].rule, "in-wallet-demand-missing");
});

test("trips on a hidden in-wallet demand claim", () => {
  const violations = scanText("There is hidden in-wallet demand the board cannot see.", "fixture.tsx");
  assert.ok(violations.some((v) => v.rule === "hidden-in-wallet-demand"), JSON.stringify(violations));
});

test("passes on the honest sentences", () => {
  const honest = [
    "There is no mini-app x402 rail.",
    "Base App mini apps are sunset, so sport.fun is a Coinbase Wallet app link, not an x402 seller.",
    "In-wallet settlements are already in the on-chain counts, and nothing tags them by wallet app.",
    "Coinbase Wallet's x402 buyer channels are Wallet MCP (a Bazaar listing), Coinbase MCP (the curated catalog) and a web app's useX402 (any 402 URL).",
  ];
  for (const line of honest) assert.deepEqual(scanText(line, "fixture.tsx"), [], line);
});

test("a comment is not copy", () => {
  assert.deepEqual(scanText("// Base App mini app as an x402 seller was the old label", "fixture.ts"), []);
});

test("the committed record names the label, three gated channels and on-chain settlement", () => {
  assert.deepEqual(checkRecord(RECORD), []);
});

test("a record that calls a mini app an x402 rail is refused", () => {
  const broken = structuredClone(RECORD);
  broken.settlement.miniAppX402Rail = true;
  assert.ok(checkRecord(broken).some((problem) => /mini-app x402 rail/.test(problem)));
});

test("a record with a renamed gate or a short catalog is refused", () => {
  const renamed = structuredClone(RECORD);
  renamed.channels.find((channel) => channel.key === "walletMcp").gateShort = "the marketplace";
  assert.ok(checkRecord(renamed).some((problem) => /walletMcp gate/.test(problem)));
  const short = structuredClone(RECORD);
  short.channels.find((channel) => channel.key === "coinbaseMcp").catalogProviders.pop();
  assert.ok(checkRecord(short).some((problem) => /7 providers|omits/.test(problem)));
});
