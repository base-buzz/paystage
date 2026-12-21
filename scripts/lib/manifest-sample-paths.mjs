/**
 * Read a seller's manifest for advertised free/sample paths, and order the handler probe
 * manifest-first (#1766 / R679).
 *
 * The nine conventional free/sample paths (`/try`, `/api/try`, `/api/try/status`, `/sample`,
 * `/v1/sample`, `/v1/try`, `/sandbox`, `/v1/sandbox`, `/demo`) are a guess about a seller's naming,
 * and R679 measured how good that guess is: on the 4,671 402 hosts of the 12-19 sweep, 928 hosts'
 * `/.well-known/x402`, `llms.txt` or `openapi.json` advertised at least one free/sample path, and
 * **506 of those 928 answered on a manifest-advertised path while none of the nine answered at all**.
 * The nine were a lower bound on the *paths*, not on the *hosts*.
 *
 * So the handler probe reads what a seller publishes before it guesses:
 *
 *   1. read the manifest files (`MANIFEST_FILES`, in that order) and pull every URL or path whose
 *      segment names a free/sample surface (`SAMPLE_SEGMENTS`);
 *   2. probe at most `MAX_CANDIDATES` of them per host (the cap R679 used), then the nine
 *      conventional paths as the fallback;
 *   3. classify each answer, and the host:
 *        - `answered`      a 2xx/402/405/429/... (anything but 400/404 and a transport failure)
 *        - `handler-broken` a 5xx or 410 on a sample path while the paid route answers 402
 *        - `strict`        handler-broken, and a random control path answers 404 (the host is up,
 *                          the sample handler is not)
 *        - `host-wide`     handler-broken, but the root or the control path is also 5xx
 *        - `challenge-only` the paid route answers 402 and no sample path is broken
 *
 * Pure: no I/O, no network, no clock. The probe script owns the sockets; the guard re-derives every
 * published count from the committed rows through these functions.
 */

/** The manifest files a seller may publish a route list in, read in this order (R679). */
export const MANIFEST_FILES = Object.freeze([
  { id: "manifest", label: "/.well-known/x402", path: "/.well-known/x402" },
  { id: "llms", label: "llms.txt", path: "/llms.txt" },
  { id: "openapi", label: "openapi.json", path: "/openapi.json" },
]);

/** The path segments that name a free/sample surface (R679's rule, kept verbatim). */
export const SAMPLE_SEGMENTS = Object.freeze(["try", "sample", "demo", "sandbox", "free", "playground", "trial"]);

/** At most this many manifest-advertised paths are probed per host (R679's cap). */
export const MAX_CANDIDATES = 4;

/** The nine conventional handler paths, probed as the fallback when the manifest names none (R657). */
export const CONVENTIONAL_PATHS = Object.freeze([
  "/try",
  "/api/try",
  "/api/try/status",
  "/sample",
  "/v1/sample",
  "/v1/try",
  "/sandbox",
  "/v1/sandbox",
  "/demo",
]);

/** Statuses that mean "this path is not there", so they are not an answer (R657/R679). */
export const NOT_AN_ANSWER = Object.freeze([400, 404]);

/** The statuses that make a sample path `handler-broken` (R657: 5xx or 410). */
export function isBrokenStatus(status) {
  const n = Number(status);
  return Number.isFinite(n) && (n === 410 || (n >= 500 && n <= 599));
}

/** A status that is an answer at all: a real HTTP status that is not 400/404. */
export function isAnswer(status) {
  const n = Number(status);
  return Number.isFinite(n) && n > 0 && !NOT_AN_ANSWER.includes(n);
}

const SEGMENT_RE = new RegExp(`(^|/)(${SAMPLE_SEGMENTS.join("|")})(/|$|\\.)`, "i");

/** True when a URL or path has a segment naming a free/sample surface. */
export function isSamplePath(value) {
  const text = String(value ?? "").trim();
  if (text === "") return false;
  let path = text;
  try {
    path = new URL(text, "https://example.invalid").pathname;
  } catch {
    path = text.split(/[?#]/)[0];
  }
  return SEGMENT_RE.test(path);
}

/**
 * Every URL or path string in a JSON value, depth-bounded, so a manifest's route list is read whole.
 * Object keys are read too: an `openapi.json` lists its routes as `paths` keys, not as values.
 */
function collectStrings(value, depth, out) {
  if (depth > 6) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, depth + 1, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      out.push(key);
      collectStrings(nested, depth + 1, out);
    }
  }
}

/** A token lifted from prose keeps its trailing punctuation otherwise (`/api/try/status.`). */
function trimToken(value) {
  return String(value ?? "").replace(/[.,;:!?'")\]]+$/, "");
}

/** Strip a URL down to its path, keeping it comparable across manifests. */
export function pathOf(value) {
  const text = String(value ?? "").trim();
  if (text === "") return "";
  try {
    return new URL(text, "https://example.invalid").pathname || "/";
  } catch {
    return text.split(/[?#]/)[0];
  }
}

/**
 * The free/sample candidates one manifest body advertises.
 *
 * The manifest is JSON (`/.well-known/x402`, `openapi.json`) or prose (`llms.txt`). A JSON route list
 * is read by walking every string; an `llms.txt` is read by finding URL-ish tokens in its lines. Only
 * paths with a sample segment survive, in first-seen order, deduped by path, and `{param}` templates
 * are kept as written rather than expanded (R679 never expanded them).
 */
export function candidatesFromManifest(fileId, body) {
  const text = typeof body === "string" ? body : body === null || body === undefined ? "" : JSON.stringify(body);
  if (text.trim() === "") return [];
  const strings = [];
  if (fileId === "llms") {
    for (const match of text.matchAll(/(?:https?:\/\/[^\s)\]"'<>]+|\/[A-Za-z0-9._~!$&'()*+,;=:@%{}\/-]+)/g)) strings.push(trimToken(match[0]));
  } else {
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      for (const match of text.matchAll(/(?:https?:\/\/[^\s)\]"'<>]+|\/[A-Za-z0-9._~!$&'()*+,;=:@%{}\/-]+)/g)) strings.push(trimToken(match[0]));
    } else {
      collectStrings(parsed, 0, strings);
    }
  }
  const seen = new Set();
  const out = [];
  for (const value of strings) {
    if (!isSamplePath(value)) continue;
    const path = pathOf(value);
    if (path === "" || path === "/" || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

/**
 * The ordered probe plan for one host: the manifest-advertised candidates first (capped), then the
 * nine conventional paths that the plan does not already contain.
 */
export function orderProbes({ candidates = [], conventional = CONVENTIONAL_PATHS, maxCandidates = MAX_CANDIDATES } = {}) {
  const cap = Number.isInteger(maxCandidates) && maxCandidates >= 0 ? maxCandidates : MAX_CANDIDATES;
  const manifest = [];
  const seen = new Set();
  for (const path of candidates) {
    if (manifest.length >= cap) break;
    if (typeof path !== "string" || path.trim() === "" || seen.has(path)) continue;
    seen.add(path);
    manifest.push(path);
  }
  const nine = conventional.filter((path) => !seen.has(path));
  return { manifest, conventional: nine, all: [...manifest, ...nine] };
}

/**
 * Classify one host's handler state from its paid route, its sample answers, its control path and
 * its root. `paid` is the census paid route's status, `control` a random path that should 404, and
 * `root` the host's `/`.
 */
export function classifyHandler({ host = "", paid = null, probes = [], control = null, root = null } = {}) {
  const rows = (Array.isArray(probes) ? probes : []).map((probe) => ({
    path: probe.path,
    source: probe.source ?? null,
    status: probe.status ?? null,
  }));
  const paidStatus = paid === null || paid === undefined ? null : Number(paid);
  const challengeLive = paidStatus === 402;
  const broken = rows.filter((row) => isBrokenStatus(row.status));
  const answered = rows.filter((row) => isAnswer(row.status));
  const manifestRows = rows.filter((row) => row.source === "manifest");
  const manifestAnswered = manifestRows.filter((row) => isAnswer(row.status)).length;
  const nineAnswered = rows.filter((row) => row.source === "conventional" && isAnswer(row.status)).length;
  const controlStatus = control === null || control === undefined ? null : Number(control);
  const rootStatus = root === null || root === undefined ? null : Number(root);

  let state = "no-sample";
  if (broken.length > 0 && challengeLive) {
    const hostWide = (controlStatus !== null && controlStatus >= 500) || (rootStatus !== null && rootStatus >= 500);
    state = hostWide ? "host-wide" : "strict";
  } else if (broken.length > 0) {
    state = "no-challenge";
  } else if (answered.length > 0) {
    state = "sample-answers";
  } else if (challengeLive) {
    state = "challenge-only";
  }

  return {
    host,
    state,
    challengeLive,
    handlerBroken: broken.length > 0 && challengeLive,
    manifestAnswered,
    nineAnswered,
    manifestOnly: manifestAnswered > 0 && nineAnswered === 0,
    brokenPaths: broken.map((row) => ({ path: row.path, status: row.status, source: row.source })),
    answeredPaths: answered.map((row) => ({ path: row.path, status: row.status, source: row.source })),
    paidStatus,
    controlStatus,
    rootStatus,
  };
}

/** The answer class of one host, with the precedence the published split uses: 5xx/410, then 200, then 402, then only 4xx. */
export function answerClass(probes) {
  const statuses = (Array.isArray(probes) ? probes : []).map((probe) => probe.status);
  if (statuses.some((status) => status >= 500 || status === 410)) return "5xx410";
  if (statuses.includes(200)) return "200";
  if (statuses.includes(402)) return "402";
  if (statuses.every((status) => status >= 400 && status < 500 && status !== 410)) return "only4xx";
  return "other";
}

/**
 * Re-derive the R679 census figures from its committed per-host rows, so the recorded census summary
 * and the guard both read one derivation instead of retyping a number. `record` is
 * docs/state/manifest-sample-2026-12-20.json.
 */
export function summarizeManifestRecord(record) {
  const rows = Array.isArray(record?.rows) ? record.rows : [];
  const probed = rows.filter((row) => Array.isArray(row.probes) && row.probes.length > 0);
  const manifestPathsProbed = rows.reduce(
    (n, row) => n + (row.probes ?? []).filter((probe) => probe.source === "manifest").length,
    0,
  );
  const split = { "200": 0, "402": 0, only4xx: 0, "5xx410": 0, other: 0 };
  for (const row of probed) split[answerClass(row.probes)] += 1;

  const reProbed = rows.filter((row) => row.reprobe);
  const strict = reProbed.filter((row) => {
    const paid = (row.reprobe.paid ?? []).map((p) => p.status);
    const sample = (row.reprobe.samples ?? []).map((s) => s.status);
    return paid.includes(402) && sample.some((status) => status >= 500 || status === 410) && row.reprobe.control === 404;
  });
  const nineStrict = Array.isArray(record?.r657?.strict) ? record.r657.strict : [];
  const nineStrictSet = new Set(nineStrict);

  const answers = (statuses) => Object.values(statuses ?? {}).some((status) => status && ![400, 404].includes(status));
  const split9 = { both: 0, manifestOnly: 0, nineOnly: 0, neither: 0 };
  const manifestOnlyByStatus = {};
  for (const row of rows.filter((r) => r.nine)) {
    const manifest = (row.probes ?? []).some((probe) => probe.status && ![400, 404].includes(probe.status));
    const nine = answers(row.nine);
    if (manifest && nine) split9.both += 1;
    else if (manifest) {
      split9.manifestOnly += 1;
      const statuses = (row.probes ?? []).map((probe) => probe.status).filter((status) => status && ![400, 404].includes(status));
      const key = statuses.includes(200) ? "200" : statuses.includes(402) ? "402" : statuses.every((s) => s === 405) ? "405" : "other";
      manifestOnlyByStatus[key] = (manifestOnlyByStatus[key] ?? 0) + 1;
    } else if (nine) split9.nineOnly += 1;
    else split9.neither += 1;
  }

  return {
    id: "R679",
    at: record?.at ?? null,
    readAt: record?.readAt ?? null,
    population: Number(record?.population ?? 0),
    segments: Array.isArray(record?.segments) ? record.segments : [],
    conventionalPaths: Array.isArray(record?.conventionalPaths) ? record.conventionalPaths : [],
    maxCandidates: Number(record?.maxCandidates ?? MAX_CANDIDATES),
    hostsAdvertising: probed.length,
    manifestPathsProbed,
    answered200: split["200"],
    answered402: split["402"],
    only4xx: split.only4xx,
    broken5xx410: split["5xx410"],
    noAnswer: split.other,
    strictAtReprobe: strict.length,
    notChallengeLiveAtReprobe: reProbed.length - strict.length,
    ninePathStrict: nineStrict.length,
    overlapWithNine: strict.filter((row) => nineStrictSet.has(row.host)).length,
    manifestOnly: split9.manifestOnly,
    both: split9.both,
    nineOnly: split9.nineOnly,
    neither: split9.neither,
    manifestOnlyByStatus,
  };
}

/** The sentence the board and the report print for a handler state. */
export const HANDLER_STATE_DEFINITIONS = Object.freeze({
  strict:
    "The paid route answers 402 and a manifest-advertised free/sample path answers 5xx/410, while a random control path answers 404: the host is up and the sample handler is broken.",
  "host-wide":
    "The paid route answers 402 but a sample path answers 5xx/410 and the root or the control path is also 5xx: the host's handler is broken beyond the sample path.",
  "sample-answers":
    "At least one manifest-advertised or conventional sample path answered something other than 400/404, and none is broken: the free surface is reachable.",
  "challenge-only":
    "The paid route answers 402 and no sample path answered: the 402 challenge is live, the free surface is not visible at the probed paths.",
  "no-challenge":
    "A sample path answered 5xx/410 but the paid route did not answer 402: not a challenge-live host, so it is not counted in the handler-broken class.",
  "no-sample":
    "No manifest-advertised or conventional sample path answered anything but 400/404, and the paid route did not answer 402.",
});

/** Re-derive the population counts from classified rows; the guard compares them with the committed ones. */
export function summarizeHandlerRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const count = (predicate) => list.filter(predicate).length;
  return {
    hosts: list.length,
    sampleAnswers: count((row) => row.state === "sample-answers"),
    challengeOnly: count((row) => row.state === "challenge-only"),
    strict: count((row) => row.state === "strict"),
    hostWide: count((row) => row.state === "host-wide"),
    noChallenge: count((row) => row.state === "no-challenge"),
    noSample: count((row) => row.state === "no-sample"),
    handlerBroken: count((row) => row.handlerBroken === true),
    manifestOnly: count((row) => row.manifestOnly === true),
    manifestAnswered: count((row) => row.manifestAnswered > 0),
    nineAnswered: count((row) => row.nineAnswered > 0),
  };
}
