/**
 * Read an x402 challenge in either protocol version, and name what happened to it (#790 / R132).
 *
 * R132 found that the one "unreadable" challenge worth fixing was not a fault at all: `pay.lnpay.ai`
 * returned x402 **v1**, with the price in `maxAmountRequired` and `network: "base"`, while the reader
 * only knew v2's `amount` and `eip155:8453`. A v2-only parser reports "no price" for a seller who does
 * publish one — a silent wrong answer in the direction that hides a seller.
 *
 * So this module:
 *
 *   - reads a challenge from the base64 `PAYMENT-REQUIRED` header and from the response body;
 *   - accepts v1 (`maxAmountRequired`, top-level or per accept) and v2 (`amount`);
 *   - records **which version** it read on the result, so a count can state "51 v2, 1 v1" rather
 *     than collapsing both into "readable";
 *   - classifies the outcome into named findings. There is deliberately **no `failed` bucket**: a
 *     404 on a page-listed path is `stale_path` (the page outlived its route), a challenge that
 *     answered but did not parse is `parse_failure`, and a timeout or a wrong-status answer keeps
 *     its own name. Those need different fixes and must not be averaged into one number.
 *
 * Pure and offline: the network half is `scripts/capture-advertised-prices.mjs`, which hands this
 * module the body, the headers and the `fetchRecorded` outcome (#788) for one request.
 */

/** The versions this reader knows how to read. A version outside this list is not guessed. */
export const X402_VERSIONS = Object.freeze([1, 2]);

/**
 * The classes a probe can land in. `readable`, `stale_path` and `parse_failure` are the three the
 * row names; `unreachable` and `wrong_state` stay separate instead of being folded into a `failed`
 * count, because a host that did not answer is not a parser problem.
 */
export const CHALLENGE_CLASSES = Object.freeze({
  READABLE: "readable",
  STALE_PATH: "stale_path",
  PARSE_FAILURE: "parse_failure",
  UNREACHABLE: "unreachable",
  WRONG_STATE: "wrong_state",
});

/** Human labels for a page. The machine class stays stable in the artefact. */
export const CHALLENGE_CLASS_LABELS = Object.freeze({
  readable: "readable",
  stale_path: "stale path",
  parse_failure: "parse failure",
  unreachable: "unreachable",
  wrong_state: "wrong state",
});

/** The three classes the reader must never merge, pinned for a test. */
export const READER_CLASSES = Object.freeze([
  CHALLENGE_CLASSES.READABLE,
  CHALLENGE_CLASSES.STALE_PATH,
  CHALLENGE_CLASSES.PARSE_FAILURE,
]);

/** Decode a JSON challenge body; a body that is not a JSON object is unreadable, never `{}`. */
export function decodeChallengeText(text) {
  if (typeof text !== "string" || text.trim() === "") return null;
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** `PAYMENT-REQUIRED` is base64 JSON in x402 v2; a proxy may hand it over as raw JSON or base64url. */
export function decodeChallengeHeader(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const direct = decodeChallengeText(value);
  if (direct !== null) return direct;
  try {
    const text = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return decodeChallengeText(text);
  } catch {
    return null;
  }
}

/**
 * Which protocol version wrote this payload.
 *
 * An explicit `x402Version` is the seller's statement and wins. When it is absent, the field names
 * are the evidence: `maxAmountRequired` is v1, `amount` is v2. No field means no version — a caller
 * must not default to 2, because that is exactly how a v1 challenge is lost.
 */
export function challengeVersionOf(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const explicit = Number(payload.x402Version);
  if (X402_VERSIONS.includes(explicit)) return explicit;
  const accepts = Array.isArray(payload.accepts) ? payload.accepts : [];
  const first = accepts[0];
  if (first && typeof first === "object" && !Array.isArray(first)) {
    if (Object.prototype.hasOwnProperty.call(first, "maxAmountRequired")) return 1;
    if (Object.prototype.hasOwnProperty.call(first, "amount")) return 2;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "maxAmountRequired")) return 1;
  if (Object.prototype.hasOwnProperty.call(payload, "amount")) return 2;
  return null;
}

/** The amount field v1/v2 used on one accept, kept beside the value rather than relabelled. */
export function amountFieldOf(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  if (Object.prototype.hasOwnProperty.call(entry, "maxAmountRequired")) return "maxAmountRequired";
  if (Object.prototype.hasOwnProperty.call(entry, "amount")) return "amount";
  return null;
}

/**
 * Every advertised option in the challenge, with its amount field kept.
 *
 * `amount` is a string or null, never a converted number: the page shows the atomic units the
 * seller wrote, and a conversion here would publish a number the seller never quoted.
 */
export function acceptsOf(payload) {
  const accepts = Array.isArray(payload?.accepts) ? payload.accepts : [];
  const entries = accepts.filter((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry));
  /**
   * A v1 challenge may put the price at the top level rather than in accepts[0]. It is still a price
   * in `maxAmountRequired`; treating it as an empty accepts[] is the same silent loss this module exists
   * to prevent. Only the top-level amount gets this fallback — nothing is invented from a bare `price`.
   */
  const topLevelField = amountFieldOf(payload);
  if (entries.length === 0 && topLevelField !== null) entries.push(payload);
  return entries.map((entry) => {
    const amountField = amountFieldOf(entry);
    const amount = amountField === null ? null : entry[amountField];
    return {
      scheme: typeof entry.scheme === "string" ? entry.scheme : null,
      network: typeof entry.network === "string" ? entry.network : null,
      asset: typeof entry.asset === "string" ? entry.asset : null,
      payTo: typeof entry.payTo === "string" ? entry.payTo : null,
      maxAmountRequired: amount === undefined || amount === null ? null : String(amount),
      amountField,
    };
  });
}

/**
 * Read one challenge from the body and the response headers.
 *
 * The header is tried first because v2 may answer with an empty body (R128); the body is the
 * fallback, and is where v1 lives. Returns `{ version, source, accepts, payload }`; `version` is
 * null when neither an explicit field nor a known amount key was present, which the classifier
 * reports as `parse_failure` rather than guessing 2.
 */
export function readChallenge({ body = "", headers = null } = {}) {
  const headerRaw = headers?.get?.("payment-required") ?? headers?.get?.("x-payment-required") ?? null;
  const fromHeader = decodeChallengeHeader(headerRaw);
  const fromBody = decodeChallengeText(body);
  const headerAccepts = acceptsOf(fromHeader);
  const bodyAccepts = acceptsOf(fromBody);

  if (fromHeader !== null && headerAccepts.length > 0) {
    return {
      version: challengeVersionOf(fromHeader),
      source: "header",
      accepts: headerAccepts,
      payload: fromHeader,
    };
  }
  if (fromBody !== null && bodyAccepts.length > 0) {
    return {
      version: challengeVersionOf(fromBody),
      source: "body",
      accepts: bodyAccepts,
      payload: fromBody,
    };
  }
  /** An answered payload with no readable accepts[] still carries its version if it named one. */
  const payload = fromHeader ?? fromBody;
  return {
    version: challengeVersionOf(payload),
    source: fromHeader !== null ? "header" : fromBody !== null ? "body" : null,
    accepts: [],
    payload,
  };
}

/**
 * Classify one recorded request. `record` is a `fetchRecorded` result (#788), so the status, bytes
 * and attempt count travel with the class and a negative can say what produced it.
 *
 * `listed` says the path came from a page/provider listing. A 404 on such a path is page staleness:
 * the host answered, the route the page still lists does not exist. It is never a price failure.
 */
export function classifyChallenge(record, parsed, { listed = true } = {}) {
  const version = X402_VERSIONS.includes(Number(parsed?.version)) ? Number(parsed.version) : null;
  const hasAmount = Array.isArray(parsed?.accepts) && parsed.accepts.some((accept) => accept?.amountField !== null && accept?.amountField !== undefined);
  if (hasAmount && version !== null) {
    return { class: CHALLENGE_CLASSES.READABLE, version };
  }
  if (record?.outcome === "not_found") {
    /**
     * A listed path that 404s is the page being older than the route. `stale_path` is a page finding,
     * not `parse_failure`/`price_failure`; the fix is to update the page, not the parser.
     */
    return { class: listed ? CHALLENGE_CLASSES.STALE_PATH : "not_found", version: null };
  }
  if (record?.outcome === "timeout" || record?.status === null || record?.status === undefined) {
    return { class: CHALLENGE_CLASSES.UNREACHABLE, version: null };
  }
  if (record?.status === 402) {
    /** The seller answered the challenge; the reader could not make an accepts[] with a version out of it. */
    return { class: CHALLENGE_CLASSES.PARSE_FAILURE, version };
  }
  return { class: CHALLENGE_CLASSES.WRONG_STATE, version };
}

/**
 * The totals a page may print. `readable` splits by version; `unreadable` is every other probe, and
 * its causes stay named. `readable + unreadable` always closes to `sampled`, and no key is called
 * `failed`.
 */
export function summariseChallenges(rows) {
  const counts = {
    sampled: rows.length,
    readable: 0,
    v1: 0,
    v2: 0,
    stale_path: 0,
    parse_failure: 0,
    unreachable: 0,
    wrong_state: 0,
    unreadable: 0,
  };
  for (const row of rows) {
    const cls = row?.challengeClass;
    if (cls === CHALLENGE_CLASSES.READABLE) {
      counts.readable += 1;
      if (Number(row.x402Version) === 1) counts.v1 += 1;
      else if (Number(row.x402Version) === 2) counts.v2 += 1;
    } else {
      counts.unreadable += 1;
      if (Object.prototype.hasOwnProperty.call(counts, cls)) counts[cls] += 1;
    }
  }
  if (counts.v1 + counts.v2 !== counts.readable) {
    throw new Error("challenge-reader: a readable challenge has no x402 version — the split would be wrong");
  }
  if (counts.readable + counts.unreadable !== counts.sampled) {
    throw new Error("challenge-reader: readable + unreadable does not close to the sample");
  }
  return counts;
}
