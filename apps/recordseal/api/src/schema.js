/**
 * The RecordSeal answer/receipt contract, version 1.
 *
 * Locked here so the Worker, the MCP server and any verifier agree on one shape:
 * `schema/answer.v1.schema.json` is the JSON Schema; this module is the code that
 * builds answers in that shape and the validator the tests run against it.
 *
 * The answer stance is the plan's: report what was found and which sources were
 * checked. `conclusion` is always null. No safety, lien-free, credit, eligibility or
 * dispatch verdict is computed anywhere in this file.
 */

export const ANSWER_SCHEMA = "recordseal.answer.v1";
export const RECEIPT_SCHEMA = "recordseal.receipt.v1";

/** The entity types the v1 contract names. */
export const ENTITY_TYPES = ["parcel", "company", "entity", "address"];

/** The sources the v1 contract knows about. None is ingested yet. */
export const SOURCE_CLASSES = ["property", "court", "traffic", "sanctions", "registry"];

export const STATUSES = ["found", "not-found-in-checked-sources", "incomplete-coverage"];

/**
 * The coverage statement a v1 answer carries until real ingestion exists. It is the
 * honest part of the answer: the API is live, the data is not.
 */
export const V1_LIMITATIONS = [
  "No data source is ingested yet; this answer was produced from the v1 contract's empty source set.",
  "The answer names what was found and which sources were checked; it is not a safety, lien-free, credit, eligibility or dispatch verdict.",
  "The receipt is signed with an Ed25519 key (JWS compact serialization, alg EdDSA) by the issuer; the signature proves the issuer signed this payload, not that the source data are true or complete.",
];

export const V1_UNCHECKED_SOURCES = [...SOURCE_CLASSES];

/**
 * Build an answer for an entity query.
 *
 * `sources` is the list of source records that matched (empty until ingestion exists).
 * `checkedSources` names the sources that were actually consulted; `uncheckedSources`
 * names the ones that were not. A source with no approved licence row is never
 * "checked" — it is listed as unchecked with the reason.
 */
export function buildAnswer({ entity, id, jurisdiction, matched, sources = [], checkedSources = [], uncheckedSources = V1_UNCHECKED_SOURCES, limitations = V1_LIMITATIONS }) {
  const checked = [...new Set(checkedSources)];
  const unchecked = [...new Set(uncheckedSources)].filter((value) => !checked.includes(value));
  const facts = [];
  for (const source of sources) {
    const sourceId = source.source_id ?? source.source_class;
    for (const fact of source.facts ?? source.claims ?? []) {
      facts.push({
        name: fact.name,
        value: fact.value,
        source_id: fact.source_id ?? sourceId,
        source_class: source.source_class,
        retrieved_at: source.retrieved_at,
        match_confidence: fact.match_confidence ?? source.match_confidence,
      });
    }
  }
  // Coverage governs the status: if any source was not checked, the answer is
  // incomplete-coverage even when facts were found in the sources that were checked.
  // Only when every source was checked can the answer be found or not-found.
  const status = unchecked.length > 0
    ? "incomplete-coverage"
    : matched || facts.length > 0
      ? "found"
      : "not-found-in-checked-sources";
  return {
    schema: ANSWER_SCHEMA,
    answer: {
      status,
      facts,
      conclusion: null,
      coverage: {
        checked_sources: checked,
        unchecked_sources: unchecked,
        limitations: [...limitations],
      },
    },
    subject: { entity, id, jurisdiction: jurisdiction ?? null },
  };
}

/** A compact, stable description of the contract for /health and for the MCP server. */
export function contractSummary() {
  return {
    answer_schema: ANSWER_SCHEMA,
    receipt_schema: RECEIPT_SCHEMA,
    entity_types: [...ENTITY_TYPES],
    source_classes: [...SOURCE_CLASSES],
    statuses: [...STATUSES],
    conclusion: null,
    query_cost_credits: 1,
    trial_credits: 50,
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkKeys(object, allowed, where, problems) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) problems.push(`${where}: unexpected field "${key}"`);
  }
  for (const key of allowed) {
    if (!(key in object)) problems.push(`${where}: missing field "${key}"`);
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function checkStringArray(coverage, where, problems) {
  for (const key of ["checked_sources", "unchecked_sources", "limitations"]) {
    const value = coverage[key];
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      problems.push(`${where}.${key}: must be an array of strings`);
    }
  }
}
const HEX64_RE = /^[0-9a-f]{64}$/;
const RID_RE = /^rsr_[0-9a-f]{24}$/;
const JWS_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const ED25519_SIG_RE = /^[A-Za-z0-9_-]{86}$/;

function checkLicenceCheck(licence, where, problems) {
  if (!isPlainObject(licence)) {
    problems.push(`${where}: licence_check is not an object`);
    return;
  }
  checkKeys(
    licence,
    ["source_class", "licence_id", "version", "terms_sha256", "checked_at", "permits", "attribution_required", "attribution_text", "expiry_ok"],
    where,
    problems,
  );
  if (typeof licence.source_class !== "string" || licence.source_class.trim() === "") problems.push(`${where}.source_class: must be a non-empty string`);
  if (typeof licence.licence_id !== "string" || licence.licence_id.trim() === "") problems.push(`${where}.licence_id: must be a non-empty string`);
  if (typeof licence.version !== "string" || licence.version.trim() === "") problems.push(`${where}.version: must be a non-empty string`);
  if (typeof licence.terms_sha256 !== "string" || !HEX64_RE.test(licence.terms_sha256)) problems.push(`${where}.terms_sha256: not a sha256 hex`);
  if (typeof licence.checked_at !== "string" || !DATE_RE.test(licence.checked_at)) problems.push(`${where}.checked_at: not a date-time`);
  if (!isPlainObject(licence.permits)) problems.push(`${where}.permits: not an object`);
  else {
    checkKeys(licence.permits, ["commercial_use", "redistribution", "derivative"], `${where}.permits`, problems);
    for (const key of ["commercial_use", "redistribution", "derivative"]) {
      if (typeof licence.permits[key] !== "boolean") problems.push(`${where}.permits.${key}: not a boolean`);
    }
  }
  if (typeof licence.attribution_required !== "boolean") problems.push(`${where}.attribution_required: not a boolean`);
  if (typeof licence.expiry_ok !== "boolean") problems.push(`${where}.expiry_ok: not a boolean`);
  if (licence.attribution_text !== null && typeof licence.attribution_text !== "string") problems.push(`${where}.attribution_text: not a string or null`);
  if (licence.attribution_required === true && (typeof licence.attribution_text !== "string" || licence.attribution_text.trim() === "")) {
    problems.push(`${where}.attribution_text: required when attribution_required is true`);
  }
}

/**
 * Validate an answer object against the v1 contract. Returns a list of problems; empty
 * means the shape is the locked one. This is the code twin of
 * `schema/answer.v1.schema.json`; a test checks the two agree on a valid answer and on
 * each deliberate break.
 */
export function validateAnswer(answer) {
  const problems = [];
  if (!isPlainObject(answer)) return ["answer is not an object"];
  checkKeys(answer, ["schema", "answer", "credits_used", "credits_remaining", "_provenance"], "answer", problems);
  if (answer.schema !== ANSWER_SCHEMA) problems.push(`schema: expected ${ANSWER_SCHEMA}`);

  const inner = answer.answer;
  if (!isPlainObject(inner)) {
    problems.push("answer.answer: not an object");
  } else {
    checkKeys(inner, ["status", "facts", "conclusion", "coverage"], "answer.answer", problems);
    if (!STATUSES.includes(inner.status)) problems.push(`answer.status: not one of ${STATUSES.join(", ")}`);
    if (inner.conclusion !== null) problems.push("answer.conclusion: must be null");
    if (!Array.isArray(inner.facts)) problems.push("answer.facts: not an array");
    else {
      inner.facts.forEach((fact, i) => {
        const where = `answer.facts[${i}]`;
        if (!isPlainObject(fact)) {
          problems.push(`${where}: not an object`);
          return;
        }
        checkKeys(fact, ["name", "value", "source_id", "source_class", "retrieved_at", "match_confidence"], where, problems);
        if (typeof fact.source_id !== "string" || fact.source_id.length === 0) problems.push(`${where}.source_id: not a non-empty string`);
        if (typeof fact.source_class !== "string" || fact.source_class.length === 0) problems.push(`${where}.source_class: not a non-empty string`);
        if (typeof fact.retrieved_at !== "string" || !DATE_RE.test(fact.retrieved_at)) problems.push(`${where}.retrieved_at: not a date-time`);
        if (typeof fact.match_confidence !== "number" || fact.match_confidence < 0 || fact.match_confidence > 1) problems.push(`${where}.match_confidence: not in [0,1]`);
      });
    }
    if (!isPlainObject(inner.coverage)) problems.push("answer.coverage: not an object");
    else {
      checkKeys(inner.coverage, ["checked_sources", "unchecked_sources", "limitations"], "answer.coverage", problems);
      checkStringArray(inner.coverage, "answer.coverage", problems);
    }
  }

  if (!Number.isInteger(answer.credits_used) || answer.credits_used < 0) problems.push("credits_used: not a non-negative integer");
  if (!Number.isInteger(answer.credits_remaining) || answer.credits_remaining < 0) problems.push("credits_remaining: not a non-negative integer");

  const p = answer._provenance;
  if (!isPlainObject(p)) {
    problems.push("_provenance: not an object");
    return problems;
  }
  checkKeys(p, ["schema", "rid", "iss", "iat", "exp", "subject", "answer_sha256", "sources", "coverage", "licence_check", "signature", "jws"], "_provenance", problems);
  if (p.schema !== RECEIPT_SCHEMA) problems.push(`_provenance.schema: expected ${RECEIPT_SCHEMA}`);
  if (typeof p.rid !== "string" || !RID_RE.test(p.rid)) problems.push("_provenance.rid: not rsr_<24 hex>");
  if (p.iss !== "recordseal.app") problems.push("_provenance.iss: expected recordseal.app");
  if (typeof p.iat !== "string" || !DATE_RE.test(p.iat)) problems.push("_provenance.iat: not a date-time");
  if (typeof p.exp !== "string" || !DATE_RE.test(p.exp)) problems.push("_provenance.exp: not a date-time");
  if (!isPlainObject(p.subject)) problems.push("_provenance.subject: not an object");
  else checkKeys(p.subject, ["entity", "id", "jurisdiction"], "_provenance.subject", problems);
  if (typeof p.answer_sha256 !== "string" || !HEX64_RE.test(p.answer_sha256)) problems.push("_provenance.answer_sha256: not a sha256 hex");
  if (!Array.isArray(p.sources)) problems.push("_provenance.sources: not an array");
  else {
    p.sources.forEach((source, i) => {
      const where = `_provenance.sources[${i}]`;
      if (!isPlainObject(source)) {
        problems.push(`${where}: not an object`);
        return;
      }
      checkKeys(source, ["source_id", "source_class", "native_id", "retrieved_at", "raw_sha256", "match_confidence", "coverage_limitation", "licence_check"], where, problems);
      if (typeof source.source_id !== "string" || source.source_id.length === 0) problems.push(`${where}.source_id: not a non-empty string`);
      if (typeof source.source_class !== "string" || source.source_class.length === 0) problems.push(`${where}.source_class: not a non-empty string`);
      if (typeof source.retrieved_at !== "string" || !DATE_RE.test(source.retrieved_at)) problems.push(`${where}.retrieved_at: not a date-time`);
      if (typeof source.match_confidence !== "number" || source.match_confidence < 0 || source.match_confidence > 1) problems.push(`${where}.match_confidence: not in [0,1]`);
      if (typeof source.raw_sha256 !== "string" || !HEX64_RE.test(source.raw_sha256)) problems.push(`${where}.raw_sha256: not a sha256 hex`);
      checkLicenceCheck(source.licence_check, `${where}.licence_check`, problems);
    });
  }
  if (!isPlainObject(p.coverage)) problems.push("_provenance.coverage: not an object");
  else {
    checkKeys(p.coverage, ["checked_sources", "unchecked_sources", "limitations"], "_provenance.coverage", problems);
    checkStringArray(p.coverage, "_provenance.coverage", problems);
  }
  if (!isPlainObject(p.licence_check)) problems.push("_provenance.licence_check: not an object");
  else {
    checkKeys(p.licence_check, ["status", "sources"], "_provenance.licence_check", problems);
    if (!["all-sources-approved", "no-sources-checked"].includes(p.licence_check.status)) problems.push("_provenance.licence_check.status: unexpected value");
    if (!Array.isArray(p.licence_check.sources)) problems.push("_provenance.licence_check.sources: not an array");
  }
  if (!isPlainObject(p.signature)) problems.push("_provenance.signature: not an object");
  else {
    checkKeys(p.signature, ["alg", "kid", "value"], "_provenance.signature", problems);
    if (p.signature.alg !== "EdDSA") problems.push("_provenance.signature.alg: expected EdDSA");
    if (typeof p.signature.kid !== "string" || p.signature.kid.trim() === "") problems.push("_provenance.signature.kid: must be a non-empty string");
    if (typeof p.signature.value !== "string" || !ED25519_SIG_RE.test(p.signature.value)) problems.push("_provenance.signature.value: not a base64url Ed25519 signature");
  }
  if (typeof p.jws !== "string" || !JWS_RE.test(p.jws)) problems.push("_provenance.jws: not a compact JWS");
  return problems;
}
