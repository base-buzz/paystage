/**
 * **The replay check on the paid path (#978).**
 *
 * The x402 gate charges once per `verify`/`settle` handshake. A client that retries a request after a
 * dropped connection — or a proxy that retries it — presents the *same* `PAYMENT-SIGNATURE` again, and
 * without a check here the facilitator is asked to settle it a second time. This middleware records the
 * first successful outcome under `sha256(PAYMENT-SIGNATURE)` and serves that outcome back, byte-for-byte,
 * on a repeat, so a retry cannot become a second charge.
 *
 * **The key is the signature bytes, never anything the caller can vary independently of them.** A
 * different signature is a different payment and is deliberately *not* deduplicated: the request goes
 * through the normal gate and settles (the "different signature for the same resource is a new payment"
 * rule). A resource mismatch between signature and request is left to the facilitator, which rejects it.
 *
 * **The raw header is never logged.** Only the first 12 hex characters of its SHA-256 are written, which
 * is enough to correlate two log lines and useless for replaying a payment.
 *
 * **Fail closed.** If the store cannot be read, the request is refused with 503 rather than allowed to
 * reach the facilitator, because falling through would risk the second charge this row exists to prevent.
 * If the store cannot be written *after* a settlement, the already-paid response is delivered (the money
 * has moved and the buyer is owed the answer), but the store is marked degraded and every later request
 * carrying a signature is refused with 503 — the replay fails closed even though the first charge stood.
 *
 * **Durability is the honest limit.** The store is a per-isolate `Map`: a replay is covered on the
 * instance that took the first request, and **not** across a restart or across isolates/instances. A
 * durable, shared key (Supabase or KV) is the follow-up, the same shape as #969's limit. The interface
 * (`PaymentReplayStore`) is deliberately narrow so that follow-up is a store swap, not a rewrite.
 */
import type { Context, MiddlewareHandler } from "hono";

import { decodeSettlement } from "./settlement.js";

/** The response header that marks a replayed answer. The body itself is unchanged. */
export const REPLAY_HEADER = "x-paystage-replay";
export const REPLAY_HEADER_VALUE = "1";

export interface PaymentReplayRecord {
  status: number;
  /** The first response's headers, verbatim. `content-length` is recomputed on replay. */
  headers: Array<[string, string]>;
  /** The first response's body bytes, stored as bytes so a replay cannot re-serialise them differently. */
  body: Uint8Array;
  /** Epoch milliseconds when the outcome was recorded. */
  storedAt: number;
  /**
   * `METHOD path?query` the signature was spent on. Two different requests are not interchangeable:
   * returning the seller answer to an evaluation would be a wrong answer, and settling the same
   * signature a second time is the charge this row prevents, so a resource mismatch fails closed.
   */
  resource: string;
}

export interface PaymentReplayStore {
  get(key: string): PaymentReplayRecord | undefined;
  set(key: string, record: PaymentReplayRecord): void;
  delete(key: string): void;
}

/** A day is longer than any x402 exact-EVM authorisation window; an expired signature never reaches here. */
export const DEFAULT_REPLAY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The in-memory store. One instance per app/isolate, with a timestamp check so a record cannot outlive
 * its TTL even though nothing evicts on a timer.
 */
export function createMemoryReplayStore(
  ttlMs: number = DEFAULT_REPLAY_TTL_MS,
  now: () => number = Date.now,
): PaymentReplayStore {
  const entries = new Map<string, PaymentReplayRecord>();
  return {
    get(key) {
      const record = entries.get(key);
      if (!record) return undefined;
      if (now() - record.storedAt > ttlMs) {
        entries.delete(key);
        return undefined;
      }
      return record;
    },
    set(key, record) {
      entries.set(key, record);
    },
    delete(key) {
      entries.delete(key);
    },
  };
}

/**
 * SHA-256 of the header value, hex. Uses Web Crypto because the paid path runs on Workers; the same
 * call works under Node in the tests.
 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 12 hex characters: enough to correlate two log lines, not enough to reconstruct anything. */
export function hashPrefix(hash: string): string {
  return hash.slice(0, 12);
}

export interface PaymentReplayConfig {
  /** Defaults to a fresh per-app memory store. Injected by tests and, later, by a durable store. */
  store?: PaymentReplayStore;
  ttlMs?: number;
  now?: () => number;
}

const REPLAY_STORE_UNAVAILABLE = {
  error: "replay_store_unavailable",
  detail:
    "The payment replay store could not be read, so this request was refused rather than risk charging the same signature twice. Nothing was settled.",
  is_retriable: true,
};

function replayStoreUnavailable(c: Parameters<MiddlewareHandler>[0]) {
  c.header("retry-after", "1");
  return c.json(REPLAY_STORE_UNAVAILABLE, 503);
}

/** The exact request a signature paid for: the query string is part of the answer it bought. */
function requestResource(c: Context): string {
  try {
    const url = new URL(c.req.url);
    return `${c.req.method} ${url.pathname}${url.search}`;
  } catch {
    return `${c.req.method} ${c.req.path}`;
  }
}

/** The same signature presented for a different request: neither a replay nor a new payment. */
function signatureAlreadyUsed(c: Context, prefix: string, spentOn: string) {
  console.log(
    JSON.stringify({
      level: "warn",
      msg: "paid_replay_resource_mismatch",
      signature_sha256_prefix: prefix,
      spent_on: spentOn,
      path: c.req.path,
    }),
  );
  return c.json(
    {
      error: "payment_signature_already_used",
      detail:
        "This PAYMENT-SIGNATURE already paid for a different request. It cannot be replayed onto this one and it is not a new payment; start a new payment for this request.",
      original_request: spentOn,
      is_retriable: false,
    },
    409,
  );
}

/** Response headers that must not be copied verbatim onto a reconstructed response. */
const STRIPPED_HEADERS = new Set(["content-length", "content-encoding", "transfer-encoding"]);

export function paymentReplayMiddleware(cfg: PaymentReplayConfig = {}): MiddlewareHandler {
  const store = cfg.store ?? createMemoryReplayStore(cfg.ttlMs);
  const now = cfg.now ?? Date.now;
  /**
   * Concurrent identical requests: a retry can arrive while the first is still waiting on the
   * facilitator. The second waits for the first's outcome instead of racing it to a second settle.
   */
  const pending = new Map<string, Promise<void>>();
  let degraded = false;

  return async (c, next) => {
    const signature = c.req.header("payment-signature");
    /** This is the paid path only. A free call has no signature and no charge to replay-check. */
    if (!signature) return next();

    if (degraded) return replayStoreUnavailable(c);

    let key: string;
    try {
      key = await sha256Hex(signature);
    } catch (error) {
      console.log(
        JSON.stringify({ level: "error", msg: "paid_replay_hash_failed", detail: String(error) }),
      );
      return replayStoreUnavailable(c);
    }
    const prefix = hashPrefix(key);
    const resource = requestResource(c);

    const serve = (record: PaymentReplayRecord) => {
      const headers = new Headers();
      for (const [name, value] of record.headers) {
        if (STRIPPED_HEADERS.has(name.toLowerCase())) continue;
        headers.set(name, value);
      }
      headers.set(REPLAY_HEADER, REPLAY_HEADER_VALUE);
      console.log(
        JSON.stringify({
          level: "info",
          msg: "paid_replay_served",
          signature_sha256_prefix: prefix,
          resource: record.resource,
          path: c.req.path,
        }),
      );
      c.res = new Response(record.body, { status: record.status, headers });
    };

    let record: PaymentReplayRecord | undefined;
    try {
      record = store.get(key);
    } catch (error) {
      /** Fail closed: an unreadable store must not fall through to the facilitator. */
      degraded = true;
      console.log(
        JSON.stringify({
          level: "error",
          msg: "paid_replay_store_unreadable",
          signature_sha256_prefix: prefix,
          detail: String(error),
        }),
      );
      return replayStoreUnavailable(c);
    }
    if (record) {
      if (record.resource !== resource) return signatureAlreadyUsed(c, prefix, record.resource);
      serve(record);
      return;
    }

    /** Wait out an in-flight identical request, then decide from its recorded outcome. */
    const inFlight = pending.get(key);
    if (inFlight) {
      await inFlight.catch(() => undefined);
      if (degraded) return replayStoreUnavailable(c);
      try {
        record = store.get(key);
      } catch (error) {
        degraded = true;
        console.log(
          JSON.stringify({
            level: "error",
            msg: "paid_replay_store_unreadable",
            signature_sha256_prefix: prefix,
            detail: String(error),
          }),
        );
        return replayStoreUnavailable(c);
      }
      if (record) {
        if (record.resource !== resource) return signatureAlreadyUsed(c, prefix, record.resource);
        serve(record);
        return;
      }
      /** The first attempt failed, so there is nothing to replay and this request gets its own try. */
    }

    const attempt = (async () => {
      await next();

      const res = c.res;
      if (res.status < 200 || res.status >= 300) return;

      /**
       * Only a settled, successful response is recorded. A 402, a 5xx, a handler refusal or a failed
       * settlement has no `PAYMENT-RESPONSE`, and caching one would make a retry look paid.
       */
      const settlement = decodeSettlement(res.headers.get("payment-response"));
      const tx = settlement?.transaction ?? settlement?.txHash;
      if (!settlement || settlement.success === false) return;
      if (typeof tx !== "string" || tx.length === 0) return;

      let body: Uint8Array;
      try {
        body = new Uint8Array(await res.clone().arrayBuffer());
      } catch (error) {
        /** The buyer has paid and gets the answer; the replay record is the part that fails. */
        degraded = true;
        console.log(
          JSON.stringify({
            level: "error",
            msg: "paid_replay_body_unreadable",
            signature_sha256_prefix: prefix,
            detail: String(error),
          }),
        );
        return;
      }

      const stored: PaymentReplayRecord = {
        status: res.status,
        headers: Array.from(res.headers.entries()),
        body,
        storedAt: now(),
        resource,
      };
      try {
        store.set(key, stored);
        console.log(
          JSON.stringify({
            level: "info",
            msg: "paid_replay_recorded",
            signature_sha256_prefix: prefix,
            resource: stored.resource,
          }),
        );
      } catch (error) {
        /**
         * The charge already happened, so the paid answer is still delivered. But a store that cannot
         * hold the outcome would let the next identical request pay again, so it is taken out of service
         * and every later signed request fails closed.
         */
        degraded = true;
        console.log(
          JSON.stringify({
            level: "error",
            msg: "paid_replay_store_write_failed",
            signature_sha256_prefix: prefix,
            detail: String(error),
          }),
        );
      }
    })();

    pending.set(key, attempt);
    try {
      await attempt;
    } finally {
      pending.delete(key);
    }
  };
}
