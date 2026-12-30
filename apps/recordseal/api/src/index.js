/**
 * RecordSeal API Worker.
 *
 * Routes (all JSON over HTTPS):
 *   GET  /health           — liveness and configuration booleans (never a secret value)
 *   POST /v1/keys/trial    — issue a trial API key (50 credits, no card)
 *   POST /v1/query/entity  — 1 credit; a schema-matched answer with a signed receipt
 *
 * Not built yet: real data ingestion, Stripe billing, licence checks against a stored
 * table, the other planned endpoints (/v1/synthesize, /v1/bounty, /v1/watchdogs).
 * Nothing here claims otherwise: /health lists the contract and the unimplemented
 * surface, and the answer's coverage says no source is ingested.
 */

import { contractSummary, ENTITY_TYPES, SOURCE_CLASSES, validateAnswer } from "./schema.js";
import { buildReceipt, RECEIPT_ALG, RECEIPT_SCHEMA } from "./receipt.js";
import { authenticate, createKeyStore, mintTrialKey, QUERY_COST, spendCredits } from "./keys.js";
import { checkLicences } from "./licence.js";
import { synthesizeEntityAnswer, toReceiptSource } from "./synthesis.js";

const SERVICE = "recordseal-api";
const SERVICE_VERSION = "0.1.0";

/** Sources the v1 contract knows about; none is ingested yet. */
const NOT_IMPLEMENTED = [
  "built-in data ingestion (answers are empty unless a RECORDSEAL_RETRIEVER binding supplies approved records)",
  "Stripe credit billing and top-up (a zero balance returns 402 with no top-up URL)",
  "licence checks against a stored recordseal_license_checks table",
  "POST /v1/synthesize (custom schema endpoint; the entity answer synthesis layer is built)",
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

function secretOf(env) {
  const secret = env?.RECORDSEAL_RECEIPT_SECRET;
  if (typeof secret !== "string" || secret.length < 16) return null;
  return secret;
}

async function handleHealth(env) {
  const secret = secretOf(env);
  const kv = Boolean(env?.RECORDSEAL_KEYS);
  return json(200, {
    ok: true,
    service: SERVICE,
    version: SERVICE_VERSION,
    contract: contractSummary(),
    receipt: {
      alg: RECEIPT_ALG,
      schema: RECEIPT_SCHEMA,
      kid: env?.RECORDSEAL_RECEIPT_KID ?? "hmac-v1",
      configured: Boolean(secret),
    },
    storage: { configured: kv },
    not_implemented: [...NOT_IMPLEMENTED],
  });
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
 * Retrieve candidate records for an entity query when a retriever binding is configured.
 * The retriever may be a function, an object with `retrieve(subject)`, or an array
 * (useful in tests). Without one, the query path has no records and answers an honest
 * empty incomplete-coverage response.
 */
async function retrieveRecords(env, subject) {
  const retriever = env?.RECORDSEAL_RETRIEVER;
  if (retriever === undefined || retriever === null) return { attempted: false, records: [] };
  try {
    let rows;
    if (typeof retriever === "function") rows = await retriever(subject);
    else if (typeof retriever.retrieve === "function") rows = await retriever.retrieve(subject);
    else if (Array.isArray(retriever)) rows = retriever;
    else return { attempted: true, records: [], error: "retriever is not callable" };
    return { attempted: true, records: Array.isArray(rows) ? rows : [] };
  } catch {
    return { attempted: true, records: [], error: "retrieval failed" };
  }
}

async function handleQueryEntity(request, env) {
  const secret = secretOf(env);
  if (!secret) return error(503, "receipt_signing_unavailable", "The receipt secret is not configured on this deployment.");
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

  const subject = { entity, id, jurisdiction: jurisdiction ?? null };
  const retrieval = await retrieveRecords(env, subject);
  if (retrieval.error) {
    return error(503, "retrieval_unavailable", "The record retriever failed; no answer was served and no credit was spent.");
  }

  const spend = spendCredits(auth.account, QUERY_COST);
  if (!spend.ok) return error(spend.status, spend.code, spend.message);

  // Every contributing record must clear the licence gate. A retrieved record whose
  // licence check fails is excluded and its source stays unchecked, so the answer
  // status is incomplete-coverage rather than serving facts from an unlicensed source.
  const contributingSources = [];
  const exclusionLimitations = [];
  for (const record of retrieval.records) {
    if (!record || typeof record !== "object" || typeof record.source_id !== "string" || record.source_id.length === 0 || typeof record.source_class !== "string") {
      exclusionLimitations.push("A retrieved record was malformed (no source_id or source_class) and was excluded.");
      continue;
    }
    const gate = checkLicences([record]);
    if (!gate.ok) {
      const reasons = gate.blockers.map((blocker) => blocker.reason).join("; ");
      exclusionLimitations.push(`Retrieved source ${record.source_id} was excluded because its licence check did not pass (${reasons}).`);
      continue;
    }
    contributingSources.push(record);
  }

  const built = await synthesizeEntityAnswer({
    subject,
    records: contributingSources,
    requestedSources: SOURCE_CLASSES,
    env,
    extraLimitations: exclusionLimitations,
    retrievalAttempted: retrieval.attempted,
  });

  const receiptSources = built.sources.map(toReceiptSource);
  const receipt = await buildReceipt({
    answer: built.answer,
    subject: built.subject,
    sources: receiptSources,
    coverage: built.answer.coverage,
    licenceSources: receiptSources.map((source) => source.licence_check),
    secret,
    kid: env?.RECORDSEAL_RECEIPT_KID ?? "hmac-v1",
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
  } else if (path === "/v1/keys/trial") {
    response = request.method === "POST" ? await handleTrialKey(request, env) : error(405, "method_not_allowed", "Use POST /v1/keys/trial.", {}, { allow: "POST" });
  } else if (path === "/v1/query/entity") {
    response = request.method === "POST" ? await handleQueryEntity(request, env) : error(405, "method_not_allowed", "Use POST /v1/query/entity.", {}, { allow: "POST" });
  } else if (["/", "/v1", "/v1/", "/openapi.json", "/llms.txt"].includes(path)) {
    response = error(404, "not_found", "See GET /health for the implemented routes and the contract.");
  } else {
    response = error(404, "not_found", "Unknown route. Implemented: GET /health, POST /v1/keys/trial, POST /v1/query/entity.");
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
