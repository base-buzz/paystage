#!/usr/bin/env node
/**
 * Local smoke test for the RecordSeal API Worker, through `wrangler dev`.
 *
 *   npm run smoke                 # expects a dev server on http://127.0.0.1:8787
 *   npm run smoke -- --url http://127.0.0.1:8787
 *
 * It exercises the same calls a human or an agent makes: health, the public JWKS,
 * trial key, query, and receipt verification. It needs no secret: a local
 * `wrangler dev` supplies the signing key from .dev.vars, and the smoke verifies the
 * returned receipt against the published Ed25519 JWKS.
 */

import { verifyReceipt } from "../src/receipt.js";

const argUrl = process.argv.indexOf("--url");
const BASE = (argUrl >= 0 ? process.argv[argUrl + 1] : process.env.RECORDSEAL_API_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");

function fail(message) {
  console.error(`smoke: FAIL — ${message}`);
  process.exit(1);
}

async function main() {
  const health = await fetch(`${BASE}/health`);
  if (!health.ok) fail(`GET /health -> ${health.status}`);
  const healthBody = await health.json();
  if (healthBody.ok !== true) fail("health body is not ok");
  if (healthBody.receipt?.alg !== "EdDSA") fail(`receipt alg ${healthBody.receipt?.alg}, expected EdDSA`);
  console.log(`smoke: health ok — contract ${healthBody.contract.answer_schema}, receipt ${healthBody.receipt.alg}`);

  const jwksRes = await fetch(`${BASE}/.well-known/recordseal-receipt-key.json`);
  if (!jwksRes.ok) fail(`GET /.well-known/recordseal-receipt-key.json -> ${jwksRes.status}`);
  const jwks = await jwksRes.json();
  if (!Array.isArray(jwks.keys) || jwks.keys.length === 0) fail("JWKS is empty — no signing key is published");

  const trial = await fetch(`${BASE}/v1/keys/trial`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ use_case: "smoke" }),
  });
  if (trial.status !== 201) fail(`POST /v1/keys/trial -> ${trial.status}: ${await trial.text()}`);
  const trialBody = await trial.json();
  if (!/^rsk_[0-9a-f]{48}$/.test(trialBody.api_key ?? "")) fail("trial key has the wrong shape");
  if (trialBody.credits !== 50) fail(`trial credits ${trialBody.credits}, expected 50`);
  console.log(`smoke: trial key issued — ${trialBody.key_prefix}…, ${trialBody.credits} credits`);

  const query = await fetch(`${BASE}/v1/query/entity`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${trialBody.api_key}` },
    body: JSON.stringify({ entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" }),
  });
  if (query.status !== 200) fail(`POST /v1/query/entity -> ${query.status}: ${await query.text()}`);
  const answer = await query.json();
  if (answer.schema !== "recordseal.answer.v1") fail(`answer schema ${answer.schema}`);
  if (answer.answer?.conclusion !== null) fail("conclusion must be null");
  if (answer.credits_remaining !== 49) fail(`credits_remaining ${answer.credits_remaining}, expected 49`);
  const receipt = answer._provenance;
  if (!receipt || receipt.signature?.alg !== "EdDSA" || typeof receipt.jws !== "string") {
    fail("receipt is missing or not an EdDSA JWS");
  }
  const problems = await verifyReceipt(receipt, answer.answer, jwks);
  if (problems.length > 0) fail(`receipt did not verify: ${problems.join("; ")}`);
  console.log(
    `smoke: query ok — status ${answer.answer.status}, ${answer.answer.facts.length} facts, ` +
      `${answer.answer.coverage.checked_sources.length} checked / ${answer.answer.coverage.unchecked_sources.length} unchecked, ` +
      `receipt ${receipt.rid} (${receipt.signature.alg}, verified against JWKS)`,
  );

  const balanceResponse = await fetch(`${BASE}/v1/credits/balance`, {
    headers: { authorization: `Bearer ${trialBody.api_key}` },
  });
  if (balanceResponse.status !== 200) fail(`GET /v1/credits/balance -> ${balanceResponse.status}: ${await balanceResponse.text()}`);
  const balance = await balanceResponse.json();
  if (balance.credits_remaining !== 49) fail(`balance credits_remaining ${balance.credits_remaining}, expected 49`);
  if (!Array.isArray(balance.ledger) || balance.ledger.length !== 2) fail("balance ledger should hold the trial grant and one query debit");
  console.log(`smoke: balance ok — ${balance.credits_remaining} credits, ${balance.ledger.length} ledger entries`);
  console.log("smoke: PASS");
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
