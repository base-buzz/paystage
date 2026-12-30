/**
 * RecordSeal answer synthesis layer.
 *
 * Takes retrieved record objects (from the graph / ingestion layer), reranks them with
 * NVIDIA RAPIDS (a configured GPU microservice) or a deterministic local lexical
 * fallback, and synthesises an answer:
 *
 *   - every claim/fact carries the `source_id` of the retrieved record it came from;
 *   - synthesis goes through NVIDIA NIM when `RECORDSEAL_NIM_API_KEY` is configured;
 *     otherwise it is a deterministic extractive pass over the records' own facts;
 *   - a NIM claim whose `source_id` is not one of the contributing records is dropped,
 *     so a model can never add an unsourced claim;
 *   - when any requested source was not checked, `answer.status` is
 *     `incomplete-coverage`, even if the checked sources returned facts.
 *
 * No safety, lien-free, credit, eligibility or dispatch verdict is ever produced:
 * `conclusion` remains null (enforced by schema.js).
 */

import { checkLicences } from "./licence.js";
import { buildAnswer, SOURCE_CLASSES, V1_LIMITATIONS } from "./schema.js";

export const NIM_DEFAULT_URL = "https://integrate.api.nvidia.com/v1/chat/completions";

const NIM_SYSTEM_PROMPT = [
  "You are RecordSeal's answer synthesis layer.",
  "Return ONLY a JSON object: {\"claims\":[{\"name\":\"...\",\"value\":...,\"source_id\":\"...\"}]}.",
  "Every claim MUST copy a source_id from one of the supplied retrieved records.",
  "Do not invent a claim, do not merge claims from two records, and never output a",
  "safety, lien-free, clear, clean, credit, eligibility or dispatch verdict.",
  "If the supplied records do not support a claim, omit it.",
].join(" ");

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.length > 0))];
}

function tokenize(value) {
  return String(value ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
}

/** Plain text of a retrieved record for reranking and the NIM prompt. */
export function recordText(record) {
  const parts = [];
  if (record?.source_id) parts.push(record.source_id);
  if (record?.source_class) parts.push(record.source_class);
  if (record?.native_id) parts.push(record.native_id);
  if (typeof record?.text === "string") parts.push(record.text);
  if (typeof record?.summary === "string") parts.push(record.summary);
  const facts = record?.facts ?? record?.claims;
  if (Array.isArray(facts)) {
    for (const fact of facts) {
      if (fact && typeof fact === "object") {
        if (fact.name !== undefined) parts.push(String(fact.name));
        if (fact.value !== undefined) parts.push(typeof fact.value === "string" ? fact.value : JSON.stringify(fact.value));
      }
    }
  } else if (facts && typeof facts === "object") {
    for (const [key, value] of Object.entries(facts)) {
      parts.push(key);
      parts.push(typeof value === "string" ? value : JSON.stringify(value));
    }
  }
  return parts.join(" ");
}

/** Deterministic local reranking score used when RAPIDS is not configured/available. */
export function lexicalScore(record, subject = {}, prompt = "") {
  const queryTokens = new Set([
    ...tokenize(subject?.entity),
    ...tokenize(subject?.id),
    ...tokenize(subject?.jurisdiction),
    ...tokenize(prompt),
  ]);
  const haystack = new Set(tokenize(recordText(record)));
  let overlap = 0;
  for (const token of queryTokens) {
    if (haystack.has(token)) overlap += 1;
  }
  const lexical = queryTokens.size === 0 ? 0 : overlap / queryTokens.size;
  const confidence = typeof record?.match_confidence === "number" && Number.isFinite(record.match_confidence)
    ? Math.min(1, Math.max(0, record.match_confidence))
    : 0;
  // Match confidence is the primary signal; lexical overlap breaks close ties.
  return Number((0.7 * confidence + 0.3 * lexical).toFixed(6));
}

function compareRanked(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  const aKey = `${a.record.source_id ?? ""}\u0000${a.record.native_id ?? ""}\u0000${a.index}`;
  const bKey = `${b.record.source_id ?? ""}\u0000${b.record.native_id ?? ""}\u0000${b.index}`;
  return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
}

function normaliseRapidsScores(data, count) {
  let scores = null;
  if (Array.isArray(data?.scores) && data.scores.length === count) scores = data.scores;
  else if (Array.isArray(data) && data.length === count) scores = data;
  else if (Array.isArray(data?.ranking)) {
    scores = new Array(count).fill(0);
    data.ranking.forEach((entry, position) => {
      if (entry && typeof entry === "object" && Number.isInteger(entry.index)) {
        scores[entry.index] = typeof entry.score === "number" ? entry.score : count - position;
      } else if (Number.isInteger(entry)) {
        scores[entry] = count - position;
      }
    });
  }
  if (!scores || scores.some((score) => typeof score !== "number" || !Number.isFinite(score))) {
    throw new Error("RAPIDS response has no usable score array");
  }
  return scores;
}

/**
 * Rerank retrieved records.
 *
 * When `RECORDSEAL_RAPIDS_URL` is set this POSTs the query and record texts to the
 * RAPIDS cuDF reranking microservice and uses its scores. If the service is not
 * configured, errors, or returns an unusable response, it falls back to deterministic
 * lexical scoring and reports that in `meta` (and the answer limitations).
 */
export async function rerankRecords(records, { subject = {}, prompt = "", env = {}, fetchImpl = globalThis.fetch } = {}) {
  const base = records.map((record, index) => ({ index, record, score: lexicalScore(record, subject, prompt) }));
  const rapidsUrl = typeof env?.RECORDSEAL_RAPIDS_URL === "string" && env.RECORDSEAL_RAPIDS_URL.trim() !== ""
    ? env.RECORDSEAL_RAPIDS_URL.trim()
    : null;

  if (!rapidsUrl) {
    return {
      records: [...base].sort(compareRanked).map((entry) => entry.record),
      meta: { method: "local-lexical", rapids: false, fallback: false },
    };
  }
  if (typeof fetchImpl !== "function") {
    return {
      records: [...base].sort(compareRanked).map((entry) => entry.record),
      meta: { method: "local-lexical", rapids: true, fallback: true, reason: "no fetch implementation" },
    };
  }

  try {
    const headers = { "content-type": "application/json" };
    if (typeof env?.RECORDSEAL_RAPIDS_API_KEY === "string" && env.RECORDSEAL_RAPIDS_API_KEY.length > 0) {
      headers.authorization = `Bearer ${env.RECORDSEAL_RAPIDS_API_KEY}`;
    }
    const response = await fetchImpl(rapidsUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        query: { subject, prompt: prompt ?? null },
        records: records.map((record, index) => ({
          index,
          source_id: record.source_id ?? null,
          source_class: record.source_class ?? null,
          text: recordText(record),
          match_confidence: typeof record.match_confidence === "number" ? record.match_confidence : 0,
        })),
      }),
    });
    if (!response.ok) throw new Error(`RAPIDS HTTP ${response.status}`);
    const data = await response.json();
    const scores = normaliseRapidsScores(data, records.length);
    const ranked = records.map((record, index) => ({ index, record, score: scores[index] })).sort(compareRanked);
    return {
      records: ranked.map((entry) => entry.record),
      meta: { method: "rapids", rapids: true, fallback: false, scores },
    };
  } catch (err) {
    return {
      records: [...base].sort(compareRanked).map((entry) => entry.record),
      meta: {
        method: "local-lexical",
        rapids: true,
        fallback: true,
        reason: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

function parseJsonValue(text) {
  if (typeof text !== "string") return null;
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(cleaned.slice(first, last + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function claimFrom(raw, source, fallbackConfidence = 1) {
  return {
    name: raw.name,
    value: raw.value,
    source_id: raw.source_id ?? source.source_id,
    source_class: source.source_class,
    retrieved_at: source.retrieved_at,
    match_confidence: typeof raw.match_confidence === "number"
      ? Math.min(1, Math.max(0, raw.match_confidence))
      : typeof source.match_confidence === "number"
        ? source.match_confidence
        : fallbackConfidence,
  };
}

/** Deterministic extractive synthesis: each record's own facts, tagged with its source id. */
export function extractClaims(records) {
  const claims = [];
  for (const record of records) {
    const sourceId = record.source_id ?? record.source_class;
    if (typeof sourceId !== "string" || sourceId.length === 0) continue;
    let facts = record.facts ?? record.claims;
    if (facts && !Array.isArray(facts) && typeof facts === "object") {
      facts = Object.entries(facts).map(([name, value]) => ({ name, value }));
    }
    if (!Array.isArray(facts)) continue;
    for (const fact of facts) {
      if (!fact || typeof fact !== "object") continue;
      const raw = {
        name: fact.name ?? fact.field,
        value: fact.value,
        source_id: fact.source_id ?? sourceId,
      };
      if (typeof raw.name !== "string" || raw.name.length === 0 || raw.value === undefined) continue;
      if (raw.source_id !== sourceId) continue;
      claims.push(claimFrom(raw, record));
    }
  }
  return claims;
}

/**
 * Synthesize answer claims through NVIDIA NIM (OpenAI-compatible chat completions).
 * Claims are accepted only when they name a contributing source_id. Returns the
 * accepted claims plus counts of candidates and dropped (unsourced/invalid) claims.
 */
export async function synthesizeWithNim({ subject, prompt, records, env, fetchImpl }) {
  const url = typeof env?.RECORDSEAL_NIM_URL === "string" && env.RECORDSEAL_NIM_URL.trim() !== ""
    ? env.RECORDSEAL_NIM_URL.trim()
    : NIM_DEFAULT_URL;
  const model = typeof env?.RECORDSEAL_NIM_MODEL === "string" ? env.RECORDSEAL_NIM_MODEL.trim() : "";
  if (model === "") throw new Error("RECORDSEAL_NIM_MODEL is not configured");
  const byId = new Map();
  for (const record of records) {
    if (typeof record.source_id === "string" && record.source_id.length > 0 && !byId.has(record.source_id)) {
      byId.set(record.source_id, record);
    }
  }
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RECORDSEAL_NIM_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      stream: false,
      messages: [
        { role: "system", content: NIM_SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            subject,
            question: prompt ?? null,
            records: records.map((record) => ({
              source_id: record.source_id,
              source_class: record.source_class,
              native_id: record.native_id ?? null,
              retrieved_at: record.retrieved_at ?? null,
              match_confidence: record.match_confidence ?? null,
              facts: record.facts ?? record.claims ?? null,
              text: typeof record.text === "string" ? record.text : undefined,
            })),
          }),
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`NIM HTTP ${response.status}`);
  const body = await response.json();
  const content = body?.choices?.[0]?.message?.content;
  const parsed = parseJsonValue(content);
  if (!parsed || !Array.isArray(parsed.claims)) throw new Error("NIM response is not a claims JSON object");

  const claims = [];
  let dropped = 0;
  for (const raw of parsed.claims) {
    if (!raw || typeof raw !== "object") {
      dropped += 1;
      continue;
    }
    if (typeof raw.name !== "string" || raw.name.length === 0 || raw.value === undefined) {
      dropped += 1;
      continue;
    }
    if (typeof raw.source_id !== "string" || !byId.has(raw.source_id)) {
      dropped += 1;
      continue;
    }
    claims.push(claimFrom(raw, byId.get(raw.source_id)));
  }
  return { claims, candidates: parsed.claims.length, dropped };
}

/** Strip synthesis-only fields to the receipt's locked source shape. */
export function toReceiptSource(record) {
  return {
    source_id: record.source_id,
    source_class: record.source_class,
    native_id: record.native_id,
    retrieved_at: record.retrieved_at,
    raw_sha256: record.raw_sha256,
    match_confidence: record.match_confidence,
    coverage_limitation: record.coverage_limitation ?? null,
    licence_check: record.licence_check,
  };
}

/**
 * Synthesize an entity answer from retrieved records.
 *
 * `records` are the contributing retrieved records (the endpoint has already applied
 * the licence gate). `checkedSources` defaults to the distinct source classes of the
 * records; `uncheckedSources` defaults to every requested source class that is not
 * checked. The answer status is `incomplete-coverage` whenever `uncheckedSources` is
 * non-empty.
 */
export async function synthesizeEntityAnswer({
  subject,
  records = [],
  requestedSources = SOURCE_CLASSES,
  checkedSources,
  uncheckedSources,
  prompt = null,
  env = {},
  fetchImpl = globalThis.fetch,
  extraLimitations = [],
  retrievalAttempted = true,
} = {}) {
  const normalizedSubject = {
    entity: subject?.entity,
    id: subject?.id,
    jurisdiction: subject?.jurisdiction ?? null,
  };

  const usable = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== "object") continue;
    const sourceId = typeof record.source_id === "string" && record.source_id.length > 0
      ? record.source_id
      : typeof record.source_class === "string" && record.source_class.length > 0
        ? record.source_class
        : null;
    if (!sourceId) continue;
    usable.push({ ...record, source_id: sourceId });
  }

  const reranked = await rerankRecords(usable, { subject: normalizedSubject, prompt, env, fetchImpl });
  const ranked = reranked.records;

  let claims = [];
  let synthesisMethod = "extractive";
  let droppedNimClaims = 0;
  const notes = [];

  if (ranked.length > 0) {
    if (typeof env?.RECORDSEAL_NIM_API_KEY === "string" && env.RECORDSEAL_NIM_API_KEY.length > 0 && typeof fetchImpl === "function") {
      try {
        const nim = await synthesizeWithNim({
          subject: normalizedSubject,
          prompt,
          records: ranked,
          env,
          fetchImpl,
        });
        if (nim.candidates > 0 && nim.claims.length === 0) {
          throw new Error("NIM returned claims without a valid source_id");
        }
        claims = nim.claims;
        synthesisMethod = "nvidia-nim";
        droppedNimClaims = nim.dropped;
        if (nim.dropped > 0) {
          notes.push(`NIM returned ${nim.dropped} claim(s) without a valid source_id; they were dropped.`);
        }
      } catch (err) {
        claims = extractClaims(ranked);
        notes.push(`NIM synthesis failed (${err instanceof Error ? err.message : String(err)}); deterministic extraction from the retrieved records was used.`);
      }
    } else {
      claims = extractClaims(ranked);
      notes.push("NIM synthesis is not configured; claims were extracted deterministically from the retrieved records.");
    }
  } else {
    claims = [];
  }

  const checked = Array.isArray(checkedSources)
    ? uniqueStrings(checkedSources)
    : uniqueStrings(ranked.map((record) => record.source_class));
  const requested = uniqueStrings(requestedSources);
  const unchecked = Array.isArray(uncheckedSources)
    ? uniqueStrings(uncheckedSources)
    : requested.filter((sourceClass) => !checked.includes(sourceClass));

  const limitations = [];
  if (ranked.length === 0) {
    limitations.push(...V1_LIMITATIONS);
  } else {
    limitations.push(
      "Coverage is limited to the sources named in checked_sources; every source in unchecked_sources was not checked.",
      "The answer names what was found and which sources were checked; it is not a safety, lien-free, credit, eligibility or dispatch verdict.",
      "The receipt is signed with HMAC-SHA256 by the issuer; the signature proves the issuer signed this payload, not that the source data are true or complete.",
    );
  }
  if (unchecked.length > 0 && (ranked.length > 0 || retrievalAttempted)) {
    limitations.push(`incomplete-coverage: source(s) not checked: ${unchecked.join(", ")}.`);
  }
  if (reranked.meta.fallback) {
    limitations.push(`RAPIDS reranking was unavailable (${reranked.meta.reason}); deterministic local reranking was used.`);
  }
  limitations.push(...notes.filter((note) => typeof note === "string" && note.length > 0));
  limitations.push(...extraLimitations.filter((line) => typeof line === "string" && line.length > 0));

  const sourcesForAnswer = ranked.map((record) => ({
    ...record,
    facts: claims
      .filter((claim) => claim.source_id === record.source_id)
      .map((claim) => ({
        name: claim.name,
        value: claim.value,
        source_id: claim.source_id,
        match_confidence: claim.match_confidence,
      })),
  }));

  const built = buildAnswer({
    entity: normalizedSubject.entity,
    id: normalizedSubject.id,
    jurisdiction: normalizedSubject.jurisdiction,
    matched: claims.length > 0,
    sources: sourcesForAnswer,
    checkedSources: checked,
    uncheckedSources: unchecked,
    limitations,
  });

  return {
    ...built,
    sources: ranked,
    synthesis: {
      rerank: reranked.meta.method,
      rapids_fallback: reranked.meta.fallback,
      synthesis: synthesisMethod,
      claims: built.answer.facts.length,
      dropped_nim_claims: droppedNimClaims,
    },
  };
}
