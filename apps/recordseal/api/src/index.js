/**
 * RecordSeal API Worker.
 *
 * Routes (all JSON over HTTPS):
 *   GET  /health                                  — liveness and configuration booleans (never a secret value)
 *   GET  /.well-known/recordseal-receipt-key.json — public JWKS for Ed25519 receipt verification
 *   GET  /v1/catalog                              — public catalogue manifest rows, paginated, no auth
 *   POST /v1/keys/trial                           — issue a trial API key (50 credits, no card)
 *   GET  /v1/credits/balance                      — read this key's credit balance and ledger
 *   POST /v1/credits/checkout                     — create a Stripe prepaid USD credit checkout session
 *   POST /v1/credits/webhook                      — Stripe webhook: credit a paid checkout to its key
 *   POST /v1/query/entity                         — 1 credit; a schema-matched answer with a signed receipt
 *
 * The receipt is signed with an Ed25519 key as a compact JWS (`alg: EdDSA`, `kid`) over
 * the canonical JSON payload. The licence gate is fail-closed against the authoritative
 * licence row (`RECORDSEAL_LICENCES`): a missing, unclear, expired, past-review or
 * unapproved row blocks the receipt and the paid answer before any credit is spent.
 *
 * Not built yet: real data ingestion, a populated recordseal_license_checks register,
 * the other planned endpoints (/v1/synthesize, /v1/bounty, /v1/watchdogs). Nothing here
 * claims otherwise: /health lists the contract and the unimplemented surface, and the
 * answer's coverage says no source is ingested.
 */

import { contractSummary, ENTITY_TYPES, SOURCE_CLASSES, validateAnswer } from "./schema.js";
import { buildReceipt, RECEIPT_ALG, RECEIPT_SCHEMA } from "./receipt.js";
import { handleCatalog } from "./routes/catalog.js";
import { authenticate, createKeyStore, KeyStore, mintTrialKey, QUERY_COST, readBalance } from "./keys.js";
import { checkLicences, createLicenceStore } from "./licence.js";
import { checkTrialRateLimit, TrialRateLimiter } from "./rate-limit.js";
import { JWKS_PATH, RECEIPT_KID_DEFAULT, publishedJwks, signingKeyFromEnv } from "./signing.js";
import { synthesizeEntityAnswer, toReceiptSource } from "./synthesis.js";
import {
  createCheckoutSession,
  CREDIT_PRICE_CENTS,
  isValidCreditPurchase,
  MAX_PURCHASE_CREDITS,
  MIN_PURCHASE_CREDITS,
  stripeConfig,
  topupCreditsFromEnv,
  verifyStripeWebhook,
} from "./stripe.js";

const SERVICE = "recordseal-api";
const SERVICE_VERSION = "0.1.0";

/** Sources the v1 contract knows about; none is ingested yet. */
const NOT_IMPLEMENTED = [
  "data ingestion (no source is ingested; answers carry an empty source set unless a RECORDSEAL_SOURCE_PROVIDER or RECORDSEAL_RETRIEVER binding supplies approved records)",
  "a populated recordseal_license_checks register (licence rows are read from RECORDSEAL_LICENCES; no rows exist yet)",
  "POST /v1/synthesize (custom schema endpoint; the entity answer synthesis layer is built)",
  "POST /v1/bounty",
  "POST /v1/watchdogs",
];

const MAX_BODY_BYTES = 16 * 1024;
const MAX_WEBHOOK_BYTES = 64 * 1024;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verify a Cloudflare Turnstile token when RECORDSEAL_TURNSTILE_SECRET is configured.
 * Without the secret the endpoint keeps its existing programmatic/MCP behaviour; with
 * the secret set, POST /v1/keys/trial refuses to mint a key until siteverify says yes.
 */
async function verifyTurnstile(request, env, token) {
  const secret = String(env?.RECORDSEAL_TURNSTILE_SECRET ?? "").trim();
  if (!secret) return { ok: true, configured: false };
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, code: "turnstile_required", message: "Complete the Cloudflare Turnstile verification first." };
  }
  const form = new URLSearchParams({ secret, response: token });
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) form.set("remoteip", ip);
  const fetchImpl = env?.RECORDSEAL_TURNSTILE_FETCH ?? fetch;
  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!response.ok) {
      return { ok: false, code: "turnstile_unavailable", message: "Human verification could not be checked right now. Try again." };
    }
    const result = await response.json();
    if (!result || result.success !== true) {
      return { ok: false, code: "turnstile_failed", message: "Human verification failed. Complete the Cloudflare Turnstile check and try again." };
    }
    return { ok: true, configured: true };
  } catch {
    return { ok: false, code: "turnstile_unavailable", message: "Human verification could not be checked right now. Try again." };
  }
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function error(status, code, message, extra = {}, headers = {}) {
  return json(status, { error: { code, message, ...extra } }, headers);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  const allowed = String(env?.RECORDSEAL_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowed.includes("*") || allowed.includes(origin)) {
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      vary: "origin",
    };
  }
  return {};
}

async function readText(request, maxBytes) {
  const text = await request.text();
  if (text.length > maxBytes) return { ok: false, status: 413, code: "payload_too_large", message: "Request body is too large." };
  return { ok: true, text };
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: 413, code: "payload_too_large", message: "Request body is too large." };
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, status: 400, code: "invalid_request", message: "Request body must be a JSON object." };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400, code: "invalid_json", message: "Request body is not valid JSON." };
  }
}

async function handleHealth(env) {
  const signing = await signingKeyFromEnv(env);
  const kv = Boolean(env?.RECORDSEAL_KEYS);
  const stripe = stripeConfig(env);
  return json(200, {
    ok: true,
    service: SERVICE,
    version: SERVICE_VERSION,
    contract: contractSummary(),
    receipt: {
      alg: RECEIPT_ALG,
      schema: RECEIPT_SCHEMA,
      kid: signing?.kid ?? (typeof env?.RECORDSEAL_RECEIPT_KID === "string" && env.RECORDSEAL_RECEIPT_KID.trim() ? env.RECORDSEAL_RECEIPT_KID.trim() : RECEIPT_KID_DEFAULT),
      configured: Boolean(signing),
      jwks: JWKS_PATH,
    },
    storage: { configured: kv, licences: Boolean(env?.RECORDSEAL_LICENCES) },
    stripe: {
      configured: stripe.configured,
      mode: stripe.mode,
      webhook_configured: stripe.webhookConfigured,
      price_per_credit_cents: CREDIT_PRICE_CENTS,
      min_purchase_credits: MIN_PURCHASE_CREDITS,
      max_purchase_credits: MAX_PURCHASE_CREDITS,
    },
    not_implemented: [...NOT_IMPLEMENTED],
  });
}

async function handleJwks(env) {
  const keys = await publishedJwks(env);
  return json(
    200,
    { keys, configured: keys.length > 0, alg: RECEIPT_ALG },
    { "cache-control": keys.length > 0 ? "public, max-age=300, s-maxage=300" : "no-store" },
  );
}

async function handleTrialKey(request, env) {
  const body = await readJson(request);
  if (!body.ok) return error(body.status, body.code, body.message);
  const { email, use_case: useCase, turnstile_token: turnstileToken } = body.value;
  if (email !== undefined && (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email))) {
    return error(400, "invalid_request", "email must be a valid address when provided.");
  }
  if (useCase !== undefined && (typeof useCase !== "string" || useCase.length > 500)) {
    return error(400, "invalid_request", "use_case must be a string of at most 500 characters.");
  }
  if (!env?.RECORDSEAL_KEYS) {
    return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");
  }
  const turnstile = await verifyTurnstile(request, env, turnstileToken);
  if (!turnstile.ok) {
    return error(403, turnstile.code, turnstile.message);
  }
  const now = typeof env?.RECORDSEAL_TRIAL_NOW === "function" ? env.RECORDSEAL_TRIAL_NOW() : new Date();
  const quota = await checkTrialRateLimit(request, env, { now });
  if (!quota.ok) {
    return error(
      429,
      "rate_limited",
      quota.message,
      {
        scope: quota.scope,
        limit: quota.limit,
        retry_after_seconds: quota.retry_after_seconds,
        retry_at: quota.retry_at,
      },
      { "retry-after": String(quota.retry_after_seconds) },
    );
  }
  const { key, record } = await mintTrialKey({ useCase: useCase ?? null, now });
  await createKeyStore(env.RECORDSEAL_KEYS).put(record);
  return json(201, {
    api_key: key,
    key_prefix: record.key_prefix,
    credits: record.credits_remaining,
    credits_granted: record.credits_granted,
    created_at: record.created_at,
    trial: true,
    note: "The key is shown once. Send it as Authorization: Bearer <api_key>. 1 credit = $0.01; top up with POST /v1/credits/checkout and read the balance with GET /v1/credits/balance.",
  });
}

async function handleBalance(request, env) {
  if (!env?.RECORDSEAL_KEYS) return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");
  const auth = await authenticate(request.headers.get("authorization"), createKeyStore(env.RECORDSEAL_KEYS));
  if (!auth.ok) {
    const response = error(auth.status, auth.code, auth.message);
    if (auth.status === 401) response.headers.set("www-authenticate", "Bearer");
    return response;
  }
  return json(200, readBalance(auth.account));
}

async function handleCheckout(request, env) {
  const stripe = stripeConfig(env);
  if (!stripe.configured) return error(503, "stripe_unavailable", "Stripe billing is not configured on this deployment.");
  if (!env?.RECORDSEAL_KEYS) return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");
  const auth = await authenticate(request.headers.get("authorization"), createKeyStore(env.RECORDSEAL_KEYS));
  if (!auth.ok) {
    const response = error(auth.status, auth.code, auth.message);
    if (auth.status === 401) response.headers.set("www-authenticate", "Bearer");
    return response;
  }
  const body = await readJson(request);
  if (!body.ok) return error(body.status, body.code, body.message);
  const { credits } = body.value;
  if (!isValidCreditPurchase(credits)) {
    return error(400, "invalid_request", `credits must be an integer between ${MIN_PURCHASE_CREDITS} and ${MAX_PURCHASE_CREDITS}.`);
  }
  try {
    const session = await createCheckoutSession({
      account: auth.account,
      credits,
      secretKey: stripe.secretKey,
      env,
      fetchImpl: env.RECORDSEAL_STRIPE_FETCH ?? fetch,
    });
    return json(201, {
      id: session.id,
      url: session.url,
      mode: stripe.mode,
      credits: session.credits,
      amount_cents: session.amount_cents,
      currency: session.currency,
      price_per_credit_cents: CREDIT_PRICE_CENTS,
      status: session.status,
    });
  } catch (err) {
    console.error("recordseal-api: stripe checkout failed", err instanceof Error ? err.message : String(err));
    return error(502, "stripe_error", "Could not create a Stripe checkout session.");
  }
}

async function handleStripeWebhook(request, env) {
  const stripe = stripeConfig(env);
  if (!stripe.webhookConfigured) return error(503, "stripe_webhook_unavailable", "The Stripe webhook secret is not configured on this deployment.");
  if (!env?.RECORDSEAL_KEYS) return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");
  const raw = await readText(request, MAX_WEBHOOK_BYTES);
  if (!raw.ok) return error(raw.status, raw.code, raw.message);
  const verified = await verifyStripeWebhook(raw.text, request.headers.get("stripe-signature"), stripe.webhookSecret);
  if (!verified.ok) return error(verified.status, verified.code, verified.message);
  const event = verified.event;

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return json(200, { received: true, ignored: typeof event.type === "string" ? event.type : "unknown" });
  }
  const session = event.data?.object ?? {};
  if (session.payment_status !== "paid") {
    return json(200, { received: true, ignored: "payment_not_paid", payment_status: session.payment_status ?? null });
  }
  const keyHash = session.metadata?.key_hash;
  const credits = Number(session.metadata?.credits);
  const amountCents = Number(session.amount_total);
  const currency = String(session.currency ?? "").toLowerCase();
  if (
    typeof session.id !== "string" ||
    session.id.length === 0 ||
    !/^[0-9a-f]{64}$/.test(String(keyHash ?? "")) ||
    !Number.isInteger(credits) ||
    credits <= 0 ||
    amountCents !== credits * CREDIT_PRICE_CENTS ||
    currency !== "usd"
  ) {
    return error(400, "invalid_event", "The checkout session metadata or amount does not match a RecordSeal credit purchase.");
  }

  const store = createKeyStore(env.RECORDSEAL_KEYS);
  const result = await store.purchase(keyHash, {
    credits,
    stripeSessionId: session.id,
    stripeEventId: typeof event.id === "string" ? event.id : null,
    amountCents,
    currency: "usd",
  });
  if (!result.ok) {
    if (result.reason === "unknown_account") return json(200, { received: true, ignored: "unknown_account" });
    if (result.reason === "revoked_account") return json(200, { received: true, ignored: "revoked_account" });
    return error(result.status, result.code, result.message);
  }
  if (result.duplicate) {
    return json(200, { received: true, duplicate: true, credits_remaining: result.account.credits_remaining });
  }
  return json(200, {
    received: true,
    credited: credits,
    credits_remaining: result.account.credits_remaining,
    session_id: session.id,
  });
}

/**
 * Resolve the source records that contribute to this answer.
 *
 * The v1 Worker has no data ingestion yet, so the default is an empty list. A test or a
 * future ingestion adapter may pass `env.RECORDSEAL_SOURCE_PROVIDER(query, env)` — never
 * client input — returning source records each carrying a compact `licence_check`.
 * `env.RECORDSEAL_RETRIEVER` (function(subject), `{ retrieve(subject) }`, or array) is
 * accepted as an alias. Every returned source is subject to the licence-row gate before
 * any credit is spent or any receipt is signed.
 */
async function resolveContributingSources(query, env) {
  const provider = env?.RECORDSEAL_SOURCE_PROVIDER;
  if (typeof provider === "function") {
    try {
      const result = await provider(query, env);
      if (!Array.isArray(result)) throw new Error("RECORDSEAL_SOURCE_PROVIDER must return an array");
      return { attempted: true, records: result };
    } catch {
      return { attempted: true, records: [], error: "retrieval failed" };
    }
  }
  const retriever = env?.RECORDSEAL_RETRIEVER;
  if (retriever === undefined || retriever === null) return { attempted: false, records: [] };
  try {
    let rows;
    if (typeof retriever === "function") rows = await retriever(query);
    else if (typeof retriever.retrieve === "function") rows = await retriever.retrieve(query);
    else if (Array.isArray(retriever)) rows = retriever;
    else return { attempted: true, records: [], error: "retriever is not callable" };
    return { attempted: true, records: Array.isArray(rows) ? rows : [] };
  } catch {
    return { attempted: true, records: [], error: "retrieval failed" };
  }
}

async function handleQueryEntity(request, env) {
  const signing = await signingKeyFromEnv(env);
  if (!signing) {
    return error(503, "receipt_signing_unavailable", "The Ed25519 receipt signing key is not configured on this deployment.");
  }
  if (!env?.RECORDSEAL_KEYS) return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");

  const store = createKeyStore(env.RECORDSEAL_KEYS);
  const auth = await authenticate(request.headers.get("authorization"), store);
  if (!auth.ok) {
    const response = error(auth.status, auth.code, auth.message);
    if (auth.status === 401) response.headers.set("www-authenticate", "Bearer");
    return response;
  }

  const body = await readJson(request);
  if (!body.ok) return error(body.status, body.code, body.message);
  const { entity, id, jurisdiction } = body.value;
  if (typeof entity !== "string" || !ENTITY_TYPES.includes(entity)) {
    return error(400, "invalid_request", `entity must be one of: ${ENTITY_TYPES.join(", ")}.`);
  }
  if (typeof id !== "string" || id.trim() === "" || id.length > 200) {
    return error(400, "invalid_request", "id must be a non-empty string of at most 200 characters.");
  }
  if (jurisdiction !== undefined && (typeof jurisdiction !== "string" || jurisdiction.length > 100)) {
    return error(400, "invalid_request", "jurisdiction must be a string of at most 100 characters.");
  }

  const subject = { entity, id, jurisdiction: jurisdiction ?? null };
  const retrieval = await resolveContributingSources(body.value, env);
  if (retrieval.error) {
    return error(503, "retrieval_unavailable", "The record retriever failed; no answer was served and no credit was spent.");
  }

  // Resolve contributing sources and run the mandatory licence gate BEFORE spending a
  // credit or signing anything. Missing/invalid rows fail closed: 503, no receipt, no spend.
  const contributingSources = retrieval.records;
  const licenceStore = createLicenceStore(env);
  const gate = await checkLicences(contributingSources, { licenceStore, now: new Date() });
  if (!gate.ok) {
    return error(
      503,
      "licence_check_failed",
      "A contributing source does not have an approved licence row; no answer is served and no receipt is signed.",
      { blockers: gate.blockers, review_reopened: gate.reviewReopened },
    );
  }

  const built = await synthesizeEntityAnswer({
    subject,
    records: contributingSources,
    requestedSources: SOURCE_CLASSES,
    env,
    retrievalAttempted: retrieval.attempted,
  });

  const receiptSources = built.sources.map(toReceiptSource);
  const receipt = await buildReceipt({
    answer: built.answer,
    subject: built.subject,
    sources: receiptSources,
    coverage: built.answer.coverage,
    licenceSources: receiptSources.map((source) => source.licence_check),
    privateKey: signing.privateKey,
    kid: signing.kid,
  });

  // Spend the credit atomically only after the answer and receipt are built, so a
  // failed request never charges the key. Concurrent queries serialize in the key's
  // Durable Object and cannot over-spend the balance.
  const spend = await store.consume(auth.account.key_hash, QUERY_COST);
  if (!spend.ok) {
    const extra = {};
    const headers = {};
    if (spend.code === "insufficient_credits") {
      const stripe = stripeConfig(env);
      if (stripe.configured) {
        try {
          const topupCredits = topupCreditsFromEnv(env);
          const session = await createCheckoutSession({
            account: auth.account,
            credits: topupCredits,
            secretKey: stripe.secretKey,
            env,
            fetchImpl: env.RECORDSEAL_STRIPE_FETCH ?? fetch,
          });
          headers["x-topup-url"] = session.url;
          extra.topup_url = session.url;
          extra.topup_credits = topupCredits;
        } catch (err) {
          console.error("recordseal-api: top-up session failed", err instanceof Error ? err.message : String(err));
        }
      }
    }
    const response = error(spend.status, spend.code, spend.message, extra, headers);
    if (spend.status === 401) response.headers.set("www-authenticate", "Bearer");
    return response;
  }

  const response = {
    schema: built.schema,
    answer: built.answer,
    credits_used: QUERY_COST,
    credits_remaining: spend.account.credits_remaining,
    _provenance: receipt,
  };

  const problems = validateAnswer(response);
  if (problems.length > 0) {
    return error(500, "internal_error", "The answer did not match the locked v1 contract.", { problems });
  }

  return json(200, response);
}

export { KeyStore, TrialRateLimiter };

export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const cors = corsHeaders(request, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  let response;
  if (path === "/health") {
    response = request.method === "GET" ? await handleHealth(env) : error(405, "method_not_allowed", "Use GET /health.", {}, { allow: "GET" });
  } else if (path === JWKS_PATH) {
    response =
      request.method === "GET"
        ? await handleJwks(env)
        : error(405, "method_not_allowed", `Use GET ${JWKS_PATH}.`, {}, { allow: "GET" });
  } else if (path === "/v1/catalog") {
    response = request.method === "GET" ? handleCatalog(request) : error(405, "method_not_allowed", "Use GET /v1/catalog.", {}, { allow: "GET" });
  } else if (path === "/v1/keys/trial") {
    response = request.method === "POST" ? await handleTrialKey(request, env) : error(405, "method_not_allowed", "Use POST /v1/keys/trial.", {}, { allow: "POST" });
  } else if (path === "/v1/credits/balance") {
    response = request.method === "GET" ? await handleBalance(request, env) : error(405, "method_not_allowed", "Use GET /v1/credits/balance.", {}, { allow: "GET" });
  } else if (path === "/v1/credits/checkout") {
    response = request.method === "POST" ? await handleCheckout(request, env) : error(405, "method_not_allowed", "Use POST /v1/credits/checkout.", {}, { allow: "POST" });
  } else if (path === "/v1/credits/webhook") {
    response = request.method === "POST" ? await handleStripeWebhook(request, env) : error(405, "method_not_allowed", "Use POST /v1/credits/webhook.", {}, { allow: "POST" });
  } else if (path === "/v1/query/entity") {
    response = request.method === "POST" ? await handleQueryEntity(request, env) : error(405, "method_not_allowed", "Use POST /v1/query/entity.", {}, { allow: "POST" });
  } else if (["/", "/v1", "/v1/", "/openapi.json", "/llms.txt"].includes(path)) {
    response = error(404, "not_found", "See GET /health for the implemented routes and the contract.");
  } else {
    response = error(404, "not_found", `Unknown route. Implemented: GET /health, GET ${JWKS_PATH}, GET /v1/catalog, POST /v1/keys/trial, GET /v1/credits/balance, POST /v1/credits/checkout, POST /v1/credits/webhook, POST /v1/query/entity.`);
  }

  for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
  return response;
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (err) {
      // Log for the operator; return no internals to the caller.
      console.error("recordseal-api: unhandled error", err instanceof Error ? err.message : String(err));
      return json(500, { error: { code: "internal_error", message: "Unexpected error." } });
    }
  },
};
