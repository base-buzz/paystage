/**
 * #788/R131 — the fetch record is the guard.
 *
 * R131 reported "54 of 120 pages unparseable" from a ten-thread, 8-second capture; a sequential run
 * parsed 120 of 120. **A timeout and a 0-byte 200 are the same empty list to a parser**, so these
 * fixtures pin the distinction at the wrapper: an empty body is a `fetch_failure` carrying its status
 * and size, a 404 is `not_found`, and a timeout is `timeout` with the attempt count recorded.
 *
 * No socket is opened: every `fetchImpl` below is a function and every response is a `Response`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FETCH_OUTCOMES,
  FetchRecordingError,
  assertFetched,
  describeFetch,
  fetchRecorded,
  isRetryableStatus,
  recordOf,
} from "./lib/fetch-recording.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const URL_UNDER_TEST = "https://provider.example/v1/thing";

const response = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { "content-type": "application/json", ...headers } });

const json = (value, status = 200, headers = {}) => response(JSON.stringify(value), status, headers);

/** A fetch that never answers until the wrapper's AbortController fires. */
const neverAnswers = () => (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      const error = new Error("The operation was aborted");
      error.name = "AbortError";
      reject(error);
    });
  });

test("a successful parse carries its status, byte count and attempt count", async () => {
  const body = { ok: true, value: 42 };
  const text = JSON.stringify(body);
  const result = await fetchRecorded(URL_UNDER_TEST, {
    attempts: 3,
    retryDelayMs: 0,
    fetchImpl: async () => json(body),
    parse: (value) => JSON.parse(value),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.OK);
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.bytes, Buffer.byteLength(text, "utf8"));
  assert.deepEqual(result.parsed, body);
  assert.equal(result.attempt, 1);
  assert.equal(result.attempts, 1);
  assert.equal(result.retried, false);
});

test("a 200 with an empty body is a fetch_failure with its status and size — not 'no rows'", async () => {
  const result = await fetchRecorded(URL_UNDER_TEST, {
    fetchImpl: async () => response(""),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
  assert.equal(result.status, 200);
  assert.equal(result.bytes, 0);
  assert.match(result.error, /empty body/);
  assert.equal(result.attempts, 1);
});

test("an unparseable body is a fetch_failure carrying the status and byte count", async () => {
  const html = "<html><body>rate limited</body></html>";
  const result = await fetchRecorded(URL_UNDER_TEST, {
    fetchImpl: async () => response(html),
    parse: (text) => JSON.parse(text),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
  assert.equal(result.status, 200);
  assert.equal(result.bytes, Buffer.byteLength(html, "utf8"));
  assert.match(result.error, /unparseable body/);
});

test("a valid body whose parse is empty is a fetch_failure, not a zero-row result", async () => {
  const result = await fetchRecorded(URL_UNDER_TEST, {
    fetchImpl: async () => json([]),
    parse: (text) => JSON.parse(text),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
  assert.equal(result.status, 200);
  assert.equal(result.bytes, 2);
  assert.match(result.error, /empty parse/);
});

test("a 404 is not_found and is never retried", async () => {
  let calls = 0;
  const result = await fetchRecorded(URL_UNDER_TEST, {
    attempts: 5,
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return response("gone", 404);
    },
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.NOT_FOUND);
  assert.equal(result.status, 404);
  assert.equal(result.bytes, 4);
  assert.equal(calls, 1);
  assert.equal(result.attempts, 1);
});

test("a timeout is its own class, with the attempts counted", async () => {
  const result = await fetchRecorded(URL_UNDER_TEST, {
    timeoutMs: 10,
    attempts: 3,
    retryDelayMs: 0,
    fetchImpl: neverAnswers(),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.TIMEOUT);
  assert.equal(result.status, null);
  assert.equal(result.bytes, 0);
  assert.equal(result.attempts, 3);
  assert.equal(result.attempt, 3);
  assert.match(result.error, /no answer/);
});

test("a 429 is retried and the successful attempt number is recorded", async () => {
  let calls = 0;
  const result = await fetchRecorded(URL_UNDER_TEST, {
    attempts: 3,
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? response("slow down", 429, { "retry-after": "0" }) : json({ ok: true });
    },
    parse: (text) => JSON.parse(text),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.OK);
  assert.equal(result.status, 200);
  assert.equal(result.attempt, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.retried, true);
  assert.equal(calls, 2);
});

test("a 5xx is retried, and exhaustion is a fetch_failure with the status and attempts", async () => {
  let calls = 0;
  const result = await fetchRecorded(URL_UNDER_TEST, {
    attempts: 3,
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return response("upstream down", 503);
    },
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
  assert.equal(result.status, 503);
  assert.equal(result.bytes, 13);
  assert.equal(result.attempts, 3);
  assert.equal(calls, 3);
  assert.equal(isRetryableStatus(503), true);
  assert.equal(isRetryableStatus(404), false);
});

test("a 403 is a fetch_failure, not an empty result, and is not retried", async () => {
  let calls = 0;
  const result = await fetchRecorded(URL_UNDER_TEST, {
    attempts: 4,
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return response("forbidden", 403);
    },
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
  assert.equal(result.status, 403);
  assert.equal(result.bytes, 9);
  assert.equal(calls, 1);
});

test("a header-only challenge still parses when the body is empty", async () => {
  const result = await fetchRecorded(URL_UNDER_TEST, {
    // A 402 is the normal x402 challenge, so it is an accepted status here.
    okStatuses: [402],
    fetchImpl: async () => response("", 402, { "payment-required": "header-carried" }),
    parse: (text, res) => ({ header: res.headers.get("payment-required"), body: text }),
  });

  assert.equal(result.outcome, FETCH_OUTCOMES.OK);
  assert.equal(result.status, 402);
  assert.equal(result.bytes, 0);
  assert.deepEqual(result.parsed, { header: "header-carried", body: "" });
});

test("a failed record throws only through assertFetched, and the error keeps the status and size", async () => {
  const record = await fetchRecorded(URL_UNDER_TEST, { fetchImpl: async () => response("", 200) });
  assert.throws(
    () => assertFetched(record, "capture"),
    (error) => {
      assert.ok(error instanceof FetchRecordingError);
      assert.equal(error.status, 200);
      assert.equal(error.bytes, 0);
      assert.equal(error.outcome, FETCH_OUTCOMES.FETCH_FAILURE);
      assert.match(error.message, /capture: HTTP 200, 0 bytes — fetch_failure/);
      return true;
    },
  );
  assert.match(describeFetch(record), /HTTP 200, 0 bytes/);
});

test("recordOf is the one persisted shape, and it always names the outcome", async () => {
  const record = await fetchRecorded(URL_UNDER_TEST, { fetchImpl: async () => json({ rows: [1] }) });
  assert.deepEqual(Object.keys(recordOf(record)).sort(), ["attempt", "attempts", "bytes", "elapsedMs", "outcome", "redirected", "resolvedUrl", "status"]);
  assert.equal(recordOf(record).status, 200);
  assert.equal(recordOf(record).outcome, FETCH_OUTCOMES.OK);
  assert.equal(recordOf({}).outcome, FETCH_OUTCOMES.FETCH_FAILURE);
});

/**
 * The rule outlives these fixtures: a fetcher migrated to the shared wrapper must not keep its own
 * raw `fetch`, because that is how the R131 instrument comes back. Static, no network.
 */
test("the migrated fetchers import the shared wrapper and keep no raw fetch", () => {
  const migrated = [
    "scripts/capture-advertised-prices.mjs",
    "scripts/gen-page-path-liveness.mjs",
    "scripts/fetch-observatory-endpoints.mjs",
  ];
  for (const file of migrated) {
    const text = readFileSync(join(ROOT, file), "utf8");
    assert.match(text, /from "\.\/lib\/fetch-recording\.mjs"/, `${file} must import the shared fetch wrapper`);
    assert.doesNotMatch(text, /\bawait fetch\(/, `${file} must not call the global fetch directly`);
    assert.doesNotMatch(text, /\bfetch\s*\(\s*target\.url/, `${file} must not call the global fetch directly`);
  }
});

test("#1144 a followed redirect records the resolved URL and whether the response moved", async () => {
  let seenRedirect = null;
  const result = await fetchRecorded(URL_UNDER_TEST, {
    fetchImpl: async (_url, options) => {
      seenRedirect = options.redirect;
      return {
        status: 402,
        headers: new Headers({ "payment-required": "header-carried" }),
        url: "https://provider.example/v2/thing",
        redirected: true,
        text: async () => "",
      };
    },
    okStatuses: [402],
    parse: (text, response) => ({ header: response.headers.get("payment-required"), body: text }),
  });
  assert.equal(seenRedirect, "follow", "the recorder follows redirects by default");
  assert.equal(result.resolvedUrl, "https://provider.example/v2/thing");
  assert.equal(result.redirected, true);
  const record = recordOf(result);
  assert.equal(record.resolvedUrl, "https://provider.example/v2/thing");
  assert.equal(record.redirected, true);
});

test("#1144 an unredirected answer records the request URL as its resolved URL", async () => {
  const result = await fetchRecorded(URL_UNDER_TEST, { fetchImpl: async () => json({ ok: true }), parse: (text) => JSON.parse(text) });
  assert.equal(result.resolvedUrl, URL_UNDER_TEST);
  assert.equal(result.redirected, false);
});
