/**
 * Seed-harvest scoring and classification (#678).
 *
 * A seed is only a real seed if four things are recorded and checkable: the **access route** (an exact URL
 * and how it is reached), the **resale status** (`open` / `restricted` / `unknown`, with the sentence that
 * says so), the **size** (records or bytes, as the source states them) and a **why an agent would pay** line
 * with its evidence. Two failure modes have already cost us rows, so they are first-class outcomes here:
 *
 *   - access that exists but forbids redistribution (the MBIE bulk-data question);
 *   - data that is public but personal (the Italian tribunal question).
 *
 * The four scoring axes are the ones `scripts/goldmines-scan.mjs` already publishes — usefulness,
 * freshness, cost, licence, each 0–3 — deliberately reused rather than replaced with a second vocabulary.
 * The score is a **filter, not a verdict**: a candidate can score 12/12 and still be unfiled because it is
 * too small or because its data is personal. `decideCandidate` is what files a source, and it never files a
 * source whose resale status is `unknown`.
 *
 * Pure functions only. `bin/harvest-seeds.mjs` does the network and writes the queue; this module is what
 * the fixture tests exercise.
 */

/** The only failure strings the scorecard may emit. */
export const FAILURES = Object.freeze([
  "resale forbidden",
  "personal data",
  "no access route",
  "too small",
  "unclear",
]);

/**
 * Order in which a candidate with several problems is labelled. The scorecard names one specific failure
 * (the first that applies) and the candidate object keeps the rest in `failures`.
 */
export const FAILURE_ORDER = Object.freeze([
  "no access route",
  "personal data",
  "resale forbidden",
  "too small",
  "unclear",
]);

/**
 * A floor, stated so a reader can argue with it: a derived per-query product needs enough rows to be a
 * feed rather than a lookup table, and a file too small to download is not a dataset. The DOC campsites
 * sample (328 records) is the concrete case this rejects.
 */
export const MINIMUMS = Object.freeze({ records: 1000, bytes: 1_000_000 });

/** Same regex as `scripts/goldmines-scan.mjs` — one licence vocabulary for both scanners. */
export const OPEN_LICENCES = /cc[- ]?by|cc0|open government|ogl|public domain|mit|apache|odbl/i;

/** Same axes and thresholds as `scripts/goldmines-scan.mjs` (usefulness / freshness / cost / licence). */
export function scoreCandidate({ formats = [], ageDays = null, datastore = false, licence = "" } = {}) {
  const machine = [...new Set(formats.map((format) => String(format || "").toLowerCase()).filter(Boolean))].filter((format) =>
    ["csv", "json", "xlsx", "geojson", "xml", "parquet", "ndjson"].includes(format),
  );
  const usefulness = machine.length >= 2 ? 3 : machine.length === 1 ? 2 : 0;
  const freshness = ageDays === null || !Number.isFinite(ageDays) ? 0 : ageDays < 120 ? 3 : ageDays < 400 ? 2 : ageDays < 1100 ? 1 : 0;
  const cost = machine.length && datastore ? 3 : machine.length ? 2 : 0;
  const licenceText = String(licence || "").trim();
  const licenceScore = OPEN_LICENCES.test(licenceText) ? 3 : licenceText ? 1 : 0;
  return {
    usefulness,
    freshness,
    cost,
    licence: licenceScore,
    total: usefulness + freshness + cost + licenceScore,
    formats: machine.slice(0, 6),
  };
}

/**
 * Resale status from the exact sentence read, never from a hunch.
 *
 * A prohibition wins over a grant: a CC-BY header does not override a binding agreement that forbids
 * on-sale, and the MBIE bulk agreement is exactly that shape. No sentence at all is `unknown`, which is
 * a complete answer and one that blocks filing.
 */
export function classifyResale({ grant = null, prohibition = null, read = true } = {}) {
  if (read !== true) return "unknown";
  if (prohibition) return "restricted";
  if (grant) return "open";
  return "unknown";
}

function sizeIsKnown(size = {}) {
  return Number.isFinite(size.records) || Number.isFinite(size.bytes);
}

function sizeIsBigEnough(size = {}, minimums = MINIMUMS) {
  const byRecords = Number.isFinite(size.records) && size.records >= minimums.records;
  const byBytes = Number.isFinite(size.bytes) && size.bytes >= minimums.bytes;
  return byRecords || byBytes;
}

/**
 * Everything that would stop this candidate being a buildable row. All applicable failures are returned;
 * `primaryFailure` is the first in `FAILURE_ORDER`, which is what the scorecard reports.
 */
export function failuresFor(candidate, minimums = MINIMUMS) {
  const failures = [];
  if (!candidate?.access?.published || !candidate?.access?.url) failures.push("no access route");
  if (candidate?.personalData?.classification === "fails") failures.push("personal data");
  if (candidate?.resale?.status === "restricted") failures.push("resale forbidden");
  else if (candidate?.resale?.status !== "open") failures.push("unclear");
  if (!sizeIsKnown(candidate?.size)) failures.push("unclear");
  else if (!sizeIsBigEnough(candidate.size, minimums)) failures.push("too small");
  if (!candidate?.whyPay?.line || !candidate?.whyPay?.evidence?.quote) failures.push("unclear");
  return [...new Set(failures)];
}

/** The one-word reason the scorecard shows for an unfiled candidate. */
export function primaryFailure(candidate, minimums = MINIMUMS) {
  const failures = failuresFor(candidate, minimums);
  return FAILURE_ORDER.find((failure) => failures.includes(failure)) ?? null;
}

/** A human sentence naming the specific evidence behind the failure. */
export function reasonFor(candidate, failure, minimums = MINIMUMS) {
  if (!failure) {
    const status = candidate.resale.status;
    const size = candidate.size.records !== null ? `${candidate.size.records.toLocaleString("en-US")} records` : `${candidate.size.bytes} bytes`;
    return `filed: resale is ${status} ("${candidate.resale.sentence}") and the source states ${size} over a public access route`;
  }
  if (failure === "resale forbidden") {
    return `resale forbidden: the binding terms say "${candidate.resale.sentence}" (${candidate.resale.sourceUrl}, read ${candidate.resale.readAt})`;
  }
  if (failure === "personal data") {
    return `personal data: ${candidate.personalData.note}`;
  }
  if (failure === "no access route") {
    return `no access route: the source publishes no reachable URL without a login, key or browser challenge`;
  }
  if (failure === "too small") {
    const stated = candidate.size.records !== null ? `${candidate.size.records} records` : `${candidate.size.bytes} bytes`;
    return `too small: the source states ${stated}, below the ${minimums.records.toLocaleString("en-US")}-record / ${minimums.bytes.toLocaleString("en-US")}-byte floor`;
  }
  const missing = [];
  if (candidate.resale.status === "unknown") missing.push(`no reuse statement was found at ${candidate.resale.sourcesRead?.length ?? 0} published URL(s)`);
  if (!sizeIsKnown(candidate.size)) missing.push("size is not stated");
  if (!candidate.whyPay?.evidence?.quote) missing.push("no evidence for why an agent would pay");
  return `unclear: ${missing.join("; ") || "one requirement is unverified"}`;
}

/**
 * File or explain. `filed` is true only when there is no failure at all — unknown resale, unstated size,
 * personal data and an unproven why-pay each block it independently.
 */
export function decideCandidate(candidate, minimums = MINIMUMS) {
  const failures = failuresFor(candidate, minimums);
  const failure = primaryFailure(candidate, minimums);
  return {
    filed: failure === null,
    failure,
    failures,
    reason: reasonFor(candidate, failure, minimums),
  };
}

/** Shape checks the queue must satisfy before it is written; returns problems, not a throw. */
export function validateQueue(queue) {
  const problems = [];
  const candidates = Array.isArray(queue?.candidates) ? queue.candidates : [];
  if (candidates.length < 3) problems.push(`needs at least three scored candidates, found ${candidates.length}`);
  const filed = candidates.filter((candidate) => candidate.filed === true);
  if (filed.length < 1) problems.push("needs at least one filed candidate");
  for (const candidate of candidates) {
    if (!candidate.id) problems.push("a candidate has no id");
    if (!candidate.access?.url) problems.push(`${candidate.id}: no access route url`);
    if (!["open", "restricted", "unknown"].includes(candidate.resale?.status)) problems.push(`${candidate.id}: resale status is not open/restricted/unknown`);
    if (candidate.resale?.status !== "open" && candidate.filed) problems.push(`${candidate.id}: filed with resale ${candidate.resale?.status}`);
    if (candidate.filed !== true && !FAILURES.includes(candidate.failure)) problems.push(`${candidate.id}: unfiled without a named failure`);
    if (!Number.isFinite(candidate.size?.records) && !Number.isFinite(candidate.size?.bytes)) problems.push(`${candidate.id}: size has neither records nor bytes`);
    if (!candidate.whyPay?.line) problems.push(`${candidate.id}: no why-an-agent-would-pay line`);
  }
  if (!Array.isArray(queue?.scorecard) || queue.scorecard.length !== candidates.length) {
    problems.push("scorecard must hold one entry per candidate");
  }
  return problems;
}

/**
 * Build the committed queue from probed candidates. Sorting is deterministic: filed first, then total
 * score, then size, then id.
 */
export function buildQueue({ generatedAt, candidates = [], minimums = MINIMUMS, harvest = {} }) {
  const scored = candidates.map((candidate) => {
    const decision = decideCandidate(candidate, minimums);
    return {
      ...candidate,
      score: candidate.score ?? scoreCandidate(candidate.signals ?? {}),
      filed: decision.filed,
      failure: decision.failure,
      failures: decision.failures,
      decision: { reason: decision.reason },
    };
  });
  scored.sort((a, b) => {
    if (a.filed !== b.filed) return a.filed ? -1 : 1;
    if (a.score.total !== b.score.total) return b.score.total - a.score.total;
    const size = (candidate) => candidate.size?.records ?? candidate.size?.bytes ?? 0;
    if (size(a) !== size(b)) return size(b) - size(a);
    return String(a.id).localeCompare(String(b.id));
  });
  const scorecard = scored.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    filed: candidate.filed,
    failure: candidate.failure,
    score: candidate.score.total,
    reason: candidate.decision.reason,
  }));
  const failureCounts = Object.fromEntries(FAILURES.map((failure) => [failure, scored.filter((candidate) => candidate.failure === failure).length]));
  return {
    schemaVersion: 1,
    note: "Scored seed candidates for #678. A candidate is filed only when access is public, resale is open (a sentence read, not assumed), the data is not personal and the source states a size above the floor. `unknown` resale is a first-class answer and cannot be filed.",
    generatedAt,
    harvest: {
      method: "fetch each candidate's own access/licence/size pages; extract the exact sentence, URL and read date; score on the goldmines axes; classify one failure per unfiled candidate",
      readAt: harvest.readAt ?? null,
      minimums,
      failures: FAILURES,
      errors: harvest.errors ?? [],
    },
    candidates: scored,
    scorecard,
    summary: {
      candidates: scored.length,
      filed: scored.filter((candidate) => candidate.filed).length,
      unfiled: scored.filter((candidate) => !candidate.filed).length,
      failures: failureCounts,
    },
  };
}
