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
 * Retried: timeouts, transport errors, 429 and 5xx. Not retried: 404 and every other 4xx, because a
 * second request gets the same answer. Backoff is exponential from `retryDelayMs`, and a 429's
 * `Retry-After` is honoured when it asks for longer. The attempt number and the attempt count are on
 * every record, including the successful one.
 *
 * `parse` receives `(text, response)` and its return value is the payload. If it throws, or if
 * `isEmpty(parsed)` says so, the record is a `fetch_failure` carrying the status and byte count —
 * that is the whole point. `parse` also runs on a 0-byte body when given, so a challenge carried only
 * in a header can still be read.
 *
 * Offline tests inject `fetchImpl`; no test opens a socket.
 */

/** The exact outcome vocabulary. `ok` is the only success. */
export const FETCH_OUTCOMES = Object.freeze({
  OK: "ok",
  FETCH_FAILURE: "fetch_failure",
  NOT_FOUND: "not_found",
  TIMEOUT: "timeout",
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
    /** #1144: the URL that actually answered after redirects, never the stored path when it moved. */
    resolvedUrl: record?.resolvedUrl ?? record?.url ?? null,
    redirected: record?.redirected === true,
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

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const attemptStarted = Date.now();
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
        transportCode = error?.cause?.code ?? error?.code ?? null;
      }
    } catch (error) {
      transportError = error instanceof Error ? error.message : String(error);
      /** The cause's code is the difference between DNS, TLS and a refused connection (#795). */
      transportCode = error?.cause?.code ?? error?.code ?? null;
    } finally {
      clearTimeout(timer);
    }

    const isTimeout = timedOut || (transportError !== null && /timeout/i.test(transportError));
    const bytes = Buffer.byteLength(text ?? "", "utf8");
    const base = {
      url,
      /** #1144: the final URL after following redirects; `redirected` says whether it moved. */
      resolvedUrl: typeof response?.url === "string" && response.url !== "" ? response.url : url,
      redirected: response?.redirected === true,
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
      retried: attempt > 1,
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
