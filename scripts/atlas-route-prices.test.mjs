#!/usr/bin/env node
/**
 * Tests for the atlas route prices (#1326 / R428): document price from `x-payment-info`, challenge price converted by
 * the asset's decimals, disagreement detection, and the committed R428 capture.
 *
 *   node --test scripts/atlas-route-prices.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ASSET_DECIMALS,
  DOC_PRICE_AUTHORITY_NOTE,
  canonicalDecimal,
  challengePriceOf,
  challengeWithoutDocumentPriceRows,
  convertAtomicAmount,
  deriveRoutePriceRow,
  disagreementRows,
  parseDocumentPrice,
  pricesAgree,
  resolveAssetDecimals,
  sortRoutePriceRows,
} from "./lib/atlas-route-prices.mjs";
import { buildAtlasRoutePrices } from "./gen-atlas-route-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/atlas-route-prices.json"), "utf8"));
const snapshot = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/atlas-route-prices.generated.json"), "utf8"));

const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_SOL = "So11111111111111111111111111111111111111112";
const BASE_WETH = "0x4200000000000000000000000000000000000006";

test("canonical decimal normalisation trims without rounding", () => {
  assert.equal(canonicalDecimal("0.002000"), "0.002");
  assert.equal(canonicalDecimal("1.0"), "1");
  assert.equal(canonicalDecimal(".5"), null);
  assert.equal(canonicalDecimal(0.02), "0.02");
});

test("document price is read from canonical x-payment-info.price.amount only", () => {
  const canonical = parseDocumentPrice({
    "x-payment-info": { price: { mode: "fixed", currency: "USD", amount: "0.002000" }, protocols: [{ x402: {} }] },
  });
  assert.deepEqual(
    { raw: canonical.raw, canonical: canonical.canonical, usd: canonical.usd, currency: canonical.currency, mode: canonical.mode },
    { raw: "0.002000", canonical: "0.002", usd: 0.002, currency: "USD", mode: "fixed" },
  );
  assert.equal(parseDocumentPrice({ "x-payment-info": { price: { mode: "fixed", currency: "USDC", amount: 0.02 } } })?.usd, 0.02);
  assert.equal(parseDocumentPrice({ "x-payment-info": { price: { mode: "dynamic", currency: "USD", amount: "1" } } }), null);
  assert.equal(parseDocumentPrice({ "x-payment-info": { price: "0.05", currency: "USD" } }), null);
  assert.equal(parseDocumentPrice({}), null);
});

test("raw atomic amounts convert by the asset's decimals, never by a blanket 1e6", () => {
  const base = convertAtomicAmount("5000", { asset: BASE_USDC, network: "eip155:8453" });
  assert.equal(base.exact, "0.005");
  assert.equal(base.decimals, 6);
  assert.equal(base.symbol, "USDC");
  assert.equal(base.error, null);

  const solana = convertAtomicAmount("5000", { asset: SOLANA_USDC, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" });
  assert.equal(solana.exact, "0.005", "Solana USDC carries six decimals in its own asset entry");
  assert.equal(solana.decimals, 6);
  assert.equal(solana.error, null);

  const sol = convertAtomicAmount("5000000", { asset: SOLANA_SOL, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" });
  assert.equal(sol.exact, "0.005");
  assert.equal(sol.decimals, 9);

  const eighteen = convertAtomicAmount("5000000000000000", { asset: BASE_WETH, network: "eip155:8453" });
  assert.equal(eighteen.exact, "0.005");
  assert.equal(eighteen.decimals, 18);
  assert.notEqual(eighteen.exact, String(Number("5000000000000000") / 1e6));

  const explicit = convertAtomicAmount("5000000000000000", { asset: "0x00000000000000000000000000000000000000aa", decimals: 18 });
  assert.equal(explicit.exact, "0.005", "an explicit accept decimals is used for an unknown 18-decimal asset");

  const wrongScale = convertAtomicAmount("5000", { asset: "0x00000000000000000000000000000000000000aa", decimals: 18 });
  assert.equal(wrongScale.exact, "0.000000000000005", "the same raw 18-decimal amount is not $0.005");
  assert.notEqual(wrongScale.exact, "0.005");
});

test("an unknown asset without decimals stays unconverted rather than guessing 1e6", () => {
  assert.equal(ASSET_DECIMALS[BASE_USDC.toLowerCase()].decimals, 6);
  assert.equal(resolveAssetDecimals({ asset: "0xdeadbeef", network: "eip155:8453" }), null);
  const result = convertAtomicAmount("5000", { asset: "0xdeadbeef", network: "eip155:8453" });
  assert.equal(result.usd, null);
  assert.equal(result.exact, null);
  assert.equal(result.error, "unknown-asset-decimals");
});

test("priceAgrees compares exact decimal values, not floats", () => {
  assert.equal(pricesAgree({ raw: "0.005", canonical: "0.005" }, "0.005"), true);
  assert.equal(pricesAgree({ raw: "0.010000", canonical: "0.01" }, "0.02"), false);
  assert.equal(pricesAgree({ raw: "0.02", canonical: "0.02" }, "0.02"), true);
  assert.equal(pricesAgree(null, "0.02"), null);
});

test("a disagreement is derived and never dropped or sorted below an agreement", () => {
  const raw = {
    host: "disagree.example",
    method: "POST",
    path: "/price",
    url: "https://disagree.example/price",
    xPaymentInfo: { price: { mode: "fixed", currency: "USD", amount: "0.01" } },
    status: 402,
    challengeSource: "payment-required-header",
    challengeVersion: 2,
    accepts: [{ scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: "20000" }],
    capturedOn: "2026-12-15",
  };
  const row = deriveRoutePriceRow(raw);
  assert.equal(row.docPrice, 0.01);
  assert.equal(row.challengePrice, 0.02);
  assert.equal(row.priceAgrees, false);
  assert.equal(row.agreement, "disagrees");
  assert.match(row.conversionNote, /20000 atomic ÷ 10\^6 = \$0\.02/);
  assert.deepEqual(disagreementRows([row]), [row]);

  const agreed = deriveRoutePriceRow({
    ...raw,
    host: "agree.example",
    xPaymentInfo: { price: { mode: "fixed", currency: "USD", amount: "0.02" } },
  });
  assert.equal(agreed.priceAgrees, true);
  assert.equal(agreed.agreement, "agrees");
  assert.deepEqual(
    sortRoutePriceRows([agreed, row]).map((entry) => entry.host),
    ["disagree.example", "agree.example"],
    "the disagreeing row sorts first",
  );
  assert.equal(sortRoutePriceRows([agreed, row])[0].priceAgrees, false);
});

test("a 402 with no document price still carries a challenge price; a non-402 keeps its document price only", () => {
  const challengeOnly = deriveRoutePriceRow({
    host: "challenge-only.example",
    method: "GET",
    path: "/paid",
    url: "https://challenge-only.example/paid",
    xPaymentInfo: null,
    status: 402,
    accepts: [{ scheme: "exact", network: "eip155:8453", asset: BASE_USDC, amount: "5000" }],
    capturedOn: "2026-12-15",
  });
  assert.equal(challengeOnly.docPrice, null);
  assert.equal(challengeOnly.challengePrice, 0.005);
  assert.equal(challengeOnly.challengePriceText, "$0.005");
  assert.equal(challengeOnly.priceAgrees, null);
  assert.equal(challengeOnly.agreement, "no-document-price");
  assert.equal(challengeWithoutDocumentPriceRows([challengeOnly]).length, 1);

  const noChallenge = deriveRoutePriceRow({
    host: "missing.example",
    method: "POST",
    path: "/resolve",
    url: "https://missing.example/resolve",
    xPaymentInfo: { price: { mode: "fixed", currency: "USD", amount: "0.01" } },
    status: 404,
    accepts: [],
    capturedOn: "2026-12-15",
  });
  assert.equal(noChallenge.docPrice, 0.01);
  assert.equal(noChallenge.challengePrice, null);
  assert.equal(noChallenge.priceAgrees, null);
  assert.equal(noChallenge.agreement, "no-challenge");
});

test("the committed R428 capture derives the exact counts the research reported", () => {
  assert.deepEqual(snapshot, buildAtlasRoutePrices(fixture), "the generated snapshot must equal a fresh derivation");
  assert.equal(snapshot.population.routeRows, 40);
  assert.deepEqual(snapshot.population.probeStatus, { "200": 1, "400": 1, "402": 34, "404": 4 });
  assert.equal(snapshot.source.documentsRead, 100);
  assert.equal(snapshot.source.documentsWithXPaymentInfo, 78);
  assert.equal(snapshot.source.documentsWithAnyX402Mark, 96);
  assert.equal(snapshot.source.markedPaths, 7964);
  assert.equal(snapshot.population.withBothPrices, 23);
  assert.equal(snapshot.population.agrees, 23);
  assert.equal(snapshot.population.disagrees, 0);
  assert.equal(snapshot.population.challengeWithoutDocPrice, 11);
  for (const row of snapshot.rows) {
    assert.ok(Object.prototype.hasOwnProperty.call(row, "docPrice"));
    assert.ok(Object.prototype.hasOwnProperty.call(row, "challengePrice"));
    assert.ok(Object.prototype.hasOwnProperty.call(row, "priceAgrees"));
    assert.equal(row.priceAgrees === null, row.docPrice === null || row.challengePrice === null);
  }
  const answered402 = snapshot.rows.filter((row) => row.challengeStatus === 402);
  assert.equal(answered402.length, 34);
  const noPriceAnswered = answered402.filter((row) => row.docPrice === null);
  assert.equal(noPriceAnswered.length, 11, "11 of the 34 402 answers have no declared price");
  assert.ok(noPriceAnswered.every((row) => row.challengePrice !== null), "every one of those 11 still gets a challenge price");
  assert.equal(snapshot.authority, DOC_PRICE_AUTHORITY_NOTE);
});

test("the two Solana R428 rows convert 5000→$0.005 and 20000→$0.02 by the asset's decimals", () => {
  const solana = snapshot.rows.filter((row) => typeof row.challengeNetwork === "string" && row.challengeNetwork.startsWith("solana:"));
  assert.equal(solana.length, 2);
  assert.deepEqual(
    solana.map((row) => [row.path, row.docPrice, row.challengePriceRaw, row.challengeDecimals, row.challengePrice, row.priceAgrees]),
    [
      ["/v1/solana/token-risk", 0.005, "5000", 6, 0.005, true],
      ["/v1/solana/wallet-snapshot", 0.02, "20000", 6, 0.02, true],
    ],
  );
  assert.match(solana[0].conversionNote, /5000 atomic ÷ 10\^6 = \$0\.005/);
});

test("challengePriceOf chooses the cheapest converted accept and records why it could not convert", () => {
  const multi = challengePriceOf({
    status: 402,
    accepts: [
      { asset: BASE_USDC, amount: "9000", network: "eip155:8453" },
      { asset: SOLANA_USDC, amount: "5000", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" },
    ],
  });
  assert.equal(multi.usd, 0.005);
  assert.equal(multi.asset, SOLANA_USDC);
  assert.equal(multi.accepts, 2);

  const unknown = challengePriceOf({
    status: 402,
    accepts: [{ asset: "0xdeadbeef", amount: "5000", network: "eip155:8453" }],
  });
  assert.equal(unknown.usd, null);
  assert.equal(unknown.error, "unconverted-amount");
});
