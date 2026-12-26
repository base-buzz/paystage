/**
 * One fetch wrapper that records what actually answered (#788, R131).
 *
 * R131: 54 of 120 seller pages looked unparseable under ten threads and 8-second timeouts, while
 * sequential fetches with 15 seconds parsed 120 of 120. **A timeout and a 0-byte 200 are the same
 * empty list to every parser ever written**, so a measurement reported "the page has no table" when
 * the instrument had timed out. The rule is construction, not care: **a negative may not be reported
 * until the status and byte count that produced it are recorded.**
 *
 * Every request therefore returns a record, never a bare value and never a bare throw:
 *
 *   { status, bytes, body, elapsedMs, attempt, attempts, outcome, parsed, error, headers }
 *
 * The three failure classes are kept apart because they need different fixes:
 *
 *   `not_found`      the server answered 404 — the page/path is gone, not starved.
 *   `timeout`        no complete answer inside the deadline; status is `null`, attempts are counted.
 *   `fetch_failure`  anything else that did not yield a usable body: a 200 with 0 bytes, a body the
 *                    parser could not read, 429/5xx after the retries, a 403, a connect error.
 *
 * An empty parse is a `fetch_failure` **with its status and size**, never "the page has no data".
 * `not_found` is deliberately not retried and deliberately not folded into `fetch_failure`.
 *
 * Retried: timeouts, transport errors, 429 (once, after Retry-After) and 5xx. Not retried: 404 and
 * every other 4xx, because a second request gets the same answer. Backoff is exponential from
 * `retryDelayMs`, and a 429's `Retry-After` is honoured when it asks for longer. The attempt number
 * and the attempt count are on every record, including the successful one.
 *
 * A 429 is recorded as outcome `rate-limited` with the host's rate-limit headers (`x-ratelimit-*`,
 * `ratelimit-*`, `retry-after`) attached, so a probe run can report which hosts rate-limited it and what
 * their limits are. Those headers are kept on **every** answer, not only a 429: a host's limits are
 * visible on a 200 (api.chit402.com publishes `x-ratelimit-limit: 120` and `-reset: 60` on its
 * discovery file). The 429 retry is a single deferred attempt, not the full retry budget — hammering a
 * rate-limited host is the behaviour #1508 is fixing.
 *
 * `parse` receives `(text, response)` and its return value is the payload. If it throws, or if
 * `isEmpty(parsed)` says so, the record is a `fetch_failure` carrying the status and byte count —
 * that is the whole point. `parse` also runs on a 0-byte body when given, so a challenge carried only
 * in a header can still be read.
 *
 * Offline tests inject `fetchImpl`; no test opens a socket.
 *
 * #1357 / R430 + R436: Node 24's `fetch` uses happy-eyeballs and aborts each address attempt at
 * `net.getDefaultAutoSelectFamilyAttemptTimeout()`, which defaults to **250 ms**. On a host whose
 * IPv4 connect takes ~270–280 ms while the AAAA attempt fails at once, that budget turns a working
 * server into `TypeError: fetch failed` / `cause: AggregateError [ETIMEDOUT]`. Importing this module
 * therefore sets the shared 2 second per-address budget (the same value as the ops probe helper in
 * #1338), and every attempt records the per-address cause (`err.cause.address` and the full
 * `AggregateError.errors` list) instead of collapsing every failure into one prose string.
 */
import net from "node:net";

/** The shared per-address connect budget: 2 s, matching ops `bin/lib/probe-fetch.mjs` (#1338). */
export const PROBE_ATTEMPT_TIMEOUT_MS = 2000;

/** Codes that mean the probe ran out of its per-address or request budget, not that the host is dead. */
export const TIMEOUT_CODES = Object.freeze([
  "ETIMEDOUT",
  "ETIMEOUT",
  "TimeoutError",
  "AbortError",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

const TIMEOUT_SET = new Set(TIMEOUT_CODES.map((code) => code.toLowerCase()));

export function isTimeoutCode(code) {
  return typeof code === "string" && TIMEOUT_SET.has(code.toLowerCase());
}

/** Set the per-address connect budget for this process and return the effective value. */
export function setProbeAttemptTimeout(ms = PROBE_ATTEMPT_TIMEOUT_MS) {
  const budget = Number.isInteger(Number(ms)) && Number(ms) > 0 ? Number(ms) : PROBE_ATTEMPT_TIMEOUT_MS;
  net.setDefaultAutoSelectFamilyAttemptTimeout(budget);
  return typeof net.getDefaultAutoSelectFamilyAttemptTimeout === "function"
    ? net.getDefaultAutoSelectFamilyAttemptTimeout()
    : budget;
}

/** The per-address budget Node's happy-eyeballs will use for the next connect. */
export function currentProbeAttemptTimeout() {
  return typeof net.getDefaultAutoSelectFamilyAttemptTimeout === "function"
    ? net.getDefaultAutoSelectFamilyAttemptTimeout()
    : null;
}

// The shared budget takes effect as soon as the recorder is imported by a probe script.
setProbeAttemptTimeout(PROBE_ATTEMPT_TIMEOUT_MS);

/**
 * Extract the per-address cause from a thrown fetch error, pure and testable.
 *
 * Node 24 wraps happy-eyeballs failures in an `AggregateError` on `error.cause.errors`, with one
 * entry per address attempt (`{ code, address, port }`). A single-address failure can instead put
 * `{ code, address }` directly on `error.cause`. `cause` is the primary failing address, `causes`
 * keeps every address attempt so an IPv4 timeout is distinguishable from an AAAA `ENETUNREACH`.
 */
export function extractErrorCause(error) {
  const raw = error?.cause ?? error;
  const list = Array.isArray(raw?.errors)
    ? raw.errors
    : Array.isArray(error?.errors)
      ? error.errors
      : [];
  const causes = list.map((item) => ({
    code: item?.code ?? item?.name ?? null,
    address: item?.address ?? null,
    port: item?.port ?? null,
  }));
  if (causes.length > 0) {
    const preferred =
      causes.find((item) => item.code && item.code === raw?.code) ??
      causes.find((item) => isTimeoutCode(item.code)) ??
      causes[0];
    return {
      cause: { code: preferred.code ?? null, address: preferred.address ?? null },
      causes,
    };
  }
  if (raw && (raw.code || raw.address || raw.name)) {
    const single = { code: raw.code ?? raw.name ?? null, address: raw.address ?? null, port: raw.port ?? null };
    return { cause: { code: single.code, address: single.address }, causes: [single] };
  }
  const fallback = { code: error?.code ?? error?.name ?? null, address: error?.address ?? null, port: error?.port ?? null };
  return {
    cause: { code: fallback.code, address: fallback.address },
    causes: fallback.code || fallback.address ? [fallback] : [],
  };
}

/** The exact outcome vocabulary. `ok` is the only success. */
export const FETCH_OUTCOMES = Object.freeze({
  OK: "ok",
  FETCH_FAILURE: "fetch_failure",
  NOT_FOUND: "not_found",
  TIMEOUT: "timeout",
  RATE_LIMITED: "rate-limited",
});

/** Statuses a second attempt can plausibly change. 404 and other 4xx are not in this set. */
export function isRetryableStatus(status) {
  return status === 429 || (Number.isInteger(status) && status >= 500 && status <= 599);
}

/** Default: bodies that are null/undefined or an empty array are an empty parse. */
export function defaultIsEmpty(parsed) {
  return parsed === null || parsed === undefined || (Array.isArray(parsed) && parsed.length === 0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Rendering of one record for a log line or an error message. Always includes status and size, so a
 * caller cannot print "no rows" without them.
 */
export function describeFetch(record) {
  if (!record || typeof record !== "object") return "no fetch record";
  const status = record.status === null || record.status === undefined ? "no HTTP status" : `HTTP ${record.status}`;
  const bytes = Number.isFinite(record.bytes) ? `${record.bytes} bytes` : "unknown bytes";
  const attempts = Number.isInteger(record.attempts) ? `, ${record.attempts} attempt(s)` : "";
  return `${status}, ${bytes} — ${record.outcome}${attempts}${record.error ? ` (${record.error})` : ""}`;
}

/**
 * The only field set a caller should persist per request. Keeping it to one helper means a new
 * fetcher records the same shape and a page/artifact can be audited without guessing key names.
 */
export function recordOf(record) {
  return {
    status: record?.status ?? null,
    bytes: Number.isFinite(record?.bytes) ? record.bytes : 0,
    elapsedMs: Number.isFinite(record?.elapsedMs) ? record.elapsedMs : 0,
    attempt: record?.attempt ?? 0,
    attempts: record?.attempts ?? 0,
    outcome: record?.outcome ?? FETCH_OUTCOMES.FETCH_FAILURE,
  };
}

/** A thrown form of a failed record. It carries the status, size and attempt count, never prose alone. */
export class FetchRecordingError extends Error {
  constructor(record, label = "fetch") {
    super(`${label}: ${describeFetch(record)}`);
    this.name = "FetchRecordingError";
    this.result = record;
    this.status = record?.status ?? null;
    this.bytes = record?.bytes ?? 0;
    this.attempt = record?.attempt ?? 0;
    this.attempts = record?.attempts ?? 0;
    this.outcome = record?.outcome ?? FETCH_OUTCOMES.FETCH_FAILURE;
    this.error = record?.error ?? null;
  }
}

/** Throw for a caller whose loop must stop (a verified walk), keeping the status on the error. */
export function assertFetched(record, label = "fetch") {
  if (record?.outcome !== FETCH_OUTCOMES.OK) throw new FetchRecordingError(record, label);
  return record;
}

/**
 * Fetch one URL and return a complete record. This function does not reject for HTTP or transport
 * failures; it returns them as `outcome` with the status and size attached. A programmer error
 * (no URL, unusable `fetchImpl`) still throws a TypeError, because there is no request to record.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {string} [options.method="GET"]
 * @param {HeadersInit} [options.headers]
 * @param {BodyInit} [options.body]
 * @param {number} [options.timeoutMs=15000]      per attempt
 * @param {number} [options.attempts=3]           total attempts, including the first
 * @param {number} [options.retryDelayMs=500]     exponential base; 0 disables waiting (tests)
 * @param {number} [options.maxRetryDelayMs=30000]
 * @param {Function} [options.fetchImpl=globalThis.fetch]
 * @param {Function} [options.parse]              (text, response) => payload
 * @param {Function} [options.isEmpty=defaultIsEmpty]
 * @param {Function|number[]} [options.okStatuses] statuses that count as an answer (default 2xx)
 * @param {boolean} [options.allowEmptyBody=false] when no `parse` is given, accept a 0-byte answer
 * @returns {Promise<object>}
 */
export async function fetchRecorded(url, options = {}) {
  if (typeof url !== "string" || url === "") throw new TypeError("fetch-recording: url is required");
  const {
    method = "GET",
    headers,
    body: requestBody,
    timeoutMs = 15_000,
    redirect = "follow",
    attempts: maxAttempts = 3,
    retryDelayMs = 500,
    maxRetryDelayMs = 30_000,
    fetchImpl = globalThis.fetch,
    parse,
    isEmpty = defaultIsEmpty,
    okStatuses = (status) => status >= 200 && status < 300,
    allowEmptyBody = false,
  } = options;

  if (typeof fetchImpl !== "function") throw new TypeError("fetch-recording: fetchImpl must be a function");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new TypeError("fetch-recording: attempts must be a positive integer");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("fetch-recording: timeoutMs must be a positive number");
  }
  const acceptsStatus =
    typeof okStatuses === "function"
      ? okStatuses
      : (status) => Array.isArray(okStatuses) && okStatuses.includes(status);

  const startedAt = Date.now();
  let last = null;
  /** A 429 gets exactly one deferred retry, whatever the attempt budget: hammering a limiter is the bug. */
  let rateLimitedOnce = false;
  const attemptCauses = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let timedOut = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let status = null;
    let text = "";
    let headersOut = null;
    let transportError = null;
    let transportCode = null;
    let transportAddress = null;
    let transportCauses = [];
    let response = null;

    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: requestBody,
        signal: controller.signal,
        redirect,
      });
      status = Number.isInteger(response?.status) ? response.status : null;
      headersOut = response?.headers ?? null;
      try {
        text = await response.text();
      } catch (error) {
        transportError = error instanceof Error ? error.message : String(error);
        const extracted = extractErrorCause(error);
        transportCode = extracted.cause.code ?? error?.code ?? null;
        transportAddress = extracted.cause.address ?? null;
        transportCauses = extracted.causes;
      }
    } catch (error) {
      transportError = error instanceof Error ? error.message : String(error);
      /** The cause's code and address are the difference between DNS, TLS, a refused connection and a per-address timeout (#795, #1357). */
      const extracted = extractErrorCause(error);
      transportCode = extracted.cause.code ?? error?.code ?? null;
      transportAddress = extracted.cause.address ?? null;
      transportCauses = extracted.causes;
    } finally {
      clearTimeout(timer);
    }

    const attemptCause = {
      attempt,
      code: transportCode,
      address: transportAddress,
      causes: transportCauses,
    };
    attemptCauses.push(attemptCause);
    /** Only a request with no HTTP status is a connect/transport timeout; a 402 whose body timed out is not. */
    const isTimeout =
      timedOut ||
      (status === null && (isTimeoutCode(transportCode) || (transportError !== null && /timeout/i.test(transportError))));
    const bytes = Buffer.byteLength(text ?? "", "utf8");
    /** Every answer's rate-limit headers are kept, not only a 429's: a host's limits are visible on a 200. */
    const rateLimit = extractRateLimitHeaders(headersOut);
    const base = {
      url,
      method,
      status,
      bytes,
      body: text ?? "",
      headers: headersOut,
      elapsedMs: Date.now() - startedAt,
      attempt,
      attempts: attempt,
      outcome: FETCH_OUTCOMES.FETCH_FAILURE,
      ok: false,
      parsed: null,
      error: null,
      /** `ENOTFOUND`, `ERR_TLS_CERT_ALTNAME_INVALID`, `ECONNREFUSED` … when a transport call failed. */
      errorCode: transportCode,
      /** The failing address (`err.cause.address`), kept beside the code so a per-address timeout is visible. */
      errorAddress: transportAddress,
      /** Primary `{ code, address }` pair from the final attempt, or null when one answered. */
      cause: transportCode || transportAddress ? { code: transportCode, address: transportAddress } : null,
      /** Every address attempt from the final `AggregateError.errors` (code, address, port). */
      causes: transportCauses,
      /** One entry per attempt, including every address cause — `err.cause.address` is not lost on retry. */
      attemptCauses: attemptCauses.map((entry) => ({ ...entry, causes: entry.causes.map((cause) => ({ ...cause })) })),
      retried: attempt > 1,
      /** The host's published limits (`x-ratelimit-*`, `ratelimit-*`, `retry-after`), kept on every answer. */
      rateLimit,
    };

    // No HTTP answer at all: a timeout is its own class; anything else is a transport failure.
    if (isTimeout) {
      last = { ...base, outcome: FETCH_OUTCOMES.TIMEOUT, error: `no answer within ${timeoutMs} ms` };
      if (attempt < maxAttempts) {
        await sleep(backoff(retryDelayMs, attempt, maxRetryDelayMs));
        continue;
      }
      return last;
    }
    if (transportError !== null && status === null) {
      last = { ...base, outcome: FETCH_OUTCOMES.FETCH_FAILURE, error: transportError };
      if (attempt < maxAttempts) {
        await sleep(backoff(retryDelayMs, attempt, maxRetryDelayMs));
        continue;
      }
      return last;
    }

    // The three classes are decided here, in the order that keeps 404 out of retry and out of
    // `fetch_failure`.
    if (status === 404) {
      return { ...base, outcome: FETCH_OUTCOMES.NOT_FOUND, error: "HTTP 404 not found" };
    }

    if (status === 429) {
      // A 429 is a rate-limit signal, not a generic failure. Record the rate-limit headers the host
      // publishes (e.g. api.chit402.com's 120/60s) and label the outcome `rate-limited`. Retry exactly
      // once after the host's Retry-After (or the default backoff), then surface the 429 as observed.
      last = {
        ...base,
        outcome: FETCH_OUTCOMES.RATE_LIMITED,
        error: `HTTP 429 rate-limited after ${attempt} attempt(s)`,
      };
      if (attempt < maxAttempts && !rateLimitedOnce) {
        rateLimitedOnce = true;
        const retryAfterMs = retryAfterOf(headersOut);
        await sleep(Math.max(backoff(retryDelayMs, 1, maxRetryDelayMs), retryAfterMs));
        continue;
      }
      return last;
    }

    if (isRetryableStatus(status)) {
      last = { ...base, outcome: FETCH_OUTCOMES.FETCH_FAILURE, error: `HTTP ${status} after ${attempt} attempt(s)` };
      if (attempt < maxAttempts) {
        const retryAfterMs = retryAfterOf(headersOut);
        await sleep(Math.max(backoff(retryDelayMs, attempt, maxRetryDelayMs), retryAfterMs));
        continue;
      }
      return last;
    }

    if (!acceptsStatus(status)) {
      // An answered status the caller did not accept (403, another 4xx) is a fetch failure with the
      // status and size attached, not an empty result and not a retry.
      return { ...base, outcome: FETCH_OUTCOMES.FETCH_FAILURE, error: `HTTP ${status} is not an accepted status` };
    }

    // The body rules. `parse` runs even for a 0-byte answer when supplied, because a challenge can
    // live in a header; with no parser, an empty body is a failure rather than "no data".
    let parsed = text;
    if (typeof parse === "function") {
      try {
        parsed = parse(text ?? "", response);
      } catch (error) {
        return {
          ...base,
          outcome: FETCH_OUTCOMES.FETCH_FAILURE,
          error: `unparseable body: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      if (isEmpty(parsed)) {
        return {
          ...base,
          parsed,
          outcome: FETCH_OUTCOMES.FETCH_FAILURE,
          error: `empty parse of a ${bytes}-byte HTTP ${status} body`,
        };
      }
    } else if (bytes === 0 && !allowEmptyBody) {
      return {
        ...base,
        outcome: FETCH_OUTCOMES.FETCH_FAILURE,
        error: `HTTP ${status} with an empty body (0 bytes)`,
      };
    }

    return { ...base, status, bytes, outcome: FETCH_OUTCOMES.OK, ok: true, parsed, error: null };
  }

  return last;
}

function backoff(baseMs, attempt, maxMs) {
  if (!Number.isFinite(baseMs) || baseMs <= 0) return 0;
  return Math.min(maxMs, baseMs * 2 ** (attempt - 1));
}

/** `Retry-After` is seconds in practice; an unparseable value asks for no extra wait. */
function retryAfterOf(headers) {
  const raw = headers?.get?.("retry-after");
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

/**
 * Extract the standard rate-limit headers from a response, for recording beside every answer.
 * These are the headers `api.chit402.com` publishes (`x-ratelimit-limit: 120`, `-remaining`,
 * `-reset: 60`) and the IETF form (`RateLimit-Policy: 200;w=10`) other hosts use. Returns null when
 * the host published none, so a record without limits stays clean instead of carrying empty fields.
 */
export function extractRateLimitHeaders(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  const record = {
    policy: headers.get("ratelimit-policy") ?? null,
    limit: headers.get("x-ratelimit-limit") ?? headers.get("ratelimit-limit") ?? null,
    remaining: headers.get("x-ratelimit-remaining") ?? headers.get("ratelimit-remaining") ?? null,
    reset: headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset") ?? null,
    window: headers.get("x-ratelimit-window") ?? headers.get("ratelimit-window") ?? null,
    retryAfter: headers.get("retry-after") ?? null,
  };
  return Object.values(record).some((value) => value !== null) ? record : null;
}
