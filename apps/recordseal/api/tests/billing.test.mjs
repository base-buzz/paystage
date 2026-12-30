import assert from "node:assert/strict";
import { test } from "node:test";

import { call, json, makeEnv, storedAccount, trial, hashKeyForTest } from "./helpers/env.mjs";
import { signStripeWebhook, verifyStripeWebhook, parseStripeSignature } from "../src/stripe.js";
import { LEDGER_SCHEMA } from "../src/ledger.js";

const STRIPE_TEST_KEY = "sk_test_recordseal_unit_fixture";
const WEBHOOK_SECRET = "whsec_recordseal_unit_fixture";

/** A fake Stripe test-mode Checkout Sessions endpoint. No network is touched. */
function fakeStripeFetch({ calls = [], sessionId = "cs_test_recordseal_unit_1" } = {}) {
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url !== "https://api.stripe.com/v1/checkout/sessions") {
      return new Response(JSON.stringify({ error: { message: "unexpected URL" } }), { status: 404 });
    }
    const params = new URLSearchParams(String(init.body ?? ""));
    const amount = Number(params.get("line_items[0][price_data][unit_amount]"));
    const payload = {
      id: sessionId,
      object: "checkout.session",
      mode: params.get("mode"),
      status: "open",
      payment_status: "unpaid",
      url: `https://checkout.stripe.com/c/pay/${sessionId}`,
      amount_total: amount,
      currency: params.get("line_items[0][price_data][currency]"),
      metadata: {
        account_id: params.get("metadata[account_id]"),
        key_hash: params.get("metadata[key_hash]"),
        credits: params.get("metadata[credits]"),
      },
    };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetchImpl, calls };
}

function billingEnv(extra = {}) {
  const stripe = fakeStripeFetch();
  const env = makeEnv({
    RECORDSEAL_STRIPE_SECRET_KEY: STRIPE_TEST_KEY,
    RECORDSEAL_STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RECORDSEAL_STRIPE_FETCH: stripe.fetchImpl,
    ...extra,
  });
  return { env, stripe };
}

async function paidWebhookEvent(env, key, { credits = 500, sessionId = "cs_test_recordseal_unit_1", eventId = "evt_test_recordseal_unit_1", paymentStatus = "paid", amountTotal = credits, currency = "usd", metadataOverride = null } = {}) {
  const keyHash = await hashKeyForTest(key);
  const event = {
    id: eventId,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        mode: "payment",
        status: "complete",
        payment_status: paymentStatus,
        amount_total: amountTotal,
        currency,
        metadata: metadataOverride ?? {
          account_id: `rsa_${keyHash.slice(0, 16)}`,
          key_hash: keyHash,
          credits: String(credits),
        },
      },
    },
  };
  const rawBody = JSON.stringify(event);
  const signature = await signStripeWebhook(rawBody, WEBHOOK_SECRET);
  return { rawBody, signature, event };
}

test("trial key needs no card and starts with a 50-credit ledger grant", async () => {
  const env = makeEnv(); // no Stripe configuration at all
  const { response, json: body } = await trial(env, { use_case: "no card trial" });
  assert.equal(response.status, 201);
  assert.equal(body.trial, true);
  assert.equal(body.credits, 50);
  assert.match(body.api_key, /^rsk_[0-9a-f]{48}$/);

  const balance = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${body.api_key}` } }),
  );
  assert.equal(balance.schema, LEDGER_SCHEMA);
  assert.equal(balance.credits_remaining, 50);
  assert.equal(balance.credits_granted, 50);
  assert.equal(balance.credits_purchased, 0);
  assert.equal(balance.trial, true);
  assert.equal(balance.ledger.length, 1);
  assert.equal(balance.ledger[0].type, "trial_grant");
  assert.equal(balance.ledger[0].credits_delta, 50);
  assert.equal(balance.ledger[0].balance_after, 50);
});

test("a test-mode checkout buys credits, the signed webhook credits the key once, and a query debits one", async () => {
  const { env, stripe } = billingEnv();
  const { json: trialBody } = await trial(env, {});
  const key = trialBody.api_key;
  const keyHash = await hashKeyForTest(key);

  // 1. Create a test-mode Stripe Checkout Session for 500 credits ($5.00).
  const checkout = await call(env, "/v1/credits/checkout", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { credits: 500 },
  });
  assert.equal(checkout.status, 201);
  const checkoutBody = await json(checkout);
  assert.equal(checkoutBody.mode, "test");
  assert.equal(checkoutBody.credits, 500);
  assert.equal(checkoutBody.amount_cents, 500);
  assert.equal(checkoutBody.currency, "usd");
  assert.equal(checkoutBody.price_per_credit_cents, 1);
  assert.match(checkoutBody.id, /^cs_test_/);
  assert.match(checkoutBody.url, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);

  // The Stripe request is a test-mode payment in USD for one cent per credit, and
  // carries the key hash (never the plaintext key) so the webhook can credit the key.
  assert.equal(stripe.calls.length, 1);
  const call0 = stripe.calls[0];
  assert.equal(call0.init.headers.authorization, `Bearer ${STRIPE_TEST_KEY}`);
  const params = new URLSearchParams(call0.init.body);
  assert.equal(params.get("mode"), "payment");
  assert.equal(params.get("line_items[0][price_data][currency]"), "usd");
  assert.equal(params.get("line_items[0][price_data][unit_amount]"), "500");
  assert.equal(params.get("metadata[key_hash]"), keyHash);
  assert.equal(params.get("metadata[credits]"), "500");
  assert.ok(!String(call0.init.body).includes(key), "the plaintext key must never be sent to Stripe");

  // 2. Stripe delivers the signed paid-checkout webhook in test mode.
  const webhook = await paidWebhookEvent(env, key, { credits: 500, sessionId: checkoutBody.id });
  const credited = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: webhook.rawBody,
    headers: { "stripe-signature": webhook.signature },
  });
  assert.equal(credited.status, 200);
  const creditedBody = await json(credited);
  assert.equal(creditedBody.credited, 500);
  assert.equal(creditedBody.credits_remaining, 550);

  // A replayed webhook is idempotent: no double credit.
  const replay = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: webhook.rawBody,
    headers: { "stripe-signature": webhook.signature },
  });
  assert.equal(replay.status, 200);
  assert.equal((await json(replay)).duplicate, true);

  // 3. The balance is readable per key and shows the purchase in the ledger.
  const balance = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${key}` } }),
  );
  assert.equal(balance.credits_remaining, 550);
  assert.equal(balance.credits_purchased, 500);
  assert.equal(balance.ledger.length, 2);
  assert.equal(balance.ledger[1].type, "purchase");
  assert.equal(balance.ledger[1].credits_delta, 500);
  assert.equal(balance.ledger[1].balance_after, 550);
  assert.equal(balance.ledger[1].stripe_session_id, checkoutBody.id);
  assert.equal(balance.ledger[1].amount_cents, 500);
  assert.equal(balance.ledger[1].currency, "usd");

  // 4. One query debits one credit and appends a query_debit ledger entry.
  const query = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(query.status, 200);
  const answer = await json(query);
  assert.equal(answer.credits_used, 1);
  assert.equal(answer.credits_remaining, 549);

  const after = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${key}` } }),
  );
  assert.equal(after.credits_remaining, 549);
  assert.equal(after.ledger.length, 3);
  assert.equal(after.ledger[2].type, "query_debit");
  assert.equal(after.ledger[2].credits_delta, -1);
  assert.equal(after.ledger[2].balance_after, 549);

  // The stored account agrees with the readable balance.
  const stored = await storedAccount(env, key);
  assert.equal(stored.credits_remaining, 549);
  assert.equal(stored.credits_purchased, 500);
  assert.equal(stored.ledger.length, 3);
});

test("the balance endpoint requires a key and is scoped to that key", async () => {
  const { env } = billingEnv();
  const missing = await call(env, "/v1/credits/balance");
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("www-authenticate"), "Bearer");

  const { json: first } = await trial(env, {});
  const { json: second } = await trial(env, {});
  const firstBalance = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${first.api_key}` } }),
  );
  const secondBalance = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${second.api_key}` } }),
  );
  assert.equal(firstBalance.key_prefix, first.api_key.slice(0, 12));
  assert.equal(secondBalance.key_prefix, second.api_key.slice(0, 12));
  assert.notEqual(firstBalance.account_id, secondBalance.account_id);
  assert.equal(firstBalance.credits_remaining, 50);
  assert.equal(secondBalance.credits_remaining, 50);
});

test("checkout requires a key, validates credits, and reports unconfigured Stripe as 503", async () => {
  const { env } = billingEnv();
  const { json: trialBody } = await trial(env, {});
  const key = trialBody.api_key;

  const noKey = await call(env, "/v1/credits/checkout", { method: "POST", body: { credits: 500 } });
  assert.equal(noKey.status, 401);

  for (const credits of [undefined, 0, 99, 100001, 1.5, "500"]) {
    const bad = await call(env, "/v1/credits/checkout", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: { credits },
    });
    assert.equal(bad.status, 400, `credits=${JSON.stringify(credits)} should be rejected`);
    assert.equal((await json(bad)).error.code, "invalid_request");
  }

  const unconfigured = makeEnv();
  const { json: trial2 } = await trial(unconfigured, {});
  const unavailable = await call(unconfigured, "/v1/credits/checkout", {
    method: "POST",
    headers: { authorization: `Bearer ${trial2.api_key}` },
    body: { credits: 500 },
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await json(unavailable)).error.code, "stripe_unavailable");
});

test("webhook rejects a bad signature, a stale timestamp, an unpaid session and an amount mismatch", async () => {
  const { env } = billingEnv();
  const { json: trialBody } = await trial(env, {});
  const key = trialBody.api_key;

  const webhook = await paidWebhookEvent(env, key, { credits: 500 });

  const badSig = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: webhook.rawBody,
    headers: { "stripe-signature": "t=1,v1=" + "0".repeat(64) },
  });
  assert.equal(badSig.status, 400);
  assert.equal((await json(badSig)).error.code, "invalid_signature");

  const missingSig = await call(env, "/v1/credits/webhook", { method: "POST", rawBody: webhook.rawBody });
  assert.equal(missingSig.status, 400);

  const stale = await paidWebhookEvent(env, key, { credits: 500 });
  const staleSig = await signStripeWebhook(stale.rawBody, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600);
  const staleResponse = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: stale.rawBody,
    headers: { "stripe-signature": staleSig },
  });
  assert.equal(staleResponse.status, 400);

  const unpaid = await paidWebhookEvent(env, key, { credits: 500, paymentStatus: "unpaid" });
  const unpaidResponse = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: unpaid.rawBody,
    headers: { "stripe-signature": unpaid.signature },
  });
  assert.equal(unpaidResponse.status, 200);
  assert.equal((await json(unpaidResponse)).ignored, "payment_not_paid");

  const mismatch = await paidWebhookEvent(env, key, { credits: 500, amountTotal: 499 });
  const mismatchResponse = await call(env, "/v1/credits/webhook", {
    method: "POST",
    rawBody: mismatch.rawBody,
    headers: { "stripe-signature": mismatch.signature },
  });
  assert.equal(mismatchResponse.status, 400);
  assert.equal((await json(mismatchResponse)).error.code, "invalid_event");

  const balance = await json(
    await call(env, "/v1/credits/balance", { headers: { authorization: `Bearer ${key}` } }),
  );
  assert.equal(balance.credits_remaining, 50, "no rejected webhook may credit the key");
});

test("an exhausted balance returns 402 with a Stripe test-mode X-Topup-Url when Stripe is configured", async () => {
  const { env, stripe } = billingEnv();
  const { json: trialBody } = await trial(env, {});
  const key = trialBody.api_key;
  const stored = await storedAccount(env, key);
  stored.credits_remaining = 0;
  env.RECORDSEAL_KEYS.map.set(`key:${stored.key_hash}`, JSON.stringify(stored));

  const response = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(response.status, 402);
  const body = await json(response);
  assert.equal(body.error.code, "insufficient_credits");
  assert.match(response.headers.get("x-topup-url"), /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
  assert.equal(body.error.topup_credits, 500);
  assert.equal(stripe.calls.length, 1);
  const params = new URLSearchParams(stripe.calls[0].init.body);
  assert.equal(params.get("line_items[0][price_data][unit_amount]"), "500");
});

test("webhook verification accepts a valid signature and rejects tampered bodies", async () => {
  const rawBody = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: {} } });
  const signature = await signStripeWebhook(rawBody, WEBHOOK_SECRET);
  const parsed = parseStripeSignature(signature);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.signatures.length, 1);

  const good = await verifyStripeWebhook(rawBody, signature, WEBHOOK_SECRET);
  assert.equal(good.ok, true);
  assert.equal(good.event.id, "evt_1");

  const tampered = await verifyStripeWebhook(rawBody.replace("evt_1", "evt_2"), signature, WEBHOOK_SECRET);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.code, "invalid_signature");

  const wrongSecret = await verifyStripeWebhook(rawBody, signature, "whsec_other");
  assert.equal(wrongSecret.ok, false);
});
