/**
 * RecordSeal API Worker.
 *
 * Routes (all JSON over HTTPS):
 *   GET  /health                                — liveness and configuration booleans (never a secret value)
 *   GET  /.well-known/recordseal-receipt-key.json — public JWKS for Ed25519 receipt verification
 *   POST /v1/keys/trial                         — issue a trial API key (50 credits, no card)
 *   POST /v1/query/entity                       — 1 credit; a schema-matched answer with a signed receipt
 *
 * The receipt is signed with an Ed25519 key as a compact JWS (`alg: EdDSA`, `kid`) over
 * the canonical JSON payload. The licence gate is fail-closed against the authoritative
 * licence row (`RECORDSEAL_LICENCES`): a missing, unclear, expired, past-review or
 * unapproved row blocks the receipt and the paid answer before any credit is spent.
 *
 * Not built yet: real data ingestion, Stripe billing, a populated
 * recordseal_license_checks register, the other planned endpoints (/v1/synthesize,
 * /v1/bounty, /v1/watchdogs). Nothing here claims otherwise: /health lists the contract
 * and the unimplemented surface, and the answer's coverage says no source is ingested.
 */

import { buildAnswer, contractSummary, ENTITY_TYPES, validateAnswer } from "./schema.js";
import { buildReceipt, RECEIPT_ALG, RECEIPT_SCHEMA } from "./receipt.js";
import { authenticate, createKeyStore, mintTrialKey, QUERY_COST, spendCredits } from "./keys.js";
import { checkLicences, createLicenceStore } from "./licence.js";
import { JWKS_PATH, RECEIPT_KID_DEFAULT, publishedJwks, signingKeyFromEnv } from "./signing.js";

const SERVICE = "recordseal-api";
const SERVICE_VERSION = "0.1.0";

/** Sources the v1 contract knows about; none is ingested yet. */
const NOT_IMPLEMENTED = [
  "data ingestion (no source is ingested; answers carry an empty source set)",
  "Stripe credit billing and top-up (a zero balance returns 402 with no top-up URL)",
  "a populated recordseal_license_checks register (licence rows are read from RECORDSEAL_LICENCES; no rows exist yet)",
  "POST /v1/synthesize",
  "POST /v1/bounty",
  "POST /v1/watchdogs",
];

const MAX_BODY_BYTES = 16 * 1024;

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
  const { email, use_case: useCase } = body.value;
  if (email !== undefined && (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email))) {
    return error(400, "invalid_request", "email must be a valid address when provided.");
  }
  if (useCase !== undefined && (typeof useCase !== "string" || useCase.length > 500)) {
    return error(400, "invalid_request", "use_case must be a string of at most 500 characters.");
  }
  if (!env?.RECORDSEAL_KEYS) {
    return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");
  }
  const { key, record } = await mintTrialKey({ useCase: useCase ?? null });
  await createKeyStore(env.RECORDSEAL_KEYS).put(record);
  return json(201, {
    api_key: key,
    key_prefix: record.key_prefix,
    credits: record.credits_remaining,
    credits_granted: record.credits_granted,
    created_at: record.created_at,
    trial: true,
    note: "The key is shown once. Send it as Authorization: Bearer <api_key>. 1 credit = $0.01 is the planned price; top-up billing is not implemented yet.",
  });
}

/**
 * Resolve the source records that would contribute to this answer.
 *
 * The v1 Worker has no data ingestion yet, so the default is an empty list. A test or a
 * future ingestion adapter may pass `env.RECORDSEAL_SOURCE_PROVIDER(query, env)` — never
 * client input — returning source records each carrying a compact `licence_check`. Every
 * returned source is subject to the licence-row gate before any credit is spent or any
 * receipt is signed.
 */
async function resolveContributingSources(query, env) {
  const provider = env?.RECORDSEAL_SOURCE_PROVIDER;
  if (typeof provider !== "function") return [];
  const result = await provider(query, env);
  if (!Array.isArray(result)) throw new Error("RECORDSEAL_SOURCE_PROVIDER must return an array");
  return result;
}

function receiptSource(source) {
  return {
    source_class: source.source_class,
    native_id: source.native_id,
    retrieved_at: source.retrieved_at,
    raw_sha256: source.raw_sha256,
    match_confidence: source.match_confidence,
    coverage_limitation: source.coverage_limitation ?? null,
    licence_check: source.licence_check,
  };
}

async function handleQueryEntity(request, env) {
  const signing = await signingKeyFromEnv(env);
  if (!signing) {
    return error(503, "receipt_signing_unavailable", "The Ed25519 receipt signing key is not configured on this deployment.");
  }
  if (!env?.RECORDSEAL_KEYS) return error(503, "storage_unavailable", "Key storage is not configured on this deployment.");

  const auth = await authenticate(request.headers.get("authorization"), createKeyStore(env.RECORDSEAL_KEYS));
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

  // Resolve contributing sources and run the mandatory licence gate BEFORE spending a
  // credit or signing anything. Missing/invalid rows fail closed: 503, no receipt, no spend.
  const contributingSources = await resolveContributingSources(body.value, env);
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

  const spend = spendCredits(auth.account, QUERY_COST);
  if (!spend.ok) return error(spend.status, spend.code, spend.message);

  const checkedSources = [...new Set(contributingSources.map((source) => source.source_class).filter((value) => typeof value === "string"))];
  const matched = contributingSources.some(
    (source) => source.matched === true || (Array.isArray(source.facts) && source.facts.length > 0),
  );
  const built = buildAnswer({
    entity,
    id,
    jurisdiction: jurisdiction ?? null,
    matched,
    sources: contributingSources,
    checkedSources,
  });

  const receiptSources = contributingSources.map(receiptSource);
  const receipt = await buildReceipt({
    answer: built.answer,
    subject: built.subject,
    sources: receiptSources,
    coverage: built.answer.coverage,
    licenceSources: receiptSources.map((source) => source.licence_check),
    privateKey: signing.privateKey,
    kid: signing.kid,
  });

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

  await createKeyStore(env.RECORDSEAL_KEYS).put(spend.account);
  return json(200, response);
}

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
  } else if (path === "/v1/keys/trial") {
    response = request.method === "POST" ? await handleTrialKey(request, env) : error(405, "method_not_allowed", "Use POST /v1/keys/trial.", {}, { allow: "POST" });
  } else if (path === "/v1/query/entity") {
    response = request.method === "POST" ? await handleQueryEntity(request, env) : error(405, "method_not_allowed", "Use POST /v1/query/entity.", {}, { allow: "POST" });
  } else if (["/", "/v1", "/v1/", "/openapi.json", "/llms.txt"].includes(path)) {
    response = error(404, "not_found", "See GET /health for the implemented routes and the contract.");
  } else {
    response = error(404, "not_found", `Unknown route. Implemented: GET /health, GET ${JWKS_PATH}, POST /v1/keys/trial, POST /v1/query/entity.`);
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
